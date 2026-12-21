import { origin, pages } from './pages.ts';

type View = { type: string; url: string };
type Analytics = Window & {
	vaq?: [string, unknown][];
	va?: (command: string, data: unknown) => void;
};

function publicPage(event: View) {
	if (event.type !== 'pageview') return null;
	const url = new URL(event.url);
	if (url.origin !== origin || !Object.hasOwn(pages, url.pathname)) return null;
	return { type: event.type, url: origin + url.pathname };
}

export function recordPage(path: string) {
	if (!import.meta.env.PROD || location.origin !== origin || !Object.hasOwn(pages, path)) return;

	const client = window as Analytics;
	if (!client.vaq) {
		// SvelteKit reports completed navigations. Disable Vercel's automatic history listener.
		client.vaq = [['beforeSend', publicPage]];
		const script = document.createElement('script');
		script.src = '/_vercel/insights/script.js';
		script.dataset.disableAutoTrack = '1';
		script.onload = script.onerror = () => {
			// Stop buffering once the script has drained the queue or failed to load.
			client.vaq = [];
		};
		document.head.appendChild(script);
	}
	const view = { path, route: path };
	if (client.va) client.va('pageview', view);
	else if (client.vaq.length) client.vaq.push(['pageview', view]);
}
