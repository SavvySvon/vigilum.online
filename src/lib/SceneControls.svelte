<script lang="ts">
	import { sceneWidth, webgl } from './benchmarks/methods.ts';
	import { scenePresets, type Scene } from './benchmarks/plans.ts';
	let {
		scene = $bindable(),
		liquid,
		reset
	}: { scene: Scene; liquid: boolean; reset: () => void } = $props();
	const { steps, spheres } = webgl;
</script>

<div class="col-span-full grid min-w-0 grid-cols-2 gap-3">
	<div class="col-span-full flex items-center justify-between text-sm font-medium">
		<span>Graphics preset</span><span class="text-xs text-(--muted)">
			{scene.height}p · {scene.samples}× rays
		</span>
	</div>
	<div
		class="col-span-full grid grid-cols-2 gap-1 rounded-lg border border-slate-200 p-1"
		role="group"
		aria-label="Scene presets"
	>
		{#each scenePresets as preset (preset.label)}
			<button
				type="button"
				class="min-h-11 rounded-md border border-transparent text-sm font-medium enabled:cursor-pointer enabled:hover:bg-teal-50 aria-pressed:border-(--brand) aria-pressed:bg-teal-50 aria-pressed:font-semibold aria-pressed:text-(--brand)"
				aria-pressed={scene.height === preset.height &&
					scene.steps === preset.steps &&
					scene.samples === preset.samples &&
					(liquid || scene.spheres === preset.spheres)}
				onclick={() => {
					reset();
					scene = {
						height: preset.height,
						steps: preset.steps,
						samples: preset.samples,
						spheres: liquid ? scene.spheres : preset.spheres
					};
				}}
			>
				{preset.label}
			</button>
		{/each}
	</div>
	{#if scene.height >= 1080 || scene.samples === 9 || (!liquid && scene.spheres > 128)}
		<p class="col-span-full rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
			Heavy load. Slow frames can delay Stop. Try Light first on a new device.
		</p>
	{/if}
	<details class="col-span-full min-w-0 border-y border-slate-200">
		<summary><span>Advanced graphics</span><span class="invalid"> · Check values</span></summary>
		<div class="grid min-w-0 grid-cols-2 gap-3">
			<label class="field">
				Resolution<select bind:value={scene.height}>
					{#each webgl.heights as h (h)}
						<option value={h}>{sceneWidth(h)} × {h}</option>
					{/each}
				</select>
			</label>
			<label class="field">
				Steps<input
					type="number"
					min={steps.min}
					max={steps.max}
					required
					bind:value={scene.steps}
				/>
			</label>
			<label class="field" class:col-span-full={liquid}>
				Rays per pixel<select bind:value={scene.samples}>
					{#each webgl.samples as n (n)}<option value={n}>{n}×</option>{/each}
				</select>
			</label>
			{#if !liquid}
				<label class="field">
					Spheres<input
						type="number"
						min={spheres.min}
						max={spheres.max}
						required
						bind:value={scene.spheres}
					/>
				</label>
			{/if}
			<p class="muted col-span-full text-sm">
				{liquid
					? `${steps.min}–${steps.max} depth samples per ray.`
					: `${spheres.min}–${spheres.max} spheres · ${steps.min}–${steps.max} steps per ray.`}
				More rays increase the load.
			</p>
		</div>
	</details>
</div>

<style>
	.invalid {
		display: none;
	}
	details:has(input:invalid) summary {
		color: var(--warm);
	}
	details:has(input:invalid) .invalid {
		display: inline;
	}
	@media (max-width: 420px) {
		.field:first-child,
		.field:nth-child(2) {
			grid-column: 1/-1;
		}
	}
</style>
