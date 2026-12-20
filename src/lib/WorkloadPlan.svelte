<script lang="ts">
	import type { Plan } from './benchmarks/workloads.ts';
	import {
		fixedCompute,
		videoMemory,
		quick,
		computeRounds,
		ramChunkBytes
	} from './benchmarks/methods.ts';
	import { fmt, mib } from './benchmarks/summary.ts';
	let { plan }: { plan: Plan } = $props();
	const time = $derived(
		'durationMs' in plan && plan.durationMs ? fmt(plan.durationMs / 1000) + ' s' : 'Until stopped'
	);
	const fields = $derived.by(() => {
		switch (plan.mode) {
			case 'spheres':
			case 'volume':
				return [
					['Resolution', plan.width + ' × ' + plan.height],
					['Duration', time],
					['Rays per pixel', plan.samples + '×'],
					['Steps per ray', fmt(plan.steps)],
					...(plan.mode === 'spheres' ? [['Spheres', fmt(plan.spheres)]] : [])
				];
			case 'ram':
				return [
					['Requested', mib(plan.bytes)],
					...(plan.limitBytes ? [['Allocation target', mib(plan.limitBytes)]] : []),
					['Duration', plan.policy === 'once' ? 'One pass' : time],
					['Workers', plan.workers],
					[
						'Memory chunks',
						fmt((plan.limitBytes ?? plan.bytes) / ramChunkBytes) + ' × ' + mib(ramChunkBytes)
					]
				];
			case 'vram': {
				const size = plan.bytes ?? quick.vram.bufferBytes;
				return [
					['Unique budget', mib(size)],
					[
						plan.bestEffort ? 'Maximum to compare' : 'Total to compare',
						mib(size * quick.vram.passes)
					],
					['Patterns', quick.vram.passes],
					['Transfer size', mib(videoMemory.transferBytes)]
				];
			}
			case 'fixed':
				return [
					['Batches', fixedCompute.batches],
					['Values per batch', fmt(fixedCompute.valuesPerBatch)],
					['Rounds per value', fmt(fixedCompute.rounds)],
					['Total values', fmt(fixedCompute.valuesPerBatch * fixedCompute.batches)]
				];
			default:
				return [
					['Duration', time],
					['Rounds per value', fmt(computeRounds[plan.mode])],
					['Batch size', plan.mode === 'timed' ? fmt(quick.gpu.valuesPerBatch) : 'Adaptive'],
					['Queue depth', plan.mode === 'timed' ? 1 : fixedCompute.queueDepth]
				];
		}
	});
</script>

<div class="plan">
	<div class="heading">
		<span>
			{plan.mode === 'ram'
				? 'Web Workers'
				: plan.mode === 'spheres' || plan.mode === 'volume'
					? 'WebGL2'
					: 'WebGPU'}
		</span>
		<h3>
			{plan.mode === 'spheres' || plan.mode === 'volume'
				? '3D rendering'
				: plan.mode === 'fixed'
					? 'Fixed calculation'
					: plan.mode === 'timed'
						? 'Timed calculation'
						: plan.mode === 'sustained'
							? 'Adaptive compute'
							: plan.mode === 'vram'
								? 'GPU readback'
								: 'Memory patterns'}
		</h3>
		<p>Planned workload</p>
	</div>
	<svg aria-hidden="true" viewBox="0 0 280 120" fill="none" stroke="currentColor" stroke-width="1">
		{#if plan.mode === 'spheres'}
			{#each [[95, 81, 24], [162, 60, 51], [238, 45, 13]] as [x, y, r] (x)}
				<g transform={'translate(' + x + ' ' + y + ') rotate(-24)'}>
					<circle {r} />
					{#each [0.24, 0.5, 0.72, 0.9] as k (k)}<ellipse rx={r * k} ry={r} />{/each}
					{#each [-0.8, -0.55, -0.28, 0, 0.28, 0.55, 0.8] as k (k)}<ellipse
							cy={r * k}
							rx={r * Math.sqrt(1 - k * k)}
							ry={r * 0.12}
						/>{/each}
				</g>
			{/each}
		{:else if plan.mode === 'volume'}
			{#each Array(24).keys() as i (i)}<path
					d={'M0 ' +
						(50 + i * 3) +
						' C80 ' +
						(170 - i * 3) +
						' 80 ' +
						(-90 + i * 8) +
						' 175 ' +
						(42 + i * 2) +
						' S240 ' +
						(75 - i * 3) +
						' 300 ' +
						(-20 + i * 6)}
				/>{/each}
		{:else if plan.mode === 'ram' || plan.mode === 'vram'}
			<g transform="matrix(1 -.38 1 .38 60 67)">
				{#each [40, 20, 0] as h (h)}
					<g transform={'translate(' + -h + ' ' + h + ')'}>
						<rect width="130" height="62" rx="3" fill="var(--tint)" />
						{#each Array(8).keys() as i (i)}<rect
								x={6 + 15 * i}
								y="10"
								width="11"
								height="34"
								rx="1"
							/>{/each}
						<path d="M6 55h118" stroke-width="7" stroke-dasharray="2 2" />
					</g>{/each}
			</g>
		{:else}
			{#each Array(7).keys() as i (i)}
				{#each Array(7).keys() as j (j)}
					<path
						transform={'translate(' + (158 + 14 * (i - j)) + ' ' + (12 + 7 * (i + j)) + ')'}
						d="M0 -6l12 6-12 6-12-6zM-12 0v6l12 6 12-6V0M0 6v6"
						fill="var(--tint)"
					/>
				{/each}{/each}
		{/if}
	</svg>
</div>
<dl>
	{#each fields as [label, value] (label)}<div>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>{/each}
</dl>

<style>
	.plan {
		position: relative;
		display: flex;
		align-items: center;
		overflow: hidden;
		background: var(--tint);
		color: var(--brand);
		min-height: 148px;
		border-block: 1px solid var(--line);
	}
	.heading p {
		font-size: 14px;
		margin-top: 4px;
		color: var(--muted);
	}
	.heading {
		max-width: 65%;
		padding: 20px;
		z-index: 1;
	}
	span {
		font-size: 14px;
		font-weight: 600;
		letter-spacing: 0.04em;
	}
	h3 {
		font-weight: 600;
		color: var(--ink);
		font-size: clamp(1.0625rem, 1.6vw, 1.25rem);
		letter-spacing: -0.035em;
	}
	svg {
		position: absolute;
		right: 0;
		width: 50%;
		height: 100%;
		opacity: 0.85;
		mask-image: linear-gradient(to right, transparent, #000 35%);
	}
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
		padding: 20px;
		gap: 16px;
		font-variant-numeric: tabular-nums;
	}
	dt {
		color: var(--muted);
		font-size: 14px;
	}
	dd {
		font-weight: 600;
		margin-top: 4px;
		overflow-wrap: anywhere;
	}
	@media (max-width: 480px) {
		.plan {
			min-height: 108px;
		}
		.heading {
			padding: 14px;
		}
		svg {
			right: 0;
			width: 43%;
		}
		dl {
			padding: 14px;
			grid-template-columns: repeat(2, 1fr);
		}
	}
</style>
