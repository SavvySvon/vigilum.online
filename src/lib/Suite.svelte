<script lang="ts">
	import RunControls from './RunControls.svelte';
	import { parts, type Part } from '#lib/benchmarks/quick-check.ts';
	import { useRun } from './run.svelte.ts';
	import CombinedProgress from './CombinedProgress.svelte';
	import { confirmRam } from './ram-setup.ts';
	import RamAllocationNotice from './RamAllocationNotice.svelte';
	import MemoryBudget from './MemoryBudget.svelte';
	import {
		defaultScene,
		type LoadProfile,
		workerAllocation,
		validAllocation,
		defaults,
		graphicsPlan,
		memoryBudget,
		memoryPlan,
		ramTarget,
		type BufferChoice
	} from './benchmarks/plans.ts';
	import RenderFps from './RenderFps.svelte';
	import { rate } from './benchmarks/measurement.ts';
	import SceneControls from './SceneControls.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import SupportLink from '#lib/SupportLink.svelte';
	import Icon from './Icon.svelte';
	import { reportedProcessors } from './benchmarks/cpu/session.ts';
	import { runCombined, runQuick, type Update } from './benchmarks/suite.ts';
	import { readSuite, type Suite, type Records } from './benchmarks/suite-result.ts';
	import { describe, fmt, mib, ramCoverage, status, quickCoverage } from './benchmarks/summary.ts';
	import { histories, download, saveNotice } from './benchmarks/history.ts';
	import { MiB, renderTotals, quick, maxDurationSeconds } from './benchmarks/methods.ts';
	import { validPlan, titles, type Frames, type Coverage } from './benchmarks/workloads.ts';

	const { combined = false }: { combined?: boolean } = $props();
	const kind = untrack(() => (combined ? 'combined' : 'quick'));
	const store = histories[kind];
	const title = kind === 'quick' ? 'Quick Check' : 'Combined load';
	const sequence = parts.filter((p) => kind === 'quick' || p !== 'VRAM');
	let record = $state.raw<Suite | null>(null);
	let running = $state.raw<AbortController | null>(null);
	let records = $state.raw<Partial<Records>>({});
	let live = $state<Partial<Record<Part, string>>>({});
	let current = $state<Part>(parts[0]);
	let warning = $state('');

	let canvas = $state<HTMLCanvasElement>();
	let seconds = $state<number>(defaults.combined.seconds);
	let bestEffort = $state(false);
	let availableGiB = $state<number>();
	let bufferChoice = $state<BufferChoice>('auto');
	let unit = $state(1);
	let amount = $state(defaults.combined.bytes / MiB);
	let scene = $state(defaultScene());
	let mode = $state<'spheres' | 'volume'>('spheres');
	let gpu = $derived(graphicsPlan(mode, scene, seconds * 1000));
	let processors = $state<number | null>(null);
	let profile = $state<LoadProfile>('balanced');
	let customCpu = $state(1);
	let customRam = $state(1);
	const allocation = $derived(workerAllocation(profile, processors, customCpu, customRam));
	const budget = $derived(memoryBudget(amount * unit * MiB, processors ?? 1));
	const ramBytes = $derived(ramTarget(budget.bytes, availableGiB, bestEffort));
	const ram = $derived(
		memoryPlan(
			{ ...budget, workers: allocation.ramWorkers },
			seconds === 0 ? 'continuous' : 'hold',
			seconds * 1000,
			bestEffort,
			bufferChoice,
			ramBytes
		)
	);
	const valid = $derived(
		!combined ||
			(ramBytes > 0 &&
				validPlan(ram) &&
				validPlan(gpu) &&
				validAllocation(allocation, budget.bytes))
	);
	let coverage = $state.raw<Coverage | null>(null);
	let testingAt = $state<number | null>(null);
	let runAt = $state(0);
	let elapsedMs = $state(0);
	let common = $state(0);
	let active = $derived(!!running);
	let graphics = $state.raw<Frames | null>(null);
	const gpuStatus = $derived(active ? records.GPU?.status : record?.status);
	let gpuVisible = $derived(
		active && !records.GPU && (combined || (graphics !== null && current === 'GPU'))
	);
	const notes = $derived({
		CPU: combined
			? (profile === 'continuous' ? 'Full Continuous render' : 'Repeated small renders') +
				' · ' +
				allocation.cpuWorkers +
				(allocation.cpuWorkers === 1 ? ' CPU worker' : ' CPU workers')
			: `Scene render · up to ${quick.cpu.maxWorkers} workers`,
		GPU: combined
			? `WebGL2 · ${titles[mode]} · ${gpu.width} × ${gpu.height} · ${gpu.samples} rays/pixel · ${gpu.steps} steps${mode === 'spheres' ? ' · ' + gpu.spheres + ' spheres' : ''}`
			: `${quick.gpu.durationMs / 1000} seconds · WebGPU or WebGL2`,
		VRAM: mib(quick.vram.bufferBytes) + ' · WebGPU only',
		RAM: combined
			? `${fmt(amount * unit || 0)} MiB · ${allocation.ramWorkers} RAM worker${allocation.ramWorkers === 1 ? '' : 's'}`
			: mib(quick.ram.bufferBytes) +
				' · ' +
				quick.ram.durationMs / 1000 +
				' seconds including setup'
	});
	const update: Update = (part, value, finished) => {
		current = part;
		if (!combined) records = { ...finished };
		else if (!value) records = { ...records, ...finished };
		if (combined && part === 'RAM' && value && 'kind' in value && value.kind === 'buffer')
			coverage = value;
		if (part === 'GPU') {
			// The final readback can fall between throttled progress reports.
			const sample = value ?? finished.GPU?.measured;
			if (sample && 'kind' in sample && sample.kind === 'graphics') {
				graphics = sample;
			}
		}
		if (!value) return;
		if ('tiles' in value)
			live.CPU = combined
				? fmt(value.frames) + ' passes · ' + fmt(value.tiles) + ' tiles'
				: fmt(value.tiles) + ' / ' + fmt(renderTotals(quick.cpu).tiles) + ' tiles';
		else if (value.kind === 'compute')
			live.GPU = 'WebGPU · ' + fmt(value.verifiedBatches) + ' verified batches';
		else if (value.kind === 'graphics')
			live.GPU =
				'WebGL2 · ' + fmt(value.frames) + ' finished · ' + value.matchedFrames + ' sampled';
		else if (part === 'RAM')
			live.RAM =
				ramCoverage(
					combined ? ram.bytes : quick.ram.bufferBytes,
					value,
					combined ? ram.limitBytes : undefined
				) +
				(value.comparedBytes
					? ' · ' + value.completedPasses + (value.completedPasses === 1 ? ' pass' : ' passes')
					: ' · ' + value.readyWorkers + ' ready');
		else
			live[part] =
				mib(value.comparedBytes) +
				' compared · ' +
				value.completedPasses +
				(value.completedPasses === 1 ? ' pass' : ' passes');
	};
	function reset() {
		if (!running) {
			record = null;
			live = {};
			graphics = null;
			common = 0;
			coverage = null;
			testingAt = null;
			elapsedMs = 0;
			records = {};
			warning = '';
		}
	}
	const startup = useRun(
		() => active,
		() => running?.abort('stopped')
	);
	async function start() {
		if (startup()) return;
		if (!valid || running) return;
		if (combined && !confirmRam(budget.bytes, ramBytes)) return;
		reset();
		const save = store.prepareSave();
		current = parts[0];
		const control = new AbortController();

		runAt = performance.now();
		running = control;
		try {
			await tick();
			if (!canvas || control.signal.aborted) return;

			const result = combined
				? await runCombined(
						canvas,
						control,
						update,
						gpu,
						ram,
						(ms, started) => {
							common = ms;
							testingAt = started;
						},
						allocation
					)
				: await runQuick(canvas, control.signal, update);
			elapsedMs = performance.now() - runAt;
			const checked = readSuite(result);
			if (!checked) throw Error('Invalid session evidence');
			records = checked.records;
			record = checked;
			void save(checked).then((saved) => {
				if (record === checked) warning = saveNotice(saved);
			});
		} catch {
			control.abort('stopped');
			warning = 'The session could not be verified. No result was saved.';
		} finally {
			running = null;
		}
	}
	onMount(() => {
		processors = reportedProcessors();
		customCpu = workerAllocation('balanced', processors).cpuWorkers;
		return () => running?.abort('hidden');
	});
