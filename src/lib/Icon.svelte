<script lang="ts">
	const paths = {
		CPU: 'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2Z M9 9h6v6H9z M8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3m14-8h3m-3 4h3m-3 4h3',
		GPU: 'M2 3v17m0-14h19v11H2m5 0v3h9v-3M9 11.5a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 1 1 4.8 0m9 0a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 1 1 4.8 0',
		RAM: 'M2 6h20v10H2zM5 9v4m3-4v4m4-4v4m4-4v4m3-4v4M5 16v3m3-3v3m6-3v3m3-3v3m3-3v3',
		Combined: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
		heart: 'M12 21 3.8 12.7a5.8 5.8 0 0 1 8.2-8.2 5.8 5.8 0 0 1 8.2 8.2Z',
		download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
		swap: 'M3 7h17l-4-4M21 17H4l4 4',
		arrow: 'M4 12h16m-6-6 6 6-6 6',
		history: 'M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v6l3 2',
		moon: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z',
		sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
		check: 'M4 12l5 5L20 6',
		menu: 'M3 6h18M3 12h18M3 18h18',
		close: 'M5 5l14 14M5 19 19 5',
		play: 'M6 4v16l14-8z',

		stop: 'M5 5h14v14H5z'
	};
	let { name, size = 18 }: { name: keyof typeof paths; size?: number } = $props();
</script>

<svg
	aria-hidden="true"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	stroke="currentColor"
	stroke-width="1.65"
	fill="none"
	stroke-linecap="round"
	stroke-linejoin="round"
>
	<path d={paths[name]} />
</svg>
