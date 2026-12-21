<script lang="ts">
	import './layout.css';
	import { recordPage } from '#lib/analytics.ts';
	import { origin, pages } from '#lib/pages.ts';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { provideRun, type Run } from '#lib/run.svelte.ts';
	import { beforeNavigate, afterNavigate } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import SupportLink from '#lib/SupportLink.svelte';
	import Icon from '#lib/Icon.svelte';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();
	const meta = $derived(page.status === 200 ? pages[page.url.pathname] : undefined);
	const canonical = $derived(origin + page.url.pathname);
	const links = [
		['Home', '/'],
		['Quick Check', '/quick'],
		['CPU', '/cpu'],
		['GPU', '/gpu'],
		['RAM', '/ram'],
		['Combined', '/combined']
	] as const;
	const info = [
		['Methods', '/methods'],
		['Testing safety', '/safety'],
		['Terms', '/terms'],
		['Privacy', '/privacy'],
		['Cookies & storage', '/cookies']
	] as const;
	const run = $state<Run>({ stop: null });
	provideRun(run);
	let historyDialog: HTMLDialogElement;
	let closeHistory: HTMLButtonElement;
	let showingHistory = $state(false);
	let backdropPress = false;
	function outsideHistory(e: PointerEvent) {
		if (e.target !== historyDialog) return false;
		const { left, right, top, bottom } = historyDialog.getBoundingClientRect();
		return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom;
	}
	function showHistory(e: MouseEvent) {
		if (
			e.button !== 0 ||
			e.metaKey ||
			e.ctrlKey ||
			e.shiftKey ||
			e.altKey ||
			page.url.pathname === '/history'
		)
			return;
		if (!historyDialog.showModal) {
			if (run.stop) {
				e.preventDefault();
				alert(
					'Close the test before opening History in this browser, or open History in a new tab.'
				);
			}
			return;
		}
		e.preventDefault();
		showingHistory = true;
		historyDialog.showModal();
		closeHistory.focus();
	}
	beforeNavigate((navigation) => {
		if (!run.stop) return;
		if (
			navigation.willUnload ||
			!confirm('Leaving this page will interrupt the running test. Leave anyway?')
		)
			navigation.cancel();
	});
	let toggleButton: HTMLButtonElement;
	let navigation: HTMLElement;
	async function toggleMenu() {
		opened = !opened;
		if (opened) {
			await tick();
			navigation.querySelector('a')?.focus();
		}
	}
	function dismiss(e: Event) {
		if (
			opened &&
			e.target instanceof Node &&
			!navigation.contains(e.target) &&
			!toggleButton.contains(e.target)
		)
			opened = false;
	}
	let interactive = $state(false);
	let opened = $state(false),
		dark = $state(false);
	function theme(enabled: boolean) {
		dark = enabled;
		document.documentElement.classList.toggle('dark', dark);
	}
	onMount(() => {
		interactive = true;
		try {
			theme(localStorage.getItem('vigilum.theme') === 'dark');
		} catch {
			theme(false);
		}
	});
	function toggle() {
		theme(!dark);
		try {
			localStorage.setItem('vigilum.theme', dark ? 'dark' : 'light');
		} catch {
			/* Only this page will change. */
		}
	}
	afterNavigate(({ from, to }) => {
		opened = false;
		historyDialog?.close?.();
		if (to && page.status === 200 && to.url.pathname !== from?.url.pathname)
			recordPage(to.url.pathname);
	});
</script>