</script>

<main class="wrap page" class:quick={!combined}>
	<h1>{title}</h1>
	<p>
		{combined
			? 'Test CPU, GPU and RAM together. The timer starts after the first checks. Setup and finishing take extra time.'
			: 'Checks run one at a time. Total time depends on your device and browser.'}
	</p>
	<div class="test-layout" class:running={active} class:finished={combined && !!record}>
		<form
			class="panel grid p-5"
			onsubmit={(e) => {
				e.preventDefault();
				void start();
			}}
			oninput={reset}
		>
			<RunControls
				{active}
				disabled={!valid || !!startup()}
				label={record ? 'Run again' : combined ? 'Start combined test' : 'Start Quick Check'}
				onstop={() => running?.abort('stopped')}
			/>
			{#if combined}
				<fieldset
					class="grid min-w-0 grid-cols-2 gap-3"
					disabled={active || !!startup()}
					class:compact={active}
				>
					<legend class="mb-3">Test setup</legend>
					<div class="col-span-full flex flex-wrap items-end gap-3">
						<label class="field flex-[1_1_7rem]">
							Duration (s)<input
								type="number"
								required
								min="0"
								max={maxDurationSeconds}
								bind:value={seconds}
							/>
						</label>
						<label class="field flex-[2_1_13rem]">
							Worker profile<select bind:value={profile}>
								<option value="balanced">Balanced</option>
								<option value="continuous">Full CPU · Continuous</option>
								<option value="custom">Custom worker counts</option>
							</select>
						</label>
					</div>
					<p class="muted col-span-full">Enter 0 seconds to run until stopped.</p>
					{#if profile === 'custom'}
						<label class="field">
							CPU workers<input
								type="number"
								required
								min="1"
								max={Math.min(processors ?? 1, renderTotals(quick.cpu).tiles)}
								bind:value={customCpu}
							/>
						</label>
						<label class="field">
							RAM workers<input
								type="number"
								required
								min="1"
								max={budget.workers}
								bind:value={customRam}
							/>
						</label>
						<p class="muted col-span-full">
							Up to {Math.min(processors ?? 1, renderTotals(quick.cpu).tiles)} CPU and {budget.workers}
							RAM workers. They share processor time with graphics.
						</p>
					{:else if profile === 'continuous'}<p class="muted col-span-full">
							Full CPU passes can take longer than the timer.
						</p>{/if}
					<MemoryBudget
						bind:availableGiB
						{ramBytes}
						bind:bufferChoice
						bind:bestEffort
						combined
						bind:amount
						bind:unit
						{budget}
					/>

					<label class="field col-span-full border-t border-slate-200 pt-4">
						Scene<select bind:value={mode}>
							<option value="spheres">Bouncing spheres</option><option value="volume">
								Volumetric liquid
							</option>
						</select>
					</label>
					<SceneControls bind:scene liquid={mode === 'volume'} {reset} />
				</fieldset>
			{/if}
			{#if !combined || (!active && !record && warning)}<div class="outcome" role="status">
					{active
						? 'Running'
						: record
							? record.status
							: warning
								? 'Failed'
								: startup()
									? 'Unavailable'
									: 'Ready to start'}
				</div>{/if}
			{#if active}
				{#if combined}
					<CombinedProgress
						{coverage}
						{ram}
						{seconds}
						{runAt}
						{testingAt}
						verifiedMs={common}
						pending={sequence.filter((part) => !records[part])}
					/>
				{:else}
					{@const count = sequence.filter((p) => status(p, records)).length}
					<progress
						class="w-full accent-teal-700"
						aria-label="Steps finished"
						value={count}
						max={sequence.length}
					></progress>
					<p class="muted">
						{count} of {sequence.length} steps finished &middot; Checking {current}
					</p>
				{/if}
			{/if}
			{#if record?.kind === 'quick'}<p class="muted">
					{quickCoverage(record.summary)}.
				</p>
			{/if}
			{#if !valid && budget.valid && ramBytes > 0}<p class="muted" role="status">
					Check the highlighted settings before starting.
				</p>{/if}
			{#if record?.backgrounded && !combined}<p class="muted">
					Background run · Repeat with the tab visible before comparing rates.
				</p>{/if}
			{#if warning}<p role="alert">{warning}</p>{/if}
			{#if startup()}<p class="muted" role="status">{startup()}</p>{/if}
		</form>
		<section class="panel min-w-0 overflow-hidden" aria-label="Workloads">
			<div class="monitor-title">
				<h2>
					{#if combined}<Icon name="Combined" size={22} />{/if}{combined
						? 'Concurrent workloads'
						: 'Test sequence'}
				</h2>
				{#if record?.kind === 'quick'}
					<button class="action secondary" type="button" onclick={() => record && download(record)}>
						<Icon name="download" />Export JSON
					</button>
				{:else if !combined}<span class="muted text-sm">{sequence.length} checks</span>{/if}
				{#if record?.kind === 'combined'}<span
						class="tag capitalize"
						role="status"
						data-status={record.status}
					>
						{record.status}
					</span>{:else if combined && !valid}<span class="tag" data-status="incomplete">
						Check settings
					</span>{:else if combined && !record}<span class="tag">
						{active
							? gpu.width + ' × ' + gpu.height
							: seconds
								? seconds + ' s target'
								: 'Until stopped'}
					</span>{/if}
			</div>
			{#if record?.kind === 'combined'}
				<div class="result-bar run-context">
					<div>
						<strong>{fmt(record.overlapMs / 1000)} s of verified overlap</strong>
						<p class="muted">
							{seconds ? seconds + ' s requested' : 'Until stopped'} &middot; {fmt(
								elapsedMs / 1000
							)} s total
						</p>
					</div>

					<button class="action secondary" type="button" onclick={() => record && download(record)}>
						<Icon name="download" />Export JSON
					</button>

					{#if record.backgrounded}<p>
							Background run · Repeat with the tab visible before comparing rates.
						</p>{/if}
				</div>{/if}
			<div class="relative">
				{#key running}<canvas
						bind:this={canvas}
						class="aspect-video w-full bg-slate-700"
						aria-label="Live WebGL2 render"
						hidden={!gpuVisible}
					></canvas>{/key}
				{#if combined && (gpuVisible || gpuStatus === 'completed' || gpuStatus === 'partial' || gpuStatus === 'stopped')}
					<RenderFps
						history={graphics?.checkpoints ?? []}
						average={graphics && rate(graphics)}
						active={gpuVisible}
					/>
				{/if}
			</div>
			{#each sequence as part, i (part)}
				{@const pending = active && (combined || part === current)}
				{@const state =
					status(part, records) ?? (pending ? 'running' : record ? 'not run' : 'waiting')}
				<div class="row" class:running={state === 'running'}>
					<div class="glyph" class:passed={state === 'completed'}>
						{#if state === 'completed'}<Icon name="check" />{:else if combined}<Icon
								name={part === 'VRAM' ? 'GPU' : part}
								size={21}
							/>{:else}{i + 1}{/if}
					</div>
					<strong>
						{part}<span class="part-label">
							{{ CPU: 'Processor', GPU: 'Graphics', VRAM: 'Graphics memory', RAM: 'System memory' }[
								part
							]}
						</span>
					</strong><span class="badge" data-status={state}>{state}</span>
					<p class="muted">
						{record || records[part] || state === 'skipped'
							? describe(part, records)
							: (live[part] ?? (valid ? notes[part] : 'Waiting for valid settings'))}
					</p>
				</div>
			{/each}
			{#if record?.status === 'partial'}
				<p class="px-5 py-4 text-sm text-(--warm)" role="status">
					The full overlap target was met with a smaller RAM allocation. Only the allocated portion
					was verified.
				</p>
			{:else if record?.records.RAM?.reason === 'protection'}
				<p class="px-5 py-4">
					RAM setup stalled. All workloads stopped. Try a smaller memory budget.
				</p>
			{:else if record?.records.RAM?.reason === 'allocation'}
				<div class="px-5 py-4"><RamAllocationNotice mode={kind} /></div>
			{:else}
				<div class="muted px-5 py-4">
					{#if records.GPU?.reportedAdapter}Browser-reported graphics · {records.GPU
							.reportedAdapter}
					{:else if combined}Each component finishes its current pass or sample after the target.
						Rates cover each component’s own run.
					{:else}If WebGPU is unavailable, graphics use WebGL2 and the GPU memory check is skipped.{/if}
					<div>
						{#if record?.status === 'completed'}<SupportLink />{/if}
					</div>
				</div>
			{/if}
		</section>
	</div>
	<p class="muted mt-5 max-w-[78ch]">
		Results cover the work verified in this browser. They can’t confirm hardware health or
		temperatures. <a href={resolve('/methods')} class="inline-link"> How verification works </a>
	</p>
</main>

<style>
	.quick {
		max-width: 1040px;
	}
	.quick .test-layout {
		grid-template-columns: minmax(0, 1fr);
		gap: 0;
	}
	.quick form {
		grid-area: auto;
		border-radius: 14px 14px 0 0;
		gap: 10px;
	}
	.quick section {
		border-radius: 0 0 14px 14px;
		border-top: 0;
	}
	.monitor-title .action {
		font-size: 14px;
		min-height: 44px;
		padding: 8px 12px;
	}
	.quick .monitor-title {
		background: var(--paper);
		padding-block: 12px;
	}
	.quick form .outcome {
		display: block;
	}
	.quick form progress {
		height: 8px;
	}
	.part-label {
		color: var(--muted);
		font-size: 14px;
		font-weight: 400;
		margin-left: 10px;
	}
	@media (max-width: 520px) {
		.part-label {
			display: none;
		}
	}
	main:not(.quick) .row {
		padding-block: 19px;
	}
	main:not(.quick) .row .glyph {
		width: 42px;
		height: 42px;
	}
	.row.running {
		background: color-mix(in srgb, var(--tint) 56%, var(--surface));
		box-shadow: inset 3px 0 var(--brand);
	}
	.row.running .glyph,
	.glyph.passed {
		background: var(--primary);
		color: white;
	}
	@media (max-width: 620px) {
		.quick form {
			grid-template-columns: minmax(0, 1fr);
			gap: 8px;
		}
		.quick .running form .outcome {
			display: none;
		}
	}

	.outcome {
		font-size: 1.0625rem;
		font-weight: 600;
	}
	.outcome::first-letter {
		text-transform: uppercase;
	}
	.row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 3px 14px;
		padding: 16px 20px;
		border-block: 1px solid var(--line);
	}
	.row + .row {
		border-top: none;
	}
	.glyph {
		grid-row: span 2;
		display: grid;
		place-items: center;
		background: var(--tint);
		color: var(--brand);
		width: 36px;
		height: 36px;
		border-radius: 10px;
		font-weight: 600;
	}
	.row strong {
		font-weight: 600;
	}
	.row p {
		font-size: 0.875rem;
		font-variant-numeric: tabular-nums;
		grid-column: 2/-1;
	}
	.badge {
		font-size: 13px;
		font-weight: 550;
		text-transform: capitalize;
		border-radius: 6px;
		padding: 4px 9px;
		color: var(--muted);
		background: var(--paper);
	}
	.badge[data-status='running'],
	.badge[data-status='completed'] {
		color: var(--brand);
		background: var(--tint);
	}
	.badge[data-status='partial'],
	.badge[data-status='failed'],
	.badge[data-status='unavailable'],
	.badge[data-status='interrupted'] {
		color: var(--warm);
		background: var(--alert);
	}
	@media (max-width: 520px) {
		.row {
			padding: 15px;
			gap: 4px 10px;
		}
		.glyph {
			width: 30px;
			height: 30px;
		}
	}
</style>
