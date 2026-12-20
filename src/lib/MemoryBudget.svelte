<script lang="ts">
	import { MiB, ramChunkBytes } from './benchmarks/methods.ts';
	import { ramSize } from './ram-setup.ts';
	import { mib } from './benchmarks/summary.ts';
	import { onMount } from 'svelte';
	import {
		canUseResizable,
		ramTarget,
		useResizable,
		type BufferChoice,
		confirmationBytes,
		type memoryBudget
	} from './benchmarks/plans.ts';
	let {
		amount = $bindable(),
		availableGiB = $bindable(),
		ramBytes,
		bufferChoice = $bindable('auto'),
		unit = $bindable(1),
		budget,
		bestEffort = $bindable(false),
		combined = false
	}: {
		amount: number;
		availableGiB?: number;
		ramBytes: number;
		bufferChoice: BufferChoice;
		unit?: number;
		budget: ReturnType<typeof memoryBudget>;
		bestEffort?: boolean;
		combined?: boolean;
	} = $props();
	let supported = $state(false);
	onMount(() => {
		supported = canUseResizable;
	});
	const increment = $derived(ramChunkBytes / MiB / unit);
	const large = $derived(budget.valid && budget.bytes >= confirmationBytes);
	const alternative = $derived(
		large && !bestEffort && !ramBytes ? ramTarget(budget.bytes, availableGiB, true) : 0
	);
</script>

<div class="col-span-full grid min-w-0 grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3">
	<label class="field">
		{combined ? (unit === 1 ? 'RAM (MiB)' : 'RAM (GiB)') : 'Memory budget'}
		<input type="number" min={increment} step={increment} required bind:value={amount} />
	</label>
	<label class="field">
		Unit<select
			value={unit}
			onchange={(event) => {
				const next = Number(event.currentTarget.value);
				if (Number.isFinite(amount)) amount = (amount * unit) / next;
				unit = next;
			}}
		>
			<option value={1}>MiB</option><option value={1024}>GiB</option>
		</select>
	</label>
</div>
{#if !budget.valid}
	<p class="muted col-span-full" role="alert">
		Use steps of {increment}
		{unit === 1 ? 'MiB' : 'GiB'}. Try {budget.lower / (unit * MiB)} or {budget.upper /
			(unit * MiB)}.
	</p>
{/if}
<div class="col-span-full grid min-w-0 gap-2">
	<div class="grid gap-3" class:paired={large}>
		<label class="field">
			RAM allocation<select bind:value={bestEffort} aria-describedby="allocation-hint">
				<option value={false}>Exact</option><option value={true}>Best effort</option>
			</select>
		</label>
		{#if large}
			<label class="field">
				Available RAM (GiB)
				<input
					type="number"
					required
					min="0"
					step="any"
					bind:value={availableGiB}
					aria-describedby="available-help"
				/>
			</label>
		{/if}
	</div>
	<p id="allocation-hint" class="muted">
		{bestEffort
			? 'Automatically lower the target if needed.'
			: 'Start only if the full amount fits.'}
	</p>
	{#if large}
		<p id="available-help" class="muted">
			Enter the RAM available now, rounded down. On Windows, check Task Manager &rarr; Performance
			&rarr; Memory &rarr; Available.
		</p>
		{#if availableGiB !== undefined}
			<p role="status" class="rounded-lg bg-(--tint) px-3 py-2 text-sm" class:blocked={!ramBytes}>
				{#if ramBytes > 0}
					<strong>{bestEffort ? 'Test up to' : 'Test'} {ramSize(ramBytes)}</strong>{ramBytes <
					budget.bytes
						? ' of ' + ramSize(budget.bytes) + ' requested'
						: ''}.
				{:else if alternative}
					{ramSize(budget.bytes)} would leave too little RAM free. Choose
					<strong>Best effort</strong>
					to test up to <strong>{ramSize(alternative)}</strong>.
				{:else}
					Too little RAM is available. Close unused apps and check again.
				{/if}
			</p>
		{/if}
		<p class="text-sm text-(--warm)">Large tests can freeze your device. Save your work first.</p>
	{/if}
</div>
<details class="col-span-full text-sm">
	<summary>How it works{bufferChoice !== 'auto' ? ' (' + bufferChoice + ' buffers)' : ''}</summary>
	<div class="grid gap-3 pt-1">
		<p class="muted">
			For requests of 1 GiB or more, Vigilum uses the available RAM you enter. It leaves room for
			other apps by subtracting 20% of that amount or 1 GiB, whichever is larger. Available memory
			can change during a run.
		</p>
		<p class="muted">
			Vigilum writes data in {mib(ramChunkBytes)} chunks and reads it back to check for errors. Best effort
			rounds the target down to whole chunks. If the browser refuses another chunk, it checks the ones
			already allocated. Exact stops instead. A smaller verified run is marked Partial.
		</p>
		{#if supported}
			<label class="field">
				Buffer type<select bind:value={bufferChoice}>
					<option value="auto">
						Auto ({useResizable(ramBytes || budget.bytes, 'auto') ? 'resizable' : 'fixed'})
					</option>
					<option value="fixed">Fixed</option><option value="resizable">Resizable</option>
				</select>
			</label>
			<p class="muted">
				Leave this on Auto unless comparing buffer types. Resizable buffers may allow larger tests
				but can slow comparisons.
			</p>
		{/if}
	</div>
</details>

<style>
	.paired {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
	}
	.blocked {
		background: var(--alert);
		color: var(--warm);
	}
</style>
