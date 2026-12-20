<script lang="ts">
	import { frameIntervals, type Checkpoint } from './benchmarks/gpu/frame-rate.ts';
	import { fmt } from './benchmarks/summary.ts';

	let {
		history,
		average = null,
		active = false,
		scale
	}: {
		history: Checkpoint[];
		average?: number | null;
		active?: boolean;
		scale?: number;
	} = $props();

	const intervals = $derived(frameIntervals(history));
	const live = $derived(intervals.at(-1));
	const peak = $derived(Math.max(0, ...intervals.map((i) => i.fps)));
	const ceiling = $derived(scale ?? peak);
	const points = $derived.by(() => {
		if (!live) return '';
		const start = intervals[0].start;
		const x = (time: number) => (100 * (time - start)) / (live.end - start);
		return intervals
			.map((i) => {
				const y = 50 * (1 - i.fps / ceiling);
				return `${x(i.start)},${y} ${x(i.end)},${y}`;
			})
			.join(' ');
	});
</script>

{#if active}
	<div class="overlay tabular-nums">
		{#if live && average !== null}
			<dl aria-label="Render performance">
				<div>
					<dt>Latest render FPS</dt>
					<dd>{live.fps.toFixed(1)}</dd>
				</div>
				<div>
					<dt>Run avg. FPS</dt>
					<dd>{average.toFixed(1)}</dd>
				</div>
				<div>
					<dt>Latest ms/frame</dt>
					<dd>{live.frameMs.toFixed(2)}</dd>
				</div>
			</dl>
		{:else}Measuring render FPS…{/if}
	</div>
{/if}

{#if live}
	<figure aria-label="Render FPS history" class="tabular-nums">
		<figcaption>
			<strong>Render FPS</strong>
			<span>Peak interval {peak.toFixed(1)} FPS</span>
		</figcaption>
		<span class="sr-only">
			{intervals.length} intervals. Last interval {live.fps.toFixed(1)} FPS over {fmt(
				(live.end - live.start) / 1000
			)} seconds. Vertical scale from zero to {ceiling.toFixed(1)} FPS.
		</span>
		<svg viewBox="0 0 100 50" preserveAspectRatio="none" aria-hidden="true">
			<polygon points={points + ' 100,50 0,50'} fill="currentColor" opacity=".12" />
			<polyline
				{points}
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				vector-effect="non-scaling-stroke"
			/>
		</svg>
		<div class="axis">
			<span>{fmt(intervals[0].start / 1000)} s</span><span>{fmt(live.end / 1000)} s</span>
		</div>
		{#if active}
			<p class="mt-2">
				Render FPS counts finished frames. The browser updates the preview separately, so you may
				see fewer frames.
			</p>
		{/if}
	</figure>
{/if}

<style>
	.overlay {
		position: absolute;
		top: 10px;
		left: 10px;
		pointer-events: none;
		border-radius: 7px;
		background: rgb(4 14 24 / 82%);
		color: #d5e2eb;
		font-size: 12px;
		line-height: 1.3;
		padding: 7px 0;
		min-width: 100px;
		max-width: calc(100% - 20px);
		text-align: center;
	}
	dl {
		display: flex;
		align-items: end;
	}
	dl div {
		flex: 1 1 auto;
		padding: 0 10px;
		min-width: 68px;
	}
	dl div + div {
		border-left: 1px solid #ffffff38;
	}
	dd {
		font-size: 16px;
		color: white;
		font-weight: 600;
	}
	dl div:first-child dd {
		color: #64e1ca;
	}
	figure {
		padding: 14px 20px 12px;
		font-size: 13px;
		color: var(--muted);
	}
	figcaption,
	.axis {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px;
	}
	strong {
		color: var(--ink);
		font-size: 14px;
	}
	svg {
		width: 100%;
		height: 56px;
		margin: 10px 0 4px;
		overflow: visible;
		color: var(--brand);
		background: linear-gradient(transparent 49%, var(--line) 49% 51%, transparent 51%);
		border-bottom: 1px solid var(--line);
	}
	.axis {
		font-size: 12px;
	}
	@media (max-width: 480px) {
		.overlay {
			top: 6px;
			left: 6px;
			padding: 4px 0;
		}
		dl div {
			padding: 0 6px;
			min-width: 60px;
		}
		dd {
			font-size: 14px;
		}
	}
</style>
