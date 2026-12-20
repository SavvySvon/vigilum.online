<script lang="ts">
	import RenderFps from './RenderFps.svelte';
	import FpsComparison from './FpsComparison.svelte';
	import { savedRender } from './benchmarks/saved-render.ts';
	import Icon from './Icon.svelte';
	import { parts } from '#lib/benchmarks/quick-check.ts';
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { historyLimit, pageSize } from './benchmarks/history-limits.ts';
	import {
		type Damage,
		removeDamaged,
		clearHistory,
		download,
		downloadJson,
		watchHistory
	} from './benchmarks/history.ts';
	import {
		historyRows,
		labels,
		categories,
		type Category,
		type Row
	} from './benchmarks/history-rows.ts';
	import { fmt, comparisonValue, describe, status, delta } from './benchmarks/summary.ts';

	let { active = false }: { active?: boolean } = $props();
	let loaded = $state(false);
	let rows = $state.raw<Row[]>([]);
	let filter = $state<Category | 'all'>('all');
	let count = $state<number | null>(0);
	let page = $state(1);
	let sessions = $state<HTMLElement>();
	let shown = $derived(
		rows
			.filter((r) => filter === 'all' || filter === r.category)
			.map((row) => ({ ...row, render: row.record && savedRender(row.record) }))
	);
	let renderRuns = $derived(shown.flatMap((r) => (r.render ? [{ ...r.render, id: r.id }] : [])));
	const pageCount = $derived(Math.max(1, Math.ceil(shown.length / pageSize)));
	const first = $derived((page - 1) * pageSize);
	const visible = $derived(shown.slice(first, first + pageSize));
	let comparingFps = $state(false);
	let runs = $derived(
		rows.flatMap((r) => (r.suite?.kind === 'quick' ? [{ ...r.suite, id: r.id }] : []))
	);
	let a = $state(1),
		b = $state(0);
	let comparing = $state(false);
	let damage = $state<Damage[]>([]);
	let unavailable = $state(false);
	let notice = $state('');
	let refreshId = 0;
	async function load() {
		const id = ++refreshId;
		const result = await historyRows();
		if (id !== refreshId) return;
		const previous = comparing ? [runs[a]?.id, runs[b]?.id] : null;
		notice = '';

		damage = result.damage;
		unavailable = result.unavailable;
		rows = result.rows;
		count = result.count;
		loaded = true;
		page = Math.min(page, pageCount);
		if (renderRuns.length < 2) comparingFps = false;
		if (previous) {
			[a, b] = previous.map((key) => runs.findIndex((r) => r.id === key));
			comparing = a >= 0 && b >= 0 && a !== b;
		}
		if (!comparing) {
			a = 1;
			b = 0;
		}
		if (count !== null && count > rows.length)
			notice =
				'Some stored entries are unreadable or unsupported. They take up space but are excluded from exports.';
	}
	onMount(() => {
		void load();
		return watchHistory(() => void load());
	});

	function describeDamage(item: Damage) {
		return item.source + ' ' + labels[item.category] + ' list';
	}
	async function recover(item: Damage) {
		if (
			!confirm(
				'Permanently remove only the unreadable ' +
					describeDamage(item) +
					'? Its contents cannot be recovered. Other lists will be kept.'
			)
		)
			return;
		const result = await removeDamaged(item);
		await load();
		notice =
			result === 'saved'
				? 'Unreadable list removed.'
				: result === 'invalid'
					? 'That list changed. Nothing was removed.'
					: 'Could not remove the list. Check browser storage and try again.';
	}
	async function clear() {
		const target =
			filter === 'all'
				? 'all saved runs, including legacy history'
				: 'all ' + labels[filter] + ' history';
		if (!confirm('Remove ' + target + ' from this browser? This cannot be undone.')) return;
		const result = await clearHistory(filter);
		page = 1;
		await load();
		if (result === 'busy') notice = 'Another tab is updating History. Try again.';
		else if (result !== 'saved')
			notice = 'Unable to clear these sessions. Check your browser’s site data settings.';
		else notice = 'History cleared.';
	}
	function exportHistory() {
		downloadJson('history-' + filter + '-' + Date.now(), {
			runs: shown.flatMap(({ record }) => (record ? [record] : [])),
			legacySummaries: shown
				.filter((row) => row.category === 'legacy')
				.map(({ title, date, detail }) => ({ title, date, detail }))
		});
	}
	function changePage(next: number) {
		page = next;
		sessions?.focus({ preventScroll: true });
		sessions?.scrollIntoView({ block: 'start' });
	}
