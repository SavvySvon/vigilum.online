import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';
import { origin as production } from '../../src/lib/pages.ts';
import {
	assertCleared,
	delayedHistory,
	historyRecovery,
	concurrentHistory,
	storedRuns
} from './history.ts';

const origin = 'http://127.0.0.1:43921';
assert.equal(process.argv.length, 2);

async function checkAnalytics(browser: Browser) {
	const page = await browser.newPage({ serviceWorkers: 'block' });
	const scripts: string[] = [];
	const views: unknown[] = [];
	let blocked = false;
	// Serve every hostname from local preview. No analytics requests leave the browser.
	await page.route('**/*', async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === '/_vercel/insights/script.js') {
			scripts.push(url.origin);
			if (blocked) return route.abort();
			return route.fulfill({
				contentType: 'text/javascript',
				body: `
					let filter;
					window.va = (command, data) => {
						if (command === 'beforeSend') filter = data;
						if (command !== 'pageview') return;
						const event = filter({type: command, url: location.href});
						if (event) fetch('/_vercel/insights/view', {
							method: 'POST', body: JSON.stringify({ event, data })
						});
					};
					for (const args of window.vaq) window.va(...args);
				`
			});
		}
		if (request.method() !== 'GET') {
			const body: unknown = request.postDataJSON();
			views.push({ endpoint: url.href, body });
			return route.fulfill({ status: 204 });
		}
		const response = await page.request.get(origin + url.pathname + url.search, {
			maxRedirects: 0
		});
		await route.fulfill({ response });
	});
	for (const host of [
		'https://vigilum.online',
		'https://vigilum-online.vercel.app',
		'https://staging.vigilum.online',
		'https://www.vigilum.online.example.org',
		production + ':8443',
		'http://www.vigilum.online'
	]) {
		await page.goto(host);
		await page.locator('.mast.interactive').waitFor();
	}
	assert.deepEqual(scripts, []);
	assert.deepEqual(views, []);
	const viewSent = () => page.waitForResponse(production + '/_vercel/insights/view');
	await Promise.all([viewSent(), page.goto(production + '/?private=value#fragment')]);
	await Promise.all([viewSent(), page.locator('header a[href="/cpu"]').click()]);
	await Promise.all([viewSent(), page.goBack()]);
	assert.deepEqual(scripts, [production]);
	assert.equal(await page.locator('script[data-disable-auto-track="1"]').count(), 1);
	assert.deepEqual(
		views,
		['/', '/cpu', '/'].map((path) => ({
			endpoint: production + '/_vercel/insights/view',
			body: { event: { type: 'pageview', url: production + path }, data: { path, route: path } }
		}))
	);
	blocked = true;
	await page.goto(production + '/privacy');
	await page.locator('.mast.interactive').waitFor();
	await page.locator('header a[href="/ram"]').click();
	await page.locator('header a[href="/ram"][aria-current="page"]').waitFor();
	assert.equal(scripts.length, 2);
	assert.equal(views.length, 3);
	await page.close();
	console.log('Production-only page views, URL filtering and blocked analytics passed');
}

async function checkSecurity(page: Page, errors: string[]) {
	page.on('console', (message) => {
		if (message.type() === 'error' && /content security policy/i.test(message.text()))
			errors.push(message.text());
	});
	page.on('response', (response) => {
		if (!response.url().startsWith(origin + '/')) return;
		const h = response.headers();
		if (
			h['x-content-type-options'] !== 'nosniff' ||
			h['x-frame-options'] !== 'DENY' ||
			h['referrer-policy'] !== 'no-referrer'
		)
			errors.push('Missing response protections on ' + response.url());
	});
	const nonces = new Set<string>();
	for (const path of ['/', '/', '/missing-route', '/notices.txt']) {
		const res = await page.request.get(origin + path);
		assert.equal(res.status(), path === '/missing-route' ? 404 : 200);
		const h = res.headers();
		assert.equal(h['x-content-type-options'], 'nosniff');
		assert.equal(h['x-frame-options'], 'DENY');
		assert.equal(h['referrer-policy'], 'no-referrer');
		if (path.endsWith('.txt')) continue;
		const policy = h['content-security-policy'];
		assert.match(policy, /frame-ancestors 'none'/);
		assert.match(policy, /worker-src 'self'/);
		const nonce = policy.match(/script-src 'self' 'nonce-([^']+)'(?:;|$)/)?.[1];
		assert.ok(nonce && !nonces.has(nonce));
		assert.ok((await res.text()).includes('nonce="' + nonce + '"'));
		nonces.add(nonce);
	}
}

