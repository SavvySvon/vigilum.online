<script lang="ts">
	let { mode = 'ram' }: { mode?: 'ram' | 'combined' | 'quick' } = $props();
</script>

<div role="status" class="rounded-lg bg-(--alert) p-4 text-sm leading-6">
	<strong>The browser could not allocate the full RAM budget.</strong>
	<p>
		Only fully initialized buffers count as allocated. RAM verification never started.
		{#if mode === 'combined'}Combined stopped the other workloads.{/if}
	</p>
	<p class="mt-2">
		Browser or system memory limits can cause this. It does not mean your RAM is faulty.
	</p>
	<p class="mt-2">
		{mode === 'quick'
			? 'Close unused apps before retrying.'
			: 'Try a smaller budget or close unused apps before retrying.'} Leave room for your browser and
		operating system.
	</p>
</div>
