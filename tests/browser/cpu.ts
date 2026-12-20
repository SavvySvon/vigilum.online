import { assertCleared } from './history.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium, type Locator, type Page } from 'playwright-core';
import { preview } from 'vite';
import { readCpuResult } from '../../src/lib/benchmarks/cpu/result.ts';
import type { Reply } from '../../src/lib/benchmarks/cpu/protocol.ts';

const args = process.argv.slice(2);
assert.ok(
	args.length === 0 || (args.length === 1 && args[0] === '--full'),
	'Expected optional --full'
);
const full = args.length === 1;

async function download(page: Page, area: Locator) {
	const waiting = page.waitForEvent('download');
	await area.getByRole('button', { name: 'Export JSON' }).first().click();
	const file = await waiting;
	const path = await file.path();
	const record = readCpuResult(JSON.parse(await readFile(path, 'utf8')));
	assert.ok(record, 'Invalid CPU download');
	const check = spawnSync(process.execPath, ['scripts/verify-cpu.ts', path], { encoding: 'utf8' });
	assert.equal(check.status, 0, check.stderr);
	await file.delete();
	return record;
}

async function exercise(page: Page, origin: string) {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('request', (request) => {
		if (!request.url().startsWith(origin) || request.method() !== 'GET')
			errors.push('Unexpected request');
	});
	page.setDefaultTimeout(10000);
	const monitor = page.getByRole('region', { name: 'Render monitor' });
	const history = page.getByRole('dialog', { name: 'History' });
	async function showHistory() {
		await page.waitForLoadState('networkidle');
		await page.getByRole('link', { name: 'History', exact: true }).click();
		await history.getByLabel('Session type').selectOption(new URL(page.url()).pathname.slice(1));
	}
	const start = page.getByRole('button', { name: /^(Start render|Run again)$/ });
	const stop = page.getByRole('button', { name: 'Stop', exact: true });
	const workers = page.getByRole('spinbutton');
	const select = (label: string) => page.getByRole('radio', { name: new RegExp(label) }).check();
	const waitForTiles = () =>
		page.waitForFunction(() => (document.querySelector('progress')?.value ?? 0) > 0);
	await page.goto(origin + '/?module=cpu');
	await start.waitFor();
	const pool = Number(await workers.inputValue());
	console.log('Browser-reported default', pool);
	assert.equal(page.workers().length, 0);
	for (const width of [320, 390, 768, 1440]) {
		await page.setViewportSize({ width, height: 850 });
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	}

	async function stopWorkers(expected: number) {
		const running = page.workers();
		assert.equal(running.length, expected);
		// Register before Stop because the browser reports thread shutdown asynchronously.
		await Promise.all([
			...running.map((worker) => worker.waitForEvent('close', { timeout: 3000 })),
			stop.click()
		]);
		await start.waitFor();
		assert.equal(page.workers().length, 0);
	}

	async function completed(label: string, count: number) {
		await select(label);
		await workers.fill(String(count));
		await page.evaluate((workers) => {
			const audit = { ready: 0, first: 0, last: 0, counts: Array<number>(workers).fill(0) };
			Object.assign(window, { audit });
			const NativeWorker = window.Worker;
			let worker = 0;
			window.Worker = class extends NativeWorker {
				constructor(...args: ConstructorParameters<typeof NativeWorker>) {
					super(...args);
					const slot = worker++;
					this.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
						if (data.type === 'ready') audit.ready = performance.now();
						if (data.type === 'rendered') {
							audit.last = performance.now();
							audit.counts[slot]++;
						}
					});
					this.postMessage = new Proxy(this.postMessage.bind(this), {
						apply(target, self, args: unknown[]) {
							const message = args[0];
							if (
								message &&
								typeof message === 'object' &&
								'type' in message &&
								message.type === 'render'
							)
								audit.first ||= performance.now();
							Reflect.apply(target, self, args);
						}
					});
				}
			};
		}, count);
		await start.click();
		await stop.waitFor();
		await start.waitFor({ timeout: 600000 });
		assert.ok((await monitor.innerText()).includes('Completed'));
		const record = await download(page, monitor);
		assert.equal(record.status, 'completed');
		assert.equal(
			await page
				.locator('main')
				.getByRole('link', { name: /Support Vigilum/ })
				.count(),
			1
		);
		const o = record.observation;
		assert.equal(o.readyWorkers, count);
		const audit = await page.evaluate(() => {
			const { audit } = window as Window &
				typeof globalThis & {
					audit: { ready: number; first: number; last: number; counts: number[] };
				};
			return { ...audit, now: performance.now() };
		});
		assert.deepEqual(o.tilesByWorker, audit.counts);
		assert.ok(audit.counts.every((n) => n > 0));
		assert.ok(audit.first > 0 && audit.last > audit.first);
		assert.ok(
			o.elapsedMs &&
				o.elapsedMs >= audit.last - audit.first &&
				o.elapsedMs <= audit.now - audit.ready
		);
		await monitor.getByText(/Verified tiles by worker/).click();
		assert.deepEqual(
			await monitor.locator('details dl dd').allTextContents(),
			audit.counts.map((n) => n.toLocaleString('en-US'))
		);
		assert.equal(o.backgrounded, false);
		assert.equal(o.tiles, 8160);
		assert.equal(o.matchedProbes, 5);
		assert.equal(o.primarySamples, label === 'Standard' ? 1592524800 : 3981312000);
		assert.ok(o.elapsedMs);
		assert.equal(record.calculated.index, 1000000 / o.elapsedMs);
		assert.equal(
			record.calculated.primarySamplesPerSecond,
			(o.primarySamples * 1000) / o.elapsedMs
		);
		assert.ok((await monitor.innerText()).includes(record.calculated.index.toFixed(3) + ' points'));
		const digest = await page
			.locator('canvas')
			.first()
			.evaluate(async (canvas: HTMLCanvasElement) => {
				const data = canvas.getContext('2d')!.getImageData(0, 0, 1920, 1080).data;
				for (let i = 3; i < data.length; i += 4)
					if (data[i] !== 255) throw new Error('Missing pixel');
				return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join('.');
			});
		await page.reload();
		await showHistory();
		assert.deepEqual(await download(page, history), record);
		const latest = history.locator('article').first();
		assert.ok((await latest.innerText()).includes(record.calculated.index.toFixed(3) + ' points'));
		assert.ok((await latest.innerText()).includes((o.elapsedMs / 1000).toFixed(3) + ' s'));
		console.log(
			label,
			count,
			'workers',
			o.elapsedMs,
			'ms',
			record.calculated.index,
			'points',
			o.lastFrameDigest
		);
		await page.keyboard.press('Escape');
		return { digest, frame: o.lastFrameDigest };
	}

	if (full) {
		const multi = await completed('Standard', pool);
		assert.deepEqual(await completed('Standard', 1), multi, 'Worker count changed output');
		assert.notEqual((await completed('Extreme', pool)).digest, multi.digest);
		await select('Continuous');
		let continuousDigest: string | null = null;
		for (const preview of [true, false]) {
			await page.getByRole('checkbox').setChecked(preview);
			await start.click();
			if (preview) {
				await page.waitForFunction(
					() => {
						const progress = document.querySelector('progress');
						return (
							progress &&
							progress.value > progress.max / 4 &&
							progress.value < progress.max * 0.75 &&
							document
								.querySelector('[aria-label="Render monitor"]')
								?.textContent?.includes('1 full pass')
						);
					},
					undefined,
					{ timeout: 240000 }
				);
				const second = await monitor
					.locator('canvas')
					.first()
					.evaluate((canvas: HTMLCanvasElement) => {
						const context = canvas.getContext('2d')!;
						return {
							checked: context.getImageData(0, 0, 1, 1).data[3],
							pending: context.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data[3],
							background: getComputedStyle(canvas.parentElement!).backgroundColor
						};
					});
				assert.deepEqual(second, { checked: 255, pending: 0, background: 'rgb(68, 78, 88)' });
				console.log('Second pass shows verified tiles above pending gray pixels');
			}
			await monitor.getByText(/2 full passes/).waitFor({ timeout: 240000 });
			await stopWorkers(pool);
			const record = await download(page, monitor);
			assert.equal(record.calculated.index, null);
			assert.ok(record.observation.lastFrameDigest);
			if (preview) continuousDigest = record.observation.lastFrameDigest;
			assert.equal(record.observation.lastFrameDigest, continuousDigest);
			assert.equal(record.observation.preview, preview);
			assert.equal(record.status, 'stopped');
			console.log(
				preview ? 'Continuous with preview' : 'Continuous without preview',
				record.observation.frames,
				'passes',
				record.observation.lastFrameDigest
			);
		}
		await page.getByRole('checkbox').check();
	}

	await select('Continuous');
	await workers.fill('1');
	await start.click();
	await waitForTiles();
	await page.waitForFunction(() => {
		const overlay = document.querySelectorAll('canvas')[1];
		return overlay
			.getContext('2d')!
			.getImageData(0, 0, 1920, 1080)
			.data.some((v, i) => i % 4 === 3 && v > 0);
	});
	await stop.click();
	const interrupted = await download(page, monitor);
	assert.equal(interrupted.status, 'stopped');
	assert.equal(interrupted.calculated.index, null);
	assert.ok(interrupted.observation.tiles > 0);
	await showHistory();
	assert.deepEqual(await download(page, history), interrupted);
	await page.keyboard.press('Escape');
	for (let i = 0; i < 10; i++) {
		await start.click();
		await waitForTiles();
		await stopWorkers(1);
	}
	await showHistory();
	page.once('dialog', (d) => void d.accept());
	await history.getByRole('button', { name: 'Clear CPU history' }).click();
	await history.getByRole('button', { name: 'Export JSON' }).first().waitFor({ state: 'detached' });
	await assertCleared(page, 'cpu');
	assert.equal(
		await page.evaluate((key) => localStorage.getItem(key), 'vigilum.cpu.history.1'),
		null
	);
	await page.keyboard.press('Escape');
	console.log('Marker, cancellation, ten restarts and history clear passed');

	// Observe worker replies and canvas calls in isolated trials.
	for (const mode of ['Standard', 'Extreme', 'Continuous']) {
		await page.goto(origin + '/cpu');
		await page.waitForLoadState('networkidle');
		await select(mode);
		await workers.fill(String(Math.min(pool, 2)));
		await page.evaluate(() => {
			const [image, overlay] = document.querySelectorAll('canvas');
			const active = new Set<number>();
			const ready = new Set<number>();
			window.Worker = class extends Worker {
				constructor(url: URL | string, options?: WorkerOptions) {
					super(url, options);
					this.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
						if (data.type === 'started') active.add(data.tile);
						if (data.type === 'rendered') {
							active.delete(data.tile);
							ready.add(data.tile);
							if (document.hidden)
								image.dataset.hiddenReplies = String(Number(image.dataset.hiddenReplies ?? 0) + 1);
						}
					});
				}
			};
			const tileAt = (x: number, y: number) => (y / 16) * (image.width / 16) + x / 16;
			const markers = overlay.getContext('2d')!;
			const fill = markers.fillRect.bind(markers);
			markers.strokeRect = () => {
				throw Error('Unexpected worker outline');
			};
			markers.fillRect = (x, y, w, h) => {
				if (!active.has(tileAt(x, y))) throw Error('Preview marked an inactive tile');
				if (w !== 16 || h !== Math.min(16, image.height - y))
					throw Error('Marker does not match tile bounds');
				overlay.dataset.marker = 'yes';
				fill(x, y, w, h);
			};
			const ctx = image.getContext('2d')!;
			const paint = ctx.putImageData.bind(ctx);
			let count = 0;
			ctx.putImageData = (data: ImageData, x: number, y: number) => {
				if (!ready.delete(tileAt(x, y))) throw Error('Unreported or duplicate tile paint');
				paint(data, x, y);
				image.dataset.painted = String(++count);
			};
		});
		await start.click();
		await page.waitForFunction(
			() =>
				document.querySelector('canvas[data-marker]') &&
				Number(document.querySelector('canvas')?.dataset.painted) >= 24
		);
		// Playwright normally emulates a focused page even with multiple tabs.
		// Exercise visibility loss separately from the pagehide navigation below.
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, value: true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await page.waitForFunction(
			() => Number(document.querySelector('canvas')?.dataset.hiddenReplies) > 5,
			undefined,
			{ polling: 50 }
		);
		await page.evaluate(() => {
			Reflect.deleteProperty(document, 'hidden');
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await stopWorkers(Math.min(pool, 2));
		const sample = await download(page, monitor);
		assert.equal(sample.status, 'stopped');
		assert.equal(sample.observation.backgrounded, true);
		assert.match(await monitor.innerText(), /Background run/);
		assert.equal(
			sample.observation.tiles,
			Number(await monitor.locator('canvas').first().getAttribute('data-painted'))
		);
		assert.equal(sample.calculated.index, null);
		assert.equal(sample.observation.mode, mode.toLowerCase());
		assert.equal(sample.observation.preview, true);
		console.log(mode, 'preview markers, checked pixels and Stop flush passed');
	}

	await page.goto(origin + '/history');
	await page
		.getByText(/Background run/)
		.first()
		.waitFor();
	assert.equal(await page.getByText(/Background run/).count(), 3);

	for (const fault of [
		'corrupt',
		'missing',
		'skipped',
		'freeze',
		'worker',
		'decode',
		'pagehide'
	] as const) {
		await page.addInitScript(
			({ fault }) => {
				// Faults exist only in this isolated tab. The production worker code is unchanged.
				if (!location.search.includes(fault)) return;
				window.Worker = class extends Worker {
					constructor(url: URL | string, options?: WorkerOptions) {
						super(url, options);
						this.addEventListener('message', (event: MessageEvent<Reply>) => {
							if (fault === 'missing' && event.data.type !== 'ready')
								event.stopImmediatePropagation();
							if (event.data.type !== 'rendered') return;
							if (fault === 'corrupt' && event.data.pixels) event.data.pixels[0] ^= 1;
							if (fault === 'skipped' && event.data.tile === 0) event.stopImmediatePropagation();
							if (fault === 'freeze') document.dispatchEvent(new Event('freeze'));
							if (fault === 'worker') this.dispatchEvent(new ErrorEvent('error'));
							if (fault === 'decode') this.dispatchEvent(new MessageEvent('messageerror'));
							if (fault === 'pagehide') window.dispatchEvent(new Event('pagehide'));
						});
					}
				};
			},
			{ fault }
		);
		await page.goto(origin + '/cpu?test=' + fault);
		await workers.fill('1');
		await start.click();
		await monitor.getByText(/Failed|Interrupted/).waitFor({ timeout: 22000 });
		const result = await download(page, monitor);
		assert.equal(
			result.observation.reason,
			{
				corrupt: 'verification',
				missing: 'timeout',
				skipped: 'verification',
				freeze: 'hidden',
				worker: 'worker',
				decode: 'worker',
				pagehide: 'hidden'
			}[fault]
		);
		assert.equal(result.calculated.index, null);
		await showHistory();
		assert.deepEqual(await download(page, history), result);
		assert.equal(page.workers().length, 0);
		console.log('Injected', fault, result.status);
	}
	await page.addInitScript(() => {
		if (location.search === '?test=unsupported') {
			Object.defineProperty(window, 'Worker', { value: undefined });
			Object.defineProperty(window, 'localStorage', {
				get() {
					throw new Error('Storage blocked');
				}
			});
		}
	});
	await page.goto(origin + '/cpu?test=unsupported');
	await start.click();
	await monitor.getByText(/Unavailable/).waitFor();
	const unavailable = await download(page, monitor);
	assert.equal(unavailable.status, 'unavailable');
	assert.equal(unavailable.calculated.index, null);
	assert.ok((await monitor.innerText()).includes('Run not saved'));
	console.log('Unavailable workers and blocked storage preserved the unscored export');
	await page.goto(origin + '/cpu');
	await page.waitForLoadState('networkidle');
	await page.evaluate(() => {
		Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
			value: () => {
				throw new DOMException('Blocked', 'SecurityError');
			}
		});
	});
	await start.click();
	await page.getByText(/Canvas preview is unavailable/).waitFor();
	assert.equal(page.workers().length, 0);
	await select('Continuous');
	await page.getByRole('checkbox').uncheck();
	await workers.fill('1');
	await start.click();
	await waitForTiles();
	await stopWorkers(1);
	const headless = await download(page, monitor);
	assert.equal(headless.status, 'stopped');
	assert.equal(headless.observation.preview, false);
	assert.ok(headless.observation.tiles > 0);
	assert.deepEqual(errors, []);
}

const server = await preview({
	preview: { host: '127.0.0.1', port: 43918, strictPort: true, open: false }
});
try {
	const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
	try {
		console.log('Chromium', browser.version(), full ? 'full' : 'bounded');
		await exercise(await browser.newPage(), 'http://127.0.0.1:43918');
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
console.log('Verified suite: cpu');
