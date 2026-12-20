import { appVersion, validVersion, versionFields } from '../version.ts';
import { cpu, cpuV4, cpuMethods, type CpuMethods, renderTotals } from '../methods.ts';
import { cpuIndex, hasFields, isRecord } from '../evidence.ts';
import { cpuChecks, validRenderProgress, type Mode } from './verification.ts';

export const endings = {
	verified: 'completed',
	stop: 'stopped',
	hidden: 'interrupted',
	timeout: 'failed',
	worker: 'failed',
	verification: 'failed',
	timer: 'failed',
	unsupported: 'unavailable'
} as const;
export type Reason = keyof typeof endings;

export type Observation = Readonly<{
	mode: Mode;
	startedAt: string;
	preview: boolean;
	backgrounded: boolean;
	reportedProcessors: number | null;
	requestedWorkers: number;
	readyWorkers: number;
	elapsedMs: number | null;
	tiles: number;
	tilesByWorker: readonly number[];
	primarySamples: number;
	matchedProbes: number;
	frames: number;
	lastFrameDigest: string | null;
	reason: Reason;
}>;

export function makeResult(run: Observation) {
	if (run.reason === 'verified' && !validObservation(run, cpu))
		throw new Error('Invalid CPU evidence');
	return resultFor(run, cpu, appVersion);
}

type StoredObservation = Omit<Observation, 'backgrounded' | 'tilesByWorker'> & {
	backgrounded?: boolean;
	tilesByWorker?: readonly number[];
};

function resultFor(run: StoredObservation, methods: CpuMethods, version: unknown) {
	const status = endings[run.reason];
	const index =
		status === 'completed' && run.elapsedMs !== null
			? cpuIndex(
					run.mode,
					{
						workers: run.readyWorkers,
						elapsedMs: run.elapsedMs,
						uniqueTiles: run.tiles,
						primarySamples: run.primarySamples,
						matchedProbes: run.matchedProbes,
						errors: 0
					},
					methods
				)
			: null;
	if (
		status === 'completed' &&
		(index === null ||
			run.frames !== 1 ||
			run.readyWorkers !== run.requestedWorkers ||
			!run.lastFrameDigest ||
			!run.preview)
	)
		throw new Error('Invalid CPU completion');
	const settings = Object.freeze({ ...methods[run.mode] });
	return Object.freeze({
		...versionFields(version),
		kind: 'cpu',
		schemaVersion: schemaFor(methods),
		settings,
		indexVersion: 'render-seconds/1',
		timing: 'dispatch-to-verified-reply',
		verification: cpuChecks.id,
		digestMethod: 'fnv1a-tiles/1',
		status,
		observation: Object.freeze({
			...run,
			...(run.tilesByWorker ? { tilesByWorker: Object.freeze([...run.tilesByWorker]) } : {})
		}),
		calculated: Object.freeze({
			index,
			primarySamplesPerSecond:
				run.elapsedMs && run.primarySamples > 0 ? (run.primarySamples * 1000) / run.elapsedMs : null
		})
	} as const);
}
export type CpuResult = ReturnType<typeof makeResult>;

