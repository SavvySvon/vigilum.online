import { validCheckpoints } from './gpu/frame-rate.ts';
import { appVersion, validVersion, versionFields } from './version.ts';
import { hasFields, isRecord, validFrameTiming } from './evidence.ts';
import { readMeasurement, type Measurement } from './measurement.ts';
import { validRenderProgress } from './cpu/verification.ts';
import { cpu, quick, renderTotals, combined, timeouts, webgl } from './methods.ts';
import { type Part, beginQuickCheck, recordStage, type StageReport } from './quick-check.ts';
import { endings } from './cpu/result.ts';
import type { SampleObservation } from './cpu/session.ts';
import {
	validAllocation,
	type Allocation,
	compute,
	fallback,
	quickScene,
	quickRam
} from './plans.ts';

export function cpuSample(o: SampleObservation) {
	return {
		backgrounded: o.backgrounded,
		workers: o.requestedWorkers,
		ready: o.readyWorkers,
		elapsedMs: o.elapsedMs,
		tiles: o.tiles,
		primarySamples: o.primarySamples,
		matchedProbes: o.matchedProbes,
		passes: o.frames,
		digest: o.lastFrameDigest,
		reason: o.reason
	};
}
export type Sample = Omit<ReturnType<typeof cpuSample>, 'backgrounded'> & {
	backgrounded?: boolean;
};
export type Records = { CPU: Sample; GPU?: Measurement; VRAM?: Measurement; RAM?: Measurement };

function validSample(s: Sample, max: number, full: boolean) {
	const method = full ? cpu.continuous : quick.cpu;
	return (
		[s.workers, s.ready, s.tiles, s.primarySamples, s.matchedProbes, s.passes].every(
			(x) => Number.isSafeInteger(x) && x >= 0
		) &&
		s.workers >= 1 &&
		s.workers <= max &&
		s.ready <= s.workers &&
		(s.elapsedMs === null
			? !s.tiles
			: Number.isFinite(s.elapsedMs) && s.elapsedMs > 0 && s.ready === s.workers) &&
		validRenderProgress(full ? 'continuous' : 'small', method, s.passes, s) &&
		(s.passes === 0
			? s.digest === null
			: typeof s.digest === 'string' && /^[0-9a-f]{8}$/.test(s.digest)) &&
		typeof s.reason === 'string' &&
		Object.hasOwn(endings, s.reason) &&
		(s.reason !== 'unsupported' || (!s.ready && s.elapsedMs === null)) &&
		(s.reason !== 'verified' ||
			(s.tiles === s.passes * renderTotals(method).tiles &&
				s.passes > 0 &&
				!!s.elapsedMs &&
				Number.isFinite((s.primarySamples * 1000) / s.elapsedMs)))
	);
}

export function stage(name: Part, r: Records): StageReport {
	if (name === 'CPU') {
		const s = r.CPU,
			status = endings[s.reason];
		if (status !== 'completed') return { stage: name, status };
		return {
			stage: name,
			status,
			evidence: {
				workers: s.ready,
				elapsedMs: s.elapsedMs ?? 0,
				uniqueTiles: s.tiles,
				primarySamples: s.primarySamples,
				matchedProbes: s.matchedProbes,
				errors: 0
			}
		};
	}
	const m = r[name];
	if (!m) throw Error('Missing measurement');
	const { status, measured: e } = m;
	if (status === 'partial') throw Error('Quick Check requires full coverage');
	if (status !== 'completed') return { stage: name, status };
	if (name === 'GPU' && e?.kind === 'compute') {
		const { elapsedMs, verifiedBatches, submittedBatches, verifiedValues } = e;
		return {
			stage: name,
			status,
			backend: 'webgpu',
			evidence: { elapsedMs, verifiedBatches, submittedBatches, verifiedValues, errors: 0 }
		};
	}
	if (name === 'GPU' && e?.kind === 'graphics') {
		return {
			stage: name,
			status,
			backend: 'webgl2',
			fallback: 'webgpu-unavailable',
			evidence: {
				verifiedSpanMs: e.elapsedMs,
				matchedFrames: e.matchedFrames,
				longestGapMs: e.longestGapMs,
				errors: 0
			}
		};
	}
	if (e?.kind !== 'buffer' || name === 'GPU') throw Error('Wrong measurement');
	const { allocatedBytes, uniqueBytes, comparedBytes, completedPasses, elapsedMs, writtenBytes } =
		e;
	const checked = { allocatedBytes, uniqueBytes, comparedBytes, completedPasses, errors: 0 };
	return name === 'VRAM'
		? { stage: name, status, evidence: checked }
		: {
				stage: name,
				status,
				evidence: { ...checked, elapsedMs, commonMs: e.commonMs ?? 0, writtenBytes }
			};
}