</script>

{#if !loaded}<p class="muted" role="status">Loading saved runs…</p>{:else}
	<div class="toolbar">
		<label class="field">
			Session type<select
				bind:value={filter}
				onchange={() => {
					page = 1;
					comparing = false;
					comparingFps = false;
				}}
			>
				<option value="all">
					All sessions ({rows.length})
				</option>{#each categories as key (key)}<option value={key}>
						{labels[key]} ({rows.filter((row) => row.category === key).length})
					</option>{/each}
			</select>
		</label>
		{#if !comparingFps && runs.length >= 2 && (filter === 'quick' || filter === 'all')}<button
				class="action secondary"
				aria-expanded={comparing}
				onclick={() => (comparing = !comparing)}
			>
				<Icon name="swap" />{comparing ? 'Close comparison' : 'Compare Quick Checks'}
			</button>{/if}
		{#if !comparing && renderRuns.length >= 2}
			<button
				class="action secondary"
				aria-expanded={comparingFps}
				onclick={() => (comparingFps = !comparingFps)}
			>
				<Icon name="swap" />{comparingFps ? 'Close comparison' : 'Compare FPS'}
			</button>
		{/if}
	</div>
	{#if !comparing && !comparingFps}
		<div class="history-tools muted">
			<span>
				{count === null
					? 'Local history'
					: count > historyLimit
						? count + ' stored (limit ' + historyLimit + ')'
						: count + ' of ' + historyLimit + ' slots used'}
			</span>
			{#if shown.length}
				<button class="inline-link" onclick={exportHistory}>
					{filter === 'all' ? 'Export all' : 'Export ' + labels[filter]} ({shown.length})
				</button>
			{/if}
			{#if !active && count !== null && (shown.length || count > rows.length || filter === 'all')}
				<button class="inline-link" onclick={() => void clear()}>
					{filter === 'all' ? 'Clear all history' : 'Clear ' + labels[filter] + ' history'}
				</button>
			{/if}
		</div>
		{#if count !== null && count >= historyLimit}
			<p role="status" class="mb-3">
				History is full. New runs won’t be saved automatically. Export the runs you want to keep,
				then clear a category or all history.
			</p>
		{/if}
	{/if}
	{#if comparing || filter === 'legacy'}
		<div class="muted mb-4">
			{comparing
				? 'Lower CPU time and higher throughput are faster. VRAM compares coverage only.'
				: 'Legacy runs are available as summaries only.'}
		</div>
	{/if}
	{#if unavailable}<p role="status">
			Some browser storage is unavailable. Check your browser settings. You can export any visible
			runs.
		</p>{/if}
	{#if damage.length}
		<div class="mb-4 grid gap-2 text-sm">
			<p role="status">
				Automatic saving is paused because History can’t count all runs. Export the readable runs
				you want to keep. Removing an unreadable list is permanent.
			</p>
			{#each damage as item (describeDamage(item))}
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span>Unreadable {describeDamage(item)}</span>
					{#if !active && !unavailable}<button
							class="inline-link"
							onclick={() => void recover(item)}
						>
							Remove {describeDamage(item)}
						</button>{/if}
				</div>
			{/each}
		</div>
	{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if comparing && runs[a] && runs[b]}
		<section class="panel mb-5 min-w-0 p-4" aria-label="Compare Quick Checks">
			<div class="grid gap-3 sm:grid-cols-2">
				<label class="field">
					Baseline<select bind:value={a}>
						{#each runs as r, i (i)}<option value={i} disabled={b === i}>
								#{runs.length - i} · {new Date(r.startedAt).toLocaleString()}{r.backgrounded
									? ' · Background'
									: ''}
							</option>{/each}
					</select>
				</label>
				<label class="field">
					Comparison<select bind:value={b}>
						{#each runs as r, i (i)}<option value={i} disabled={a === i}>
								#{runs.length - i} · {new Date(r.startedAt).toLocaleString()}{r.backgrounded
									? ' · Background'
									: ''}
							</option>{/each}
					</select>
				</label>
			</div>
			{#if runs[a].status !== 'completed' || runs[b].status !== 'completed'}
				<p class="muted mt-3" role="status">
					Baseline · {runs[a].status} / Comparison · {runs[b].status}. Speed changes require two
					completed runs.
				</p>{/if}
			<button
				class="inline-link mx-auto flex items-center gap-2 py-3 text-sm"
				onclick={() => {
					[a, b] = [b, a];
				}}
			>
				<Icon name="swap" />Swap runs
			</button>
			{#each parts as p (p)}
				<div class="pair">
					<div class="col-span-full flex flex-wrap items-center justify-between gap-2">
						<strong>{p}</strong><span class="tag">{delta(p, runs[a], runs[b])}</span>
					</div>
					{#each [runs[a], runs[b]] as r, i (i)}
						<div class="reading">
							<div class="muted">{i ? 'Comparison' : 'Baseline'} #{runs.length - (i ? b : a)}</div>
							<strong>{comparisonValue(p, r.records)}</strong>
							{#if p === 'GPU' && r.records.GPU}<div class="muted">
									{r.records.GPU.settings.backend}
								</div>{/if}
						</div>
					{/each}
					<details>
						<summary class="inline-link" aria-label={p + ' measurement details'}>
							Measurement details
						</summary>
						{#each [runs[a], runs[b]] as r, i (i)}<div class="muted py-2">
								<b>{i ? 'Comparison' : 'Baseline'} · {status(p, r.records) ?? 'not run'}</b><br
								/>{describe(p, r.records)}
								{#if p === 'GPU'}<br />{r.records.GPU?.reportedAdapter ??
										'Adapter details unavailable'}{/if}
							</div>{/each}
					</details>
				</div>
			{/each}
			<p class="muted">
				Changes are measured from the baseline. For a fair comparison, keep your settings and
				browser conditions the same. A dash means we can’t compare those results.
			</p>
		</section>
	{/if}
	{#if comparingFps}<FpsComparison runs={renderRuns} />{/if}
	<section
		bind:this={sessions}
		tabindex="-1"
		hidden={comparing || comparingFps}
		class="panel sessions"
		aria-label="Saved sessions"
	>
		{#each visible as row (row)}<article>
				<div class="headline">
					<strong>{row.title}</strong>{#if row.record}<span
							class="tag"
							data-status={row.record.status}
						>
							{row.record.status}
						</span>{/if}
				</div>
				<time datetime={row.date} class="muted">{new Date(row.date).toLocaleString()}</time>
				{#if row.summary}<div class="metric">{row.summary}</div>{/if}
				<p class="muted">{row.detail}</p>
				{#if row.record}<button
						class="export inline-link"
						onclick={() => row.record && download(row.record)}
					>
						<Icon name="download" size={16} />Export JSON
					</button>{/if}
				{#if row.render}
					<details>
						<summary class="inline-link">FPS history</summary>
						<div class="mb-3 rounded-lg bg-slate-50">
							<RenderFps history={row.render.history} />
							<p class="muted px-5 pb-4">
								{row.render.average === null
									? 'Stopped · No final average'
									: fmt(row.render.average) + ' average render FPS over the full run'} · {row.render
									.scene}
								<br />Up to 40 recent intervals, timed from the first checked GPU frame.
							</p>
						</div>
					</details>
				{/if}
				{#if row.suite}{@const r = row.suite}
					<details>
						<summary class="inline-link">Check details</summary>
						{#each parts as p (p)}{#if r.kind === 'quick' || p !== 'VRAM'}<div class="check">
									<strong>{p} · {status(p, r.records) ?? 'not run'}</strong><span class="muted">
										{describe(p, r.records)}
									</span>
								</div>{/if}{/each}
					</details>{/if}
			</article>
		{:else}<div class="empty">
				<Icon name="history" size={30} />
				<h2>{count === null ? 'No readable sessions here' : 'No saved sessions here'}</h2>
				<p class="muted">
					{count === null
						? 'Some saved data could not be loaded.'
						: active
							? 'Check back here when the test ends.'
							: 'Run a test to see your results here.'}
				</p>
				{#if !active && count !== null && filter === 'all'}<a
						class="inline-link py-2"
						href={resolve('/quick')}
					>
						Open Quick Check →
					</a>{/if}
			</div>{/each}
		{#if pageCount > 1}
			<nav class="pager" aria-label="History pages">
				<button class="inline-link" disabled={page === 1} onclick={() => changePage(page - 1)}>
					Previous
				</button>
				<span aria-live="polite">Page {page} of {pageCount}</span>
				<button
					class="inline-link"
					disabled={page === pageCount}
					onclick={() => changePage(page + 1)}
				>
					Next
				</button>
			</nav>
		{/if}
	</section>
{/if}

<style>
	article + article,
	.pair {
		border-top: 1px solid var(--line);
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		overflow-wrap: anywhere;
		gap: 6px 16px;
		padding: 14px 0;
	}
	.toolbar,
	.headline,
	.export {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.toolbar {
		align-items: end;
		gap: 12px;
		margin-bottom: 14px;
	}

	.toolbar .field {
		min-width: min(100%, 210px);
	}
	.toolbar .action {
		min-height: 44px;
	}
	.toolbar button,
	.export,
	summary {
		font-size: 14px;
		min-height: 44px;
	}
	.sessions {
		padding-inline: clamp(14px, 3vw, 22px);
		scroll-margin-top: 12px;
	}
	.history-tools,
	.pager {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0 16px;
		font-size: 14px;
	}
	.history-tools {
		margin-bottom: 12px;
	}
	.history-tools span {
		margin-right: auto;
	}
	.history-tools button,
	.pager button {
		min-height: 44px;
	}
	.pager {
		justify-content: space-between;
		border-top: 1px solid var(--line);
		padding-block: 6px;
	}
	.pager button:disabled {
		color: var(--muted);
		opacity: 0.65;
	}
	article {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: start;
		overflow-wrap: anywhere;
		padding: 18px 0;
		gap: 3px 14px;
	}
	article > * {
		grid-column: 1;
	}
	.reading,
	.reading .muted {
		font-size: 0.875rem;
		font-variant-numeric: tabular-nums;
	}
	.reading strong,
	.headline strong {
		font-weight: 600;
	}
	.headline .tag {
		text-transform: capitalize;
	}
	.metric {
		font-size: 15px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		margin-top: 6px;
	}
	.export {
		grid-column: 2;
		grid-row: 1/3;
		gap: 6px;
	}
	.export:hover,
	summary:hover {
		text-decoration: underline;
	}
	details {
		grid-column: 1/-1;
		margin-bottom: -10px;
	}
	summary {
		padding: 10px 0;
	}
	.check {
		border-top: 1px solid var(--line);
		display: grid;
		grid-template-columns: 155px minmax(0, 1fr);
		gap: 4px;
		font-size: 14px;
		padding: 12px 0;
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: 6px;
		text-align: center;
		padding: 36px 0;
	}
	.empty :global(svg) {
		color: var(--brand);
		margin-bottom: 6px;
	}
	@media (max-width: 640px) {
		.toolbar {
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			gap: 8px;
		}
		.toolbar button {
			margin: 0;
		}
		.export {
			grid-row: auto;
			grid-column: 1;
			justify-self: start;
		}
		.check,
		article {
			grid-template-columns: minmax(0, 1fr);
		}
		article {
			padding-bottom: 10px;
		}
	}
	@media (max-width: 520px) {
		.pair {
			gap: 4px 10px;
		}
		.sessions .muted {
			font-size: 0.875rem;
		}
		.toolbar {
			margin-bottom: 8px;
		}
	}
</style>
