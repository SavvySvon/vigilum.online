import { validCheckpoints } from './gpu/frame-rate.ts';
import { appVersion, validVersion, versionFields } from './version.ts';
import {
	webgl,
	oldWebgl,
	scenePixels,
	fixedCompute,
	fixedComputeV1,
	fixedComputeV2,
	type FixedMethod,
	computeRounds,
	quick,
	timeouts,
	ramChunkBytes,
	videoMemory
} from './methods.ts';
import { hasFields, isRecord, validCompute, validFrameTiming, validTimedSpan } from './evidence.ts';
import { blockBytes } from './ram/pattern.ts';
import {
	gpuBuffer,
	growthWindow,
	maxBatchValues,
	validPlan,
	versions,
	graphicsVersions,
	previousGraphics,
	spheresV3,
	spheresV4,
	previousVersions,
	outcomes,
	type Batches,
	type Plan,
	type Evidence,
	type Reason
} from './workloads.ts';

const bestEffortId = 'ram-best-effort/1';
function settings(
	plan: Plan,
	fixed: FixedMethod,
	legacy: boolean,
	oldSustained: boolean,
	groupedReadback: boolean
) {
	switch (plan.mode) {
		case 'ram':
			return {
				backend: 'Worker',
				...(plan.resizable
					? { bufferType: 'Resizable ArrayBuffer', maxByteLength: ramChunkBytes }
					: {}),
				...(plan.bestEffort ? { allocationMode: 'best-effort', chunkOrder: 'round-robin' } : {}),
				clock:
					plan.policy === 'budget'
						? 'setup through latest acknowledged block'
						: 'all workers ready through latest acknowledged block',
				...(legacy ? {} : { workerClock: 'sum of pass execution intervals' }),
				chunkBytes: ramChunkBytes,
				blockBytes
			};
		case 'vram':
			return {
				backend: 'WebGPU',
				clock: 'first pattern through last compared chunk',
				...gpuBuffer,
				...(groupedReadback ? { transferBytes: videoMemory.transferBytes } : {}),
				...(plan.bytes === undefined
					? {}
					: {
							bufferBytes: plan.bytes,
							segmentBytes: plan.bestEffort ? videoMemory.stepBytes : videoMemory.segmentBytes,
							...(plan.bestEffort ? { allocationMode: 'best-effort' } : {}),
							powerPreference: 'high-performance'
						})
			};
		case 'spheres':
		case 'volume':
			if (plan.samples !== undefined)
				return {
					backend: 'WebGL2',
					clock: 'first through last matched frame',
					scheduler: 'single in-flight frame, offscreen bands with GPU fences',
					scenePixelsPerSample: scenePixels,
					rgbTolerance: webgl.rgbTolerance,
					markerTolerance: 0,
					maxFrameGapMs: webgl.maxFrameGapMs,
					sampleIntervalMs: webgl.sampleIntervalMs
				};
			return {
				backend: 'WebGL2',
				clock: 'first through last matched frame',
				...(legacy ? {} : { scheduler: 'visible animation frames, hidden readback-paced draws' }),
				scenePixelsPerSample: oldWebgl.probeOffsets.length,
				rgbTolerance: oldWebgl.rgbTolerance,
				markerTolerance: 0,
				maxFrameGapMs: oldWebgl.maxFrameGapMs
			};
		default:
			return {
				backend: 'WebGPU',
				clock: 'first submission through last compared batch',
				rounds:
					plan.mode === 'fixed' ? fixed.rounds : oldSustained ? 256 : computeRounds[plan.mode],
				workgroupSize: fixed.workgroupSize,
				initialValues: plan.mode === 'fixed' ? fixed.valuesPerBatch : quick.gpu.valuesPerBatch,
				targetBatches: plan.mode === 'fixed' ? fixed.batches : null,
				queueDepth: plan.mode === 'timed' ? 1 : fixed.queueDepth
			};
	}
}

function fields(plan: Plan) {
	switch (plan.mode) {
		case 'vram':
			return plan.bytes === undefined
				? ['mode']
				: ['mode', 'bytes', ...(plan.bestEffort ? ['bestEffort'] : [])];
		case 'ram':
			return [
				'mode',
				'durationMs',
				'bytes',
				'workers',
				'policy',
				...(plan.limitBytes ? ['limitBytes'] : []),
				...(plan.resizable ? ['resizable'] : []),
				...(plan.bestEffort ? ['bestEffort'] : [])
			];
		case 'volume':
		case 'spheres':
			return [
				'mode',
				'durationMs',
				'width',
				'height',
				'steps',
				'spheres',
				...(plan.samples === undefined ? [] : ['samples'])
			];
		default:
			return ['mode', 'durationMs'];
	}
}

