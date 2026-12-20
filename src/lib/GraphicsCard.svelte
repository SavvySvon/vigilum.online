<svelte:options namespace="svg" />

<script lang="ts">
	import { gpuPackage, memoryPads, pcie } from './boardGeometry.ts';
	let { selected }: { selected: string | null } = $props();
</script>

<path
	fill="#24292a"
	stroke="#61716a"
	stroke-width="2"
	d="M5 0H218L235 18V185H195l-6 10h-9v-10H5Z"
/>
<g transform={`translate(34 185) scale(${pcie.edgeScale} 1)`}>
	<path d="M0 0H22V17H0ZM26 0H168V17H26Z" fill="#493f2a" />
	<path class="edge-contacts" d="M0 0H22V14H0ZM26 0H168V14H26Z" fill="url(#contacts)" />
</g>
<path fill="url(#steel)" d="M0 -11h12v210H0zM-6 -11h18v7H-6Z" />
{#each [15, 55, 95] as y (y)}
	<g transform={`translate(8 ${y}) scale(.87 1)`}>
		<path fill="url(#steel)" d="M0 0h22l7 7v21H0z" /><rect
			x="0"
			y="4"
			width="13"
			height="20"
			fill="#10191d"
		/><path d="M3 10h7m-7 6h7" stroke="#7c8d95" stroke-width="2" />
	</g>
{/each}
<path stroke="#233" stroke-width="6" stroke-dasharray="2 4" d="M6 138v42" />
<g data-trace="GPU" class:lit={selected === 'GPU'} stroke="#65857b">
	{#each Array(9).keys() as i (i)}
		<path d={`M${89 + i * 5} 134v${10 + i * 2}l-20 20V185`} />
	{/each}
	<path d="M134 134v20l14 14v17M138 134v18l16 16v17M83 124h-9l-8 8H32v-14M85 128h-8l-8 8H28v-18" />
</g>
<g data-trace="VRAM" class:lit={selected === 'VRAM'} stroke="#a18d62">
	{#each memoryPads as [x, y] (x + '-' + y)}
		{#each [-6, -2, 2, 6] as offset (offset)}
			{#if y === 15}
				<path d={`M${x + 14 + offset} 40v7l${x < 110 ? 9 : -13} 10v4`} />
			{:else}
				<path
					d={`M${x + 14} ${y + 14 + offset}h${x < 110 ? 18 : -20}l${x < 110 ? 9 : -10} ${y < 90 ? 9 : -10}H${x < 110 ? 86 : 136}`}
				/>
			{/if}
		{/each}
	{/each}
</g>
<g stroke="#998967" stroke-width=".85" fill="none">
	{#each Array(4).keys() as n (n)}
		<path d={`M${184 + n * 3} 12v9l16 16v10M205 ${137 + n * 4}H${177 - n * 3}l-17-17H139`} />
	{/each}
</g>
<rect x="176" y="-6" width="42" height="24" fill="#10181a" stroke="#627372" />
{#each Array(8).keys() as i (i)}<rect
		x={179 + (i % 4) * 9}
		y={-3 + Math.floor(i / 4) * 10}
		width="7"
		height="7"
		fill="#0b1113"
		stroke="#776952"
	/>{/each}
{#each Array(5).keys() as i (i)}<g transform={`translate(199 ${41 + i * 24})`}>
		<rect width="13" height="15" rx="1" fill="#525c58" stroke="#839083" /><circle
			cx="22"
			cy="7"
			r="5"
			fill="url(#steel)"
		/>
	</g>{/each}
<circle cx="222" cy="174" r="5" fill="#161b1d" stroke="#bd9e56" stroke-width="2" />
{#each [[70, 50], [152, 50], [70, 149], [152, 149]] as [x, y] (x + '-' + y)}
	<circle cx={x} cy={y} r="4" fill="#071814" stroke="#b6a670" stroke-width="1.8" />
{/each}
<rect
	x={gpuPackage.x + 3}
	y={gpuPackage.y + 3}
	width={gpuPackage.width - 6}
	height={gpuPackage.height - 6}
	fill="url(#pads)"
/>
{#each memoryPads as [x, y] (x + '-' + y)}
	<rect x={x + 3} y={y + 3} width="22" height="23" fill="url(#pads)" />
{/each}
{#each [44, 169] as x (x)}
	{#each Array(8).keys() as i (i)}
		<use href="#bypass" x={x + (i % 4) * 6} y={i < 4 ? 81 : 88} />
	{/each}
{/each}
{#each Array(5).keys() as n (n)}
	<rect
		x="217"
		y={53 + n * 24}
		width="9"
		height="8"
		fill="#18201f"
		stroke="#586e64"
		stroke-width=".6"
	/>
{/each}
