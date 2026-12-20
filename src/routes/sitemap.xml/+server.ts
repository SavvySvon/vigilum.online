import { origin, pages } from '#lib/pages.ts';
export const prerender = true;
export function GET() {
	const urls = Object.entries(pages)
		.filter(([, page]) => !page.noindex)
		.map(([path]) => `<url><loc>${origin}${path}</loc></url>`);
	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`,
		{ headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
	);
}