// Each legal batch is a power of two in base-sized units. The greedy
// decomposition needs the fewest batches. Splitting adds one at a time.
function possibleBatches(count: number, units: number, peak: number) {
	if (units < count || count < 0) return false;
	for (let size = peak; size >= 1; size /= 2) {
		count -= Math.floor(units / size);
		units %= size;
	}
	return count >= 0;
}

function possibleGrowth(e: Batches) {
	const peak = e.maxBatch / e.minBatch;
	let verified = e.verifiedValues / e.minBatch;
	let count = e.verifiedBatches;
	// Each doubling requires a full verified window at the previous size.
	// The other queue slots may still be pending when a new size is submitted.
	for (let size = 1; size < peak; size *= 2) {
		verified -= growthWindow * size;
		count -= growthWindow;
	}
	const pending = e.submittedBatches - e.verifiedBatches;
	const unchecked = (e.submittedValues - e.verifiedValues) / e.minBatch;
	// Evidence is reported after a comparison. The first growth leaves
	// depth - 1 additional base-sized submissions and at least one peak.
	if (
		count < 1 ||
		!possibleBatches(count, verified, peak) ||
		!possibleBatches(pending, unchecked, peak)
	)
		return false;
	return possibleBatches(
		count + pending - e.queueDepth,
		verified + unchecked - (e.queueDepth - 1) - peak,
		peak
	);
}

