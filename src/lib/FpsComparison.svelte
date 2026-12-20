<script lang="ts">
	import { untrack } from 'svelte';
	import { compareFps, type SavedRender } from './benchmarks/saved-render.ts';
	import { frameIntervals } from './benchmarks/gpu/frame-rate.ts';
	import { fmt } from './benchmarks/summary.ts';
	import RenderFps from './RenderFps.svelte';
	import Icon from './Icon.svelte';

	let { runs }: { runs: (SavedRender & { id: string })[] } = $props();
	let baseline = $state(untrack(() => runs[1].id));
	let comparison = $state(untrack(() => runs[0].id));
	const a = $derived(runs.find((r) => r.id === baseline));
	const b = $derived(runs.find((r) => r.id === comparison));
	const scale = $derived(
		Math.max(
			...[a, b].flatMap((r) => (r ? frameIntervals(r.history).map((point) => point.fps) : []))
		)
	);
</script>

<section class="panel grid min-w-0 gap-4 p-4" aria-label="Compare FPS">
	<div class="grid min-w-0 gap-3 sm:grid-cols-2">
		{#snippet options(other: string)}
			{#each runs as r, i (i)}
				<option value={r.id} disabled={r.id === other}>
					#{runs.length - i} · {r.option}{r.status === 'stopped'
						? ' · Stopped'
						: r.status === 'partial'
							? ' · Partial'
							: ''}
				</option>
			{/each}
		{/snippet}
		<label class="field">
			Baseline<select bind:value={baseline}>{@render options(comparison)}</select>
		</label>
		<label class="field">
			Comparison<select bind:value={comparison}>{@render options(baseline)}</select>
		</label>
	</div>
	{#if a && b}
		<div class="flex flex-wrap items-center justify-between gap-2">
			<strong>{compareFps(a, b)}</strong>
			<button
				class="inline-link flex min-h-11 items-center gap-2 text-sm"
				onclick={() => {
					[baseline, comparison] = [comparison, baseline];
				}}
			>
				<Icon name="swap" />Swap runs
			</button>
		</div>
		<div class="grid min-w-0 gap-3 sm:grid-cols-2">
			{#each [a, b] as r, i (i)}
				<div class="panel min-w-0 overflow-hidden">
					<div class="px-4 pt-4">
						<p class="muted">
							{i ? 'Comparison' : 'Baseline'} · {r.status}{r.backgrounded ? ' · Background' : ''}
						</p>
						<strong>
							{r.average === null ? 'No final average' : fmt(r.average) + ' average render FPS'}
						</strong>
						<p>{r.label}</p>
					</div>
					<RenderFps history={r.history} {scale} />
					<div class="muted border-t border-slate-200 p-4">
						<p>{r.settings}</p>
						{#if r.load}<p>{r.load}</p>{/if}
						<p>{r.scene} · {fmt(r.elapsedMs / 1000)} s rendered</p>
						<details>
							<summary class="inline-link py-2">Graphics adapter</summary>{r.adapter ??
								'Adapter details unavailable'}
						</details>
					</div>
				</div>
			{/each}
		</div>
		<p class="muted">
			Both charts use a 0–{scale.toFixed(1)} FPS scale. Each shows up to 40 recent intervals on its own
			timeline. Averages cover the full GPU run. Render FPS can exceed the display refresh rate.
		</p>
	{:else}
		<p role="status">A selected run is no longer in History. Choose another run.</p>
	{/if}
</section>

<style>
	section {
		overflow-wrap: anywhere;
		font-size: 14px;
	}
	strong {
		color: var(--brand);
		font-weight: 600;
		font-size: 16px;
	}
	.field,
	select {
		min-width: 0;
		width: 100%;
	}
</style>