function counter(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function schemaFor(methods: CpuMethods) {
	return methods === cpu ? 3 : methods === cpuV4 ? 2 : 1;
}
function validObservation(o: unknown, methods: CpuMethods): o is StoredObservation {
	if (
		!isRecord(o) ||
		!hasFields(
			o,
			'mode',
			'startedAt',
			'preview',
			...(schemaFor(methods) >= 2 ? ['backgrounded'] : []),
			...(methods === cpu ? ['tilesByWorker'] : []),
			'reportedProcessors',
			'requestedWorkers',
			'readyWorkers',
			'elapsedMs',
			'tiles',
			'primarySamples',
			'matchedProbes',
			'frames',
			'lastFrameDigest',
			'reason'
		) ||
		(o.mode !== 'standard' && o.mode !== 'extreme' && o.mode !== 'continuous') ||
		typeof o.startedAt !== 'string' ||
		!Number.isFinite(Date.parse(o.startedAt)) ||
		new Date(o.startedAt).toISOString() !== o.startedAt ||
		typeof o.preview !== 'boolean' ||
		(schemaFor(methods) >= 2 && typeof o.backgrounded !== 'boolean') ||
		(o.mode !== 'continuous' && !o.preview) ||
		(o.reportedProcessors !== null && (!counter(o.reportedProcessors) || !o.reportedProcessors)) ||
		!counter(o.requestedWorkers) ||
		!o.requestedWorkers ||
		!counter(o.readyWorkers) ||
		o.readyWorkers > o.requestedWorkers ||
		!counter(o.tiles) ||
		!counter(o.primarySamples) ||
		!counter(o.matchedProbes) ||
		!counter(o.frames) ||
		typeof o.reason !== 'string' ||
		!Object.hasOwn(endings, o.reason)
	)
		return false;
	if (
		o.elapsedMs !== null &&
		(typeof o.elapsedMs !== 'number' ||
			!Number.isFinite(o.elapsedMs) ||
			o.elapsedMs <= 0 ||
			!Number.isFinite((o.primarySamples * 1000) / o.elapsedMs) ||
			o.readyWorkers !== o.requestedWorkers)
	)
		return false;
	if (o.reason === 'unsupported' && (o.readyWorkers || o.elapsedMs !== null)) return false;
	if (o.tiles && o.elapsedMs === null) return false;
	const method = methods[o.mode];
	const totals = renderTotals(method);
	if (
		o.requestedWorkers > Math.min(o.reportedProcessors ?? 1, totals.tiles) ||
		(o.frames === 0
			? o.lastFrameDigest !== null
			: typeof o.lastFrameDigest !== 'string' || !/^[0-9a-f]{8}$/.test(o.lastFrameDigest))
	)
		return false;
	if (o.mode !== 'continuous' && o.tiles > totals.tiles) return false;
	if (
		o.reason === 'verified' &&
		(o.mode === 'continuous' || o.frames !== 1 || o.elapsedMs === null)
	)
		return false;
	if (methods === cpu) {
		const counts = o.tilesByWorker;
		if (!Array.isArray(counts) || counts.length !== o.requestedWorkers) return false;
		let sum = 0;
		for (const n of counts) {
			// Every worker owns at least one tile in each finished pass.
			if (!counter(n) || n < o.frames) return false;
			sum += n;
		}
		if (sum !== o.tiles) return false;
	}
	return validRenderProgress(o.mode, method, o.frames, {
		tiles: o.tiles,
		primarySamples: o.primarySamples,
		matchedProbes: o.matchedProbes
	});
}

function sameFields(actual: unknown, expected: Record<string, unknown>) {
	return (
		isRecord(actual) &&
		hasFields(actual, ...Object.keys(expected)) &&
		Object.entries(expected).every(([key, value]) => actual[key] === value)
	);
}

export function readCpuResult(value: unknown): CpuResult | null {
	if (!isRecord(value) || !validVersion(value)) return null;
	try {
		const { settings, calculated, observation } = value;
		if (!isRecord(settings) || !isRecord(observation)) return null;
		const mode = observation.mode;
		if (mode !== 'standard' && mode !== 'extreme' && mode !== 'continuous') return null;
		const methods = cpuMethods.find((version) => version[mode].id === settings.id);
		if (!methods || !validObservation(observation, methods)) return null;
		const reconstructed = resultFor(observation, methods, value.appVersion);
		const canonical = { ...reconstructed, settings, calculated, observation };
		if (
			!sameFields(value, canonical) ||
			!sameFields(settings, reconstructed.settings) ||
			!sameFields(calculated, reconstructed.calculated)
		)
			return null;
		return reconstructed;
	} catch {
		return null;
	}
}
