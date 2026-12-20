import { endings, type Reason as CpuReason } from './cpu/result.ts';
import { MiB } from './methods.ts';
import { rate, type Measurement } from './measurement.ts';
import {
	titles,
	versions,
	previousVersions,
	spheresV3,
	spheresV4,
	previousGraphics,
	type Evidence,
	type Reason
} from './workloads.ts';
import { parts, type Part, type QuickCheckResult } from './quick-check.ts';
import type { Records, Suite } from './suite-result.ts';

export const cpuMessages: Record<CpuReason, string> = {
	verified: 'Completed',
	stop: 'Stopped',
	hidden: 'Interrupted · page left or unavailable',
	timeout: 'Failed · worker timeout',
	worker: 'Failed · worker error',
	verification: 'Failed · render verification',
	timer: 'Failed · unresolved clock',
	unsupported: 'Unavailable · workers required'
};
export const workloadMessages: Record<Reason, string> = {
	verified: 'Completed',
	stopped: 'Stopped by you',
	hidden: 'Interrupted · page left or suspended',
	unavailable: 'Unavailable in this browser',
	allocation: 'Allocation failed',
	protection: 'Stopped for safety during RAM setup',
	timeout: 'Progress timed out',
	mismatch: 'Verification failed',
	incomplete: 'Insufficient verified work',
	lost: 'Graphics device lost',
	execution: 'Workload failed'
};

export const points = (value: number) => value.toFixed(3) + ' points';
export const secondsLabel = (seconds: number) => seconds.toFixed(3) + ' s';