function consistent(
	plan: Plan,
	e: Evidence,
	done: boolean,
	sharedClock: boolean,
	fixed: FixedMethod
) {
	if (!Number.isFinite(e.elapsedMs) || e.elapsedMs < 0 || (done && !e.elapsedMs)) return false;
	for (const [k, v] of Object.entries(e)) {
		if (k === 'kind' || (e.kind === 'graphics' && k === 'checkpoints')) continue;
		if (
			typeof v !== 'number' ||
			!Number.isFinite(v) ||
			v < 0 ||
			(!k.endsWith('Ms') && !Number.isSafeInteger(v))
		)
			return false;
	}
	if (e.kind === 'compute') {
		if (plan.mode !== 'fixed' && plan.mode !== 'timed' && plan.mode !== 'sustained') return false;
		const base = plan.mode === 'fixed' ? fixed.valuesPerBatch : quick.gpu.valuesPerBatch;
		const depth = plan.mode === 'timed' ? 1 : fixed.queueDepth;
		const outstanding = e.submittedBatches - e.verifiedBatches,
			unchecked = e.submittedValues - e.verifiedValues;
		if (
			!hasFields(
				e,
				'kind',
				'elapsedMs',
				'submittedBatches',
				'verifiedBatches',
				'submittedValues',
				'verifiedValues',
				'queueDepth',
				'peakPending',
				'minBatch',
				'maxBatch'
			) ||
			e.minBatch !== base ||
			e.maxBatch < base ||
			e.maxBatch > maxBatchValues ||
			!Number.isInteger(Math.log2(e.maxBatch)) ||
			(plan.mode !== 'sustained' && e.maxBatch !== base) ||
			e.queueDepth !== depth ||
			e.peakPending !== depth ||
			e.submittedBatches < depth ||
			!e.verifiedBatches ||
			(plan.mode === 'timed' && !validTimedSpan(e.elapsedMs, e.verifiedBatches, plan.durationMs)) ||
			(plan.mode === 'sustained' && e.elapsedMs > e.verifiedBatches * timeouts.progressMs) ||
			outstanding < 0 ||
			outstanding >= depth ||
			e.verifiedValues % base ||
			e.submittedValues % base ||
			e.verifiedValues < base * e.verifiedBatches ||
			e.verifiedValues > e.maxBatch * e.verifiedBatches ||
			(e.maxBatch > base && !possibleGrowth(e)) ||
			unchecked < base * outstanding ||
			unchecked > e.maxBatch * outstanding ||
			e.submittedValues < e.maxBatch + (e.submittedBatches - 1) * base ||
			(plan.mode === 'fixed' && e.submittedBatches > fixed.batches)
		)
			return false;
		if (!done) return true;
		if (plan.mode === 'fixed')
			return validCompute(fixed, {
				elapsedMs: e.elapsedMs,
				submittedBatches: e.submittedBatches,
				verifiedBatches: e.verifiedBatches,
				verifiedValues: e.verifiedValues,
				errors: 0
			});
		return !outstanding && plan.durationMs > 0 && e.elapsedMs >= plan.durationMs;
	}
	if (e.kind === 'graphics') {
		if (plan.mode !== 'volume' && plan.mode !== 'spheres') return false;
		const current = plan.samples !== undefined;
		const limits = current ? webgl : oldWebgl;
		if (
			'checkpoints' in e &&
			(!current || !validCheckpoints(e, sharedClock ? null : plan.durationMs))
		)
			return false;
		if (
			current &&
			(e.submittedFrames === undefined ||
				e.lastMatchedFrame === undefined ||
				e.submittedFrames < e.frames ||
				e.submittedFrames > e.frames + 1 ||
				e.lastMatchedFrame < e.matchedFrames ||
				e.lastMatchedFrame > e.frames ||
				(done && (e.lastMatchedFrame !== e.frames || e.frames !== e.submittedFrames)))
		)
			return false;
		return (
			hasFields(
				e,
				'kind',
				'frames',
				'matchedFrames',
				'matchedPixels',
				'elapsedMs',
				'longestGapMs',
				...(current ? ['submittedFrames', 'lastMatchedFrame'] : []),
				...('checkpoints' in e ? ['checkpoints'] : [])
			) &&
			e.frames >= e.matchedFrames &&
			validFrameTiming(
				e.elapsedMs,
				e.matchedFrames,
				e.longestGapMs,
				plan.durationMs,
				limits,
				sharedClock
			) &&
			e.matchedPixels ===
				(current ? scenePixels : oldWebgl.probeOffsets.length) * e.matchedFrames &&
			(e.matchedFrames !== 1 || (current ? e.lastMatchedFrame : e.frames) === 1) &&
			(!done || (plan.durationMs > 0 && e.elapsedMs >= plan.durationMs))
		);
	}
	if (
		e.kind !== 'buffer' ||
		!hasFields(
			e,
			'kind',
			'allocatedBytes',
			'writtenBytes',
			'uniqueBytes',
			'comparedBytes',
			'completedPasses',
			'setupMs',
			'elapsedMs',
			'readyWorkers',
			...(plan.mode === 'ram' ? ['commonMs'] : [])
		)
	)
		return false;
	if (
		!e.allocatedBytes ||
		e.uniqueBytes !== Math.min(e.comparedBytes, e.allocatedBytes) ||
		e.completedPasses !== Math.floor(e.comparedBytes / e.allocatedBytes)
	)
		return false;
	if (plan.mode === 'vram') {
		const { chunkBytes, passes } = gpuBuffer;
		const requested = plan.bytes ?? gpuBuffer.bufferBytes;
		const bufferBytes = e.allocatedBytes;
		const setupOnly = !done && plan.bytes !== undefined && !e.comparedBytes && !e.elapsedMs;
		return (
			!e.readyWorkers &&
			!e.setupMs &&
			bufferBytes <= requested &&
			bufferBytes % videoMemory.stepBytes === 0 &&
			(bufferBytes === requested ||
				plan.bestEffort === true ||
				(setupOnly && bufferBytes % videoMemory.segmentBytes === 0)) &&
			(setupOnly || e.comparedBytes > 0) &&
			e.comparedBytes % chunkBytes === 0 &&
			e.writtenBytes === Math.ceil(e.comparedBytes / bufferBytes) * bufferBytes &&
			e.writtenBytes <= bufferBytes * passes &&
			(!done || e.completedPasses === passes)
		);
	}
	if (plan.mode !== 'ram') return false;
	const fullBudget = e.allocatedBytes === plan.bytes;
	if (plan.bestEffort) {
		// No workers are counted until growth ends. A short last round can leave workers unused.
		const preparing = !fullBudget && !e.comparedBytes && !e.readyWorkers;
		if (!preparing && e.readyWorkers !== Math.min(plan.workers, e.allocatedBytes / ramChunkBytes))
			return false;
	} else if ((e.readyWorkers === plan.workers) !== fullBudget || (e.comparedBytes && !fullBudget))
		return false;
	if (
		e.setupMs > timeouts.setupMs ||
		e.commonMs === undefined ||
		e.commonMs > e.elapsedMs ||
		(plan.policy === 'budget' && e.comparedBytes > 0 && e.commonMs < e.setupMs) ||
		e.allocatedBytes % ramChunkBytes ||
		e.allocatedBytes > (plan.limitBytes ?? plan.bytes) ||
		e.readyWorkers > plan.workers ||
		e.readyWorkers > e.allocatedBytes / ramChunkBytes ||
		e.writtenBytes !== e.allocatedBytes + e.comparedBytes ||
		e.comparedBytes % blockBytes ||
		(!e.comparedBytes && e.elapsedMs !== 0) ||
		(plan.policy === 'once' && e.comparedBytes > e.allocatedBytes)
	)
		return false;
	return (
		!done ||
		(plan.policy !== 'continuous' &&
			e.completedPasses > 0 &&
			e.commonMs > 0 &&
			e.comparedBytes === e.allocatedBytes * e.completedPasses &&
			(plan.policy !== 'budget' || e.setupMs < plan.durationMs) &&
			e.commonMs >= plan.durationMs)
	);
}

