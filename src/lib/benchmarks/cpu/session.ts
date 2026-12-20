import { openResource } from '../availability.ts';
import { cpu, timeouts, renderTotals } from '../methods.ts';
import { TileLedger } from './ledger.ts';
import { makeResult, type Reason, type CpuResult, type Observation } from './result.ts';
import type { Reply, Request } from './protocol.ts';
import { scenes, tileBounds, type Mode, type RenderMode } from './verification.ts';
import type { Region } from './scene.ts';

export type Plan = {
	mode: Mode;
	requestedWorkers: number;
	reportedProcessors: number | null;
	preview: boolean;
};

export type Progress = {
	ready: number;
	elapsedMs: number | null;
	tiles: number;
	samples: number;
	frames: number;
	matchedProbes: number;
	active: readonly (number | null)[];
};

type View = {
	progress: (progress: Progress) => void;
	resetPreview?: () => void;
	paint: (region: Region, pixels: Uint8ClampedArray<ArrayBuffer>) => void;
	finished: (result: CpuResult) => void;
};

let sequence = 0;

export function reportedProcessors() {
	const n = navigator.hardwareConcurrency;
	return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function createWorker() {
	return new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
}

export function startCpu(plan: Plan, view: View, spawn = createWorker) {
	return launchCpu(
		plan,
		{
			...view,
			finished: (observation) => view.finished(makeResult({ ...observation, mode: plan.mode }))
		},
		spawn
	);
}
export type SampleObservation = Omit<Observation, 'mode'> & { mode: RenderMode };
export function launchCpu(
	plan: Omit<Plan, 'mode'> & { mode: RenderMode },
	view: Omit<View, 'finished'> & {
		finished: (o: SampleObservation) => void;
		pass?: (now: number) => boolean;
	},
	spawn = createWorker
) {
	const { mode, preview, requestedWorkers, reportedProcessors } = plan;
	if (
		!Number.isSafeInteger(requestedWorkers) ||
		requestedWorkers < 1 ||
		requestedWorkers > Math.min(reportedProcessors ?? 1, renderTotals(scenes[mode]).tiles) ||
		(!preview && mode !== 'continuous' && mode !== 'small')
	)
		throw new Error('Invalid CPU plan');

	const run = ++sequence;
	const startedAt = new Date().toISOString();
	const ledger = new TileLedger(run, mode, requestedWorkers, preview, !!view.pass);
	const workers: Worker[] = [];
	const ready = new Set<number>();
	const launch = performance.now();
	const deadlines: number[] = [];
	let start: number | null = null;
	let done = false;
	let backgrounded = false;
	let frame = 0;

	// Verify replies immediately. Present checked pixels and active
	// markers together instead of uploading a canvas change on every message.
	const interval = preview && mode !== 'small' ? cpu[mode].previewIntervalMs : 0;
	const paints: { tile: number; pixels: Uint8ClampedArray<ArrayBuffer> }[] = [];
	let lastPreview = -Infinity;
	let previewPass = 0;
	function flushPreview() {
		try {
			for (const { tile, pixels } of paints) view.paint(tileBounds(tile, mode), pixels);
		} finally {
			paints.length = 0;
		}
	}
	function update() {
		if (done) return;
		frame = requestAnimationFrame(update);
		const now = performance.now();
		if (now - lastPreview < interval) return;
		lastPreview = now;
		try {
			flushPreview();
		} catch {
			return finish('verification');
		}
		view.progress({
			ready: ready.size,
			elapsedMs: start === null ? null : now - start,
			tiles: ledger.tiles,
			samples: ledger.primarySamples,
			frames: ledger.frames,
			matchedProbes: ledger.matches,
			active: ledger.active.slice()
		});
	}

	function finish(reason: Reason, end = performance.now()) {
		if (done) return;
		done = true;
		const elapsed = start === null ? null : end - start;
		clearInterval(watchdog);
		cancelAnimationFrame(frame);
		document.removeEventListener('visibilitychange', visibility);
		document.removeEventListener('freeze', hidden);
		window.removeEventListener('pagehide', hidden);
		for (const worker of workers) worker.terminate();
		// Flush the last frame before exposing the result, outside the scoring clock.
		try {
			flushPreview();
		} catch {
			reason = 'verification';
		}
		const elapsedMs = elapsed !== null && elapsed > 0 && Number.isFinite(elapsed) ? elapsed : null;
		if (reason === 'verified' && !elapsedMs) reason = 'timer';
		view.finished({
			mode,
			preview,
			requestedWorkers,
			reportedProcessors,
			startedAt,
			backgrounded,
			elapsedMs,
			readyWorkers: ready.size,
			tiles: ledger.tiles,
			tilesByWorker: ledger.tilesByWorker,
			frames: ledger.frames,
			matchedProbes: ledger.matches,
			primarySamples: ledger.primarySamples,
			lastFrameDigest: ledger.lastDigest,
			reason
		});
	}

	function hidden() {
		finish('hidden');
	}
	function visibility() {
		if (!document.hidden) return;
		backgrounded = true;
	}

	function dispatch(index: number) {
		const tasks = ledger.assignBatch(index);
		deadlines[index] = ledger.pending(index) ? performance.now() + timeouts.progressMs : Infinity;
		if (tasks.length) workers[index].postMessage({ type: 'render', tasks } satisfies Request);
	}

	// The watchdog checks all workers. A reply needs only its own deadline.
	function expired(index?: number) {
		const now = performance.now();
		return start === null
			? now - launch > timeouts.cpuSetupMs
			: index === undefined
				? deadlines.some((deadline) => now > deadline)
				: now > deadlines[index];
	}

	function receive(index: number, message: Reply) {
		if (done) return;
		visibility();
		if (expired(index)) return finish('timeout');
		try {
			if (!message || message.run !== run || message.worker !== index)
				return finish('verification');
			if (message.type === 'ready') {
				if (ready.has(index)) return finish('verification');
				ready.add(index);
				if (ready.size === requestedWorkers) {
					start = performance.now();
					workers.forEach((_, i) => dispatch(i));
				}
				return;
			}
			if (start === null) return finish('verification');
			const previous = ledger.frames;
			ledger.accept(index, message);
			if (message.type === 'started') {
				// The last tile flushes the whole previous pass before any new start.
				if (message.pass !== previewPass) {
					previewPass = message.pass;
					view.resetPreview?.();
				}
				return;
			}

			const completedFrame = previous !== ledger.frames;
			if (completedFrame) {
				const end = performance.now();
				if (view.pass ? view.pass(end) : mode !== 'continuous') {
					if (message.pixels) paints.push({ tile: message.tile, pixels: message.pixels });
					return finish('verified', end);
				}
				workers.forEach((_, i) => dispatch(i));
			} else dispatch(index);
			if (message.pixels) {
				paints.push({ tile: message.tile, pixels: message.pixels });
				// Bound pending pixels to one pass even when the browser delays animation frames.
				if (completedFrame || !interval) flushPreview();
			}
		} catch {
			finish('verification');
		}
	}

	const watchdog = window.setInterval(() => {
		if (expired()) finish('timeout');
	}, 500);
	document.addEventListener('visibilitychange', visibility);
	document.addEventListener('freeze', hidden);
	window.addEventListener('pagehide', hidden);
	try {
		visibility();
		if (typeof Worker !== 'function') finish('unsupported');
		else {
			for (let index = 0; index < requestedWorkers && !done; index++) {
				const worker = openResource(spawn);
				if (!worker) {
					finish(workers.length ? 'worker' : 'unsupported');
					break;
				}
				workers.push(worker);
				worker.onmessage = (event: MessageEvent<Reply>) => receive(index, event.data);
				const fail = () => finish('worker');
				worker.addEventListener('error', fail);
				worker.addEventListener('messageerror', fail);
				worker.postMessage({
					type: 'prepare',
					run,
					worker: index,
					mode,
					preview
				} satisfies Request);
			}
			update();
		}
	} catch {
		finish('worker');
	}
	return (reason: 'stop' | 'hidden' = 'stop') => finish(reason);
}
