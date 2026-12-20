import { appendCheckpoint, type Checkpoint } from './gpu/frame-rate.ts';
import { timeouts } from './methods.ts';
import { webgpu } from './gpu/webgpu.ts';
import { webgl } from './gpu/webgl.ts';
import { ram } from './ram/session.ts';
import { measurement } from './measurement.ts';
import {
	checkAbort,
	WorkloadError,
	validPlan,
	type Reason,
	type Plan,
	type Evidence,
	type Progress
} from './workloads.ts';

export async function runWorkload(
	plan: Plan,
	canvas: HTMLCanvasElement,
	controller: AbortController,
	progress: Progress,
	{
		finishAt,
		captureFps = true
	}: { finishAt?: (time: number) => number; captureFps?: boolean } = {}
) {
	if (!validPlan(plan)) throw new RangeError('Invalid workload settings');
	const startedAt = new Date().toISOString();
	const { signal } = controller;
	let evidence: Evidence | null = null;
	let adapter: string | null = null;
	let reason: Reason = 'incomplete';
	let backgrounded = document.hidden;
	const hide = () => controller.abort('hidden');
	const visibility = () => {
		backgrounded ||= document.hidden;
	};
	const identify = (value: string) => {
		if (!signal.aborted && value?.trim()) adapter = value.trim();
	};
	let checkpoints: Checkpoint[] = [];
	let lastUpdate = -Infinity;
	const started = performance.now();
	let last = started;
	let setup = true;
	function expired(now: number) {
		return setup ? now - started > timeouts.setupMs : now - last > timeouts.progressMs;
	}
	const report: Progress = (sample) => {
		if (signal.aborted) return;
		const now = performance.now();
		if (expired(now)) {
			controller.abort('timeout');
			return;
		}
		const preparing = setup;
		setup =
			sample.kind === 'buffer' &&
			plan.mode === 'ram' &&
			(plan.bestEffort ? !sample.readyWorkers : sample.readyWorkers < plan.workers);
		last = now;
		// Save checked frame IDs before throttling reports to the UI.
		if (captureFps && sample.kind === 'graphics') {
			checkpoints = appendCheckpoint(checkpoints, sample);
			if (checkpoints.length > 1) sample.checkpoints = checkpoints;
		}
		evidence = sample;
		if ((plan.mode === 'ram' && preparing && !setup) || now - lastUpdate >= 100) {
			progress(sample);
			lastUpdate = now;
		}
	};
	document.addEventListener('visibilitychange', visibility);
	document.addEventListener('freeze', hide);
	window.addEventListener('pagehide', hide);
	const timer = setInterval(() => {
		if (expired(performance.now())) controller.abort('timeout');
	}, 500);
	try {
		visibility();
		checkAbort(signal);
		const interrupted = new Promise<never>((_, reject) =>
			signal.addEventListener('abort', () => reject(new WorkloadError('execution')), { once: true })
		);
		const work =
			plan.mode === 'ram'
				? ram(plan, signal, report, finishAt)
				: plan.mode === 'spheres' || plan.mode === 'volume'
					? webgl(plan, canvas, controller, report, identify, finishAt)
					: webgpu(plan as Parameters<typeof webgpu>[0], controller, report, identify);
		await Promise.race([work, interrupted]);
		visibility();
		if (!signal.aborted) reason = expired(performance.now()) ? 'timeout' : 'verified';
	} catch (error) {
		reason = error instanceof WorkloadError ? error.reason : 'execution';
	} finally {
		clearInterval(timer);
		document.removeEventListener('visibilitychange', visibility);
		document.removeEventListener('freeze', hide);
		window.removeEventListener('pagehide', hide);
		if (signal.aborted) {
			const cause: unknown = signal.reason;
			reason =
				cause === 'stopped' || cause === 'hidden' || cause === 'lost' || cause === 'timeout'
					? cause
					: 'execution';
		} else controller.abort('cleanup');
	}
	return measurement(plan, startedAt, adapter, evidence, reason, backgrounded, {
		sharedClock: finishAt !== undefined
	});
}
