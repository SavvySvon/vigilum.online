<script lang="ts">
	let { cpu = false }: { cpu?: boolean } = $props();
</script>

<details class="-my-2">
	<summary>Tips for consistent results</summary>
	<ol
		class="list-decimal space-y-2 ps-5 pb-3 text-sm leading-5 text-slate-600 marker:text-teal-700"
	>
		<li>
			Pause other heavy tasks and wait for the device to settle. Keep this tab visible.
			{#if !cpu}
				On desktop, maximize this window and pause videos or animations on other screens. They can
				share GPU time with the test.
			{/if}
		</li>
		<li>
			Match the browser version, power mode and benchmark version.
			{#if cpu}Use the same render mode and worker count.{/if}
		</li>
		<li>
			Warm up once, then run five times with equal breaks. Sort the
			{cpu ? 'scores' : 'throughput values'} and compare the middle value (median) and the range.
		</li>
	</ol>
</details>
