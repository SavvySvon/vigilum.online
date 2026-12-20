<script lang="ts">
	import { useRun } from './run.svelte.ts';
	import SupportLink from '#lib/SupportLink.svelte';
	import Icon from './Icon.svelte';
	import RunControls from './RunControls.svelte';
	import BenchmarkTips from './BenchmarkTips.svelte';
	import WorkloadPlan from './WorkloadPlan.svelte';
	import RenderFps from './RenderFps.svelte';
	import WorkloadMetrics from './WorkloadMetrics.svelte';
	import { fmt, mib, ramCoverage, workloadMessages } from './benchmarks/summary.ts';
	import RamSetup from './RamSetup.svelte';
	import { confirmRam } from './ram-setup.ts';
	import RamAllocationNotice from './RamAllocationNotice.svelte';
	import MemoryBudget from './MemoryBudget.svelte';
	import {
		defaultScene,
		defaults,
		graphicsPlan,
		automaticRamWorkers,
		memoryBudget,
		memoryPlan,
		ramTarget,
		type BufferChoice
	} from './benchmarks/plans.ts';
	import SceneControls from './SceneControls.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import {
		MiB,
		videoMemory,
		fixedCompute,
		computeRounds,
		quick,
		webgl,
		scenePixels,
		maxDurationSeconds
	} from './benchmarks/methods.ts';
	import { histories, download, saveNotice } from './benchmarks/history.ts';
	import { rate, type Measurement } from './benchmarks/measurement.ts';
	import {
		validPlan,
		titles,
		type Plan,
		type Memory,
		type Evidence
	} from './benchmarks/workloads.ts';
	import { runWorkload } from './benchmarks/session.ts';

	const { category }: { category: 'gpu' | 'ram' } = $props();
	const name = untrack(() => category);
	const memory = name === 'ram';
	const heading = memory ? 'RAM test' : 'GPU tests';
	const store = histories[name];
	const explanations: Record<Plan['mode'], string> = {
		fixed: `${fixedCompute.batches} batches of ${fixedCompute.valuesPerBatch.toLocaleString('en-US')} values. Every result is checked against the CPU reference. Compare only ${fixedCompute.id} runs.`,
		timed: `The GPU calculates ${quick.gpu.valuesPerBatch.toLocaleString('en-US')} values at a time. Each batch must pass before the next starts.`,
		sustained: `Up to ${fixedCompute.queueDepth} batches in flight. The batch size adjusts to the observed rate. All submitted work must pass before completion.`,
		vram: `The GPU writes two patterns. After each pass, your browser checks every word in ${quick.vram.chunkBytes / MiB} MiB blocks.`,
		spheres:
			'Watch spheres bounce from wall to wall. Each ray that hits a sphere checks the others for reflections and soft shadows.',
		volume:
			'Trace light, shadows and absorption through a moving 3D density field. This is a procedural liquid model.',
		ram: 'Fill the allocated buffers, then compare every word and write the next pattern. Timed holds count active work on every worker and finish at a full pass. Setup and waiting can extend the run.'
	};

	let mode = $state<Plan['mode']>(memory ? 'ram' : 'spheres');
	let policy = $state<Exclude<Memory['policy'], 'budget'>>('hold');
	let bestEffort = $state(false);
	let availableGiB = $state<number>();
	let bufferChoice = $state<BufferChoice>('auto');
	let amount = $state(defaults.standalone.bytes / MiB);
	let vramMiB = $state(quick.vram.bufferBytes / MiB);
	let workerCount = $state(0);
	let unit = $state(1);
	let seconds = $state<number>(defaults.standalone.seconds);
	let scene = $state(defaultScene());
	let processors = $state(1);
	let canvas = $state<HTMLCanvasElement>();

	let controller = $state.raw<AbortController | null>(null);
	let result = $state.raw<Measurement | null>(null);
	let sample = $state.raw<Evidence | null>(null);

	// Keep a bounded set of the existing progress reports. Never poll a worker for display.
	let recent = $state.raw<Evidence[]>([]);
	function report(value: Evidence) {
		sample = value;
		if (value.kind !== 'graphics' && value.elapsedMs > 0) {
			recent = [...recent.slice(-39), value];
		}
	}
	let warning = $state('');
	let active = $derived(controller !== null);
	let graphics = $derived(mode === 'spheres' || mode === 'volume');
	let duration = $derived(
		mode === 'timed' || mode === 'sustained' || graphics || (memory && policy === 'hold')
	);
	let budget = $derived(memoryBudget(amount * unit * MiB, processors));
	const ramBytes = $derived(ramTarget(budget.bytes, availableGiB, bestEffort));
	let automaticWorkers = $derived(
		automaticRamWorkers(memoryBudget(ramBytes || budget.bytes, processors))
	);
	let plan = $derived.by((): Plan => {
		const durationMs = duration ? seconds * 1000 : 0;
		if (mode === 'ram')
			return memoryPlan(
				{ ...budget, workers: workerCount || automaticWorkers },
				policy,
				durationMs,
				bestEffort,
				bufferChoice,
				ramBytes
			);
		if (mode === 'vram')
			return { mode, bytes: vramMiB * MiB, ...(bestEffort ? { bestEffort: true as const } : {}) };
		if (mode === 'spheres' || mode === 'volume') return graphicsPlan(mode, scene, durationMs);
		return { mode, durationMs };
	});
	const target = $derived.by(() => {
		if (plan.mode === 'fixed')
			return fixedCompute.batches + ' batches × ' + fmt(fixedCompute.valuesPerBatch) + ' values';
		if (plan.mode === 'vram')
			return (
				mib(plan.bytes ?? quick.vram.bufferBytes) +
				' requested · ' +
				quick.vram.passes +
				' patterns'
			);
		const duration = plan.durationMs ? plan.durationMs / 1000 + ' s target' : 'Until stopped';
		if (plan.mode === 'ram')
			return (
				(result?.reason === 'allocation' ? '' : mib(plan.bytes) + ' requested · ') +
				(plan.policy === 'once' ? 'One pass' : duration)
			);
		if (plan.mode === 'spheres' || plan.mode === 'volume')
			return plan.width + ' × ' + plan.height + ' · ' + duration;
		return 'WebGPU · ' + duration;
	});
	const valid = $derived(
		validPlan(plan) && (!memory || (ramBytes > 0 && workerCount <= budget.workers))
	);
	function reset() {
		if (!active) {
			sample = null;
			warning = '';
			result = null;
		}
	}
	onMount(() => {
		processors = navigator.hardwareConcurrency || 1;
		return () => {
			controller?.abort('hidden');
		};
	});
	const startup = useRun(
		() => active,
		() => controller?.abort('stopped')
	);
	async function start() {
		if (startup()) return;
		if (!valid || active) return;
		if (memory && !confirmRam(budget.bytes, ramBytes)) return;
		if (
			mode === 'vram' &&
			vramMiB * MiB >= videoMemory.confirmBytes &&
			!confirm(
				`Check ${vramMiB} MiB of GPU buffers? Large budgets can interrupt graphics or close the tab. Save other work first.`
			)
		)
			return;
		const save = store.prepareSave();
		warning = '';
		result = null;
		sample = null;
		recent = [];
		const handle = new AbortController();
		controller = handle;
		await tick();

		if (!canvas) {
			controller = null;
			return;
		}
		const record = await runWorkload(plan, canvas, handle, report);

		if (
			record.measured &&
			(graphics || record.measured.elapsedMs > (recent.at(-1)?.elapsedMs ?? 0))
		)
			report(record.measured);
		else sample = record.measured;
		result = record;
		controller = null;
		const saved = await save(record);
		if (result === record && saved !== 'saved') warning = saveNotice(saved);
	}