export function summarize(records: Records) {
	let state = beginQuickCheck();
	while (state.status === 'running') state = recordStage(state, stage(state.next, records));
	return state;
}

export type Endpoints = Record<'CPU' | 'GPU' | 'RAM', number | null>;
export type Window = Endpoints & { startMs: number | null; first?: Endpoints };
function same(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (Array.isArray(a) && Array.isArray(b))
		return a.length === b.length && a.every((v, i) => same(v, b[i]));
	return (
		isRecord(a) &&
		isRecord(b) &&
		hasFields(a, ...Object.keys(b)) &&
		Object.entries(b).every(([k, v]) => same(a[k], v))
	);
}

export function overlap(window: Window) {
	return window.startMs === null
		? 0
		: Math.max(0, Math.min(window.CPU ?? 0, window.GPU ?? 0, window.RAM ?? 0) - window.startMs);
}
function validEndpoints(records: Records, window: Window, durationMs: number) {
	const { CPU } = records;
	const memory = records.RAM?.measured;
	// Endpoints share the suite's clock. Per-workload elapsed times include preparation
	// renders or passes before the common window starts.
	for (const key of ['CPU', 'GPU', 'RAM'] as const) {
		const t = window[key];
		const elapsed =
			key === 'RAM' && memory?.kind === 'buffer'
				? (memory.commonMs ?? 0)
				: ((key === 'CPU' ? CPU : records[key]?.measured)?.elapsedMs ?? 0);
		const done = key === 'CPU' ? CPU.reason === 'verified' : records[key]?.reason === 'verified';
		if (t !== null && window.startMs !== null && t - window.startMs > elapsed + 1) return false;
		const first = window.first?.[key];
		if (t !== null && first != null) {
			// RAM projects the shortest worker duration, which may trail the page clock.
			if (key !== 'RAM' && t < first) return false;
			if (t - first > elapsed + 1 || (key === 'GPU' && Math.abs(t - first - elapsed) > 1))
				return false;
		}

		if (!done) continue;
		if (
			t === null ||
			window.startMs === null ||
			window.startMs > timeouts.setupMs ||
			t - window.startMs < durationMs
		)
			return false;

		// Finished work cannot predate the suite. A stop can include work
		// after the last complete pass, so only bound verified endpoints.
		const setup = key === 'RAM' && memory?.kind === 'buffer' ? memory.setupMs : 0;
		if (setup + elapsed > t + 1 || (first != null && setup > first + 1)) return false;
	}
	if (
		(CPU.reason === 'verified' && CPU.passes < 2) ||
		(records.RAM?.reason === 'verified' && memory?.kind === 'buffer' && memory.completedPasses < 2)
	)
		return false;
	return true;
}

