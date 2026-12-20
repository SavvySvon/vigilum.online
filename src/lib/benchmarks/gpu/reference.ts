import { checkAbort, WorkloadError } from '../workloads.ts';
import { fillReference } from './kernel.ts';

// Divide in groups of four, including when the worker count isn't a power of two.
async function parallel(
	reference: Uint32Array,
	rounds: number,
	signal: AbortSignal,
	count: number
) {
	const workers: Worker[] = [];
	const boundary = (i: number) => 4 * Math.floor(((reference.length / 4) * i) / count);
	let cancel: (() => void) | undefined;
	const interrupted = new Promise<never>((_, reject) => {
		cancel = () => reject(new WorkloadError('execution'));
		signal.addEventListener('abort', cancel, { once: true });
	});
	try {
		const tasks = Array.from(
			{ length: count },
			(_, index) =>
				new Promise<void>((resolve, reject) => {
					const first = boundary(index);
					const length = boundary(index + 1) - first;
					const worker = new Worker(new URL('./reference.worker.ts', import.meta.url), {
						type: 'module'
					});
					workers.push(worker);
					worker.onerror = (event) => {
						event.preventDefault();
						reject(new Error('Reference worker unavailable'));
					};
					worker.onmessageerror = () => reject(new WorkloadError('execution'));
					worker.onmessage = ({ data }: MessageEvent<unknown>) => {
						if (!(data instanceof Uint32Array) || data.length !== length) {
							reject(new WorkloadError('execution'));
							return;
						}
						worker.onmessage = null;
						reference.set(data, first);
						resolve();
					};
					worker.postMessage({ first, length, rounds });
				})
		);
		await Promise.race([Promise.all(tasks), interrupted]);
		return true;
	} catch (error) {
		if (signal.aborted || error instanceof WorkloadError) throw error;
		// Module workers may be blocked. Rebuild the entire table locally.
		return false;
	} finally {
		if (cancel) signal.removeEventListener('abort', cancel);
		for (const worker of workers) worker.terminate();
	}
}

export async function prepareReference(
	reference: Uint32Array,
	rounds: number,
	signal: AbortSignal,
	allowParallel: boolean
) {
	checkAbort(signal);
	if (allowParallel && typeof Worker !== 'undefined') {
		const count = Math.min(6, navigator.hardwareConcurrency - 1);
		if (count >= 2 && (await parallel(reference, rounds, signal, count))) return;
	}
	const capacity = reference.length;
	// Yield during untimed CPU preparation so Stop remains responsive on slow devices.
	// A timer between every slice can turn seconds of setup into minutes
	// in a hidden tab. Queue one continuation at a time and keep Stop available.
	const next = new MessageChannel();
	let lastYield = performance.now();
	try {
		const slice = 128;
		for (let i = 0; i < capacity; i += slice) {
			if (performance.now() - lastYield >= 12) {
				await new Promise<void>((resolve) => {
					next.port1.onmessage = () => resolve();
					next.port2.postMessage(null);
				});
				checkAbort(signal);
				lastYield = performance.now();
			}
			fillReference(reference.subarray(i, i + slice), i, rounds);
		}
	} finally {
		next.port1.close();
		next.port2.close();
	}
}