<svelte:head>
	<link rel="icon" href="/vigilum.svg" type="image/svg+xml" />
	{#if meta}
		<title>{meta.title}</title>
		<meta name="description" content={meta.description} />
		<link rel="canonical" href={canonical} />
		<meta property="og:type" content="website" />
		<meta property="og:site_name" content="Vigilum" />
		<meta property="og:url" content={canonical} />
		<meta property="og:title" content={meta.title} />
		<meta property="og:description" content={meta.description} />
		<meta property="og:image" content={origin + '/share.png'} />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content="Vigilum browser tests for CPU, GPU and RAM" />
		<meta name="twitter:card" content="summary_large_image" />
		{#if page.url.pathname === '/'}
			<script type="application/ld+json">
				{
					"@context": "https://schema.org",
					"@type": "WebSite",
					"name": "Vigilum",
					"url": "https://www.vigilum.online/"
				}
			</script>
		{/if}
	{/if}
	{#if !meta || meta.noindex}<meta name="robots" content="noindex" />{/if}
</svelte:head>
<svelte:window
	onpointerdown={dismiss}
	onfocusin={dismiss}
	onkeydown={(e: KeyboardEvent) => {
		if (opened && e.key === 'Escape') {
			opened = false;
			toggleButton.focus();
		}
	}}
/>
{#snippet logo()}<a href={resolve('/')} class="logo">
		<span><img src="/vigilum.svg" alt="" width="23" height="16" /></span>Vigilum
	</a>{/snippet}
<a class="skip" href="#content">Skip to content</a>
<header class="mast" class:interactive>
	<div class="wrap bar">
		{@render logo()}
		<nav bind:this={navigation} id="primary" class:opened aria-label="Main">
			{#each links as [label, url] (url)}<a
					href={resolve(url)}
					aria-current={page.url.pathname === url ? 'page' : undefined}
					onclick={() => (opened = false)}
				>
					{label}
				</a>{/each}
		</nav>
		<div class="tools">
			<a
				href={resolve('/history')}
				aria-current={page.url.pathname === '/history' ? 'page' : undefined}
				aria-label="History"
				aria-haspopup={page.url.pathname === '/history' ? undefined : 'dialog'}
				onclick={showHistory}
			>
				<Icon name="history" /><span>History</span>
			</a>
			<button aria-label={dark ? 'Use light theme' : 'Use dark theme'} onclick={toggle}>
				<Icon name={dark ? 'sun' : 'moon'} />
			</button>
			<button
				class="toggle"
				aria-label="Navigation"
				aria-expanded={opened}
				aria-controls="primary"
				bind:this={toggleButton}
				onclick={toggleMenu}
			>
				<Icon name={opened ? 'close' : 'menu'} size={22} />
			</button>
		</div>
	</div>
</header>
<div id="content" tabindex="-1">{@render children()}</div>
<dialog
	bind:this={historyDialog}
	aria-labelledby="history-title"
	onpointerdown={(event) => {
		backdropPress = event.button === 0 && outsideHistory(event);
	}}
	onpointerup={(event) => {
		if (backdropPress && outsideHistory(event)) historyDialog.close();
		backdropPress = false;
	}}
	onclose={() => {
		if (!historyDialog.open) showingHistory = false;
	}}
>
	<div class="history-bar">
		<h2 id="history-title" class="flex items-center gap-2">
			<Icon name="history" size={22} />History
		</h2>
		{#if run.stop}<button class="stop" onclick={run.stop}>Stop test</button>{/if}
		<button
			class="close"
			bind:this={closeHistory}
			aria-label="Close History"
			onclick={() => historyDialog.close()}
		>
			<Icon name="close" size={22} />
		</button>
	</div>
	{#if showingHistory}
		<div class="history-body page">
			{#await import('#lib/History.svelte')}
				<p role="status">Loading saved sessions…</p>
			{:then module}
				<module.default active={!!run.stop} />
			{:catch}
				<p role="alert">History could not load. Close this panel and try again.</p>
			{/await}
		</div>
	{/if}
</dialog>
<footer>
	<div class="wrap">
		{@render logo()}
		<nav aria-label="Information">
			{#each info as [label, url] (url)}<a href={resolve(url)}>{label}</a>{/each}
			<SupportLink />
		</nav>
	</div>
</footer>

<style>
	.mast:not(.interactive) button {
		display: none;
	}
	@media (max-width: 990px) {
		.mast:not(.interactive) .bar {
			height: auto;
			min-height: 64px;
			flex-wrap: wrap;
			padding: 8px 0;
		}
		.mast:not(.interactive) #primary {
			display: flex;
			flex-wrap: wrap;
			order: 3;
			width: 100%;
		}
	}

	:global(html:has(dialog[open])) {
		overflow: hidden;
	}
	dialog:not([open]) {
		display: none;
	}
	dialog[open] {
		display: flex;
		flex-direction: column;
		width: min(58rem, 100vw - 16px);
		max-height: 90vh;
		max-height: 90dvh;
		margin: auto;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--paper);
		color: var(--ink);
		overflow: hidden;
	}
	dialog::backdrop {
		background: rgb(5 18 24 / 50%);
	}
	.history-bar {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px 10px clamp(14px, 3vw, 24px);
		border-bottom: 1px solid var(--line);
		background: var(--surface);
	}
	h2 {
		margin-right: auto;
		font-weight: 600;
		font-size: 1.25rem;
		letter-spacing: -0.03em;
	}
	.close,
	.stop {
		padding: 10px;
		border-radius: 8px;
	}
	.close {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
	}
	.close:hover {
		background: var(--tint);
	}
	.stop {
		background: #a32121;
		color: white;
		font-size: 14px;
		font-weight: 600;
	}
	.history-body {
		overflow: auto;
		overscroll-behavior: contain;
		padding: clamp(14px, 3vw, 24px);
	}
</style>
