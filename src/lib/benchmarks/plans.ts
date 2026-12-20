import {
	quick,
	combined,
	cpu,
	renderTotals,
	ramWorkerLimit,
	MiB,
	ramChunkBytes,
	sceneWidth
} from './methods.ts';
import type { Graphics, Memory } from './workloads.ts';

export const scenePresets = [
	{ label: 'Light', height: 360, steps: 16, spheres: 8, samples: 1 },
	{ label: 'Standard', height: 540, steps: 64, spheres: 32, samples: 4 },
	{ label: 'Heavy', height: 720, steps: 128, spheres: 128, samples: 4 },
	{ label: 'Extreme', height: 1080, steps: 256, spheres: 256, samples: 4 }
] as const;

export type Scene = Required<Pick<Graphics, 'height' | 'steps' | 'spheres' | 'samples'>>;
export function defaultScene(): Scene {
	const { height, steps, spheres, samples } = scenePresets[1];
	return { height, steps, spheres, samples };
}

export function graphicsPlan(mode: Graphics['mode'], scene: Scene, durationMs: number): Graphics {
	return {
		mode,
		width: sceneWidth(scene.height),
		height: scene.height,
		steps: scene.steps,
		samples: scene.samples,
		spheres: mode === 'spheres' ? scene.spheres : 0,
		durationMs
	};
}

export const defaults = {
	standalone: { seconds: 15, bytes: ramChunkBytes },
	combined: { seconds: 60, bytes: 2 * ramChunkBytes }
} as const;
export const confirmationBytes = 1024 * MiB;

export function ramTarget(bytes: number, availableGiB: number | undefined, bestEffort: boolean) {
	if (bytes < confirmationBytes) return bytes;
	if (!availableGiB || !Number.isFinite(availableGiB)) return 0;
	const available = availableGiB * 1024 * MiB;
	if (!Number.isFinite(available)) return 0;
	const usable = available - Math.max(1024 * MiB, available * 0.2);
	const limit = Math.floor(usable / ramChunkBytes) * ramChunkBytes;
	if (bytes <= limit) return bytes;
	return bestEffort ? Math.max(0, limit) : 0;
}

export function memoryBudget(bytes: number, processors: number) {
	const limit = ramWorkerLimit(bytes);
	const valid = limit > 0;
	const chunks = valid ? bytes / ramChunkBytes : 0;
	const available = Number.isSafeInteger(processors) && processors > 0 ? processors : 1;
	const workers = Math.min(available, limit);
	const maxChunks = Math.floor(Number.MAX_SAFE_INTEGER / ramChunkBytes);
	const lower = Math.min(maxChunks - 1, Math.max(1, Math.floor((bytes || 0) / ramChunkBytes)));
	return {
		bytes,
		valid,
		chunks,
		workers,
		lower: lower * ramChunkBytes,
		upper: (lower + 1) * ramChunkBytes
	};
}

// Each pass waits for all workers, but waiting earns no hold time. Prefer
// equal shares unless that would discard more than half the parallelism.
export function automaticRamWorkers({ chunks, workers }: ReturnType<typeof memoryBudget>) {
	for (let count = workers; count >= Math.max(2, Math.ceil(workers / 2)); count--) {
		if (chunks % count === 0) return count;
	}
	return workers;
}

export type LoadProfile = 'balanced' | 'continuous' | 'custom';
export type Allocation = {
	profile: LoadProfile;
	reportedProcessors: number | null;
	cpuWorkers: number;
	ramWorkers: number;
};
export function workerAllocation(
	profile: LoadProfile,
	reportedProcessors: number | null,
	customCpu = 1,
	customRam = 1
): Allocation {
	const count = reportedProcessors ?? 1;
	const cpuWorkers =
		profile === 'custom'
			? customCpu
			: profile === 'continuous'
				? Math.min(count, renderTotals(cpu.continuous).tiles)
				: Math.min(Math.max(1, count - combined.reservedProcessors), renderTotals(quick.cpu).tiles);
	return {
		profile,
		reportedProcessors,
		cpuWorkers,
		ramWorkers: profile === 'custom' ? customRam : combined.ramWorkers
	};
}
export function validAllocation(a: Allocation, bytes: number) {
	const count = a.reportedProcessors === null ? 1 : a.reportedProcessors;
	if (
		!Number.isSafeInteger(count) ||
		count < 1 ||
		!['balanced', 'continuous', 'custom'].includes(a.profile)
	)
		return false;
	const expected = workerAllocation(a.profile, a.reportedProcessors, a.cpuWorkers, a.ramWorkers);
	return (
		Number.isInteger(a.cpuWorkers) &&
		a.cpuWorkers >= 1 &&
		a.cpuWorkers === expected.cpuWorkers &&
		a.cpuWorkers <=
			Math.min(
				count,
				renderTotals(a.profile === 'continuous' ? cpu.continuous : quick.cpu).tiles
			) &&
		Number.isInteger(a.ramWorkers) &&
		a.ramWorkers >= 1 &&
		a.ramWorkers === expected.ramWorkers &&
		a.ramWorkers <= Math.min(count, ramWorkerLimit(bytes))
	);
}
function supportsResizableBuffers() {
	if (typeof ArrayBuffer.prototype.resize !== 'function') return false;
	try {
		return new ArrayBuffer(4, { maxByteLength: 4 }).resizable === true;
	} catch {
		return false;
	}
}
export const canUseResizable = supportsResizableBuffers();
export type BufferChoice = 'auto' | 'fixed' | 'resizable';
// Large requests can exhaust the fixed buffer pool. Fixed views over
// resizable storage can cost throughput, so prefer ordinary buffers below 16 GiB.
export function useResizable(bytes: number, choice: BufferChoice) {
	return (
		canUseResizable && (choice === 'resizable' || (choice === 'auto' && bytes >= 16 * 1024 * MiB))
	);
}

// Quick Check's setup-inclusive budget is a separate fixed method.
export function memoryPlan(
	budget: ReturnType<typeof memoryBudget>,
	policy: Exclude<Memory['policy'], 'budget'>,
	durationMs: number,
	bestEffort = false,
	choice: BufferChoice = 'auto',
	target = budget.bytes
): Memory {
	return {
		mode: 'ram',
		bytes: budget.bytes,
		...(bestEffort ? { bestEffort: true } : {}),
		...(bestEffort && target < budget.bytes ? { limitBytes: target } : {}),
		...(useResizable(target, choice) ? { resizable: true } : {}),
		workers: budget.workers,
		policy,
		durationMs: policy === 'hold' ? durationMs : 0
	};
}

export const quickRam = {
	mode: 'ram',
	bytes: quick.ram.bufferBytes,
	durationMs: quick.ram.durationMs,
	policy: 'budget',
	workers: quick.ram.workers
} as const;
export const fallback = {
	mode: 'spheres',
	durationMs: quick.gpu.durationMs,
	...quick.gpu.webgl2
} as const;
export const quickScene = { ...fallback, samples: 1 } as const;
export const compute = { mode: 'timed', durationMs: quick.gpu.durationMs } as const;
