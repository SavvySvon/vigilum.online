import { probes } from './cpu/verification.ts';
import {
	type FixedMethod,
	cpu,
	webgl,
	type CpuMethods,
	fixedCompute,
	quick,
	timeouts,
	renderTotals
} from './methods.ts';

export type RenderEvidence = Readonly<{
	elapsedMs: number;
	workers: number;
	uniqueTiles: number;
	primarySamples: number;
	matchedProbes: number;
	errors: number;
}>;

export type ComputeEvidence = Readonly<{
	elapsedMs: number;
	submittedBatches: number;
	verifiedBatches: number;
	verifiedValues: number;
	errors: number;
}>;

export type FrameEvidence = Readonly<{
	verifiedSpanMs: number;
	matchedFrames: number;
	longestGapMs: number;
	errors: number;
}>;

export type BufferEvidence = Readonly<{
	allocatedBytes: number;
	uniqueBytes: number;
	comparedBytes: number;
	completedPasses: number;
	errors: number;
}>;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasFields(value: Record<string, unknown>, ...fields: string[]): boolean {
	return (
		Object.keys(value).length === fields.length &&
		fields.every((field) => Object.hasOwn(value, field))
	);
}

function positive(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function count(value: unknown): value is number {
	return positive(value) && Number.isSafeInteger(value);
}

export function validRender(
	mode: 'standard' | 'extreme' | 'small',
	data: unknown,
	methods: CpuMethods = cpu
): data is RenderEvidence {
	const method = mode === 'small' ? quick.cpu : methods[mode];
	const { tiles, primarySamples } = renderTotals(method);
	return (
		isRecord(data) &&
		hasFields(
			data,
			'elapsedMs',
			'workers',
			'uniqueTiles',
			'primarySamples',
			'matchedProbes',
			'errors'
		) &&
		positive(data.elapsedMs) &&
		Number.isFinite(1_000_000 / data.elapsedMs) &&
		Number.isFinite((primarySamples * 1000) / data.elapsedMs) &&
		count(data.workers) &&
		data.workers <= ('maxWorkers' in method ? method.maxWorkers : tiles) &&
		data.uniqueTiles === tiles &&
		data.primarySamples === primarySamples &&
		data.matchedProbes === probes(mode).length &&
		data.errors === 0
	);
}

// Timed compute stops on the first verified batch at or beyond the target.
// The last interval may overrun the target, but cannot start at it.
export function validTimedSpan(elapsedMs: number, batches: number, targetMs: number) {
	return elapsedMs <= batches * timeouts.progressMs && elapsedMs < targetMs + timeouts.progressMs;
}

export function validCompute(
	method: FixedMethod | typeof quick.gpu,
	data: unknown
): data is ComputeEvidence {
	return (
		isRecord(data) &&
		hasFields(
			data,
			'elapsedMs',
			'submittedBatches',
			'verifiedBatches',
			'verifiedValues',
			'errors'
		) &&
		positive(data.elapsedMs) &&
		count(data.verifiedBatches) &&
		data.submittedBatches === data.verifiedBatches &&
		count(data.verifiedValues) &&
		data.verifiedValues === data.verifiedBatches * method.valuesPerBatch &&
		Number.isFinite((data.verifiedValues * 1000) / data.elapsedMs) &&
		data.errors === 0 &&
		('batches' in method
			? data.verifiedBatches === method.batches
			: data.elapsedMs >= method.durationMs &&
				validTimedSpan(data.elapsedMs, data.verifiedBatches, method.durationMs))
	);
}

export function validFrameTiming(
	elapsedMs: number,
	matchedFrames: number,
	longestGapMs: number,
	durationMs: number,
	{ sampleIntervalMs, maxFrameGapMs }: Pick<typeof webgl, 'sampleIntervalMs' | 'maxFrameGapMs'>,
	sharedClock = false
) {
	if (!count(matchedFrames)) return false;
	const gaps = matchedFrames - 1;
	if (!gaps) return elapsedMs === 0 && longestGapMs === 0;

	// Only the terminal readback at a timed deadline can precede the next interval.
	// Account for the observed longest gap once, then bound all remaining gaps.
	const finalMayBeShort = durationMs > 0 && elapsedMs >= durationMs && gaps > 1;
	const otherIntervals = gaps - 1 - Number(finalMayBeShort);
	if (finalMayBeShort && !sharedClock) {
		// An independent run stops on its first check at or beyond the deadline.
		// If the longest gap cannot be last, it must fit before that deadline.
		const beforeLongest = elapsedMs - longestGapMs;
		const earliestPenultimate =
			beforeLongest >= (gaps - 1) * sampleIntervalMs
				? beforeLongest
				: longestGapMs + otherIntervals * sampleIntervalMs;
		if (earliestPenultimate >= durationMs) return false;
	}
	return (
		positive(elapsedMs) &&
		positive(longestGapMs) &&
		longestGapMs >= sampleIntervalMs &&
		longestGapMs <= maxFrameGapMs &&
		elapsedMs >= longestGapMs + otherIntervals * sampleIntervalMs &&
		elapsedMs <= longestGapMs * gaps
	);
}

export function validQuickFrames(data: unknown): data is FrameEvidence {
	if (
		!isRecord(data) ||
		!hasFields(data, 'verifiedSpanMs', 'matchedFrames', 'longestGapMs', 'errors') ||
		!positive(data.verifiedSpanMs) ||
		!count(data.matchedFrames) ||
		data.matchedFrames < 2 ||
		!positive(data.longestGapMs)
	)
		return false;
	return (
		data.errors === 0 &&
		data.verifiedSpanMs >= quick.gpu.durationMs &&
		validFrameTiming(
			data.verifiedSpanMs,
			data.matchedFrames,
			data.longestGapMs,
			quick.gpu.durationMs,
			webgl
		)
	);
}

export type RamEvidence = BufferEvidence &
	Readonly<{ elapsedMs: number; commonMs: number; writtenBytes: number }>;

export function validQuickBuffer(stage: 'VRAM', data: unknown): data is BufferEvidence;
export function validQuickBuffer(stage: 'RAM', data: unknown): data is RamEvidence;
export function validQuickBuffer(stage: 'VRAM' | 'RAM', data: unknown): boolean {
	const target = stage === 'VRAM' ? quick.vram.bufferBytes : quick.ram.bufferBytes;
	const counters = ['allocatedBytes', 'uniqueBytes', 'comparedBytes', 'completedPasses', 'errors'];
	if (stage === 'RAM') counters.push('elapsedMs', 'commonMs', 'writtenBytes');
	if (
		!isRecord(data) ||
		!hasFields(data, ...counters) ||
		data.errors !== 0 ||
		data.allocatedBytes !== target ||
		data.uniqueBytes !== target ||
		!count(data.completedPasses) ||
		!count(data.comparedBytes)
	)
		return false;
	if (stage === 'VRAM') {
		return (
			data.completedPasses === quick.vram.passes &&
			data.comparedBytes === target * quick.vram.passes
		);
	}
	return (
		positive(data.elapsedMs) &&
		positive(data.commonMs) &&
		data.commonMs >= quick.ram.durationMs &&
		data.elapsedMs >= data.commonMs &&
		count(data.writtenBytes) &&
		data.writtenBytes === target + data.comparedBytes &&
		data.comparedBytes === target * data.completedPasses
	);
}

export function cpuIndex(
	mode: keyof typeof cpu,
	evidence: RenderEvidence,
	methods: CpuMethods = cpu
): number | null {
	if (mode !== 'standard' && mode !== 'extreme') return null;
	return validRender(mode, evidence, methods) ? 1_000_000 / evidence.elapsedMs : null;
}

export function fixedThroughput(evidence: ComputeEvidence): number | null {
	return validCompute(fixedCompute, evidence)
		? (evidence.verifiedValues * 1000) / evidence.elapsedMs
		: null;
}
