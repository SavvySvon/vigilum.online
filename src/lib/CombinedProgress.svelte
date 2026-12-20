<script lang="ts">
	import { onMount } from 'svelte';
	import { timeouts } from './benchmarks/methods.ts';
	import { fmt, mib } from './benchmarks/summary.ts';
	import type { Coverage, Memory } from './benchmarks/workloads.ts';

	let {
		coverage,
		ram,
		seconds,
		runAt,
		testingAt,
		verifiedMs,
		pending
	}: {
		coverage: Coverage | null;
		ram: Memory;
		seconds: number;
		runAt: number;
		testingAt: number | null;
		verifiedMs: number;
		pending: string[];
	} = $props();

	let now = $state(performance.now());
	onMount(() => {
		const clock = window.setInterval(() => {
			now = performance.now();
		}, 200);
		return () => window.clearInterval(clock);
	});

	const elapsed = $derived(Math.max(0, now - runAt));
	const timed = $derived(testingAt === null ? 0 : Math.max(0, now - testingAt));
	const target = $derived(seconds * 1000);
	const allocated = $derived(coverage?.allocatedBytes ?? 0);
	const allocating = $derived(
		!coverage || (ram.bestEffort ? !coverage.readyWorkers : coverage.readyWorkers < ram.workers)
	);
	const stage = $derived.by(() => {
		if (testingAt === null) return allocating ? 'Allocating RAM' : 'Initial verification';
		if (!target) return 'Testing until stopped';
		return timed >= target || verifiedMs >= target ? 'Finishing' : 'Timed testing';
	});
	const duration = (ms: number) => fmt(Math.floor(ms / 100) / 10) + ' s';
</script>

<div class="grid gap-2 text-sm tabular-nums">
	<div class="flex flex-wrap items-baseline justify-between gap-1">
		<strong role="status" class="text-base">{stage}</strong>
		<span class="muted" role="timer">{Math.floor(elapsed / 1000)} s elapsed</span>
	</div>
	{#if stage === 'Allocating RAM'}
		<progress aria-label="RAM allocated" max={ram.limitBytes ?? ram.bytes} value={allocated}
		></progress>
		<p>{mib(allocated)} of {mib(ram.limitBytes ?? ram.bytes)} allocated</p>
		<p class="muted">
			CPU and graphics can run while RAM fills. Setup time is separate from verified time.
		</p>
	{:else if stage === 'Initial verification'}
		<progress aria-label="First RAM pass" max={allocated || 1} value={coverage?.uniqueBytes ?? 0}
		></progress>
		<p>{mib(coverage?.uniqueBytes ?? 0)} of {mib(allocated)} verified</p>
		<p class="muted">
			{coverage?.completedPasses
				? 'Waiting for the first CPU and graphics checks to finish.'
				: 'Checking all allocated RAM before counting shared test time.'}
		</p>
	{:else}
		{#if stage !== 'Finishing'}
			{#if target}
				<progress aria-label="Test timer" max={target} value={timed}></progress>
				<p>
					{duration(timed)} of {seconds} s &middot; {fmt(verifiedMs / 1000)} s verified together
				</p>
			{:else}
				<p>{duration(timed)} running &middot; {fmt(verifiedMs / 1000)} s verified together</p>
			{/if}
			<p class="muted">
				Verified time advances when all three tests report a check. RAM reports after each full
				pass.
			</p>
		{:else}
			<p>{seconds} s timer ended &middot; {fmt(verifiedMs / 1000)} s verified together</p>
			{#if pending.includes('RAM') && coverage && allocated}
				{@const checked = coverage.comparedBytes - coverage.completedPasses * allocated}
				<progress aria-label="Current RAM pass" max={allocated} value={checked}></progress>
				<p>
					RAM pass {coverage.completedPasses + 1} &middot; {mib(checked)} of {mib(allocated)} checked
				</p>
			{/if}
			<p class="muted">
				{pending.length
					? 'Waiting for ' +
						new Intl.ListFormat('en').format(pending) +
						'. Let the remaining checks finish to get a result.'
					: 'Checking results.'}
			</p>
		{/if}
	{/if}
	{#if testingAt === null}
		<p class="muted text-xs">
			{Math.max(0, Math.ceil((timeouts.setupMs - elapsed) / 1000))} s left before setup timeout
		</p>
	{/if}
</div>

<style>
	progress {
		width: 100%;
		height: 8px;
		accent-color: var(--primary);
	}
</style>
