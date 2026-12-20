<script lang="ts">
	import { openResource } from '#lib/benchmarks/availability.ts';
	import { useRun } from '#lib/run.svelte.ts';
	import { saveNotice, histories, download } from '#lib/benchmarks/history.ts';
	import { onMount } from 'svelte';
	import { cpu, renderTotals } from '#lib/benchmarks/methods.ts';
	import { reportedProcessors, startCpu, type Progress } from '#lib/benchmarks/cpu/session.ts';
	import { probes, tileBounds, type Mode } from '#lib/benchmarks/cpu/verification.ts';
	import SupportLink from '#lib/SupportLink.svelte';
	import Icon from '#lib/Icon.svelte';
	import RunControls from '#lib/RunControls.svelte';
	import BenchmarkTips from '#lib/BenchmarkTips.svelte';
	import { cpuMessages, points, secondsLabel } from '#lib/benchmarks/summary.ts';
	import type { CpuResult } from '#lib/benchmarks/cpu/result.ts';

	const modes = ['standard', 'extreme', 'continuous'] as const;
	const labels = { standard: 'Standard', extreme: 'Extreme', continuous: 'Continuous' };
	const notes = {
		standard: `Fixed render · ${cpu.standard.samplesPerPixel} samples per pixel`,
		extreme: `Longer render · ${cpu.extreme.samplesPerPixel.toLocaleString('en-US')} samples per pixel`,
		continuous: 'Repeats until stopped · no score'
	};

	const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
	let canvas: HTMLCanvasElement;
	let overlay: HTMLCanvasElement;
	let mode = $state<Mode>('standard');
	let preview = $state(true);
	let reported = $state<number | null>(null);
	let requested = $state(1);
	let tileCount = $derived(renderTotals(cpu[mode]).tiles);
	let max = $derived(Math.min(reported ?? 1, tileCount));
	let active = $state(false);

	let live = $state.raw<Progress | null>(null);
	let result = $state.raw<CpuResult | null>(null);
	let displayMode = $derived(result?.observation.mode ?? mode);
	let scene = $derived(cpu[displayMode]);
	let storageNotice = $state('');
	let failure = $state('');

	let mounted = $state(false);
	let stop: ReturnType<typeof startCpu> | undefined;
	const startup = useRun(
		() => active,
		() => stop?.(),
		false
	);
	let canvasShown = $derived(
		active ? mode !== 'continuous' || preview : result?.observation.preview
	);
	let tiles = $derived(live?.tiles ?? result?.observation.tiles ?? 0);
	let samples = $derived(live?.samples ?? result?.observation.primarySamples ?? 0);
	let seconds = $derived((live?.elapsedMs ?? result?.observation.elapsedMs ?? 0) / 1000);
	let frames = $derived(live?.frames ?? result?.observation.frames ?? 0);
	let rate = $derived(
		active
			? seconds > 0 && samples
				? samples / seconds
				: null
			: result?.calculated.primarySamplesPerSecond
	);
	let status = $derived(
		active
			? live?.elapsedMs == null
				? 'Preparing'
				: 'Rendering'
			: result
				? cpuMessages[result.observation.reason]
				: 'Ready to render'
	);

	onMount(() => {
		reported = reportedProcessors();
		requested = max;

		mounted = true;

		return () => {
			mounted = false;

			stop?.('hidden');
		};
	});

	function start() {
		if (!mounted || active || !Number.isInteger(requested) || requested < 1 || requested > max)
			return;
		const show = mode !== 'continuous' || preview;
		const image = show ? openResource(() => canvas.getContext('2d')) : null;
		const markers = show ? openResource(() => overlay.getContext('2d')) : null;
		if (show && (!image || !markers)) {
			failure = 'Canvas preview is unavailable. Try Continuous with the worker preview turned off.';
			return;
		}
		failure = '';
		result = null;
		live = null;
		storageNotice = '';
		function resetPreview() {
			image?.clearRect(0, 0, canvas.width, canvas.height);
			markers?.clearRect(0, 0, overlay.width, overlay.height);
		}
		resetPreview();
		const save = histories.cpu.prepareSave();
		active = true;

		stop = startCpu(
			{ mode, preview: show, reportedProcessors: reported, requestedWorkers: requested },
			{
				resetPreview,
				paint: (region, pixels) =>
					image?.putImageData(
						new ImageData(pixels, region.width, region.height),
						region.x,
						region.y
					),
				progress: (state) => {
					live = state;
					if (!markers || !show) return;
					markers.clearRect(0, 0, overlay.width, overlay.height);
					state.active.forEach((tile, worker) => {
						if (tile === null) return;
						const { x, y, width, height } = tileBounds(tile, mode);
						markers.fillStyle = `hsl(${(worker * 137 + 156) % 360} 95% 72%)`;
						markers.fillRect(x, y, width, height);
					});
				},
				finished: (record) => {
					markers?.clearRect(0, 0, overlay.width, overlay.height);
					active = false;
					live = null;
					result = record;
					void save(record).then((saved) => {
						if (mounted && result === record) storageNotice = saveNotice(saved);
					});
				}
			}
		);
	}
