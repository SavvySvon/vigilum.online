<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/Icon.svelte';
	import { historyLimit } from '#lib/benchmarks/history-limits.ts';
	import Board from '#lib/Board.svelte';
	const tests = [
		['CPU', '/cpu', 'Measure render speed or keep your processor under load.'],
		['GPU', '/gpu', 'Render a 3D scene, benchmark WebGPU or check GPU memory.'],
		['RAM', '/ram', 'Choose how much memory to check for readback errors.'],
		['Combined', '/combined', 'Run processor, graphics and memory workloads together.']
	] as const;
</script>

<main class="wrap">
	<section class="hero">
		<div>
			<h1>Stress-test your PC<br /><span>in your browser.</span></h1>
			<p>Run a short check on your CPU, graphics and memory, or choose a longer stress test.</p>
			<div class="actions">
				<a class="action" href={resolve('/quick')}>Open Quick Check <Icon name="arrow" /></a><a
					class="action secondary"
					href="#tests"
				>
					Browse tests
				</a>
			</div>
			<div class="muted">Runs locally without a download or sign-in.</div>
		</div>
		<div class="visual"><Board /></div>
	</section>
	<section id="tests">
		<h2>Choose a test</h2>
		<div class="panel cards">
			{#each tests as [name, url, description] (url)}
				<a href={resolve(url)}>
					<div><Icon {name} size={29} /><Icon name="arrow" /></div>
					<h3>{name}</h3>
					<p class="muted">{description}</p>
				</a>
			{/each}
		</div>
	</section>
	<section class="note">
		<h2>Before you start</h2>
		<p>
			Save your work first. Use a separate tool to watch temperatures while you test. A passing
			result only covers the work your browser completed.
		</p>
		<a class="inline-link" href={resolve('/safety')}>
			Testing safety <Icon name="arrow" size={16} />
		</a>
	</section>
	<section class="guide" aria-labelledby="guide-heading">
		<div>
			<h2 id="guide-heading">Understanding your results</h2>
			<a class="inline-link" href={resolve('/methods')}>
				How the tests work <Icon name="arrow" size={16} />
			</a>
		</div>
		<div class="questions">
			<details>
				<summary>Which test should I run?</summary>
				<p>
					Start with Quick Check for short CPU, graphics and memory tests. To compare speeds, choose
					Standard or Extreme for CPU rendering, or Fixed benchmark for WebGPU compute. Use Combined
					to load the CPU, graphics and memory together.
				</p>
			</details>
			<details>
				<summary>How do CPU scores work?</summary>
				<p>
					Vigilum divides 1,000 by the number of seconds a verified render took. A faster render
					earns more points. Compare the same mode, version and settings. Continuous runs have no
					score.
				</p>
			</details>
			<details>
				<summary>Why can render FPS exceed my screen’s refresh rate?</summary>
				<p>
					Render FPS counts frames the graphics test finishes each second. Your browser updates the
					preview separately. Several frames can finish between screen refreshes, or one frame can
					take several refreshes.
				</p>
			</details>
			<details>
				<summary>Does a test use all my hardware?</summary>
				<p>
					The load depends on the test, its settings and what your browser can access. Vigilum
					cannot measure how much of your hardware is busy or guarantee maximum use. Memory checks
					cover the buffers the browser provides.
				</p>
			</details>
			<details>
				<summary>What does a pass mean?</summary>
				<p>
					The test completed its required checks. A pass covers only the work checked during that
					run. In Quick Check, look for skipped or unavailable steps.
				</p>
			</details>
			<details>
				<summary>Where are my results saved?</summary>
				<p>
					History saves up to {historyLimit} runs across all tests when browser storage and Web Locks
					are available. Vigilum does not upload results. When History fills up, export the runs you want
					to keep and clear some space. You can still download a result even if it wasn’t saved.
				</p>
			</details>
		</div>
	</section>
</main>

<style>
	main {
		max-width: 1256px;
	}
	.hero {
		display: grid;
		grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
		gap: clamp(24px, 3vw, 40px);
		align-items: center;
		padding: 20px 0 18px;
	}
	h1 {
		font-weight: 600;
		line-height: 1.09;
		letter-spacing: -0.045em;
		font-size: clamp(2rem, 4.2vw, 3.8rem);
	}
	span,
	.cards a div,
	.inline-link {
		color: var(--brand);
	}
	.hero p {
		max-width: 46ch;
		line-height: 1.62;
		font-size: 18px;
		color: var(--muted);
		margin: 16px 0 24px;
		text-wrap: pretty;
	}
	.actions,
	.cards a div,
	.note,
	.inline-link {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.actions {
		margin-bottom: 14px;
		flex-wrap: wrap;
	}
	.visual {
		width: min(97%, 45.58vw, 38.7rem);
		justify-self: center;
		padding-top: 56px;
		min-width: 0;
	}
	h2 {
		font-size: 1.5rem;
		font-weight: 600;
		letter-spacing: -0.04em;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		margin-top: 18px;
		overflow: hidden;
	}
	.cards a {
		padding: clamp(18px, 1.9vw, 26px);
		transition: background 0.15s;
	}
	.cards a:hover {
		background: var(--tint);
	}
	.cards a:focus-visible {
		outline-offset: -3px;
	}
	.cards a + a {
		border-left: 1px solid var(--line);
	}
	.cards a div {
		justify-content: space-between;
	}
	h3 {
		font-size: 1.125rem;
		letter-spacing: -0.025em;
		font-weight: 600;
		margin: 17px 0 5px;
	}
	.note {
		margin-top: 38px;
		justify-content: space-between;
		font-size: 15px;
		gap: 24px;
	}
	.note h2,
	.note a {
		flex-shrink: 0;
	}
	.note h2 {
		font-size: 18px;
	}
	.note p {
		color: var(--muted);
		max-width: 70ch;
		line-height: 1.65;
	}
	.guide {
		display: grid;
		grid-template-columns: 1fr 2fr;
		gap: 32px;
		margin-top: 38px;
		padding-top: 32px;
		border-top: 1px solid var(--line);
	}
	.guide a {
		width: fit-content;
		min-height: 44px;
		font-size: 15px;
	}
	.questions details + details {
		border-top: 1px solid var(--line);
	}
	.questions summary {
		list-style: none;
		display: flex;
		gap: 16px;
		align-items: center;
		justify-content: space-between;
		padding: 14px 0;
		font-weight: 500;
	}
	.questions summary::-webkit-details-marker {
		display: none;
	}
	.questions summary::after {
		content: '+';
		color: var(--brand);
		font-size: 20px;
		line-height: 1;
	}
	.questions details[open] summary::after {
		content: '−';
	}
	.questions p {
		max-width: 70ch;
		color: var(--muted);
		font-size: 15px;
		line-height: 1.65;
		padding-bottom: 18px;
	}
	@media (max-width: 950px) {
		.guide {
			grid-template-columns: 1fr;
			gap: 4px;
			padding-top: 24px;
			margin-top: 24px;
		}
		.hero {
			padding-block: 30px;
			grid-template-columns: 1fr 1fr;
		}
		.cards {
			grid-template-columns: 1fr 1fr;
		}
		.cards a:nth-child(3) {
			border-left: 0;
		}
		.cards a:nth-child(n + 3) {
			border-top: 1px solid var(--line);
		}
		.note {
			display: grid;
			gap: 10px;
		}
		.action {
			padding-inline: 14px;
			font-size: 15px;
		}
	}
	@media (max-width: 760px) {
		.hero {
			display: block;
			padding-bottom: 20px;
		}
		.visual {
			width: min(96%, clamp(320px, 74vw, 500px));
			margin: 18px auto 0;
			padding-top: clamp(42px, 9vw, 64px);
		}
		.hero p {
			font-size: 16px;
			margin: 15px 0 20px;
		}
		h1 {
			font-size: clamp(30px, 8.8vw, 49px);
		}
		.cards a {
			padding: 16px;
		}
		.cards p {
			font-size: 14px;
		}
		.actions {
			gap: 10px;
		}
		.action {
			padding-inline: 12px;
			flex: 1 0 auto;
		}
		.hero .muted {
			font-size: 14px;
			text-wrap: balance;
		}
	}
	@media (max-width: 480px) {
		.cards a {
			display: grid;
			grid-template-columns: 32px minmax(0, 1fr) 18px;
			align-items: center;
			gap: 2px 12px;
		}
		.cards a div {
			display: contents;
		}
		.cards a :global(svg) {
			grid-row: 1/3;
		}
		.cards a :global(svg:last-child) {
			grid-column: 3;
		}
		.cards h3,
		.cards p {
			grid-column: 2;
			margin: 0;
		}
		.cards {
			grid-template-columns: 1fr;
		}
		.cards a + a {
			border-left: none;
			border-top: 1px solid var(--line);
		}
	}
</style>
