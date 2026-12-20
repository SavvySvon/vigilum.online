import { openResource } from '../availability.ts';
import { timeouts, ramChunkBytes } from '../methods.ts';
import { WorkloadError, type Memory, type Coverage, type Progress } from '../workloads.ts';
import { blockBytes, type Reply, type Request } from './pattern.ts';

export async function ram(
	plan: Memory,
	signal: AbortSignal,
	report: Progress,
	finishAt?: (time: number) => number
) {
	if (typeof Worker !== 'function') throw new WorkloadError('unavailable');
	const setup = performance.now();
	let start: number | null = null;
	const state: Coverage = {
		kind: 'buffer',
		elapsedMs: 0,
		setupMs: 0,
		commonMs: 0,
		allocatedBytes: 0,
		writtenBytes: 0,
		comparedBytes: 0,
		uniqueBytes: 0,
		completedPasses: 0,
		readyWorkers: 0
	};
	const pool: Worker[] = [];
	// Worker time origins can be rounded differently. Compare durations only.
	const clocks = Array<number>(plan.workers).fill(0);
	const lastAdvance = Array<number>(plan.workers).fill(0);
	let finished = 0;
	let watchdog: number | undefined;
	let pause: number | undefined;
	function dispatch() {
		finished = 0;
		// A worker waiting for its peers has no work outstanding.
		lastAdvance.fill(performance.now());
		for (const worker of pool)
			worker.postMessage({ type: 'pass', pass: state.completedPasses } satisfies Request);
	}
	return new Promise<void>((resolve, reject) => {
		const fail = (reason: 'allocation' | 'mismatch' | 'execution' | 'timeout' | 'protection') =>
			reject(new WorkloadError(reason));
		signal.addEventListener('abort', () => fail('execution'), { once: true });
		let heartbeat = setup,
			sent = setup;
		const deadline = setup + timeouts.setupMs;
		function stalled(now: number) {
			if (now >= deadline) {
				fail('timeout');
				return true;
			}
			if (now - heartbeat >= timeouts.ramChunkMs || now - sent >= timeouts.ramChunkMs) {
				fail('protection');
				return true;
			}
			return false;
		}
		watchdog = window.setInterval(() => {
			const now = performance.now();
			if (start === null) stalled(now);
			else if (lastAdvance.some((t) => now - t > timeouts.progressMs)) fail('timeout');
			heartbeat = now;
		}, 500);
		const total = (plan.limitBytes ?? plan.bytes) / ramChunkBytes;
		function begin() {
			if (plan.policy === 'budget' && state.setupMs >= plan.durationMs) return fail('timeout');
			const now = performance.now();
			start = plan.policy === 'budget' ? setup : now;
			dispatch();
		}
		// Keep only one chunk in flight. Exact retains contiguous ranges,
		// Best effort stripes chunks so any completed prefix can be tested.
		let next = 0,
			workerIndex = 0,
			slow = 0;
		const firstFor = (i: number) => Math.floor((i * total) / plan.workers);
		function grow() {
			if (signal.aborted || stalled(performance.now())) return;
			sent = performance.now();
			pool[workerIndex].postMessage({
				type: 'prepare',
				resizable: plan.resizable,
				first: plan.bestEffort ? workerIndex : firstFor(workerIndex),
				...(plan.bestEffort ? { stride: plan.workers } : {}),
				deadline: performance.timeOrigin + deadline,
				chunkDeadline: performance.timeOrigin + sent + timeouts.ramChunkMs
			} satisfies Request);
		}
		function startBestEffort() {
			if (!next) return fail('allocation');
			state.readyWorkers = Math.min(next, plan.workers);
			while (pool.length > state.readyWorkers) pool.pop()?.terminate();
			clocks.length = lastAdvance.length = pool.length;
			state.setupMs = performance.now() - setup;
			begin();
			report({ ...state });
		}
		for (let i = 0; i < plan.workers; i++) {
			const chunks = firstFor(i + 1) - firstFor(i);
			const firstChunk = plan.bestEffort ? i : firstFor(i);
			const stride = plan.bestEffort ? plan.workers : 1;
			const worker = openResource(
				() => new Worker(new URL('./ram.worker.ts', import.meta.url), { type: 'module' })
			);
			if (!worker) throw new WorkloadError(pool.length ? 'execution' : 'unavailable');
			pool.push(worker);
			let ready = 0,
				bytes = 0,
				workerPass = 0;
			worker.addEventListener('error', () => fail('execution'));
			worker.addEventListener('messageerror', () => fail('execution'));
			worker.onmessage = ({ data }: MessageEvent<Reply>) => {
				if (signal.aborted) return;
				if (data?.type === 'timeout' || data?.type === 'protection') return fail(data.type);
				if (data?.type === 'allocation' || data?.type === 'ready') {
					const now = performance.now();
					if (stalled(now)) return;
					if (start !== null || i !== workerIndex) return fail('execution');
					if (data.type === 'allocation')
						return plan.bestEffort ? startBestEffort() : fail('allocation');
					if (data.chunks !== ready + 1 || (!plan.bestEffort && ready === chunks))
						return fail('execution');
					ready++;
					state.allocatedBytes += ramChunkBytes;
					state.writtenBytes += ramChunkBytes;
					state.setupMs = now - setup;
					next++;
					if (!plan.bestEffort && ready === chunks) state.readyWorkers++;
					const latency = now - sent;
					slow = latency >= 1000 ? slow + 1 : 0;
					if (next === total && plan.bestEffort && slow < 2) return startBestEffort();
					if (next === total && plan.bestEffort) state.readyWorkers = Math.min(next, plan.workers);
					report({ ...state });
					if (slow >= 2) return fail('protection');
					if (next === total) {
						begin();
						return;
					}
					if (plan.bestEffort) workerIndex = next % plan.workers;
					else if (ready === chunks) workerIndex++;
					if (latency >= 500) pause = window.setTimeout(grow, slow ? 250 : 100);
					else grow();
					return;
				}
				if (data?.type === 'mismatch') return fail('mismatch');
				if (
					data?.type !== 'progress' ||
					start === null ||
					data.chunk !== firstChunk + stride * Math.floor(bytes / ramChunkBytes) ||
					data.pass !== workerPass ||
					data.pass !== state.completedPasses ||
					data.bytes !== bytes + blockBytes ||
					data.bytes > ready * ramChunkBytes ||
					!Number.isFinite(data.elapsedMs) ||
					data.elapsedMs < clocks[i]
				)
					return fail('execution');
				const now = performance.now();
				if (
					now - lastAdvance[i] > timeouts.progressMs ||
					data.elapsedMs - clocks[i] > timeouts.progressMs
				)
					return fail('timeout');
				// Worker duration cannot exceed wall time since dispatch, allowing clock rounding.
				if (data.elapsedMs > now - start - (plan.policy === 'budget' ? state.setupMs : 0) + 2)
					return fail('execution');
				if (data.elapsedMs > clocks[i]) lastAdvance[i] = now;
				clocks[i] = data.elapsedMs;
				bytes = data.bytes;
				state.comparedBytes += blockBytes;
				state.writtenBytes += blockBytes;
				state.uniqueBytes = Math.min(state.comparedBytes, state.allocatedBytes);
				state.elapsedMs = now - start;
				const setupCredit = plan.policy === 'budget' ? state.setupMs : 0;
				state.commonMs = Math.min(state.elapsedMs, setupCredit + Math.min(...clocks));
				if (bytes === ready * ramChunkBytes) {
					finished++;
					lastAdvance[i] = Infinity;
				}
				if (finished === pool.length) {
					const through = start + state.commonMs;
					const end = finishAt?.(through) ?? 0;
					state.completedPasses++;
					if (
						plan.policy === 'once' ||
						((plan.policy === 'budget' || plan.policy === 'hold') &&
							state.commonMs >= plan.durationMs &&
							through >= end)
					) {
						report({ ...state });
						resolve();
						return;
					}
					dispatch();
				}
				if (bytes === ready * ramChunkBytes) {
					bytes = 0;
					workerPass++;
				}
				report({ ...state });
			};
		}
		grow();
	}).finally(() => {
		clearInterval(watchdog);
		clearTimeout(pause);
		for (const worker of pool) worker.terminate();
	});
}