export function complete(
	plan: Plan,
	e: Evidence | null,
	sharedClock = false,
	fixed: FixedMethod = fixedCompute
) {
	return (
		validPlan(plan) &&
		!!e &&
		consistent(plan, e, true, sharedClock, fixed) &&
		Number.isFinite(rate(e))
	);
}

export function rate(e: Evidence) {
	if (!e.elapsedMs) return null;
	const n =
		e.kind === 'compute'
			? e.verifiedValues
			: e.kind === 'graphics'
				? (e.lastMatchedFrame ?? e.frames) - 1
				: e.comparedBytes;
	return (n * 1000) / e.elapsedMs;
}

// Resolve both new and saved records from the plan. A method identifier alone
// must never override a different scene, buffer layout or schema.
function methodFor(
	plan: Plan,
	fixed: FixedMethod,
	prior: boolean,
	grouped: boolean,
	scene: unknown
) {
	if (plan.mode === 'ram' && plan.bestEffort) return bestEffortId;
	if (plan.mode === 'fixed') return fixed.id;
	if (plan.mode === 'vram') {
		if (plan.bestEffort) return videoMemory.bestEffortId;
		if (grouped) return videoMemory.id;
		return plan.bytes === undefined ? previousVersions.vram : videoMemory.previousId;
	}
	if ((plan.mode === 'volume' || plan.mode === 'spheres') && plan.samples !== undefined) {
		if (plan.mode === 'spheres' && (scene === spheresV3 || scene === spheresV4)) return scene;
		if (scene === previousGraphics[plan.mode]) return previousGraphics[plan.mode];
		return graphicsVersions[plan.mode];
	}
	return (prior ? previousVersions : versions)[plan.mode];
}

export function measurement(
	plan: Plan,
	startedAt: string,
	adapter: string | null,
	evidence: Evidence | null,
	reason: Reason,
	backgrounded: boolean | null = false,
	{
		fixed = fixedCompute,
		sharedClock = false,
		oldSustained = backgrounded === null,
		version = appVersion,
		groupedReadback = backgrounded !== null,
		savedScene
	}: {
		version?: string | null;
		groupedReadback?: boolean;
		fixed?: FixedMethod;
		sharedClock?: boolean;
		oldSustained?: boolean;
		savedScene?: string;
	} = {}
) {
	if (reason === 'verified' && !complete(plan, evidence, sharedClock, fixed)) reason = 'incomplete';
	const method = methodFor(
		plan,
		fixed,
		backgrounded === null || oldSustained,
		groupedReadback,
		savedScene
	);
	const calculated = evidence && reason === 'verified' ? rate(evidence) : null;
	return Object.freeze({
		...versionFields(version),
		schemaVersion: backgrounded === null ? 1 : 2,
		...(backgrounded === null ? {} : { backgrounded }),
		kind: 'workload',
		method,
		formula: 'verified-rate/1',
		startedAt,
		plan: Object.freeze({ ...plan }),
		settings: Object.freeze({
			...settings(plan, fixed, backgrounded === null, oldSustained, groupedReadback),
			...(method === graphicsVersions.spheres || method === graphicsVersions.volume
				? {
						fencePolling: 'adaptive per-band delay',
						rateBasis: 'finished render intervals between matched frames'
					}
				: {}),
			...(plan.mode === 'spheres' && plan.samples !== undefined && method !== spheresV3
				? {
						secondaryRays: 'one reflection and one soft shadow per hit',
						...(method === graphicsVersions.spheres || method === previousGraphics.spheres
							? { motion: 'wall-to-wall' }
							: {})
					}
				: {})
		}),
		reportedAdapter: adapter,
		measured: evidence ? Object.freeze({ ...evidence }) : null,
		reason,
		status:
			reason === 'verified' &&
			(plan.mode === 'ram' || plan.mode === 'vram') &&
			plan.bytes !== undefined &&
			evidence?.kind === 'buffer' &&
			evidence.allocatedBytes < plan.bytes
				? ('partial' as const)
				: outcomes[reason],
		calculated: Object.freeze({
			rate: calculated,
			unit:
				plan.mode === 'spheres' || plan.mode === 'volume'
					? 'frames/s'
					: plan.mode === 'ram' || plan.mode === 'vram'
						? 'bytes/s'
						: 'values/s'
		})
	});
}
export type Measurement = ReturnType<typeof measurement>;

