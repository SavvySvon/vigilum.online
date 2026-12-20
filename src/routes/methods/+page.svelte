<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		cpu,
		webgl,
		scenePixels,
		fixedCompute,
		MiB,
		quick,
		ramChunkBytes,
		videoMemory,
		renderTotals
	} from '#lib/benchmarks/methods.ts';

	import { graphicsVersions, maxBatchValues } from '#lib/benchmarks/workloads.ts';
	import { probes } from '#lib/benchmarks/cpu/verification.ts';
	const integer = new Intl.NumberFormat('en-US');
	const methods = [
		{
			title: 'Comparing runs',
			detail:
				'Keep the test tab visible. Match the browser version, test version, power mode and worker count across runs. Close other demanding apps first.',
			measure:
				'For fixed workloads, warm up once, then record five runs with equal breaks. Compare the median and range. Repeat in a fresh session. If the ranges overlap or the medians shift substantially, avoid ranking the devices.'
		},
		{
			title: 'CPU render',
			detail: `Standard uses a ${cpu.standard.width} × ${cpu.standard.height} scene with ${integer.format(renderTotals(cpu.standard).primarySamples)} primary samples. Extreme uses ${integer.format(renderTotals(cpu.extreme).primarySamples)}. Both require every tile and ${probes('standard').length} reference pixels to pass.`,
			measure:
				'Timing starts at the first dispatch to ready workers and ends with the final verified tile reply. The score is 1,000 divided by render seconds. Continuous keeps rendering until stopped and awards no score.'
		},
		{
			title: 'WebGPU compute',
			detail: `The fixed test (${fixedCompute.id}) performs ${integer.format(fixedCompute.rounds)} rounds per value and compares all ${integer.format(fixedCompute.valuesPerBatch * fixedCompute.batches)} integer outputs across ${fixedCompute.batches} batches with a CPU reference.`,
			measure: `Timing covers submission, readback and comparison. The CPU prepares the reference before timing starts. Timed uses one batch at a time. Fixed and Sustained queue up to ${fixedCompute.queueDepth} batches. Sustained adjusts batch size up to ${integer.format(maxBatchValues)} values per batch or a lower device limit. Each rate counts verified values per second.`
		},
		{
			title: 'WebGL2 rendering',
			detail: `Spheres (${graphicsVersions.spheres}) move in straight lines and rebound at the edges. The renderer marches each ray up to the step limit, then checks unresolved rays for an exact sphere intersection. Each hit includes a reflection and a shadow test. Volumetric liquid (${graphicsVersions.volume}) samples a moving density field at every depth step. At the start, about every ${webgl.sampleIntervalMs / 1000} s and at the end, ${scenePixels} scene pixels must match a CPU calculation within ${webgl.rgbTolerance} RGB levels. A frame marker must match exactly. If more than ${webgl.maxFrameGapMs / 1000} seconds pass between checks, the test times out.`,
			measure:
				'Render FPS counts finished frame intervals between matched samples, including readback time. A GPU fence confirms completion before each frame counts. Only sampled pixels are checked. The preview updates separately from rendering.'
		},
		{
			title: 'Reading the FPS graph',
			detail:
				'The latest interval gives render FPS and mean milliseconds per frame. The average rate uses the entire timed render. The graph shows up to 40 recent intervals and merges a short final interval into the previous one.',
			measure:
				'Compare the same scene version, settings and duration in a visible tab. Values are rounded for display. The JSON keeps the measured times and counts. Neither render FPS nor CPU points has a preset maximum.'
		},
		{
			title: 'Memory',
			detail: `RAM budgets use ${ramChunkBytes / MiB} MiB increments. Exact requires the full request. For requests of 1 GiB or more, Best effort lowers the target if needed to leave 20% of the available RAM you entered or 1 GiB free, whichever is larger. It stops growing at the target or the first allocation refusal and checks the initialized chunks. Partial means the checks passed on a smaller allocation. WebGPU checks ${quick.vram.passes} patterns across all allocated buffers. VRAM defaults to Exact. Best effort adds buffers in ${videoMemory.stepBytes / MiB} MiB steps. Choose ${videoMemory.stepBytes / MiB}–${videoMemory.maxBytes / MiB} MiB in GPU tests. Quick Check requires the full ${quick.vram.bufferBytes / MiB} MiB.`,
			measure:
				'In RAM and Combined, Auto selects resizable buffers from 16 GiB when supported. Otherwise it uses fixed buffers. Match buffer types when comparing rates. Each chunk stays at its full size. Workers write patterns and compare them in blocks. A timed hold starts after setup and requires a complete pass from every worker. GPU memory uses two readback passes. Unique coverage counts each byte once, even when checked repeatedly. The browser decides where buffers reside.'
		},
		{
			title: 'Quick Check',
			detail: `Checks run in sequence. A short CPU render precedes an ${quick.gpu.durationMs / 1000}-second graphics target, a WebGPU memory check and a ${quick.ram.durationMs / 1000}-second RAM budget.`,
			measure:
				'When WebGPU is unavailable, Quick Check tries WebGL2 and skips the GPU memory step. Unavailable checks are listed separately. A verification error ends the run. Setup and the speed of your device affect total time.'
		},
		{
			title: 'Combined load',
			detail:
				'CPU, graphics and RAM must all report verified progress. The interval starts with the last component to pass its first check. It ends at the last point all three tests have verified. This does not establish continuous hardware utilization.',
			measure:
				'The timer starts after the first full RAM pass and the first CPU and graphics checks. When the timer ends, each workload finishes its current pass or sample. Total time includes setup and finishing. Each rate covers its component’s own run. A failure in any component prevents completion. There is no combined score.'
		}
	];
</script>

<main class="wrap page" style="max-width:880px">
	<h1>Benchmark methods</h1>
	<p>See what each test measures, how output is checked and which results you can compare.</p>

	{#each methods as method (method.title)}
		<section class="grid gap-3 border-b border-slate-200 py-7 sm:grid-cols-[12rem_1fr] sm:gap-6">
			<h2>{method.title}</h2>
			<div class="muted space-y-3 leading-7">
				<p>{method.detail}</p>
				<p>{method.measure}</p>
			</div>
		</section>
	{/each}

	<p class="mt-8 max-w-prose text-sm leading-6 text-slate-600">
		A completed check applies only to the workload and data verified. Browser results cannot certify
		hardware health, measure component temperatures or guarantee full utilization. Power settings,
		background tasks, thermal limits and browser scheduling can change the result. Check the
		<a class="inline-link" href={resolve('/safety')}>safety guidance</a> before repeating a test.
	</p>
	<a class="inline-link mt-6 inline-block" href={resolve('/quick')}>Open Quick Check →</a>
</main>