export function suiteResult(
	startedAt: string,
	records: Records,
	window: Window | null,
	allocation?: Allocation,
	version: unknown = appVersion,
	batched = true
) {
	const { width, height, tileSize, samplesPerPixel, depth } =
		allocation?.profile === 'continuous' ? cpu.continuous : quick.cpu;
	const base = {
		...versionFields(version),
		schemaVersion: records.CPU.backgrounded === undefined ? 1 : 2,
		...(records.CPU.backgrounded === undefined
			? {}
			: { backgrounded: Object.values(records).some((item) => item.backgrounded) }),
		startedAt,
		records,
		cpuSettings: {
			width,
			height,
			tileSize,
			samplesPerPixel,
			depth,
			preview: false,
			...(allocation && batched
				? {
						maxBatchTiles:
							allocation.profile === 'continuous'
								? cpu.continuous.maxBatchTiles
								: combined.smallBatchTiles
					}
				: {})
		},
		cpuSamplesPerSecond:
			records.CPU.reason === 'verified' && records.CPU.elapsedMs
				? (records.CPU.primarySamples * 1000) / records.CPU.elapsedMs
				: null
	};
	if (!window) {
		const summary = summarize(records);
		return { ...base, kind: 'quick' as const, method: quick.id, status: summary.status, summary };
	}
	const { CPU, GPU, RAM } = records;
	if (!GPU || !RAM || GPU.plan.mode === 'vram') throw Error('Missing combined workload');
	const statuses = [endings[CPU.reason], GPU.status, RAM.status];
	const overlapMs = overlap(window);
	const status = statuses.includes('failed')
		? 'failed'
		: statuses.includes('unavailable')
			? 'unavailable'
			: statuses.includes('interrupted')
				? 'interrupted'
				: statuses.includes('stopped')
					? 'stopped'
					: GPU.plan.durationMs > 0 &&
						  overlapMs >= GPU.plan.durationMs &&
						  validEndpoints(records, window, GPU.plan.durationMs)
						? RAM.status === 'partial'
							? 'partial'
							: 'completed'
						: 'failed';
	return {
		...base,
		kind: 'combined' as const,
		method: allocation
			? batched
				? combined.id
				: combined.unbatchedId
			: 'samples' in GPU.plan
				? combined.graphicsId
				: combined.previousId,
		...(allocation ? { allocation } : {}),
		status,
		window,
		overlapMs
	};
}
export type Suite = ReturnType<typeof suiteResult>;

