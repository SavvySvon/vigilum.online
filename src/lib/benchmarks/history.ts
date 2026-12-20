import { historyLimit } from './history-limits.ts';
import { historyTransaction, type Operation, type Snapshot } from './history-store.ts';
import { archiveKey, archiveGeneration } from './archive.ts';
import { readCpuResult, type CpuResult } from './cpu/result.ts';
import { readMeasurement, type Measurement } from './measurement.ts';
import { readSuite, type Suite } from './suite-result.ts';

const changed = 'vigilum:history';
let channel: BroadcastChannel | null = null;
let subscriptions = 0;

function historyChannel() {
	try {
		return new BroadcastChannel(changed);
	} catch {
		return null;
	}
}

export function watchHistory(load: () => void) {
	channel ??= historyChannel();
	subscriptions++;
	if (channel) channel.addEventListener('message', load);
	else window.addEventListener('focus', load);
	const refresh = (event: StorageEvent) => {
		if (event.key !== 'vigilum.theme') load();
	};
	window.addEventListener('storage', refresh);
	window.addEventListener(changed, load);
	return () => {
		channel?.removeEventListener('message', load);
		if (--subscriptions === 0) {
			channel?.close();
			channel = null;
		}
		window.removeEventListener(changed, load);
		window.removeEventListener('focus', load);
		window.removeEventListener('storage', refresh);
	};
}

type WriteResult = 'full' | 'saved' | 'busy' | 'unavailable' | 'cleared' | 'invalid' | 'damaged';

export function saveNotice(result: WriteResult) {
	if (result === 'saved') return '';
	const reasons = {
		damaged: 'Automatic saving is paused. Review unreadable data in History.',
		full: 'History is full. Export and clear saved runs to free space.',
		busy: 'Another tab is updating history.',
		unavailable: 'Browser storage or locks are unavailable or took too long to respond.',
		cleared: 'History was cleared during this run.',
		invalid: 'The record did not pass validation.'
	};
	return 'Run not saved. ' + reasons[result] + ' You can still export the JSON.';
}

const storageKeys = (category: string) => ({
	history: 'vigilum.' + category + '.history.1',
	generation: 'vigilum.' + category + '.generation.1'
});

// Count stored entries, including unsupported formats. Never discard older runs
// or overwrite an unreadable array to make space for a new result.
// Access failures must never be treated as permission to remove data.
function entries(key: string): unknown[] | null {
	const raw = localStorage.getItem(key);
	if (raw === null) return [];
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}
type Category = keyof typeof histories | 'legacy';
export type Damage = { category: Category; source: 'older' | 'current' };
const olderKey = (category: Category) =>
	category === 'legacy' ? archiveKey : storageKeys(category).history;
export function inspectStorage(groups: Snapshot) {
	const damage: Damage[] = [];
	let count = 0,
		blocked = false;
	for (const category of [...Object.keys(histories), 'legacy'] as Category[]) {
		const runs = groups.get(category)?.runs;
		if (runs === null) damage.push({ category, source: 'current' });
		else count += runs?.length ?? 0;
		try {
			const older = entries(olderKey(category));
			if (!older) damage.push({ category, source: 'older' });
			else count += older.length;
		} catch {
			blocked = true;
		}
	}
	return { count: blocked || damage.length ? null : count, damage, blocked };
}

// Queue short storage operations across tabs. A frozen tab must not block
// saving or clearing indefinitely. The deadline applies only to acquisition.
async function withHistoryLock<T>(
	operation: Operation<T>,
	mode: 'readwrite' | 'clear' = 'readwrite'
): Promise<T | 'busy' | 'unavailable'> {
	if (typeof AbortController !== 'function') return 'unavailable';
	const wait = new AbortController();
	const timer = setTimeout(() => wait.abort(), 3000);
	try {
		if (!navigator.locks?.request) return 'unavailable';
		return await navigator.locks.request<Promise<T>>(
			'vigilum-history-v1',
			{ signal: wait.signal },
			async () => {
				clearTimeout(timer);
				return historyTransaction(mode, operation);
			}
		);
	} catch {
		return wait.signal.aborted ? 'busy' : 'unavailable';
	} finally {
		clearTimeout(timer);
	}
}

async function update(
	operation: Operation<WriteResult>,
	mode: 'readwrite' | 'clear' = 'readwrite'
) {
	const result = await withHistoryLock(operation, mode);
	if (result === 'saved') {
		// Send from this tab's listener so its own clear cannot echo back
		// and erase the confirmation. Same-tab saves refresh immediately.
		const sender = channel ?? historyChannel();
		sender?.postMessage(changed);
		if (!channel) sender?.close();
		if (mode !== 'clear') window.dispatchEvent(new Event(changed));
	}
	return result;
}