</script>

<main class="wrap page">
	<h1>CPU render</h1>
	<p>Choose Standard or Extreme for a score. Use Continuous to keep rendering until you stop.</p>

	<div class="test-layout" class:running={active} class:finished={!!result}>
		<form
			class="panel grid p-5"
			oninput={() => {
				if (!active) {
					result = null;
					failure = '';
					storageNotice = '';
				}
			}}
			onsubmit={(event) => {
				event.preventDefault();
				start();
			}}
		>
			<RunControls
				{active}
				disabled={!mounted}
				label={result ? 'Run again' : 'Start render'}
				onstop={() => stop?.()}
			/>
			<fieldset class="grid min-w-0 gap-2" disabled={active} class:compact={active}>
				<legend class="mb-2">Workload</legend>
				{#each modes as option (option)}
					<label
						class="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 p-3 has-checked:border-teal-700 has-checked:bg-teal-50"
					>
						<input
							class="size-4 shrink-0 accent-teal-800"
							type="radio"
							name="mode"
							value={option}
							bind:group={mode}
						/>
						<span>
							<span class="block font-semibold">{labels[option]}</span><span
								class="text-sm text-slate-600"
							>
								{notes[option]}
							</span>
						</span>
					</label>
				{/each}
				{#if mode === 'continuous'}
					<label class="flex items-center gap-2 py-2 text-sm">
						<input type="checkbox" class="size-4 accent-teal-800" bind:checked={preview} />Show
						worker preview
					</label>
				{/if}
				<label class="mt-2 flex items-center justify-between gap-2 font-medium">
					Workers
					<input
						type="number"
						required
						min="1"
						{max}
						class="w-24 rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
						bind:value={requested}
					/>
				</label>
				<p class="text-sm text-slate-600">
					{reported === null
						? 'Processor count unavailable'
						: `${reported} logical processors reported by your browser.`}
				</p>
				{#if mode !== 'continuous'}<BenchmarkTips cpu />{/if}
			</fieldset>

			{#if startup()}<p class="muted" role="status">{startup()}</p>{/if}
			{#if active}
				<div class="run-context">
					<span>{labels[mode]} · {requested} {requested === 1 ? 'worker' : 'workers'}</span>
					<strong>{seconds ? secondsLabel(seconds) : 'Preparing'}</strong>
				</div>
			{/if}
			{#if failure}<p role="alert">{failure}</p>{/if}
		</form>

		<section class="panel overflow-hidden" aria-label="Render monitor">
			<div class="monitor-title">
				<h2><Icon name="CPU" size={22} />{labels[displayMode]} · {scene.width} × {scene.height}</h2>
				<span class="tag" data-status={result?.status} role="status">{status}</span>
			</div>
			{#if result && result.calculated.index !== null}
				<div class="score">
					<div class="run-context">
						<span>Render index</span>
						<strong>{points(result.calculated.index)}</strong>
					</div>
					<p>1,000 ÷ render seconds · Uses unrounded time</p>
					{#if result.observation.backgrounded}
						<p>Background run · Repeat with this tab visible before comparing.</p>
					{/if}
				</div>
			{/if}
			<div
				style:aspect-ratio={scene.width + ' / ' + scene.height}
				class="relative flex items-center justify-center bg-[#444e58] text-center text-white"
				class:idle={!active && !result}
			>
				<canvas
					bind:this={canvas}
					width={scene.width}
					height={scene.height}
					hidden={!canvasShown}
					class="absolute inset-0 size-full"
					aria-label="Rendered CPU tiles"
				></canvas>
				<canvas
					bind:this={overlay}
					width={scene.width}
					height={scene.height}
					hidden={!canvasShown}
					class="absolute inset-0 size-full"
					aria-hidden="true"
				></canvas>
				{#if !canvasShown}
					<div class="grid justify-items-center px-3">
						{#if !active && !result}<div class="mb-4 text-teal-200">
								<Icon name="CPU" size={48} />
							</div>{/if}
						<p class="mb-1 font-semibold sm:text-lg">
							{active || result ? 'Preview off' : 'Render preview'}
						</p>
						<p class="text-sm text-[#e2e8f0]">
							{active || result
								? 'Pixels checked inside each worker.'
								: `${number.format(renderTotals(cpu[mode]).primarySamples)} primary samples${mode === 'continuous' ? ' per pass' : ''}`}
						</p>
					</div>
				{/if}
			</div>
			<div class="p-4">
				{#if storageNotice}<p role="alert" class="muted mb-3">{storageNotice}</p>{/if}
				{#if active || result}
					<div class="flex flex-wrap justify-between gap-2 text-sm text-slate-600 tabular-nums">
						<span>
							{number.format(tiles)} tiles checked · {frames} full {frames === 1
								? 'pass'
								: 'passes'}
						</span>
						<span>
							{live?.ready ?? result?.observation.readyWorkers ?? 0} / {result?.observation
								.requestedWorkers ?? requested} workers ready
						</span>
					</div>
					<progress
						aria-label="Tiles checked in frame"
						class="my-2 block h-2 w-full accent-teal-700"
						max={tileCount}
						value={displayMode === 'continuous' ? tiles % tileCount : tiles}
					></progress>
					<dl class="grid grid-cols-2 gap-3 pt-2 text-sm text-slate-600 sm:grid-cols-3">
						<div>
							<dt>Elapsed</dt>
							<dd>{seconds > 0 ? secondsLabel(seconds) : '—'}</dd>
						</div>
						<div>
							<dt>{active ? 'Live samples/s' : 'Primary samples/s'}</dt>
							<dd>{rate ? number.format(rate) : '—'}</dd>
						</div>
						<div>
							<dt>Matched probes</dt>
							<dd>{live?.matchedProbes ?? result?.observation.matchedProbes ?? '—'}</dd>
						</div>
					</dl>
					{#if result}
						{#if result.observation.tilesByWorker && result.observation.tiles}
							{@const counts = result.observation.tilesByWorker}
							<details class="mt-3 text-sm text-slate-600">
								<summary class="cursor-pointer font-medium text-slate-800">
									Verified tiles by worker · {counts.filter((n) => n > 0).length} of {counts.length} contributed
								</summary>
								<p class="my-2">
									Faster workers can take more tiles. Tiles vary in cost, so these counts do not
									measure core utilization.
								</p>
								<dl
									class="grid max-h-52 grid-cols-1 gap-x-5 gap-y-1 overflow-y-auto tabular-nums sm:grid-cols-2 lg:grid-cols-3"
								>
									{#each counts as count, i (i)}
										<div class="flex justify-between gap-2 border-b border-slate-200 py-1">
											<dt>Worker {i + 1}</dt>
											<dd class="font-medium text-slate-800">{number.format(count)}</dd>
										</div>
									{/each}
								</dl>
							</details>
						{/if}
						{#if result.observation.backgrounded && result.calculated.index === null}
							<p class="mt-3 text-sm text-slate-600">
								Background run · Time includes any browser slowdowns or pauses. Repeat with this tab
								visible before comparing scores.
							</p>
						{/if}
						<div
							class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4"
						>
							{#if result.calculated.index !== null}
								<p class="max-w-prose text-sm leading-5 text-slate-600">
									{result.settings.id} · {number.format(result.observation.primarySamples)} primary samples.
									Compare the median of five runs with the same mode, version and worker count. Other
									apps can lower this score.
								</p>
							{:else}<p class="text-sm text-slate-600">
									{displayMode === 'continuous'
										? 'Continuous runs have no score.'
										: 'No score · The render did not finish verification.'}
								</p>{/if}
							<button
								type="button"
								class="action secondary"
								onclick={() => result && download(result)}
							>
								<Icon name="download" />Export JSON
							</button>
						</div>
						{#if result.status === 'completed'}<SupportLink />{/if}
					{/if}
				{:else}
					<p class="text-sm text-slate-600">
						Each colored tile shows where a worker is rendering. Gray areas are waiting for verified
						pixels.
					</p>
				{/if}
			</div>
		</section>
	</div>
	<details class="my-5 text-sm leading-6 text-slate-600">
		<summary class="cursor-pointer font-semibold text-slate-800">
			How this render is verified and scored
		</summary>
		<p class="mt-2 max-w-3xl">
			Workers check tile sizes, sample counts, finite pixel values and {probes(displayMode).length} known
			scene pixels per frame. Each worker also renders a small reference scene periodically. These checks
			sample the output and cannot certify hardware health.
		</p>
		<p class="mt-2 max-w-3xl">
			Timing starts when all workers are ready, at first dispatch, and ends when the last checked
			reply arrives. Index = 1,000 ÷ render seconds. Compare matching modes, method versions and
			settings only. Queued tiles count only after verification. Browser scheduling, power settings
			and other apps affect the time. A faster render means higher throughput for this scene. It
			does not measure CPU utilization. Continuous repeats without points. Switching tabs keeps the
			workers running if the browser allows it. Leaving this page stops the render.
		</p>
	</details>
</main>

<style>
	.score {
		background: var(--tint);
		padding: 14px 20px;
		font-size: 0.875rem;
		color: var(--muted);
	}
	.score strong {
		font-size: 1.25rem;
		color: var(--brand);
	}
	.score p {
		margin-top: 4px;
	}
	.idle {
		background-color: #182d36;
		background-image:
			radial-gradient(ellipse, #182d36 18%, transparent 92%),
			linear-gradient(#81dbc516 1px, transparent 1px),
			linear-gradient(90deg, #81dbc516 1px, transparent 1px);
		background-size:
			100% 100%,
			24px 24px,
			24px 24px;
		background-position: center;
	}

	button:enabled {
		cursor: pointer;
	}
	dd {
		font-size: clamp(1rem, 1.7vw, 1.125rem);
		font-weight: 600;
		color: var(--ink);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
</style>
