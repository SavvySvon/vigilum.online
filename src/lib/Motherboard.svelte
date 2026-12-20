<svelte:options namespace="svg" />

<script lang="ts">
	import { dimm, pcie } from './boardGeometry.ts';
	let { selected }: { selected: string | null } = $props();
	const dimmCenters = dimm.centers;
</script>

<path
	d="M18 15H319L332 28V328L319 341H18L6 329V27Z"
	fill="url(#substrate)"
	stroke="#578e79"
	stroke-width="2"
/>
<g data-trace="CPU" class:lit={selected === 'CPU'} stroke="#648f7f">
	{#each Array(6).keys() as i (i)}
		<path
			d={`M${76 + i * 16} 82v-9l6-6v-9M76 ${80 + i * 13}H67l-9 9h-4M${105 + i * 6} 188v${19 + i * 3}l-18 18V257`}
		/>
	{/each}
	<path d="M78 170H65l-15 15H34M74 176h-7l-16 16H34M144 191v12l20 20h8M150 191v10l17 17h5" />
	<circle cx="172" cy="223" r="1.8" /><circle cx="172" cy="218" r="1.8" />
</g>
<g data-trace="RAM" class:lit={selected === 'RAM'} stroke="#a69362">
	{#each Array(10).keys() as i (i)}
		<path d={`M180 ${98 + i * 8}h${20 + i}l10 -10H${dimmCenters[i % 2]}`} />
	{/each}
	{#each Array(4).keys() as i (i)}
		<path d={`M${dimmCenters[1]} ${172 + i * 5}h13l12-12h10`} />
	{/each}
</g>
<g fill="none" stroke="#62a58d" stroke-width="1" opacity=".44">
	{#each Array(5).keys() as i (i)}
		<path
			d={`M${160 + i * 5} 191v10l${41 - i * 3} ${41 - i * 3}H242l11 11h30M285 ${251 + i * 4}h-8l-27 27H${196 + i * 3}l-12 12V301`}
		/>
	{/each}
</g>
<g fill="#172522" stroke="#596864">
	<rect x="44" y="19" width="45" height="15" rx="1" />
	{#each Array(8).keys() as i (i)}<rect
			x={47 + (i % 4) * 10}
			y={21 + Math.floor(i / 4) * 6}
			width="7"
			height="5"
			fill="#090f11"
		/>{/each}
</g>
{#each [[21, 30], [317, 30], [21, 326], [317, 326], [64, 70], [195, 70], [64, 200], [195, 200]] as [x, y] (x + '-' + y)}
	<circle cx={x} cy={y} r="5" fill="#11211f" stroke="#c1ab6b" stroke-width="1.5" />
{/each}
<g fill="url(#steel)">
	<rect x="3" y="44" width="30" height="30" rx="4" /><rect
		x="2"
		y="51"
		width="19"
		height="16"
		rx="5"
		fill="#1d3031"
	/>
	{#each [80, 122] as y (y)}<g transform={`translate(3 ${y})`}>
			<rect width="30" height="38" rx="2" /><path
				d="M0 4h19v13H0M0 21h19v13H0"
				fill="#122224"
			/><path stroke="#56989d" stroke-width="3" d="M0 9h15M0 26h15" />
		</g>{/each}
	<rect x="2" y="166" width="34" height="36" rx="2" /><path
		fill="#162425"
		d="M2 172h23v23H2z"
	/><path stroke="#ba985a" stroke-dasharray="2 2" stroke-width="10" d="M10 176v16" />
	<rect x="3" y="207" width="31" height="37" rx="2" />
	{#each [10, 25] as cx (cx)}<circle {cx} cy="217" r="5" fill="#142022" /><circle
			{cx}
			cy="233"
			r="5"
			fill="#142022"
		/>{/each}
</g>
{#each Array(9).keys() as i (i)}
	<g transform={`translate(${60 + i * 16} 36)`}>
		<rect width="12" height="15" fill="#53635d" stroke="#71948a" /><circle
			cx="6"
			cy="22"
			r="5"
			fill="url(#steel)"
		/>
	</g>
	<rect x="43" y={79 + i * 13} width="14" height="10" rx="1" fill="#242e2c" stroke="#9eaaa0" />
{/each}
<rect
	class:emphasized={selected === 'CPU'}
	x="74"
	y="80"
	width="112"
	height="112"
	rx="6"
	fill="#1b2627"
	stroke="url(#steel)"
	stroke-width="3"
/>
<rect x="82" y="88" width="96" height="96" fill="url(#pins)" />
<rect x="108" y="114" width="44" height="44" rx="2" fill="#1d2624" />
{#each Array(16).keys() as i (i)}
	<use href="#bypass" x={112 + (i % 4) * 10} y={119 + Math.floor(i / 4) * 10} />
{/each}
<path d="M80 87h8l-8 8z" fill="#ead181" />
<path d="M91 77h78v4H91zM91 191h78v4H91z" fill="url(#steel)" />
<path d="M174 76h19v105h-5" stroke="#899891" stroke-width="3" fill="none" />
{#each dimmCenters as center (center)}
	{@const x = center - 6}
	<rect
		class:emphasized={selected === 'RAM'}
		{x}
		y={dimm.top - 5}
		width="12"
		height={dimm.length + 10}
		fill="#26352f"
		stroke="#618375"
		rx="2"
	/>
	{@const opening = center - dimm.opening / 2}
	<rect
		x={opening}
		y={dimm.top}
		width={dimm.opening}
		height={dimm.length}
		fill="#091612"
		stroke="#a28a56"
		stroke-width=".8"
		stroke-dasharray="1 1"
	/>
	<rect
		class="slot-key"
		x={opening}
		y={dimm.key}
		width={dimm.opening}
		height={dimm.keyLength}
		fill="#91a597"
		rx=".5"
	/>
	{#each [dimm.top - 8, dimm.top + dimm.length] as y (y)}
		<rect
			x={x - 1}
			{y}
			width="14"
			height="8"
			rx="1"
			fill="#64786e"
			stroke="#9aaa9e"
			stroke-width=".6"
		/>
	{/each}
{/each}
<rect x="306" y="80" width="21" height="110" fill="#172224" stroke="#536265" rx="2" />
{#each Array(24).keys() as n (n)}
	<rect
		x={309 + (n % 2) * 9}
		y={83 + Math.floor(n / 2) * 8.9}
		width="6"
		height="6"
		rx="1"
		fill="#070f11"
		stroke="#687373"
		stroke-width=".8"
	/>
{/each}
<g transform={`translate(52 257) scale(${pcie.slotScale} 1)`}>
	<rect x="-4" width="176" height="16" rx="2" fill="#252e2b" stroke="#73877e" stroke-width="1.5" />
	<path class="slot-contacts" d="M0 8H22M26 8H168" stroke="#080f0e" stroke-width="9" />
	<path
		d="M0 6H22M26 6H168M0 10H22M26 10H168"
		stroke="#b29d6d"
		stroke-width="2"
		stroke-dasharray="1 1"
	/>
	<rect x="22" y="3" width="4" height="10" fill="#81968c" />
	<path d="M171 2h6l4-5h6v12l-6 8h-10z" fill="#789088" stroke="#a4b1a9" />
</g>
<text x="51" y="287" font-size="7" fill="#adc7b7">PCIe x16</text>
<g transform="translate(281 228)">
	<rect width="42" height="46" rx="2" fill="#152826" stroke="#567667" />
	{#each Array(8).keys() as n (n)}
		<path d={`M${4 + n * 4.8} 4v38`} stroke="#495d56" stroke-width="2.3" />
	{/each}
</g>
{#each [204, 222] as y (y)}
	<rect x="298" y={y - 9} width="29" height="12" rx="1" fill="#0e1c19" stroke="#607871" />
	<path d={`M302 ${y - 5}v4h20`} stroke="#ac9665" stroke-width="2" fill="none" />
{/each}
<circle cx="284" cy="304" r="16" stroke="#142420" stroke-width="5" fill="url(#steel)" />
<path
	d="M278 285a20 20 0 1 0 12 0M280 304h8m-4-4v8"
	fill="none"
	stroke="#96a098"
	stroke-width="2"
/>
{#each [44, 102, 160, 218] as x (x)}
	<rect {x} y="299" width="34" height="15" rx="1" fill="#102023" stroke="#52685e" />
	{#each Array(9).keys() as i (i)}
		<rect
			x={x + 3 + (i % 5) * 6}
			y={302 + Math.floor(i / 5) * 6}
			width="2.6"
			height="2.6"
			fill="#c7ac72"
		/>
	{/each}
{/each}