export function removeDamaged({ category, source }: Damage) {
	return update((groups, store) => {
		// Recheck after confirmation in case another tab restored the list.
		if (source === 'current') {
			if (groups.get(category)?.runs !== null) return 'invalid';
			store.delete(category);
		} else {
			const key = olderKey(category);
			if (entries(key) !== null) return 'invalid';
			localStorage.removeItem(key);
			localStorage.removeItem(
				category === 'legacy' ? archiveGeneration : storageKeys(category).generation
			);
		}
		return 'saved';
	});
}

export async function clearHistory(category: keyof typeof histories | 'all' | 'legacy') {
	return update((_, store) => {
		if (category === 'all') store.clear();
		else if (category !== 'legacy') store.delete(category);
		for (const name of Object.keys(histories)) {
			if (category !== 'all' && category !== name) continue;
			const keys = storageKeys(name);
			localStorage.removeItem(keys.generation);
			localStorage.removeItem(keys.history);
		}
		if (category === 'all' || category === 'legacy') {
			localStorage.removeItem(archiveKey);
			localStorage.removeItem(archiveGeneration);
		}
		return 'saved';
	}, 'clear');
}

function localHistory<T>(name: string, read: (raw: unknown) => T | null) {
	const keys = storageKeys(name);

	function loadHistory(groups: Snapshot) {
		const valid: { id: string; record: T }[] = [];
		function append(items: unknown[], source: string) {
			// New runs are prepended. Count from the oldest slot, including unreadable
			// entries, so simultaneous starts stay distinct across saves and refreshes.
			for (const [index, raw] of items.entries()) {
				try {
					const record = read(raw);
					if (record)
						valid.push({ id: name + ':' + source + ':' + (items.length - index), record });
				} catch {
					continue;
				}
			}
		}
		const group = groups.get(name);
		append(group?.runs ?? [], 'current:' + (group?.token ?? ''));
		try {
			append(entries(keys.history) ?? [], 'older');
		} catch {
			// Storage access errors are reported separately by inspectStorage.
		}
		return valid;
	}

	// Queue initialization at Start, without making the workload wait for
	// storage. Clearing removes this generation even if the run is still active.
	function prepareSave() {
		const generation = withHistoryLock((groups, store) => {
			const existing = groups.get(name);
			if (existing?.runs === null) return 'damaged' as const;
			if (existing?.token) return { token: existing.token };
			const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
			store.put({ name, token, runs: existing?.runs ?? [] });
			return { token };
		});

		return async (result: T): Promise<WriteResult> => {
			const marker = await generation;
			if (typeof marker === 'string') return marker;
			return update((groups, store) => {
				const group = groups.get(name);
				if (marker.token !== group?.token) return 'cleared';
				if (!read(result)) return 'invalid';
				const { count, blocked } = inspectStorage(groups);
				if (blocked) return 'unavailable';
				if (count === null || !group.runs) return 'damaged';
				if (count >= historyLimit) return 'full';
				group.runs.unshift(result);
				store.put(group);
				return 'saved';
			});
		};
	}

	return { loadHistory, prepareSave };
}

function workloadHistory(category: 'gpu' | 'ram') {
	return localHistory(category, (raw) => {
		const result = readMeasurement(raw);
		return result && (result.plan.mode === 'ram') === (category === 'ram') ? result : null;
	});
}
function suiteHistory(category: 'quick' | 'combined') {
	return localHistory(category, (raw) => {
		const result = readSuite(raw);
		return result?.kind === category ? result : null;
	});
}

// Each adapter owns a storage key and the reader for that category. No records are cached.
export const histories = {
	cpu: localHistory('cpu', readCpuResult),
	gpu: workloadHistory('gpu'),
	ram: workloadHistory('ram'),
	quick: suiteHistory('quick'),
	combined: suiteHistory('combined')
} as const;

export type SavedResult = CpuResult | Measurement | Suite;
export function download(result: SavedResult) {
	const date = result.kind === 'cpu' ? result.observation.startedAt : result.startedAt;
	const mode =
		result.kind === 'cpu'
			? 'cpu-' + result.observation.mode
			: result.kind === 'workload'
				? result.plan.mode
				: result.kind;
	const name = mode + '-' + Date.parse(date);
	downloadJson(name, result);
}

export function downloadJson(name: string, data: unknown) {
	const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = `vigilum-${name}.json`;
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
