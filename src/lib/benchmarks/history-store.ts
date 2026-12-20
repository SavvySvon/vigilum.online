import { isRecord } from './evidence.ts';

export type HistoryGroup = { name: string; token: string | null; runs: unknown[] | null };
export type Snapshot = Map<string, HistoryGroup>;
export type Operation<T> = (groups: Snapshot, store: IDBObjectStore) => T;

const storageTimeoutMs = 5000;

// At most five groups share the capacity limit. Read and modify them in
// one transaction so another tab cannot save against a stale count or token.
export function historyTransaction<T>(
	mode: 'readonly' | 'readwrite' | 'clear',
	operation: Operation<T>
) {
	return new Promise<T>((resolve, reject) => {
		const open = indexedDB.open('vigilum-history', 1);
		// An open request cannot be cancelled. A late connection must never
		// start a write after the caller has been told saving failed.
		let abandoned = false;
		const deadline = setTimeout(abandon, storageTimeoutMs);
		function abandon() {
			abandoned = true;
			clearTimeout(deadline);
			reject(new Error('History database did not open in time'));
		}
		open.onblocked = abandon;
		open.onupgradeneeded = () => {
			if (abandoned) open.transaction?.abort();
			else open.result.createObjectStore('groups', { keyPath: 'name' });
		};
		open.onerror = () => {
			clearTimeout(deadline);
			reject(new Error('Could not open History', { cause: open.error }));
		};
		open.onsuccess = () => {
			clearTimeout(deadline);
			const db = open.result;
			if (abandoned) return db.close();
			try {
				const tx = db.transaction('groups', mode === 'clear' ? 'readwrite' : mode);
				const store = tx.objectStore('groups');
				let result: T;
				// Never race a commit against a rejected promise. If commit has
				// started, abort throws and the database decides the outcome.
				const timeout = setTimeout(() => {
					try {
						tx.abort();
						// Firefox can defer the abort event behind another transaction.
						// A successful abort already prevents this one from committing.
						reject(new Error('History transaction timed out'));
					} catch {
						// Wait for the terminal event.
					}
				}, storageTimeoutMs);
				tx.oncomplete = () => {
					clearTimeout(timeout);
					resolve(result);
				};
				tx.onabort = () => {
					clearTimeout(timeout);
					reject(new Error('History transaction aborted', { cause: tx.error }));
				};
				// Wait for access before touching older localStorage data. Clearing
				// must still work without deserializing damaged records.
				const request = mode === 'clear' ? store.getAllKeys() : store.getAll();
				request.onsuccess = () => {
					try {
						const groups: Snapshot = new Map();
						for (const row of request.result as unknown[]) {
							if (!isRecord(row) || typeof row.name !== 'string') continue;
							const { name, token, runs } = row;
							// Preserve readable runs even when the coordination marker is damaged.
							groups.set(name, {
								name,
								token: typeof token === 'string' && token ? token : null,
								runs: Array.isArray(runs) ? runs : null
							});
						}
						result = operation(groups, store);
					} catch {
						tx.abort();
					}
				};
			} catch (error) {
				reject(new Error('Could not access History', { cause: error }));
			} finally {
				// Closing waits for this transaction and releases the connection afterwards.
				db.close();
			}
		};
	});
}