export function readSuite(raw: unknown): Suite | null {
	if (
		!isRecord(raw) ||
		!validVersion(raw) ||
		(raw.schemaVersion !== 1 && raw.schemaVersion !== 2) ||
		!isRecord(raw.records) ||
		!isRecord(raw.records.CPU) ||
		typeof raw.startedAt !== 'string' ||
		!Number.isFinite(Date.parse(raw.startedAt)) ||
		new Date(raw.startedAt).toISOString() !== raw.startedAt
	)
		return null;
	const data = raw.records;
	if (
		!isRecord(data.CPU) ||
		(raw.schemaVersion === 2 && typeof data.CPU.backgrounded !== 'boolean') ||
		!hasFields(
			data.CPU,
			...(raw.schemaVersion === 2 ? ['backgrounded'] : []),
			'workers',
			'ready',
			'elapsedMs',
			'tiles',
			'primarySamples',
			'matchedProbes',
			'passes',
			'digest',
			'reason'
		)
	)
		return null;
	const CPU = data.CPU as Sample;
	let allocation: Allocation | undefined;
	if (raw.method === combined.id || raw.method === combined.unbatchedId) {
		if (
			raw.kind !== 'combined' ||
			raw.schemaVersion !== 2 ||
			!isRecord(raw.allocation) ||
			!hasFields(raw.allocation, 'profile', 'reportedProcessors', 'cpuWorkers', 'ramWorkers')
		)
			return null;
		allocation = raw.allocation as Allocation;
	}
	const full = allocation?.profile === 'continuous';
	if (
		!validSample(
			CPU,
			raw.kind === 'quick'
				? quick.cpu.maxWorkers
				: renderTotals(full ? cpu.continuous : quick.cpu).tiles,
			full
		)
	)
		return null;
	const records: Records = { CPU };
	for (const key of ['GPU', 'VRAM', 'RAM'] as const) {
		if (!(key in data)) continue;
		const item = readMeasurement(data[key], { sharedClock: raw.kind === 'combined' });
		if (!item || item.schemaVersion !== raw.schemaVersion || item.appVersion !== raw.appVersion)
			return null;
		records[key] = item;
	}
	const gpu = records.GPU?.plan,
		ram = records.RAM?.plan;
	let window: Window | null = null;
	if (raw.kind === 'quick') {
		if (records.GPU?.measured?.kind === 'graphics' && records.GPU.measured.checkpoints) return null;
		if (
			CPU.tiles > renderTotals(quick.cpu).tiles ||
			(gpu && !same(gpu, compute) && !same(gpu, fallback) && !same(gpu, quickScene)) ||
			(ram && !same(ram, quickRam)) ||
			(records.VRAM && !same(records.VRAM.plan, { mode: 'vram' }))
		)
			return null;
		try {
			const expected = summarize(records)
				.checks.filter((c) => c.status !== 'skipped')
				.map((c) => c.stage);
			if (!hasFields(data, ...expected)) return null;
		} catch {
			return null;
		}
	} else {
		if (
			!isRecord(raw.window) ||
			!hasFields(raw.window, 'startMs', 'CPU', 'GPU', 'RAM', ...(allocation ? ['first'] : [])) ||
			records.VRAM ||
			!gpu ||
			(gpu.mode !== 'spheres' && gpu.mode !== 'volume') ||
			ram?.mode !== 'ram' ||
			(ram.bestEffort && raw.method !== combined.id) ||
			(allocation
				? gpu.samples === undefined ||
					!validAllocation(allocation, ram.bytes) ||
					allocation.cpuWorkers !== CPU.workers ||
					allocation.ramWorkers !== ram.workers ||
					(!gpu.durationMs &&
						(CPU.reason === 'verified' ||
							records.RAM?.reason === 'verified' ||
							records.GPU?.status === 'completed'))
				: !gpu.durationMs || ram.workers !== combined.ramWorkers) ||
			ram.policy !== (gpu.durationMs ? 'hold' : 'continuous') ||
			ram.durationMs !== gpu.durationMs
		)
			return null;
		window = raw.window as Window;
		if (allocation) {
			const first = raw.window.first;
			if (!isRecord(first) || !hasFields(first, 'CPU', 'GPU', 'RAM')) return null;
			for (const key of ['CPU', 'GPU', 'RAM'] as const) {
				const v = first[key];
				if (
					(v === null) !== (window[key] === null) ||
					(v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0))
				)
					return null;
			}
			if (
				window.startMs !== null &&
				window.first &&
				window.startMs !==
					Math.max(window.first.CPU ?? 0, window.first.GPU ?? 0, window.first.RAM ?? 0)
			)
				return null;
		}
		for (const v of [window.startMs, window.CPU, window.GPU, window.RAM])
			if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) return null;
		const graphics = records.GPU?.measured;
		const memory = records.RAM?.measured;
		if (
			(window.CPU === null) !== (CPU.passes === 0) ||
			(window.GPU !== null) !== (graphics?.kind === 'graphics' && graphics.matchedFrames > 0) ||
			(window.RAM !== null) !== (memory?.kind === 'buffer' && memory.completedPasses > 0)
		)
			return null;
		const allStarted = window.CPU !== null && window.GPU !== null && window.RAM !== null;
		if ((window.startMs !== null) !== allStarted) return null;
		// Current suites record the GPU lead-in before all three workloads are ready.
		if (graphics?.kind === 'graphics' && window.first?.GPU != null) {
			const deadline =
				window.startMs === null || !gpu.durationMs
					? 0
					: window.startMs - window.first.GPU + gpu.durationMs;
			if (graphics.checkpoints && !validCheckpoints(graphics, deadline)) return null;
			if (
				!validFrameTiming(
					graphics.elapsedMs,
					graphics.matchedFrames,
					graphics.longestGapMs,
					deadline,
					webgl
				)
			)
				return null;
		}
		if (!validEndpoints(records, window, gpu.durationMs)) return null;
	}
	const result = suiteResult(
		raw.startedAt,
		records,
		window,
		allocation,
		raw.appVersion ?? null,
		raw.method === combined.id
	);
	return same(raw, result) ? result : null;
}