</script>

{#snippet durationField()}<label class="field">
		Duration (seconds)<input
			required
			type="number"
			min={memory || mode === 'timed' ? 1 : 0}
			max={maxDurationSeconds}
			bind:value={seconds}
		/>
	</label>
	{#if !memory && mode !== 'timed'}<p>Enter 0 to run until stopped.</p>{/if}
{/snippet}

<main class="wrap page">
	<h1>{heading}</h1>
	<p>
		{memory
			? 'Choose how much RAM to check, then run a single pass or repeat the test.'
			: 'Start with a 3D scene to stress your GPU. Choose WebGPU to benchmark calculations or check graphics memory.'}
	</p>
	<div class="test-layout" class:running={active} class:finished={!!result}>
		<form
			class="panel grid p-5"
			onsubmit={(event) => {
				event.preventDefault();
				void start();
			}}
			oninput={reset}
		>
			<RunControls
				{active}
				disabled={!valid || !!startup()}
				label={result ? 'Run again' : memory ? 'Start RAM test' : 'Start GPU test'}
				onstop={() => controller?.abort('stopped')}
			/>
			<fieldset class:compact={active} disabled={active || !!startup()} class="grid min-w-0 gap-3">
				<legend class="mb-3">Test setup</legend>
				{#if memory}
					<label class="field">
						Workload<select bind:value={policy}>
							<option value="once">Single pass</option><option value="hold">
								Timed hold
							</option><option value="continuous">Until stopped</option>
						</select>
					</label>
					<MemoryBudget
						bind:availableGiB
						{ramBytes}
						bind:bufferChoice
						bind:bestEffort
						bind:amount
						bind:unit
						{budget}
					/>
					<div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
						<label class="field">
							RAM workers<select bind:value={workerCount}>
								<option value={0}>Automatic{budget.valid ? ' · ' + automaticWorkers : ''}</option>
								{#each Array.from({ length: budget.workers }, (_, i) => i + 1) as n (n)}
									<option value={n}>{n}</option>
								{/each}
								{#if workerCount > budget.workers}<option disabled value={workerCount}>
										{workerCount} · unavailable
									</option>{/if}
							</select>
						</label>
						{#if duration}{@render durationField()}{/if}
					</div>
					{#if workerCount > budget.workers && budget.valid}<p role="alert">
							Choose up to {budget.workers} workers for this budget.
						</p>{/if}
				{:else}
					<label class="field">
						Workload<select bind:value={mode}>
							<optgroup label="WebGL2">
								<option value="spheres">Bouncing spheres</option><option value="volume">
									Volumetric liquid
								</option>
							</optgroup>
							<optgroup label="WebGPU">
								<option value="fixed">Fixed benchmark</option><option value="timed">
									Timed compute
								</option><option value="sustained">Sustained compute</option><option value="vram">
									GPU memory (VRAM)
								</option>
							</optgroup>
						</select>
					</label>
				{/if}
				{#if mode === 'vram'}
					<label class="field">
						GPU buffer budget (MiB)<input
							type="number"
							required
							min={videoMemory.stepBytes / MiB}
							max={videoMemory.maxBytes / MiB}
							step={videoMemory.stepBytes / MiB}
							bind:value={vramMiB}
						/>
					</label>
					<p>
						{videoMemory.stepBytes / MiB}–{videoMemory.maxBytes / MiB} MiB in {videoMemory.stepBytes /
							MiB} MiB steps. {#if valid}{bestEffort ? 'Up to ' : ''}{fmt(
								vramMiB * quick.vram.passes
							)} MiB total to compare.{/if}
					</p>
					<label class="field">
						VRAM allocation
						<select bind:value={bestEffort}>
							<option value={false}>Exact</option><option value={true}>Best effort</option>
						</select>
					</label>
					<p class="hint">
						{bestEffort
							? 'If WebGPU refuses a buffer, both patterns run on the buffers already allocated. A smaller verified run shows Partial coverage.'
							: 'Requires the full budget before testing starts.'}
					</p>
				{/if}
				{#if !memory && !graphics}
					<p class="hint">
						{mode === 'fixed'
							? 'Compare devices using the same short calculation.'
							: mode === 'sustained'
								? 'Keep the GPU busy by queuing several batches at once.'
								: mode === 'timed'
									? 'Run one batch at a time for a set duration.'
									: 'Check graphics memory by reading back two patterns.'} This check shows data instead
						of a 3D scene.
					</p>
				{/if}
				{#if mode === 'fixed'}<BenchmarkTips />{/if}
				{#if graphics}
					<SceneControls bind:scene liquid={mode === 'volume'} {reset} />
				{/if}
				{#if !memory && duration}{@render durationField()}{/if}
			</fieldset>
			{#if !valid && (!memory || (budget.valid && ramBytes > 0))}<p role="status">
					Check the settings before starting.
				</p>{/if}
			{#if active}<div class="run-context">
					<strong>{titles[mode]}</strong><span>{target}</span>
					{#if plan.mode === 'ram' && (sample?.kind !== 'buffer' || (plan.bestEffort ? !sample.readyWorkers : sample.readyWorkers < plan.workers))}<RamSetup
						/>{/if}
				</div>
			{/if}
			{#if startup()}<p class="muted" role="status">{startup()}</p>{/if}
		</form>
		<section class="panel overflow-hidden" aria-label="Test monitor">
			<div class="monitor-title">
				<h2><Icon name={memory ? 'RAM' : 'GPU'} size={22} />{titles[mode]}</h2>
				<span class="tag" class:problem={result && result.status !== 'completed'} role="status">
					{result
						? result.status === 'partial'
							? 'Partial coverage'
							: workloadMessages[result.reason]
						: active
							? sample &&
								!(
									sample.kind === 'buffer' &&
									plan.mode === 'ram' &&
									(plan.bestEffort ? !sample.readyWorkers : sample.readyWorkers < plan.workers)
								)
								? 'Running'
								: 'Preparing'
							: !valid
								? 'Check settings'
								: startup()
									? 'Unavailable'
									: 'Ready'}
				</span>
			</div>
			{#if result}<div class="result-bar run-context">
					<strong>{target}</strong><button
						type="button"
						class="action secondary justify-self-start"
						onclick={() => result && download(result)}
					>
						<Icon name="download" />Export JSON
					</button>
				</div>{/if}
			{#if !result && !active && valid}<WorkloadPlan {plan} />
			{:else if active && !sample && !graphics}
				<p class="bg-teal-50 px-5 py-6" role="status">
					{memory
						? 'Waiting for memory workers…'
						: mode === 'vram'
							? 'Preparing GPU buffers for readback…'
							: 'Preparing WebGPU and the CPU reference…'}
				</p>
			{/if}
			<div class="relative">
				{#key controller}<canvas
						class="aspect-video w-full bg-slate-700"
						bind:this={canvas}
						aria-label="Live WebGL2 render"
						hidden={!active || !graphics}
					></canvas>{/key}
				{#if graphics && (active || result?.status === 'completed' || result?.reason === 'stopped')}
					<RenderFps
						history={sample?.kind === 'graphics' ? (sample.checkpoints ?? []) : []}
						average={sample && rate(sample)}
						{active}
					/>
				{/if}
			</div>
			<div class="grid gap-4 border-t border-slate-200 p-5">
				{#if result?.plan.mode === 'ram' && result.reason === 'allocation'}
					<p class="font-medium tabular-nums">
						{ramCoverage(result.plan.bytes, result.measured, result.plan.limitBytes)}
					</p>
					<RamAllocationNotice />
				{:else if sample}
					{#if active && (plan.mode === 'ram' || plan.mode === 'vram') && plan.bestEffort && plan.bytes !== undefined && sample.kind === 'buffer' && (plan.mode === 'vram' || sample.readyWorkers) && sample.allocatedBytes < plan.bytes}
						<p role="status" class="text-sm text-(--warm)">
							Allocation limit reached. Testing {mib(sample.allocatedBytes)} of {mib(plan.bytes)} requested.
						</p>
					{/if}
					<WorkloadMetrics
						{recent}
						{plan}
						{sample}
						{active}
						{memory}
						verified={result?.reason === 'verified'}
					/>
				{/if}
				{#if warning}<p role="alert">{warning}</p>{/if}
				{#if result}
					<p class="muted text-sm">
						{result.method} · {result.settings.backend}
						{#if !memory}· {result.reportedAdapter ?? 'Adapter details unavailable'}{/if}
					</p>
					{#if result.backgrounded}<p>
							Background run · Browser scheduling can affect rates. Repeat in a visible tab before
							comparing.
						</p>{/if}
					{#if graphics && (result.reason === 'timeout' || result.reason === 'allocation' || result.reason === 'execution' || result.reason === 'lost')}
						<p>
							The browser could not finish this graphics load. Try Light or reduce the resolution
							and rays per pixel.
						</p>
					{/if}
					{#if result.reason === 'unavailable'}<p>
							{memory
								? 'This test requires browser workers.'
								: graphics
									? 'WebGL2 could not start.'
									: 'WebGPU could not start. Try Spheres or Volumetric using WebGL2.'}
						</p>
					{:else if result.plan.mode === 'vram' && result.reason === 'allocation'}
						<p>
							WebGPU could not allocate the required buffers. {#if !result.measured}No GPU memory
								was verified.{/if} Try a smaller budget.
						</p>
					{:else if result.reason === 'protection'}
						<p>
							RAM setup stalled. The test stopped before verification. Try a smaller memory budget.
						</p>
					{:else if result.status === 'partial'}
						<p class="text-sm text-(--warm)" role="status">
							{#if result.plan.mode === 'ram' && result.plan.limitBytes}The memory reserve limited
								this run to {mib(result.plan.limitBytes)}.{:else}The browser could not allocate the
								full budget.{/if} All allocated bytes passed verification. The remaining memory was not
							tested.
						</p>
					{:else if result.status !== 'completed' && !(memory && result.reason === 'allocation')}<p>
							This run has no final rate. Some work may be unverified.
						</p>{/if}
				{/if}
				<div>
					{#if !active && !result}<p>{explanations[mode]}</p>{/if}
					<details>
						<summary>How verification works</summary>
						{#if plan.mode === 'spheres' || plan.mode === 'volume'}
							<p>
								About every {webgl.sampleIntervalMs}
								ms, {scenePixels} scene pixels must match within {webgl.rgbTolerance} RGB levels and the
								frame marker must match exactly. Latest render FPS and ms/frame use the last interval
								between checks, including readback. Average render FPS covers the run from the first matched
								frame. The graph shows up to 40 intervals and combines a short final interval with the
								previous one. The browser can render more frames than the screen displays.
							</p>
						{:else if plan.mode === 'ram' || plan.mode === 'vram'}
							<p>
								{#if plan.mode === 'ram'}Allocated counts buffers workers filled. Verified counts
									distinct bytes that matched on readback. Total compared includes repeat passes.{:else}Unique
									coverage counts each matched byte once. Both patterns must match across every
									allocated buffer to finish.{/if} Vigilum can’t tell you where the operating system kept
								that data or how much physical memory you have.
							</p>
						{:else}
							<p>
								WebGPU · {fmt(
									plan.mode === 'fixed' ? fixedCompute.rounds : computeRounds[plan.mode]
								)} integer rounds per value. Time includes submission, readback and comparisons. {mode ===
								'sustained'
									? 'Compare only Sustained runs with the same method version.'
									: mode === 'fixed'
										? 'Short runs can vary. Repeat under the same conditions before comparing results.'
										: ''}
							</p>
						{/if}
					</details>
					{#if result?.status === 'completed'}<SupportLink />{/if}
				</div>
			</div>
		</section>
	</div>
</main>

<style>
	form .hint {
		padding: 10px 12px;
		background: var(--paper);
		border-radius: 8px;
		font-size: 13px;
		line-height: 1.55;
	}
	form p,
	section p {
		font-size: 0.875rem;
		line-height: 1.5rem;
		color: var(--color-slate-600);
		overflow-wrap: anywhere;
	}
	button:enabled {
		cursor: pointer;
	}
	.problem {
		background: var(--color-amber-50);
		color: var(--color-amber-950);
	}
</style>
