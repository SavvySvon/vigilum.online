<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from './Icon.svelte';

	let {
		active,
		disabled,
		label,
		onstop
	}: {
		active: boolean;
		disabled: boolean;
		label: string;
		onstop: () => void;
	} = $props();
</script>

{#if active}
	<button
		type="button"
		class="action stop"
		onclick={onstop}
		{@attach (button: HTMLButtonElement) => button.focus()}
	>
		<Icon name="stop" />Stop
	</button>
{:else}
	<div class="run-start">
		<button type="submit" class="action" {disabled}>
			<Icon name="play" />{label}
		</button>
	</div>

	<p class="safety">
		Heavy loads can cause overheating, crashes or damage. Save your work and monitor temperatures
		separately. Review <a class="inline-link" href={resolve('/safety')}>testing safety</a> and start
		only if you accept the <a class="inline-link" href={resolve('/terms')}>Terms</a>.
	</p>
{/if}