export function supported(raw: Record<string, unknown>) {
	return (
		(raw.schemaVersion === 1 || raw.schemaVersion === 2) &&
		raw.kind === 'workload' &&
		raw.formula === 'verified-rate/1' &&
		(raw.method === fixedComputeV1.id ||
			raw.method === fixedComputeV2.id ||
			(raw.schemaVersion === 2 &&
				(raw.method === bestEffortId ||
					raw.method === previousVersions.sustained ||
					raw.method === videoMemory.bestEffortId ||
					raw.method === videoMemory.id ||
					raw.method === videoMemory.previousId ||
					raw.method === spheresV3 ||
					raw.method === spheresV4 ||
					Object.values(previousGraphics).some((id) => id === raw.method) ||
					Object.values(graphicsVersions).some((id) => id === raw.method))) ||
			Object.values(raw.schemaVersion === 1 ? previousVersions : versions).some(
				(id) => id === raw.method
			))
	);
}

export function readMeasurement(raw: unknown, { sharedClock = false } = {}): Measurement | null {
	if (
		!isRecord(raw) ||
		!supported(raw) ||
		!validVersion(raw) ||
		!isRecord(raw.plan) ||
		!isRecord(raw.settings) ||
		!isRecord(raw.calculated) ||
		typeof raw.reason !== 'string' ||
		!Object.hasOwn(outcomes, raw.reason) ||
		typeof raw.startedAt !== 'string' ||
		!Number.isFinite(Date.parse(raw.startedAt)) ||
		new Date(raw.startedAt).toISOString() !== raw.startedAt ||
		(raw.reportedAdapter !== null &&
			(typeof raw.reportedAdapter !== 'string' ||
				!raw.reportedAdapter.trim() ||
				raw.plan.mode === 'ram'))
	)
		return null;
	const backgrounded = raw.schemaVersion === 1 ? null : raw.backgrounded;
	if (raw.schemaVersion === 2 && typeof backgrounded !== 'boolean') return null;
	const oldSustained = raw.method === previousVersions.sustained;
	const plan = raw.plan as Plan;
	const fixed =
		raw.method === fixedComputeV1.id
			? fixedComputeV1
			: raw.method === fixedComputeV2.id
				? fixedComputeV2
				: fixedCompute;
	if (
		(raw.schemaVersion === 1 &&
			('resizable' in plan ||
				'bestEffort' in plan ||
				'samples' in plan ||
				(plan.mode === 'vram' && plan.bytes !== undefined))) ||
		!validPlan(plan) ||
		!hasFields(raw.plan, ...fields(plan))
	)
		return null;
	const evidence = raw.measured as Evidence | null;
	if (
		raw.reason === 'protection' &&
		(plan.mode !== 'ram' ||
			(evidence !== null && (evidence?.kind !== 'buffer' || evidence.comparedBytes !== 0)))
	)
		return null;
	if (
		evidence === null
			? raw.reason === 'verified'
			: !isRecord(raw.measured) ||
				!consistent(plan, evidence, raw.reason === 'verified', sharedClock, fixed) ||
				raw.reason === 'unavailable'
	)
		return null;
	const result = measurement(
		plan,
		raw.startedAt,
		raw.reportedAdapter,
		evidence,
		raw.reason as Reason,
		typeof backgrounded === 'boolean' ? backgrounded : null,
		{
			fixed,
			sharedClock,
			savedScene: typeof raw.method === 'string' ? raw.method : undefined,
			oldSustained,
			version: typeof raw.appVersion === 'string' ? raw.appVersion : null,
			groupedReadback: raw.method === videoMemory.id || raw.method === videoMemory.bestEffortId
		}
	);
	const expected = result.calculated.rate;
	if (
		!hasFields(raw, ...Object.keys(result)) ||
		raw.method !== result.method ||
		raw.status !== result.status ||
		!hasFields(raw.settings, ...Object.keys(result.settings)) ||
		!hasFields(raw.calculated, 'rate', 'unit') ||
		raw.calculated.unit !== result.calculated.unit ||
		raw.calculated.rate !== expected ||
		(expected !== null && !Number.isFinite(expected))
	)
		return null;
	const metadata = raw.settings;
	return Object.entries(result.settings).every(([k, v]) => metadata[k] === v) ? result : null;
}
