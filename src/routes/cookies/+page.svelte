<script lang="ts">
	import { resolve } from '$app/paths';
	import { historyLimit, pageSize } from '#lib/benchmarks/history-limits.ts';
</script>

<main class="wrap page" style="max-width:740px">
	<h1>Cookies and storage</h1>
	<h2 class="mt-8">Browser storage</h2>
	<p class="mt-2 leading-7">
		Vigilum sets no tracking cookies. We use cookieless <a href={resolve('/privacy')}>
			page view analytics
		</a>
		on www.vigilum.online. IndexedDB stores new runs and the markers used to coordinate History across
		tabs. Local storage holds your theme and any older runs. Saving also requires Web Locks. Private browsing,
		storage limits or browser settings can prevent saving.
	</p>
	<h2 class="mt-8">History limits</h2>
	<p class="mt-2 leading-7">
		History shows {pageSize} runs per page and shares {historyLimit} slots across all tests. Older and
		unsupported entries count toward the limit. If you already have more, your entries stay in place.
		When full, automatic saving pauses. You can still test and download the current result.
	</p>
	<h2 class="mt-8">Removing data</h2>
	<p class="mt-2 leading-7">
		If History cannot read a list, you can still export readable runs from other lists. Automatic
		saving pauses until History can count all entries. Check the category and source before removing
		an unreadable list. Removal is permanent.
	</p>
	<p class="mt-2 leading-7">
		Export any results you want to keep first. Clear a category to remove its runs or use Clear all
		history to remove every category, older summaries and the markers used to coordinate tabs. This
		leaves your theme and downloaded files alone. If History cannot be cleared here, use your
		browser’s site data controls. This also removes your theme preference.
	</p>
	<h2 class="mt-8">Where to find results</h2>
	<p class="mt-2 leading-7">
		History is specific to the browser profile and site address. Sessions from a different hostname
		or browser do not transfer automatically. Export all includes readable results across all pages
		and summaries for legacy runs.
	</p>
</main>
