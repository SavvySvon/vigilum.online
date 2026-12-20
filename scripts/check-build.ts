import assert from 'node:assert/strict';
import { origin, pages } from '../src/lib/pages.ts';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const output = '.vercel/output';
const assets = readdirSync(join(output, 'static'), { recursive: true, encoding: 'utf8' });
assert.ok(!assets.some((file) => file.endsWith('.map')), 'Unexpected public source map');

// The entry must resolve inside the packaged function even on Windows.
const root = realpathSync(join(output, 'functions', 'index.func'));
const config: unknown = JSON.parse(readFileSync(join(root, '.vc-config.json'), 'utf8'));
assert.ok(config && typeof config === 'object' && 'handler' in config);
const { handler } = config;
assert.ok(typeof handler === 'string' && !isAbsolute(handler) && !handler.includes('\\'));
const entry = realpathSync(join(root, handler));
assert.ok(entry.startsWith(root + sep), 'Handler escapes the packaged function');
const { default: app } = (await import(pathToFileURL(entry).href)) as {
	default: { fetch(request: Request): Promise<Response> };
};
const sitemap = readFileSync(join(output, 'static', 'sitemap.xml'), 'utf8');
const listed = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
assert.deepEqual(
	listed,
	Object.entries(pages)
		.filter(([, meta]) => !meta.noindex)
		.map(([route]) => origin + route)
);
assert.ok(
	readFileSync(join(output, 'static', 'robots.txt'), 'utf8').includes(
		'Sitemap: ' + origin + '/sitemap.xml'
	)
);
const image = readFileSync(join(output, 'static', 'share.png'));
assert.equal(image.toString('ascii', 1, 4), 'PNG');
assert.equal(image.readUInt32BE(16), 1200);
assert.equal(image.readUInt32BE(20), 630);
for (const name of ['quick', 'cpu', 'gpu', 'ram', 'combined', 'system']) {
	const response = await app.fetch(new Request('http://localhost/?module=' + name));
	assert.equal(response.status, 308);
	const target = response.headers.get('location');
	assert.ok(target);
	assert.equal(
		new URL(target, origin).href,
		origin + '/' + (name === 'system' ? 'combined' : name)
	);
}
for (const field of ['title', 'description'] as const)
	assert.equal(
		new Set(Object.values(pages).map((info) => info[field])).size,
		Object.keys(pages).length
	);
for (const route of [...Object.keys(pages), '/missing-route']) {
	const response: Response = await app.fetch(new Request('http://localhost' + route));
	assert.equal(response.status, route === '/missing-route' ? 404 : 200, route);
	assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
	const html = await response.text();
	if (route === '/missing-route') {
		assert.ok(html.includes('name="robots" content="noindex"'));
		assert.ok(!html.includes('rel="canonical"'));
		continue;
	}
	const meta = pages[route];
	assert.ok(html.includes('<title>' + meta.title + '</title>'), route);
	assert.ok(html.includes('name="description" content="' + meta.description + '"'), route);
	assert.ok(html.includes('rel="canonical" href="' + origin + route + '"'), route);
	assert.ok(html.includes('property="og:url" content="' + origin + route + '"'), route);
	assert.ok(html.includes('property="og:image" content="' + origin + '/share.png"'), route);
	assert.equal(html.includes('name="robots" content="noindex"'), !!meta.noindex, route);
	if (route === '/') {
		const data = html.match(/<script[^>]+type="application\/ld\+json"[^>]*>([^<]+)<\/script>/);
		assert.ok(data);
		assert.deepEqual(JSON.parse(data[1]), {
			'@context': 'https://schema.org',
			'@type': 'WebSite',
			name: 'Vigilum',
			url: origin + '/'
		});
	}
}
console.log('Verified packaged routes, error page and public source map exclusion');