async function exercise(browser: Browser) {
	const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, hasTouch: true });
	const errors: string[] = [];
	const requests: string[] = [];
	await checkSecurity(page, errors);
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('request', (r) => {
		requests.push(r.url());
		if (r.method() !== 'GET' || !r.url().startsWith(origin + '/'))
			errors.push('unexpected request');
	});
	page.on('response', (r) => {
		if (r.status() >= 400) errors.push(r.url());
	});
	const go = async (path: string) => {
		await page.goto(origin + path);
		await page.waitForLoadState('networkidle');
	};
	await page.addInitScript(() => {
		if (location.pathname !== '/') return;
		Object.defineProperty(navigator, 'gpu', {
			get() {
				throw Error('GPU access on homepage');
			}
		});
		window.Worker = new Proxy(Worker, {
			construct() {
				throw Error('Worker created on homepage');
			}
		});
		HTMLCanvasElement.prototype.getContext = () => {
			throw Error('Context created on homepage');
		};
	});
	await go('/');
	const links = await page.locator('a').evaluateAll((nodes) =>
		Array.from(
			new Set(
				nodes
					.map((n) => n as HTMLAnchorElement)
					.filter((link) => link.origin === location.origin)
					.map((link) => link.pathname)
			)
		)
	);
	for (const path of requests.filter((url) => url.endsWith('.js'))) {
		const content = await (await page.request.get(path)).text();
		assert.doesNotMatch(
			content,
			/dispatchWorkgroups|@workgroup_size|webglcontextlost|primary march|ram\.worker/
		);
	}
	const model = page.locator('.model');
	const transform = (part: string) =>
		model.locator(part).evaluate((e) => getComputedStyle(e).transform);
	assert.equal(await page.locator('.caption').innerText(), '');
	const contactWidths = await model.evaluate((el) =>
		['.slot-contacts', '.edge-contacts'].map((selector) => {
			const contacts = el.querySelector<SVGGraphicsElement>(selector)!;
			return contacts.getBBox().width * contacts.getCTM()!.a;
		})
	);
	assert.ok(contactWidths[0] > 0 && Math.abs(contactWidths[0] - contactWidths[1]) < 0.01);
	const angle = await transform('.assembly');
	const before = await page.locator('h1').boundingBox();
	const actions = await page.locator('.actions').boundingBox();
	await page.waitForTimeout(450);
	assert.notEqual(angle, await transform('.assembly'));
	async function selectParts() {
		for (const [selector, title] of [
			['.cpu', 'Processor'],
			['.ram span', 'System memory'],
			['.gpu', 'Graphics processor'],
			['.vram i', 'Graphics memory']
		]) {
			const part = model.locator(selector).first();
			const box = await part.boundingBox();
			assert.ok(box);
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			assert.ok((await page.locator('.caption').innerText()).includes(title), title);
			const active = await part.evaluate((el) => el.closest('button')?.getAttribute('aria-label'));
			const edge = await part.evaluate((el) => {
				const style = getComputedStyle(el);
				return [style.outlineStyle, style.getPropertyValue('--rim').trim()];
			});
			assert.deepEqual(edge, ['none', '#baefd5']);
			const trace = model.locator('[data-trace].lit');
			assert.equal(await trace.count(), 1);
			assert.equal(await trace.getAttribute('data-trace'), active);
			assert.equal(await trace.evaluate((el) => getComputedStyle(el).stroke), 'rgb(185, 246, 215)');
			assert.equal(
				await model.locator('.emphasized').count(),
				active === 'CPU' ? 1 : active === 'RAM' ? 2 : 0
			);
			if (title === 'System memory') {
				const outline = await model
					.locator('.ram')
					.evaluate((el) =>
						[el, ...el.querySelectorAll('span')].map((n) => getComputedStyle(n).outlineStyle)
					);
				assert.deepEqual(outline, ['none', 'none', 'none']);
				assert.equal(
					await model.locator('.ram').evaluate((el) => getComputedStyle(el).pointerEvents),
					'none'
				);
			}
			assert.deepEqual(await page.locator('h1').boundingBox(), before);
			assert.deepEqual(await page.locator('.actions').boundingBox(), actions);
		}
	}
	await selectParts();
	const box = await model.boundingBox();
	assert.ok(box);
	await page.mouse.move(box.x + 70, box.y + 130);
	await page.mouse.down();
	await page.mouse.move(box.x + 140, box.y + 160, { steps: 6 });
	await page.mouse.up();
	assert.notEqual(await transform('.orbit'), 'none');
	assert.ok(
		await model.evaluate((e) => parseFloat((e as HTMLElement).style.getPropertyValue('--yaw')) > 5)
	);
	await model.locator('.cpu').focus();
	await page.keyboard.press('Home');
	await page.mouse.down();
	await page.mouse.move(box.x + 240, box.y + 190);
	await model.evaluate((e) => e.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })));
	await page.mouse.up();
	assert.equal(
		await model.evaluate((e) => (e as HTMLElement).style.getPropertyValue('--yaw')),
		'0deg'
	);
	await model.locator('.cpu').press('Enter');
	assert.equal(
		await model.locator('.cpu').evaluate((el) => getComputedStyle(el).outlineOffset),
		'-2px'
	);
	assert.equal(await model.locator('.cpu').getAttribute('aria-pressed'), 'true');
	const lift = await transform('.cpu');
	await page.waitForFunction(
		(first) => getComputedStyle(document.querySelector('.cpu')!).transform !== first,
		lift,
		{ timeout: 9500 }
	);
	await page.waitForFunction(
		(first) => getComputedStyle(document.querySelector('.cpu')!).transform === first,
		lift,
		{ timeout: 18000 }
	);
	// The 24s orbit and 16s assembly return to their shared starting pose after 48s.
	for (const cycle of [0, 48000]) {
		const samples = await model.evaluate((el, start) => {
			const animations = el.getAnimations({ subtree: true });
			const assembly = el.querySelector('.assembly')!;
			const buttons = Array.from(el.querySelectorAll('button'));
			return [21000, 3000, 9000, 7300, 8750, 10100, 11450, 13000].map((time) => {
				for (const animation of animations) {
					animation.pause();
					animation.currentTime = start + time;
				}
				return {
					yaw: new DOMMatrix(getComputedStyle(assembly).transform).m31,
					raised: buttons.filter(
						(b) => new DOMMatrix(getComputedStyle(b).transform).m43 > el.clientWidth * 0.02
					).length
				};
			});
		}, cycle);
		assert.ok(samples[0].yaw < -0.3 && Math.abs(samples[1].yaw) < 0.01 && samples[2].yaw > 0.3);
		assert.ok(samples.every(({ yaw }) => Math.abs(yaw) < 0.38));
		assert.deepEqual(
			samples.map((s) => s.raised),
			[4, 0, 3, 4, 3, 2, 1, 0]
		);
		await page.keyboard.press('Escape');
		assert.equal(await page.locator('.caption').innerText(), '');
		await page.locator('.actions a').last().focus();
		await selectParts();
		await model.evaluate(
			(el, t) => el.getAnimations({ subtree: true }).forEach((a) => (a.currentTime = t)),
			cycle + 6400
		);
		assert.notEqual(await transform('.cpu'), lift);
		await selectParts();
	}
	console.log('Home isolation, rotation, selection, keyboard, drag and assembly passed');
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.evaluate(() => localStorage.setItem('vigilum.motion', 'pause'));
	await page.reload();
	await page.locator('.mast.interactive').waitFor();
	assert.equal(await page.getByRole('button', { name: /board animation/i }).count(), 0);
	assert.doesNotMatch(
		await page.locator('footer').innerText(),
		/Tests run in your browser|v\d+\.\d+/
	);
	const support = page.locator('footer').getByRole('link', { name: /Support Vigilum/ });
	assert.equal(await support.getAttribute('href'), 'https://buymeacoffee.com/savvysvon');
	assert.equal(await support.getAttribute('rel'), 'noopener noreferrer');
	assert.equal(await support.getAttribute('target'), '_blank');
	assert.equal(await model.getByRole('button').count(), 4);
	const initial = await transform('.assembly');
	const seated = await transform('.cpu');
	await page.waitForTimeout(500);
	assert.notEqual(initial, await transform('.assembly'));
	await page.waitForFunction(
		(first) => getComputedStyle(document.querySelector('.cpu')!).transform !== first,
		seated,
		{ timeout: 7000 }
	);
	await model.locator('.cpu').press('End');
	async function checkPaused() {
		await model.evaluate(async (el) => {
			const animations = el.getAnimations({ subtree: true });
			await Promise.all(animations.map((a) => a.ready));
			if (animations.length !== 5 || animations.some((a) => a.playState !== 'paused'))
				throw Error('The orbit and all four parts must pause');
		});
		const pose = () => Promise.all(['.assembly', '.cpu', '.gpu', '.ram', '.vram'].map(transform));
		const frozen = await pose();
		await page.waitForTimeout(400);
		assert.deepEqual(await pose(), frozen);
	}
	await checkPaused();
	const orbit = await transform('.orbit');
	await model.locator('.cpu').press('ArrowRight');
	assert.notEqual(await transform('.orbit'), orbit);
	const touch = await model.locator('.gpu').boundingBox();
	assert.ok(touch);
	await page.touchscreen.tap(touch.x + touch.width / 2, touch.y + touch.height / 2);
	assert.equal(await model.locator('.gpu').getAttribute('aria-pressed'), 'true');
	await model.locator('.gpu').press('Home');
	const resumed = await transform('.assembly');
	await page.waitForTimeout(350);
	assert.notEqual(await transform('.assembly'), resumed);
	await page.reload();
	await page.locator('.mast.interactive').waitFor();
	const client = await page.context().newCDPSession(page);
	const swipe = async (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
		client.send('Input.dispatchTouchEvent', {
			type,
			touchPoints: type === 'touchEnd' ? [] : [{ x: 190, y }]
		});
	const touchBox = await model.boundingBox();
	assert.ok(touchBox);
	const center = touchBox.y + touchBox.height / 2;
	await swipe('touchStart', center);
	await swipe('touchMove', center - 50);
	await swipe('touchMove', center - 120);
	await swipe('touchEnd', 0);
	await page.waitForFunction(() => scrollY > 0);
	await client.detach();
	await page.evaluate(() => scrollTo(0, 0));
	const menu = page.getByLabel('Navigation', { exact: true });
	await menu.focus();
	await page.keyboard.press('Enter');
	await page.locator('header nav a:focus').waitFor();
	await page.keyboard.press('Escape');
	assert.equal(await menu.getAttribute('aria-expanded'), 'false');
	assert.equal(await menu.evaluate((e) => e === document.activeElement), true);
	await page.setViewportSize({ width: 640, height: 320 });
	await menu.click();
	const nav = await page.locator('#primary').boundingBox();
	assert.ok(nav && nav.y + nav.height <= 320, 'Landscape menu fits the viewport');
	await page.getByRole('link', { name: 'Quick Check', exact: true }).click();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForURL(origin + '/quick');
	assert.equal(await model.count(), 0);
	assert.equal(
		await page.locator('link[rel="canonical"]').getAttribute('href'),
		'https://www.vigilum.online/quick'
	);
	assert.equal(await page.locator('script[type="application/ld+json"]').count(), 0);
	await page.goBack();
	await page.waitForURL(origin + '/');
	await page.locator('script[type="application/ld+json"]').waitFor({ state: 'attached' });
	assert.equal(
		await page.locator('link[rel="canonical"]').getAttribute('href'),
		'https://www.vigilum.online/'
	);
	await page.goForward();
	await page.waitForURL(origin + '/quick');
	for (const module of ['quick', 'cpu', 'gpu', 'ram', 'combined', 'system']) {
		await go('/?module=' + module);
		assert.equal(page.url(), origin + '/' + (module === 'system' ? 'combined' : module));
	}
	for (const path of links) {
		await go(path);
		if (['/cpu', '/gpu', '/ram', '/combined', '/quick'].includes(path)) {
			const notice = page.locator('form .safety');
			assert.ok(await notice.isVisible(), path);
			assert.match(await notice.innerText(), /overheating/);
			assert.deepEqual(
				await notice.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
				['/safety', '/terms']
			);
		}
		assert.equal(await page.locator('head title').count(), 1);
		assert.equal(await page.locator('meta[name=description]').count(), 1);
		assert.equal(
			await page.locator('meta[property="og:title"]').getAttribute('content'),
			await page.title()
		);
		assert.equal(
			await page.locator('meta[name=robots][content=noindex]').count(),
			path === '/history' ? 1 : 0
		);
		assert.equal(
			await page.locator('script[type="application/ld+json"]').count(),
			path === '/' ? 1 : 0
		);
		assert.equal(
			await page.locator('link[rel="canonical"]').getAttribute('href'),
			'https://www.vigilum.online' + path
		);
		for (const width of [320, 390, 480, 768, 900, 991, 1024, 1366, 1920]) {
			await page.setViewportSize({ width, height: 800 });
			if (await page.locator('form .safety').count()) {
				const start = page.locator('form button[type=submit]');
				assert.ok(
					await start.evaluate((button) => {
						const r = button.getBoundingClientRect();
						return (
							r.top >= 0 &&
							r.bottom <= innerHeight &&
							r.height >= 44 &&
							button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
						);
					}),
					path + ' Start must be reachable at ' + width
				);
			}
			assert.ok(
				await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
				path + ' horizontal overflow ' + width
			);
		}
	}
	await go('/cpu');
	const tips = page.getByText('Tips for consistent results', { exact: true });
	const advice = page.getByText(/Warm up once, then run five times/);
	assert.ok(!(await advice.isVisible()));
	await tips.focus();
	await page.keyboard.press('Enter');
	await advice.waitFor();
	await page.getByRole('radio', { name: /Extreme/ }).check();
	assert.ok(await advice.isVisible());
	assert.ok(await page.getByRole('button', { name: 'Start render' }).isEnabled());
	await page.getByRole('radio', { name: /Continuous/ }).check();
	assert.equal(await tips.count(), 0);
	await go('/gpu');
	await page.setViewportSize({ width: 320, height: 720 });
	await page.getByLabel('Workload').selectOption('fixed');
	await tips.tap();
	await advice.waitFor();
	await page.getByText(/maximize this window/).waitFor();
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await page.getByLabel('Workload').selectOption('sustained');
	assert.equal(await tips.count(), 0);
	await page.setViewportSize({ width: 1440, height: 920 });
	await go('/cpu');
	await page.getByLabel('Use dark theme').click();
	const colors = () =>
		page.evaluate(() => [
			getComputedStyle(document.body).backgroundColor,
			getComputedStyle(document.body).color
		]);
	assert.deepEqual(await colors(), ['rgb(16, 23, 27)', 'rgb(239, 247, 248)']);
	await go('/history');
	assert.deepEqual(await colors(), ['rgb(16, 23, 27)', 'rgb(239, 247, 248)']);
	await page.getByLabel('Use light theme').click();
	const legacy = await page.evaluate(() => {
		const sample = {
			id: 'test',
			type: 'cpu',
			timestamp: new Date().toISOString(),
			title: 'CPU Standard',
			details: 'old',
			subtitle: '2 workers',
			score: 4,
			schemaVersion: 2,
			workloadVersion: 'old',
			indexVersion: 'old',
			tierLabel: 'legacy',
			calibration: 'uncalibrated'
		};
		const raw = JSON.stringify([
			null,
			{},
			sample,
			sample,
			...Array.from({ length: 31 }, (_, i) => ({ ...sample, id: String(i) }))
		]);
		localStorage.setItem('vigilum_benchmark_history_v2', raw);
		return raw;
	});
	await page.reload();
	await page.locator('article').first().waitFor();
	assert.equal(await page.locator('article').count(), 10);
	await page.getByText('Page 1 of 4').waitFor();
	const nextPage = page.getByRole('button', { name: 'Next', exact: true });
	for (let i = 0; i < 3; i++) await nextPage.click();
	assert.equal(await page.locator('article').count(), 2);
	assert.ok(await nextPage.isDisabled());
	await page.getByRole('button', { name: 'Previous', exact: true }).click();
	await page.getByText('Page 3 of 4').waitFor();
	assert.equal(
		await page.evaluate(() => localStorage.getItem('vigilum_benchmark_history_v2')),
		legacy
	);
	await page.getByLabel('Session type').selectOption('legacy');
	await page.getByText('Page 1 of 4').waitFor();
	page.once('dialog', (d) => void d.accept());
	await page.getByText('Clear Legacy history').click();
	await page.locator('article').first().waitFor({ state: 'detached' });
	assert.deepEqual(errors, []);
	console.log(
		'Touch, reduced motion, aliases, responsive links, canonical URLs and archive passed',
		links
	);
}
async function sessions(browser: Browser) {
	const pages = ['ram', 'gpu', 'cpu', 'quick', 'combined'];
	const staticPage = await browser.newPage({
		javaScriptEnabled: false,
		viewport: { width: 320, height: 640 }
	});
	for (const route of pages) {
		await staticPage.goto(origin + '/' + route);
		assert.ok(await staticPage.locator('form button[type=submit]').isDisabled());
		assert.match(await staticPage.locator('main').innerText(), /require JavaScript/);
		assert.ok(await staticPage.locator('header nav').isVisible());
	}
	await staticPage.close();
	const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await checkSecurity(page, errors);
	page.setDefaultTimeout(12000);
	const open = page.getByRole('link', { name: 'History', exact: true });
	const panel = page.getByRole('dialog', { name: 'History' });
	const close = panel.getByRole('button', { name: 'Close History' });
	const stop = panel.getByRole('button', { name: 'Stop test' });
	for (const route of pages) {
		const url = origin + '/' + route;
		await page.goto(url);
		await page.waitForLoadState('networkidle');
		if (route === 'cpu') await page.getByLabel('Workers', { exact: true }).fill('1');
		if (route === 'ram') await page.getByLabel('Duration').fill('3');
		await page.locator('form button[type=submit]').click();
		if (route === 'combined') await page.getByText(/s verified together/).waitFor();
		if (route === 'cpu') await page.getByText('Rendering', { exact: true }).waitFor();
		if (route === 'ram' || route === 'gpu')
			await page.getByText('Running', { exact: true }).waitFor();
		const stopAction = page.locator('form .stop');
		await stopAction.waitFor();
		assert.equal(await stopAction.count(), 1);
		assert.ok(
			await stopAction.evaluate((e) => {
				const r = e.getBoundingClientRect();
				return (
					r.top >= 0 &&
					r.bottom <= innerHeight &&
					r.height >= 44 &&
					e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
				);
			}),
			route + ' Stop must be reachable'
		);
		await open.click();
		await stop.waitFor();
		assert.equal(page.url(), url);
		assert.ok(await close.evaluate((el) => document.activeElement === el));
		await panel.getByLabel('Session type').selectOption(route);
		if (route === 'ram') {
			const monitor = page.locator('main dd').first();
			const time = await monitor.textContent();
			await page.waitForFunction(
				(old) => document.querySelector('main dd')?.textContent !== old,
				time
			);
		} else {
			const closed = page
				.workers()
				.map((worker) => worker.waitForEvent('close', { timeout: 3000 }));
			await stop.click();
			await Promise.all(closed);
		}
		await panel
			.locator('article')
			.filter({ hasText: route === 'ram' ? /completed/ : /stopped/ })
			.waitFor();
		assert.equal(await panel.locator('article').count(), 1);
		await page.setViewportSize({ width: 320, height: 640 });
		assert.ok(await panel.locator('.history-body').evaluate((e) => e.scrollWidth <= e.clientWidth));
		await page.setViewportSize({ width: 390, height: 820 });
		assert.equal(await stop.count(), 0);
		assert.equal(page.workers().length, 0);
		assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
		const rows = await panel.locator('article').allInnerTexts();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
		assert.equal(await page.locator('main article, main #history').count(), 0);
		await open.click();
		await panel.getByLabel('Session type').selectOption(route);
		assert.deepEqual(await panel.locator('article').allInnerTexts(), rows);
		await page.mouse.click(2, 2);
		await panel.waitFor({ state: 'hidden' });
		assert.ok(await open.evaluate((el) => document.activeElement === el));
		assert.equal(page.url(), url);
		console.log(route, 'History preserved the route and received one result');
	}
	await page.addInitScript(() =>
		Object.defineProperty(window, 'AbortController', { value: undefined })
	);
	await page.goto(origin + '/ram');
	await page.getByText(/lacks the cancellation support/).waitFor();
	assert.ok(await page.locator('form button[type=submit]').isDisabled());
	assert.deepEqual(errors, []);
	await page.close();
}
async function historyCapacity(browser: Browser) {
	const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
	await page.goto(origin + '/ram', { waitUntil: 'networkidle' });
	await page.getByLabel('Workload').selectOption('once');
	const start = page.getByRole('button', { name: /^(Start RAM test|Run again)$/ });
	const result = page.getByRole('button', { name: 'Export JSON', exact: true });
	await start.click();
	await result.waitFor();
	const [sample] = (await storedRuns(page, 'ram')) as { startedAt: string }[];
	assert.ok(sample);
	await page.evaluate((sample) => {
		const key = 'vigilum.ram.history.1';
		const runs = Array.from({ length: 47 }, (_, i) => ({
			...sample,
			startedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, i)).toISOString()
		}));
		localStorage.setItem(key, JSON.stringify(runs));
		localStorage.setItem(
			'vigilum_benchmark_history_v2',
			JSON.stringify([
				{
					id: 'older',
					type: 'cpu',
					timestamp: new Date(0).toISOString(),
					title: 'CPU',
					score: 1,
					schemaVersion: 2,
					workloadVersion: 'old',
					indexVersion: 'old',
					calibration: 'uncalibrated'
				}
			])
		);
		localStorage.setItem('vigilum_history_coordination_v1', 'old');
		localStorage.setItem('unrelated', 'keep');
		localStorage.setItem('vigilum.theme', 'dark');
	}, sample);
	await start.click();
	await result.waitFor();
	const current = await storedRuns(page, 'ram');
	assert.equal(current.length, 2);
	const before = await page.evaluate(() => localStorage.getItem('vigilum.ram.history.1'));
	await start.click();
	await page.getByRole('alert').filter({ hasText: 'History is full' }).waitFor();
	assert.ok(await result.isVisible());
	assert.deepEqual(await storedRuns(page, 'ram'), current);
	assert.equal(await page.evaluate(() => localStorage.getItem('vigilum.ram.history.1')), before);
	await page.getByRole('link', { name: 'History', exact: true }).click();
	const modal = page.getByRole('dialog');
	await modal.getByText('50 of 50 slots used').waitFor();
	assert.equal(await modal.locator('article').count(), 10);
	await modal.getByRole('button', { name: 'Next', exact: true }).click();
	await modal.getByText('Page 2 of 5').waitFor();
	assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth));
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		modal.getByRole('button', { name: 'Export all (50)' }).click()
	]);
	const data = JSON.parse(await readFile(await file.path(), 'utf8')) as {
		runs: unknown[];
		legacySummaries: unknown[];
	};
	assert.equal(data.runs.length, 49);
	assert.equal(data.legacySummaries.length, 1);
	await file.delete();
	const clear = modal.getByRole('button', { name: 'Clear all history' });
	await Promise.all([
		page.waitForEvent('dialog').then((dialog) => dialog.dismiss()),
		clear.click()
	]);
	assert.equal(await page.evaluate(() => localStorage.getItem('vigilum.ram.history.1')), before);
	await Promise.all([page.waitForEvent('dialog').then((dialog) => dialog.accept()), clear.click()]);
	await modal.getByText('History cleared.').waitFor();
	await assertCleared(page);
	assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).sort()), [
		'unrelated',
		'vigilum.theme'
	]);
	await page.keyboard.press('Escape');
	await start.click();
	await result.waitFor();
	assert.equal((await storedRuns(page, 'ram')).length, 1);
	await page.close();
	console.log('Shared History capacity, paging, export, clear and fresh save passed');
}
const server = await preview({
	preview: { host: '127.0.0.1', port: 43921, strictPort: true, open: false }
});
try {
	const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
	try {
		await checkAnalytics(browser);
		await exercise(browser);
		await sessions(browser);
		await historyCapacity(browser);
		await concurrentHistory(browser, origin);
		await historyRecovery(browser, origin);
		await delayedHistory(browser, origin);
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
console.log('Verified suite: site');
