<script lang="ts">
	import type { Evidence, Plan } from './benchmarks/workloads.ts';
	import { fmt, mib, metric } from './benchmarks/summary.ts';
	import { fixedCompute, MiB, quick } from './benchmarks/methods.ts';
	let {
		recent,
		plan,
		sample,
		active,
		verified,
		memory
	}: {
		recent: Evidence[];
		plan: Plan;
		sample: Evidence;
		active: boolean;
		verified: boolean;
		memory: boolean;
	} = $props();
	const progress = $derived.by(() => {
		if (plan.mode === 'fixed' && sample.kind === 'compute')
			return {
				label: 'Batches verified',
				value: sample.verifiedBatches,
				max: fixedCompute.batches,
				unit: ''
			};
		if (plan.mode === 'vram' && sample.kind === 'buffer')
			return {
				label: plan.bestEffort ? 'Allocated buffer readback' : 'Readback compared',
				value: sample.comparedBytes / MiB,
				max: (sample.allocatedBytes * quick.vram.passes) / MiB,
				unit: ' MiB'
			};
		if (plan.mode === 'ram' && sample.kind === 'buffer') {
			if (plan.policy !== 'hold')
				return {
					label: 'Verified against request',
					value: sample.uniqueBytes / MiB,
					max: plan.bytes / MiB,
					unit: ' MiB'
				};
			return {
				label: 'Time covered by all workers',
				value: (sample.commonMs ?? 0) / 1000,
				max: plan.durationMs / 1000,
				unit: ' s'
			};
		}
		if ('durationMs' in plan && plan.durationMs > 0)
			return {
				label: 'Time against target',
				value: sample.elapsedMs / 1000,
				max: plan.durationMs / 1000,
				unit: ' s'
			};
		return null;
	});
	function amount(e: Evidence) {
		return e.kind === 'compute'
			? e.verifiedValues
			: e.kind === 'buffer'
				? e.comparedBytes / MiB
				: 0;
	}
	const rates = $derived.by(() => {
		const values: number[] = [];
		// Adjacent reports only. Omit short final intervals dominated by timer precision.
		for (let i = 1; i < recent.length; i++) {
			const previous = recent[i - 1],
				current = recent[i];
			const elapsed = current.elapsedMs - previous.elapsedMs;
			if (elapsed >= 80) values.push((1000 * (amount(current) - amount(previous))) / elapsed);
		}
		return values;
	});
	const peak = $derived(Math.max(0, ...rates));
</script>

