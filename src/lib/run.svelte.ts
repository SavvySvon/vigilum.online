import { createContext, onMount } from 'svelte';

type Run = { stop: (() => void) | null };
const [getRun, provideRun] = createContext<Run>();
export { provideRun };
export type { Run };

// The route owns the workload. The layout only needs a way to stop it.
export function useRun(active: () => boolean, stop: () => void, needsAbort = true) {
	const run = getRun();
	let message = $state(
		'Tests require JavaScript. If controls stay disabled, allow scripts and reload this page.'
	);
	onMount(() => {
		message =
			needsAbort &&
			(typeof AbortController !== 'function' || !('reason' in new AbortController().signal))
				? 'Test unavailable. This browser lacks the cancellation support needed to stop safely.'
				: '';
	});
	$effect(() => {
		if (!active()) return;
		run.stop = stop;
		// Keep the single Stop action visible when a long setup form collapses.
		const panel = document.querySelector('.test-layout.running');
		if (
			panel &&
			(panel.getBoundingClientRect().top < 0 || panel.getBoundingClientRect().top > innerHeight / 2)
		)
			panel.scrollIntoView({ block: 'start' });
		return () => {
			run.stop = null;
		};
	});
	return () => message;
}
