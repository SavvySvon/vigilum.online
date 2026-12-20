import type { Checkpoint } from './gpu/frame-rate.ts';
import {
	fixedCompute,
	videoMemory,
	quick,
	ramWorkerLimit,
	isRamBudget,
	maxDurationSeconds,
	sceneWidth,
	oldWebgl,
	webgl
} from './methods.ts';

export const previousVersions = {
	fixed: fixedCompute.id,
	timed: 'gpu-timed/1',
	sustained: 'gpu-sustained/1',
	vram: 'gpu-buffer/1',
	spheres: 'webgl-spheres/1',
	volume: 'webgl-volume/1',
	ram: 'ram-patterns/2'
} as const;

export const spheresV3 = 'webgl-spheres/3';
export const spheresV4 = 'webgl-spheres/4';
export const previousGraphics = { spheres: 'webgl-spheres/5', volume: 'webgl-volume/3' } as const;
export const graphicsVersions = { spheres: 'webgl-spheres/6', volume: 'webgl-volume/4' } as const;
export const versions = {
	...previousVersions,
	sustained: 'gpu-sustained/2',
	spheres: 'webgl-spheres/2',
	volume: 'webgl-volume/2',
	ram: 'ram-patterns/3'
} as const;

export const titles = {
	fixed: 'Fixed benchmark',
	timed: 'Timed compute',
	sustained: 'Sustained compute',
	vram: 'GPU memory',
	spheres: 'Bouncing spheres',
	volume: 'Volumetric liquid',
	ram: 'RAM verification'
} as const;

export type Compute = { mode: 'fixed' | 'timed' | 'sustained'; durationMs: number };
export type Graphics = {
	mode: 'spheres' | 'volume';
	durationMs: number;
	width: number;
	height: number;
	steps: number;
	spheres: number;
	samples?: number;
};
export type Memory = {
	mode: 'ram';
	limitBytes?: number;
	resizable?: true;
	bestEffort?: true;
	durationMs: number;
	bytes: number;
	workers: number;
	policy: 'once' | 'hold' | 'continuous' | 'budget';
};
export type VideoMemory = { mode: 'vram'; bytes?: number; bestEffort?: true };
export type Plan = Compute | Graphics | Memory | VideoMemory;

export type Batches = {
	kind: 'compute';
	elapsedMs: number;
	submittedBatches: number;
	verifiedBatches: number;
	submittedValues: number;
	verifiedValues: number;
	queueDepth: number;
	peakPending: number;
	minBatch: number;
	maxBatch: number;
};
export type Frames = {
	checkpoints?: Checkpoint[];
	kind: 'graphics';
	elapsedMs: number;
	frames: number;
	submittedFrames?: number;
	lastMatchedFrame?: number;
	matchedFrames: number;
	matchedPixels: number;
	longestGapMs: number;
};
export type Coverage = {
	kind: 'buffer';
	elapsedMs: number;
	allocatedBytes: number;
	uniqueBytes: number;
	comparedBytes: number;
	writtenBytes: number;
	completedPasses: number;
	readyWorkers: number;
	setupMs: number;
	commonMs?: number;
};
export type Evidence = Batches | Frames | Coverage;
export type Progress = (sample: Evidence) => void;

export const growthWindow = 2 * fixedCompute.queueDepth;
export const maxBatchValues = 2097152;
export const gpuBuffer = quick.vram;

export function validPlan(plan: Plan) {
	if (plan.mode !== 'vram' && !Number.isSafeInteger(plan.durationMs)) return false;
	const seconds = 'durationMs' in plan ? plan.durationMs / 1000 : 0;
	if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > maxDurationSeconds) return false;
	switch (plan.mode) {
		case 'fixed':
			return seconds === 0;
		case 'timed':
			return seconds >= 1;
		case 'sustained':
			return true;
		case 'vram':
			return (
				(!('bestEffort' in plan) || (plan.bestEffort === true && plan.bytes !== undefined)) &&
				(plan.bytes === undefined ||
					(Number.isSafeInteger(plan.bytes) &&
						plan.bytes > 0 &&
						plan.bytes <= videoMemory.maxBytes &&
						plan.bytes % videoMemory.stepBytes === 0))
			);
		case 'spheres':
		case 'volume': {
			const limits = plan.samples === undefined ? oldWebgl : webgl;
			return (
				(plan.samples === undefined || webgl.samples.some((s) => s === plan.samples)) &&
				limits.heights.some((h) => h === plan.height) &&
				plan.width === sceneWidth(plan.height) &&
				Number.isInteger(plan.steps) &&
				plan.steps >= limits.steps.min &&
				plan.steps <= limits.steps.max &&
				(plan.mode === 'spheres'
					? Number.isInteger(plan.spheres) &&
						plan.spheres >= limits.spheres.min &&
						plan.spheres <= limits.spheres.max
					: plan.spheres === 0)
			);
		}
		case 'ram':
			return (
				(!('limitBytes' in plan) ||
					(plan.bestEffort === true &&
						typeof plan.limitBytes === 'number' &&
						isRamBudget(plan.limitBytes) &&
						plan.limitBytes < plan.bytes)) &&
				(!('resizable' in plan) || (plan.resizable === true && plan.policy !== 'budget')) &&
				(!('bestEffort' in plan) || (plan.bestEffort === true && plan.policy !== 'budget')) &&
				Number.isInteger(plan.workers) &&
				plan.workers > 0 &&
				plan.workers <= ramWorkerLimit(plan.bytes) &&
				(plan.policy === 'budget'
					? plan.bytes === quick.ram.bufferBytes &&
						plan.durationMs === quick.ram.durationMs &&
						plan.workers === quick.ram.workers
					: plan.policy === 'hold'
						? seconds >= 1
						: (plan.policy === 'continuous' || plan.policy === 'once') && seconds === 0)
			);
		default:
			return false;
	}
}

export const outcomes = {
	verified: 'completed',
	stopped: 'stopped',
	hidden: 'interrupted',
	unavailable: 'unavailable',
	allocation: 'failed',
	protection: 'failed',
	timeout: 'failed',
	mismatch: 'failed',
	incomplete: 'failed',
	lost: 'failed',
	execution: 'failed'
} as const;
export type Reason = keyof typeof outcomes;
export class WorkloadError extends Error {
	readonly reason: Exclude<Reason, 'verified'>;
	constructor(reason: Exclude<Reason, 'verified'>) {
		super(reason);
		this.reason = reason;
	}
}

export function checkAbort(signal: AbortSignal) {
	if (signal.aborted) throw signal.reason ?? new WorkloadError('execution');
}

export function requireMatch(test: boolean): asserts test {
	if (!test) throw new WorkloadError('mismatch');
}