{#if progress}
	<div class="target" class:blocks={plan.mode === 'vram'}>
		<div>
			<strong>{progress.label}</strong><span>
				{fmt(progress.value)} / {fmt(progress.max)}{progress.unit}
			</span>
		</div>
		<progress
			style:--segments={quick.vram.passes}
			aria-label={progress.label}
			value={Math.min(progress.value, progress.max)}
			max={progress.max}
		></progress>
	</div>
{/if}
<dl class="primary grid grid-cols-2 gap-3 tabular-nums">
	<div>
		<dt>{verified ? 'Verified time' : 'Observed time'}</dt>
		<dd>{fmt(sample.elapsedMs)} ms</dd>
	</div>
	{#if verified || (active && sample.elapsedMs > 0)}
		<div>
			<dt>
				{sample.kind === 'graphics' ? 'Average' : active ? 'Running' : 'Calculated'}
				{sample.kind === 'graphics'
					? 'render rate'
					: sample.kind === 'compute'
						? 'throughput'
						: 'comparison rate'}
			</dt>
			<dd>{metric(sample)}</dd>
		</div>
	{/if}
</dl>
<dl class="metrics grid tabular-nums">
	{#if sample.kind === 'compute'}
		<div>
			<dt>Batches verified / submitted</dt>
			<dd>{fmt(sample.verifiedBatches)} / {fmt(sample.submittedBatches)}</dd>
		</div>
		<div>
			<dt>Values verified</dt>
			<dd>{fmt(sample.verifiedValues)}</dd>
		</div>
		<div>
			<dt>Values per batch</dt>
			<dd>
				{fmt(sample.minBatch)}{sample.maxBatch !== sample.minBatch
					? ' – ' + fmt(sample.maxBatch)
					: ''}
			</dd>
		</div>
		<div>
			<dt>Peak batches pending</dt>
			<dd>{sample.peakPending}</dd>
		</div>
	{:else if sample.kind === 'graphics'}
		<div>
			<dt>Frames sampled / finished</dt>
			<dd>{sample.matchedFrames} / {fmt(sample.frames)}</dd>
		</div>
		<div>
			<dt>Frames submitted</dt>
			<dd>{sample.submittedFrames}</dd>
		</div>
		<div>
			<dt>Scene pixels matched</dt>
			<dd>{fmt(sample.matchedPixels)}</dd>
		</div>
		<div>
			<dt>Longest sample gap</dt>
			<dd>{fmt(sample.longestGapMs)} ms</dd>
		</div>
	{:else}
		<div>
			<dt>{memory ? 'Verified (unique)' : 'Unique coverage'}</dt>
			<dd>{mib(sample.uniqueBytes)}</dd>
		</div>
		<div>
			<dt>Total compared</dt>
			<dd>{mib(sample.comparedBytes)}</dd>
		</div>
		<div>
			<dt>Allocated</dt>
			<dd>{mib(sample.allocatedBytes)}</dd>
		</div>
		<div>
			<dt>Full passes</dt>
			<dd>{fmt(sample.completedPasses)}</dd>
		</div>
		{#if memory}<div>
				<dt>Setup</dt>
				<dd>{fmt(sample.setupMs)} ms</dd>
			</div>
			<div>
				<dt>Workers ready</dt>
				<dd>{sample.readyWorkers}</dd>
			</div>
			{#if sample.commonMs !== undefined}<div>
					<dt>Shared worker time</dt>
					<dd>{fmt(sample.commonMs)} ms</dd>
				</div>{/if}
			<div>
				<dt>Data written</dt>
				<dd>{mib(sample.writtenBytes)}</dd>
			</div>{/if}
	{/if}
</dl>
{#if sample.kind === 'graphics'}<p>
		Time covers the first through the last matched frame. Finished frames include those between
		checks.
	</p>{/if}
{#if rates.length >= 5 && peak > 0 && (active || verified) && sample.kind !== 'graphics'}
	<figure>
		<figcaption>
			Recent {sample.kind === 'compute' ? 'verified values/s' : 'MiB compared/s'}
			<span>Chart peak {fmt(peak)}</span>
		</figcaption>
		<div class="bars" aria-hidden="true">
			{#each rates as value, i (i)}<i style:height={(value * 100) / peak + '%'}></i>{/each}
		</div>
		<p>Rates between reports, oldest to newest. Intervals under 80 ms are omitted.</p>
	</figure>
{/if}

<style>
	.primary {
		border-bottom: 1px solid var(--line);
		padding-bottom: 14px;
		color: var(--brand);
	}
	.metrics {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr));
		gap: 12px;
	}
	@media (min-width: 381px) {
		dl div {
			display: flex;
			flex-direction: column;
			justify-content: space-between;
		}
	}
	.target strong {
		font-weight: 600;
	}
	.metrics dd {
		font-size: 1rem;
		font-weight: 550;
	}
	.metrics dt {
		line-height: 1.35;
		margin-bottom: 4px;
	}
	@media (max-width: 380px) {
		.primary,
		.metrics {
			grid-template-columns: minmax(0, 1fr);
		}
		dl div {
			display: flex;
			justify-content: space-between;
			flex-wrap: wrap;
			gap: 2px 10px;
		}
	}

	.blocks {
		background: var(--tint);
		padding: 18px;
		border-radius: 10px;
	}
	.blocks progress {
		height: 32px;
		margin-top: 14px;
		mask-image: linear-gradient(to right, black calc(100% - 1.5px), transparent 0);
		mask-size: calc(100% / var(--segments)) 100%;
	}
	.target div,
	figcaption {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 12px;
		font-size: 14px;
		font-weight: 600;
	}
	span {
		font-variant-numeric: tabular-nums;
		color: var(--brand);
	}
	progress {
		display: block;
		height: 10px;
		margin-top: 6px;
	}
	figure {
		background: var(--tint);
		padding: 16px;
		border-radius: 10px;
	}
	.bars {
		height: 60px;
		display: flex;
		align-items: end;
		justify-content: flex-end;
		gap: 1%;
		margin: 14px 0 8px;
		border-bottom: 1px solid var(--brand);
		background: repeating-linear-gradient(to top, transparent 0 24%, var(--line) 24% 25%);
	}
	i {
		background: var(--brand);
		border-radius: 2px 2px 0 0;
		flex: 1;
	}
	p {
		font-size: 13px;
		color: var(--muted);
	}
	dt {
		font-size: 0.875rem;
		line-height: 1.5rem;
		color: var(--color-slate-600);
		overflow-wrap: anywhere;
	}
	dd {
		font-size: clamp(1rem, 1.7vw, 1.125rem);
		font-weight: 600;
		letter-spacing: -0.025em;
		overflow-wrap: anywhere;
	}
</style>
