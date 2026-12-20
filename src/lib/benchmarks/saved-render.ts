import type { SavedResult } from './history.ts';
import { fmt, mib, workloadTitle } from './summary.ts';

export function savedRender(record: SavedResult) {
	if (record.kind !== 'combined' && record.kind !== 'workload') return;
	if (record.status !== 'completed' && record.status !== 'partial' && record.status !== 'stopped')
		return;
	const gpu = record.kind === 'combined' ? record.records.GPU : record;
	if (!gpu || gpu.measured?.kind !== 'graphics' || !gpu.measured.checkpoints) return;
	const plan = gpu.plan;
	if (plan.mode !== 'spheres' && plan.mode !== 'volume') return;
	const allocation = record.kind === 'combined' ? record.allocation : null;
	const ram = record.kind === 'combined' ? record.records.RAM : null;
	const memory = ram?.measured?.kind === 'buffer' ? ram.measured.allocatedBytes : null;
	const ramWorkers = ram?.measured?.kind === 'buffer' ? ram.measured.readyWorkers : 0;
	const name = record.kind === 'combined' ? 'Combined' : 'GPU';
	const workerLabel = (count: number, kind: string) =>
		count + ' ' + kind + (count === 1 ? ' worker' : ' workers');
	const settings = [
		plan.width + ' × ' + plan.height,
		plan.steps + ' steps',
		plan.samples + ' rays/pixel',
		plan.spheres ? fmt(plan.spheres) + ' spheres' : '',
		plan.durationMs ? plan.durationMs / 1000 + ' s target' : 'Until stopped'
	]
		.filter(Boolean)
		.join(' · ');
	return {
		option: name + ' · ' + new Date(record.startedAt).toLocaleTimeString(),
		label: name + ' · ' + workloadTitle(gpu) + ' · ' + new Date(record.startedAt).toLocaleString(),
		settings,
		allocation,
		memory,
		ramMethod: ram?.method,
		resizable: ram?.plan.mode === 'ram' && !!ram.plan.resizable,
		plan,
		method: record.method,
		scene: gpu.method,
		adapter: gpu.reportedAdapter,
		status: record.status,
		backgrounded: record.backgrounded,
		average: record.status === 'stopped' ? null : gpu.calculated.rate,
		history: gpu.measured.checkpoints,
		elapsedMs: gpu.measured.elapsedMs,
		load:
			allocation && memory
				? allocation.profile +
					' · ' +
					workerLabel(allocation.cpuWorkers, 'CPU') +
					' · ' +
					workerLabel(ramWorkers, 'RAM') +
					' · ' +
					mib(memory) +
					(ram?.plan.mode === 'ram' && ram.plan.bestEffort ? ' · Best effort' : ' · Exact')
				: ''
	};
}

export type SavedRender = NonNullable<ReturnType<typeof savedRender>>;

export function compareFps(a: SavedRender, b: SavedRender) {
	if (a.status === 'partial' || b.status === 'partial')
		return 'Average render FPS changes require full RAM coverage.';
	if (!a.average || !b.average) return 'Average render FPS changes require two completed runs.';
	if (a.backgrounded !== false || b.backgrounded !== false)
		return 'Compare averages with both tabs visible throughout each run.';
	if (a.method !== b.method || a.scene !== b.scene)
		return 'These runs use different tests or scene versions.';
	if (a.ramMethod !== b.ramMethod)
		return 'RAM methods differ. Choose runs with the same allocation mode and method version.';
	if (
		a.plan.width !== b.plan.width ||
		a.plan.height !== b.plan.height ||
		a.plan.samples !== b.plan.samples ||
		a.plan.steps !== b.plan.steps ||
		a.plan.spheres !== b.plan.spheres ||
		a.plan.durationMs !== b.plan.durationMs
	)
		return 'Graphics settings or target durations differ.';
	if (
		a.allocation?.profile !== b.allocation?.profile ||
		a.allocation?.cpuWorkers !== b.allocation?.cpuWorkers ||
		a.allocation?.ramWorkers !== b.allocation?.ramWorkers ||
		a.resizable !== b.resizable ||
		a.memory !== b.memory
	)
		return 'Combined worker settings, buffer types or memory budgets differ.';
	const percent = 100 * ((b.average - a.average) / a.average);
	if (percent === 0) return 'Average render FPS is unchanged.';
	return (
		'Average render FPS ' +
		(Math.abs(percent) < 0.01 ? 'less than 0.01' : fmt(Math.abs(percent))) +
		'% ' +
		(percent > 0 ? 'higher' : 'lower') +
		' than baseline.'
	);
}