export function workloadTitle(record: Measurement) {
	if (record.method === previousVersions.sustained) return 'Sustained compute (v1)';
	if (record.method === previousVersions.spheres) return 'Orbiting spheres';
	if (record.method === previousVersions.volume) return 'Volumetric ring';
	if (record.method === versions.spheres) return 'Bouncing spheres (v2)';
	if (record.method === spheresV3) return 'Bouncing spheres (v3)';
	if (record.method === spheresV4) return 'Bouncing spheres (v4)';
	if (record.method === previousGraphics.spheres) return 'Bouncing spheres (v5)';
	if (record.method === previousGraphics.volume) return 'Volumetric liquid (v3)';
	if (record.method === versions.volume) return 'Liquid sheet (v2)';
	return titles[record.plan.mode];
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
export const fmt = (value: number) => number.format(value);
export function metric(e: Evidence) {
	const value = rate(e);
	if (value === null) return '';
	return e.kind === 'compute'
		? fmt(value) + ' values/s'
		: e.kind === 'graphics'
			? fmt(value) + ' render FPS'
			: fmt(value / MiB) + ' MiB/s';
}
export const mib = (n: number) => fmt(n / MiB) + ' MiB';

export function ramCoverage(requested: number, sample: Evidence | null, limitBytes?: number) {
	const buffer = sample?.kind === 'buffer' ? sample : null;
	return [
		mib(requested) + ' requested',
		...(limitBytes ? [mib(limitBytes) + ' target'] : []),
		mib(buffer?.allocatedBytes ?? 0) + ' allocated',
		mib(buffer?.uniqueBytes ?? 0) + ' verified'
	].join(' · ');
}

export function quickCoverage({ checks }: QuickCheckResult) {
	const passed = checks.filter((c) => c.status === 'completed').length;
	const eligible = parts.length - checks.filter((c) => c.status === 'skipped').length;
	return passed + ' of ' + eligible + ' eligible checks completed';
}

export function status(part: Part, records: Partial<Records>) {
	if (part === 'CPU') return records.CPU ? endings[records.CPU.reason] : null;
	if (
		part === 'VRAM' &&
		(records.GPU?.status === 'unavailable' ||
			(records.GPU?.status === 'completed' && records.GPU.settings.backend === 'WebGL2'))
	)
		return 'skipped';
	return records[part]?.status ?? null;
}
export function describe(part: Part, records: Partial<Records>) {
	const state = status(part, records);
	if (state === 'skipped') return 'Requires WebGPU · 0 bytes checked';
	if (!state) return 'Not run';
	const item = records[part];
	if (!item) return 'Not run';
	const note =
		state === 'completed' || state === 'partial'
			? ''
			: ('tiles' in item ? cpuMessages[item.reason] : workloadMessages[item.reason]) + ' · ';
	if ('tiles' in item) {
		const speed =
			state === 'completed' && item.elapsedMs && item.passes
				? fmt(item.primarySamples / item.elapsedMs / 1000) + ' M samples/s'
				: '';
		return (
			note +
			[
				item.ready + (item.ready === 1 ? ' worker' : ' workers'),
				fmt(item.tiles) + ' tiles',
				item.elapsedMs ? fmt(item.elapsedMs) + ' ms' : '',
				speed
			]
				.filter(Boolean)
				.join(' · ')
		);
	}
	const e = item.measured;
	if (item.plan.mode === 'ram')
		return (
			note +
			[
				item.plan.bestEffort ? 'Best effort' : '',
				ramCoverage(item.plan.bytes, e, item.plan.limitBytes),
				e?.kind === 'buffer' ? e.readyWorkers + '/' + item.plan.workers + ' workers ready' : '',
				e?.kind === 'buffer' && e.completedPasses
					? e.completedPasses + (e.completedPasses === 1 ? ' pass' : ' passes')
					: '',
				e && item.reason === 'verified' ? metric(e) : ''
			]
				.filter(Boolean)
				.join(' · ')
		);
	const label = note + item.settings.backend;
	if (!e) return label;
	const value = state === 'completed' ? rate(e) : null;
	if (e.kind === 'compute')
		return (
			label +
			' · ' +
			fmt(e.verifiedBatches) +
			' batches · ' +
			fmt(e.verifiedValues) +
			' values · ' +
			fmt(e.elapsedMs) +
			' ms' +
			(value ? ' · ' + fmt(value / 1e6) + ' M values/s' : '')
		);
	if (e.kind === 'graphics')
		return (
			label +
			' · ' +
			workloadTitle(item) +
			' · ' +
			item.method +
			' · ' +
			e.matchedFrames +
			' frames sampled' +
			(value ? ' · ' + fmt(value) + ' render FPS' : '')
		);
	return (
		label +
		' · ' +
		mib(e.uniqueBytes) +
		' unique · ' +
		mib(e.comparedBytes) +
		' compared · ' +
		e.completedPasses +
		' passes' +
		(value ? ' · ' + mib(value) + '/s' : '')
	);
}

export function comparisonValue(part: Part, records: Records) {
	const state = status(part, records);
	if (state !== 'completed') return state ?? 'not run';
	if (part === 'CPU') return records.CPU.elapsedMs ? fmt(records.CPU.elapsedMs) + ' ms' : '—';
	const item = records[part];
	if (!item?.measured) return '—';
	const e = item.measured;
	if (part === 'VRAM' && e.kind === 'buffer') return mib(e.uniqueBytes) + ' checked';
	return e.kind === 'compute' && item.calculated.rate
		? fmt(item.calculated.rate / 1e6) + ' M values/s'
		: metric(e);
}

function change(value: number, unit: string) {
	if (value === 0) return 'No change';
	const magnitude = Math.abs(value);
	return (
		(value > 0 ? '+' : '−') +
		(magnitude < 0.001 ? magnitude.toExponential(1) : fmt(magnitude)) +
		unit
	);
}

export function delta(part: Part, a: Suite, b: Suite) {
	const from = status(part, a.records),
		to = status(part, b.records);
	if (from !== to) return (from ?? 'not run') + ' → ' + (to ?? 'not run');
	if (from !== 'completed' || a.status !== 'completed' || b.status !== 'completed') return '—';
	const backgrounded = a.backgrounded || b.backgrounded;
	const unknown = a.backgrounded === undefined || b.backgrounded === undefined;
	if (part === 'CPU') {
		if (a.records.CPU.workers !== b.records.CPU.workers) return 'Workers changed';
		if (backgrounded) return 'Background run';
		if (unknown) return 'Visibility unknown';
		if (!a.records.CPU.elapsedMs || !b.records.CPU.elapsedMs) return '—';
		return change(b.records.CPU.elapsedMs - a.records.CPU.elapsedMs, ' ms render time');
	}
	const left = a.records[part],
		right = b.records[part];
	if (!left || !right) return '—';
	if (left.settings.backend !== right.settings.backend) return 'Backend changed';
	if (left.method !== right.method) return 'Method changed';
	if (part === 'VRAM' && left.measured?.kind === 'buffer' && right.measured?.kind === 'buffer')
		return change((right.measured.uniqueBytes - left.measured.uniqueBytes) / MiB, ' MiB coverage');
	if (backgrounded) return 'Background run';
	if (unknown) return 'Visibility unknown';
	const x = left.calculated.rate,
		y = right.calculated.rate;
	if (!x || !y) return '—';
	return change(100 * ((y - x) / x), '% throughput');
}
