import { isRecord } from './evidence.ts';
import { classifyLegacyQuickCheck } from './legacy-quick-check.ts';
export const archiveKey = 'vigilum_benchmark_history_v2';
export const archiveGeneration = 'vigilum_history_coordination_v1';
export function archive() {
	try {
		const list: unknown = JSON.parse(localStorage.getItem(archiveKey) ?? '[]');
		if (!Array.isArray(list)) return null;
		const seen = new Set<string>();
		return list.flatMap((item) => {
			if (
				!isRecord(item) ||
				typeof item.timestamp !== 'string' ||
				!Number.isFinite(Date.parse(item.timestamp)) ||
				typeof item.id !== 'string' ||
				!item.id ||
				seen.has(item.id)
			)
				return [];
			const quick = item.type === 'quick-check';
			if (
				quick
					? classifyLegacyQuickCheck(item.data) !== 'summary'
					: !['cpu', 'gpu', 'ram', 'system'].some((t) => t === item.type) ||
						item.schemaVersion !== 2 ||
						typeof item.title !== 'string' ||
						typeof item.workloadVersion !== 'string' ||
						typeof item.indexVersion !== 'string' ||
						item.calibration !== 'uncalibrated' ||
						(!Number.isFinite(item.score) &&
							!(item.score === null && (item.type === 'gpu' || item.type === 'ram')))
			)
				return [];
			seen.add(item.id);
			return [
				{
					id: item.id,
					date: item.timestamp,
					title: quick ? 'Quick Check' : String(item.title),
					detail: quick ? 'Historical summary' : String(item.workloadVersion),
					score: item.type === 'cpu' || item.type === 'system' ? Number(item.score) : null
				}
			];
		});
	} catch {
		return null;
	}
}
