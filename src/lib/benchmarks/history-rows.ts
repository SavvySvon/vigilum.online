import { archive } from './archive.ts';
import { histories, inspectStorage, type SavedResult } from './history.ts';
import { historyTransaction, type HistoryGroup } from './history-store.ts';
import type { Suite } from './suite-result.ts';
import {
	fmt,
	mib,
	metric,
	quickCoverage,
	ramCoverage,
	cpuMessages,
	workloadMessages,
	points,
	secondsLabel,
	workloadTitle
} from './summary.ts';
export const categories = ['quick', 'combined', 'cpu', 'gpu', 'ram', 'legacy'] as const;
export type Category = (typeof categories)[number];
export const labels = {
	quick: 'Quick Check',
	combined: 'Combined',
	cpu: 'CPU',
	gpu: 'GPU',
	ram: 'RAM',
	legacy: 'Legacy'
};
export type Row = {
	id: string;
	title: string;
	date: string;
	detail: string;
	summary?: string;
	category: Category;
	record?: SavedResult;
	suite?: Suite;
};
function suiteSummary(record: Suite) {
	if (record.kind === 'quick') return quickCoverage(record.summary);
	const ram = record.records.RAM;
	const overlap = fmt(record.overlapMs / 1000) + ' s overlap';
	if (ram?.plan.mode !== 'ram') return overlap;
	const coverage = ramCoverage(ram.plan.bytes, ram.measured, ram.plan.limitBytes);
	if (ram.reason === 'allocation') return 'RAM allocation failed · ' + coverage;
	return ram.plan.bestEffort ? 'Best effort · ' + coverage + ' · ' + overlap : overlap;
}
export async function historyRows() {
	const snapshot = await historyTransaction('readonly', (groups) => groups).catch(() => null);
	const groups = snapshot ?? new Map<string, HistoryGroup>();
	const list: Row[] = [];
	const { count, damage, blocked } = inspectStorage(groups);
	for (const category of categories) {
		if (category === 'legacy') {
			const old = archive();

			for (const [index, item] of (old ?? []).entries())
				list.push({
					id: 'legacy:' + index,
					title: item.title,
					date: item.date,
					category,
					detail:
						'Legacy · ' +
						item.detail +
						(item.score === null ? '' : ' · ' + fmt(item.score) + ' historical points')
				});
			continue;
		}
		const records = histories[category].loadHistory(groups);

		for (const { record, id } of records) {
			if (record.kind === 'cpu')
				list.push({
					category,
					id,
					record,
					date: record.observation.startedAt,
					title: 'CPU · ' + record.observation.mode,
					summary: [
						record.observation.elapsedMs ? secondsLabel(record.observation.elapsedMs / 1000) : '',
						record.calculated.index === null ? 'No score' : points(record.calculated.index)
					]
						.filter(Boolean)
						.join(' · '),
					detail: [
						record.status === 'failed' ? cpuMessages[record.observation.reason] : '',
						record.settings.id,
						record.observation.readyWorkers +
							(record.observation.readyWorkers === 1 ? ' worker' : ' workers'),
						record.observation.preview ? 'Preview on' : 'Preview off',
						record.observation.backgrounded ? 'Background run' : ''
					]
						.filter(Boolean)
						.join(' · ')
				});
			else if (record.kind === 'workload')
				list.push({
					category,
					id,
					record,
					date: record.startedAt,
					title: workloadTitle(record) + (record.backgrounded ? ' · Background run' : ''),
					summary: [
						record.measured?.elapsedMs ? fmt(record.measured.elapsedMs) + ' ms' : '',
						record.measured && record.reason === 'verified' ? metric(record.measured) : '',
						record.plan.mode === 'ram'
							? ramCoverage(record.plan.bytes, record.measured, record.plan.limitBytes)
							: record.measured?.kind === 'buffer'
								? mib(record.measured.allocatedBytes) +
									' allocated · ' +
									mib(record.measured.uniqueBytes) +
									' checked · ' +
									record.measured.completedPasses +
									' full passes'
								: ''
					]
						.filter(Boolean)
						.join(' · '),
					detail: [
						record.status === 'failed' ? workloadMessages[record.reason] : '',
						(record.plan.mode === 'ram' || record.plan.mode === 'vram') && record.plan.bestEffort
							? 'Best effort'
							: '',
						record.settings.backend,
						record.method,
						record.plan.mode === 'spheres' || record.plan.mode === 'volume'
							? record.plan.width +
								' × ' +
								record.plan.height +
								' · ' +
								record.plan.steps +
								' steps' +
								(record.plan.samples ? ' · ' + record.plan.samples + ' rays/pixel' : '') +
								(record.plan.spheres ? ' · ' + record.plan.spheres + ' spheres' : '')
							: '',
						record.plan.mode === 'ram'
							? record.plan.workers +
								(record.plan.workers === 1 ? ' planned worker' : ' planned workers')
							: '',
						record.plan.mode === 'vram' && record.plan.bytes
							? mib(record.plan.bytes) + ' requested'
							: ''
					]
						.filter(Boolean)
						.join(' · ')
				});
			else
				list.push({
					category,
					id,
					record,
					suite: record,
					date: record.startedAt,
					title: labels[category] + (record.backgrounded ? ' · Background run' : ''),
					summary: suiteSummary(record),
					detail: [
						record.records.GPU?.settings.backend ?? 'No GPU result',
						record.method,
						record.kind === 'combined'
							? record.allocation?.profile
							: record.records.VRAM?.measured?.kind === 'buffer'
								? mib(record.records.VRAM.measured.uniqueBytes) + ' VRAM checked'
								: record.summary.checks.some((c) => c.status === 'skipped')
									? 'VRAM skipped'
									: ''
					]
						.filter(Boolean)
						.join(' · ')
				});
		}
	}
	return {
		rows: list.sort((x, y) => Date.parse(y.date) - Date.parse(x.date)),
		unavailable: !snapshot || blocked,
		damage,
		count: snapshot ? count : null
	};
}
