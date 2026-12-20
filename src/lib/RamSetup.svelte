<script lang="ts">
	import { onMount } from 'svelte';
	import { timeouts } from './benchmarks/methods.ts';
	const started = performance.now();
	let seconds = $state(0);
	onMount(() => {
		const timer = window.setInterval(() => {
			seconds = Math.floor((performance.now() - started) / 1000);
		}, 250);
		return () => window.clearInterval(timer);
	});
</script>

<p class="muted tabular-nums" role="timer">
	Allocating RAM · {seconds} s elapsed · {Math.max(0, timeouts.setupMs / 1000 - seconds)} s until setup
	timeout
</p>
