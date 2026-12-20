import { validAllocation, type Allocation, compute, quickScene, quickRam } from './plans.ts';
import { launchCpu, reportedProcessors, type Progress } from './cpu/session.ts';
import { quick, timeouts } from './methods.ts';
import { runWorkload } from './session.ts';
import { type Part, beginQuickCheck, recordStage } from './quick-check.ts';
import {
	overlap,
	cpuSample,
	stage,
	suiteResult,
	type Endpoints,
	type Window,
	type Records,
	type Sample
} from './suite-result.ts';
import type { Evidence, Graphics, Memory, Plan } from './workloads.ts';
import { endings } from './cpu/result.ts';

export type Update = (
	part: Part,
	data: Evidence | Progress | null,
	records: Partial<Records>
) => void;

function sample(
	signal: AbortSignal,
	progress: (value: Progress) => void,
	pass?: (now: number) => boolean,
	allocation?: Allocation
) {
	const count = reportedProcessors();
	return new Promise<Sample>((resolve) => {
		const workers = allocation?.cpuWorkers ?? Math.min(count ?? 1, quick.cpu.maxWorkers);
		let finished = false;
		const cancel = () => stop(signal.reason === 'hidden' ? 'hidden' : 'stop');
		const stop = launchCpu(
			{
				mode: allocation?.profile === 'continuous' ? 'continuous' : 'small',
				requestedWorkers: workers,
				reportedProcessors: count,
				preview: false
			},
			{
				progress,
				pass,
				paint: () => {},
				finished: (o) => {
					finished = true;
					signal.removeEventListener('abort', cancel);
					resolve(cpuSample(o));
				}
			}
		);
		if (finished) return;
		if (signal.aborted) cancel();
		else signal.addEventListener('abort', cancel, { once: true });
	});
}

async function test(
	plan: Plan,
	canvas: HTMLCanvasElement,
	signal: AbortSignal,
	report: (e: Evidence) => void,
	finishAt?: (time: number) => number
) {
	const controller = new AbortController();
	const cancel = () => controller.abort(signal.reason);
	if (signal.aborted) cancel();
	else signal.addEventListener('abort', cancel, { once: true });
	try {
		return await runWorkload(plan, canvas, controller, report, {
			finishAt,
			captureFps: finishAt !== undefined
		});
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}

export async function runQuick(canvas: HTMLCanvasElement, signal: AbortSignal, update: Update) {
	const start = new Date().toISOString();
	const records: Records = { CPU: await sample(signal, (p) => update('CPU', p, {})) };
	let state = recordStage(beginQuickCheck(), stage('CPU', records));
	while (state.status === 'running') {
		const key: Part = state.next;
		if (key === 'CPU') throw Error('Duplicate CPU stage');
		update(key, null, records);
		const run = (plan: Plan) => test(plan, canvas, signal, (e) => update(key, e, records));
		let result = await run(key === 'GPU' ? compute : key === 'VRAM' ? { mode: 'vram' } : quickRam);
		if (key === 'GPU' && result.status === 'unavailable' && !signal.aborted)
			result = await run(quickScene);
		records[key] = result;
		state = recordStage(state, stage(key, records));
	}
	return suiteResult(start, records, null);
}

export async function runCombined(
	canvas: HTMLCanvasElement,
	controller: AbortController,
	update: Update,
	gpu: Graphics,
	ram: Memory,
	tick: (verifiedMs: number, startedAtMs: number) => void,
	allocation: Allocation
) {
	if (
		!validAllocation(allocation, ram.bytes) ||
		allocation.ramWorkers !== ram.workers ||
		ram.durationMs !== gpu.durationMs ||
		ram.policy !== (gpu.durationMs ? 'hold' : 'continuous')
	)
		throw new RangeError('Invalid Combined settings');
	const startedAt = new Date().toISOString();
	const origin = performance.now();
	const first: Endpoints = { CPU: null, GPU: null, RAM: null };
	const window: Window = { startMs: null, ...first, first };
	const { signal } = controller;
	const deadline = () =>
		window.startMs === null || !gpu.durationMs
			? Infinity
			: origin + window.startMs + gpu.durationMs;
	function mark(key: 'CPU' | 'GPU' | 'RAM', time: number) {
		window[key] = time - origin;
		first[key] ??= key === 'RAM' ? performance.now() - origin : window[key];
		if (window.startMs === null && first.CPU !== null && first.GPU !== null && first.RAM !== null)
			window.startMs = Math.max(first.CPU, first.GPU, first.RAM);
		if (window.startMs !== null && window.startMs > timeouts.setupMs) controller.abort('timeout');
		if (window.startMs !== null) tick(overlap(window), origin + window.startMs);
	}
	const setup = setTimeout(() => {
		if (window.startMs === null) controller.abort('timeout');
	}, timeouts.setupMs);
	const check = (status: string) => {
		if (status !== 'completed' && status !== 'partial')
			controller.abort(status === 'interrupted' ? 'hidden' : 'stopped');
	};
	try {
		const cpuTask = sample(
			signal,
			(p) => update('CPU', p, {}),
			(now) => {
				mark('CPU', now);
				return now >= deadline();
			},
			allocation
		).then((value) => {
			check(endings[value.reason]);
			update('CPU', null, { CPU: value });
			return value;
		});
		const task = async (key: 'GPU' | 'RAM', plan: Plan) => {
			const value = await test(
				plan,
				canvas,
				signal,
				(e) => {
					update(key, e, {});
				},
				(time) => {
					mark(key, time);
					return deadline();
				}
			);
			check(value.status);
			update(key, null, { [key]: value });
			return value;
		};
		const [CPU, GPU, RAM] = await Promise.all([cpuTask, task('GPU', gpu), task('RAM', ram)]);
		return suiteResult(startedAt, { CPU, GPU, RAM }, window, allocation);
	} finally {
		clearTimeout(setup);
	}
}
