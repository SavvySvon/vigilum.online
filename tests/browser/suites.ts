import { savedRender, compareFps } from '../../src/lib/benchmarks/saved-render.ts';
import { limitRam } from './ram-limit.ts';
import { checkPresets } from './presets.ts';
import { assertCleared, putGroup, storedRuns } from './history.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { preview } from 'vite';
import { chromium, type Page } from 'playwright-core';
import { readSuite, type Suite } from '../../src/lib/benchmarks/suite-result.ts';
import { MiB } from '../../src/lib/benchmarks/methods.ts';

const origin = 'http://127.0.0.1:43920';
assert.equal(process.argv.length, 2);
function inject() {
	const fault = location.search.slice(1);
	// Track the app's termination requests independently of browser close events.
	const live = new Set<Worker>();
	Object.assign(window, { liveWorkers: () => live.size });
	window.Worker = class extends Worker {
		constructor(...args: ConstructorParameters<typeof Worker>) {
			super(...args);
			live.add(this);
		}
		terminate() {
			super.terminate();
			if (!live.delete(this)) throw new Error('Worker terminated twice');
		}
	};
	if (fault === 'allocation' || fault === 'lost-context' || fault === 'trace') {
		const Original = Worker;
		const trace = {
			tiles: 0,
			ramBytes: 0,
			reads: 0,
			firstCPU: 0,
			lastCPU: 0,
			firstGPU: 0,
			lastGPU: 0,
			firstRAM: 0,
			lastRAM: 0
		};
		Object.assign(window, { trace });
		window.Worker = class extends Original {
			constructor(...args: ConstructorParameters<typeof Original>) {
				super(...args);
				this.addEventListener(
					'message',
					(event: MessageEvent<{ type: string; chunks?: number; bytes?: number }>) => {
						const data = event.data;
						if (fault === 'allocation' && data.type === 'ready' && data.chunks === 2)
							data.type = 'allocation';
						if (data.type === 'rendered' && ++trace.tiles % 1296 === 0) {
							trace.lastCPU = performance.now();
							trace.firstCPU ||= trace.lastCPU;
						}
						if (data.type === 'progress') {
							trace.ramBytes += 4194304;
							if (trace.ramBytes % (256 * 1048576) === 0) {
								trace.lastRAM = performance.now();
								trace.firstRAM ||= trace.lastRAM;
							}
						}
					}
				);
			}
		};
		const gl = WebGL2RenderingContext.prototype;
		const read = Object.getOwnPropertyDescriptor(gl, 'readPixels')
			?.value as WebGL2RenderingContext['readPixels'];
		gl.readPixels = new Proxy(read, {
			apply(target, self: WebGL2RenderingContext, args: unknown[]) {
				Reflect.apply(target, self, args);
				if (++trace.reads % 5 === 0) {
					trace.lastGPU = performance.now();
					trace.firstGPU ||= trace.lastGPU;
					if (fault === 'lost-context') self.getExtension('WEBGL_lose_context')?.loseContext();
				}
			}
		});
	}
	if (fault === 'fallback') {
		Object.defineProperty(window, 'structuredClone', { value: undefined });
		Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', { value: undefined });
	}
	if (fault.startsWith('stall-')) {
		Object.defineProperty(navigator, 'hardwareConcurrency', { value: 3 });
		const Original = Worker;
		window.Worker = class extends Original {
			constructor(...args: ConstructorParameters<typeof Original>) {
				super(...args);
				this.addEventListener('message', (e: MessageEvent<{ type: string }>) => {
					if (
						(fault === 'stall-cpu' && e.data.type === 'rendered') ||
						(fault === 'stall-ram' && e.data.type === 'progress')
					)
						e.stopImmediatePropagation();
				});
			}
		};
		if (fault === 'stall-gl') {
			const gl = WebGL2RenderingContext.prototype;
			gl.clientWaitSync = function () {
				return this.TIMEOUT_EXPIRED;
			};
		}
	}
	if (fault === 'fallback' || fault === 'none')
		Object.defineProperty(navigator, 'gpu', { value: undefined });
	if (fault === 'none')
		Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null });
	if (fault === 'denied' || fault === 'restricted') {
		const deny = () => {
			throw new DOMException('Access denied', 'SecurityError');
		};
		Object.defineProperty(navigator, 'gpu', {
			value: {
				requestAdapter: () => Promise.reject(new DOMException('Access denied', 'NotAllowedError'))
			}
		});
		if (fault === 'restricted') {
			window.Worker = new Proxy(Worker, { construct: deny });
			Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: deny });
		}
	}
	if (fault === 'bad-gpu') {
		const proto = GPUBuffer.prototype;
		const original = Object.getOwnPropertyDescriptor(proto, 'getMappedRange')
			?.value as GPUBuffer['getMappedRange'];
		proto.getMappedRange = function (...args) {
			const data = original.apply(this, args);
			new Uint32Array(data)[0] ^= 1;
			return data;
		};
	}
	if (fault === 'late' || fault === 'ram' || fault === 'cpu') {
		const Original = Worker;
		window.Worker = class extends Original {
			constructor(...args: ConstructorParameters<typeof Original>) {
				super(...args);
				let start = 0;
				this.addEventListener(
					'message',
					(e: MessageEvent<{ type: string; pass: number; bytes: number }>) => {
						if (e.data.type === 'progress') {
							start ||= performance.now();
							if (fault === 'late' && performance.now() - start > 1600) e.data.type = 'mismatch';
							if (fault === 'ram') e.data.bytes += 4;
						}
						if (fault === 'cpu' && e.data.type === 'rendered') e.data.pass = 5;
					}
				);
			}
		};
	}
	if (fault === 'gl') {
		const gl = WebGL2RenderingContext.prototype;
		const original = Object.getOwnPropertyDescriptor(gl, 'readPixels')
			?.value as WebGL2RenderingContext['readPixels'];
		let reads = 0;
		gl.readPixels = new Proxy(original, {
			apply(target, self, args: unknown[]) {
				Reflect.apply(target, self, args);
				if (++reads === 6 && args[6] instanceof Uint8Array) args[6][1] ^= 128;
			}
		});
	}
}

async function exercise(page: Page) {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('request', (r) => {
		if (!r.url().startsWith(origin + '/') || r.method() !== 'GET')
			errors.push('Unexpected request');
	});
	page.setDefaultTimeout(12000);
	await page.addInitScript(limitRam);
	await page.addInitScript(inject);
	async function go(path: string) {
		await page.goto(origin + path);
		await page.waitForLoadState('networkidle');
	}
	const start = page.locator('form').getByRole('button', { name: /Start/ });
	const stop = page.getByRole('button', { name: 'Stop', exact: true });
	const fps = page.getByLabel('Render performance');
	const graph = page.getByLabel('Render FPS history');
	async function exportFile() {
		const pending = page.waitForEvent('download');
		await page.getByText('Export JSON', { exact: true }).first().click();
		const file = await pending;
		const path = await file.path();
		const result = readSuite(JSON.parse(await readFile(path, 'utf8')));
		assert.ok(result);
		const check = spawnSync(process.execPath, ['scripts/verify-suite.ts', path], {
			encoding: 'utf8'
		});
		assert.equal(check.status, 0, check.stderr);
		await file.delete();
		return result;
	}
	async function finish(expected: Suite['status']) {
		await stop.waitFor({ state: 'detached', timeout: 90000 });
		assert.equal(
			await page.evaluate(() =>
				(window as Window & typeof globalThis & { liveWorkers: () => number }).liveWorkers()
			),
			0,
			'Session ended with unterminated workers'
		);
		// Edge can still be reporting worker targets after terminate() returns.
		await Promise.all(
			page.workers().map((worker) => worker.waitForEvent('close', { timeout: 3000 }))
		);
		assert.equal(await page.getByRole('alert').count(), 0, await page.locator('main').innerText());
		const data = await exportFile();
		assert.equal(data.status, expected);
		assert.equal(
			await page
				.locator('main')
				.getByRole('link', { name: /Support Vigilum/ })
				.count(),
			expected === 'completed' ? 1 : 0
		);
		assert.equal(await fps.count(), 0);
		const gpu = data.records.GPU?.measured;
		if (
			data.kind === 'combined' &&
			(expected === 'completed' || expected === 'partial' || expected === 'stopped') &&
			gpu?.kind === 'graphics' &&
			gpu.elapsedMs > 0
		) {
			const end = await graph.locator('.axis span').last().innerText();
			assert.ok(Math.abs(parseFloat(end) * 1000 - gpu.elapsedMs) < 0.51);
		} else assert.equal(await graph.count(), 0);
		assert.equal(page.workers().length, 0);
		console.log(
			page.url().slice(origin.length),
			data.status,
			data.records.GPU?.settings.backend,
			data.kind === 'combined' ? data.overlapMs : data.summary.checks.map((c) => c.status).join('/')
		);
		return data;
	}
	for (const fault of ['', 'fallback']) {
		await go('/quick?' + fault);
		await start.click();
		if (fault === 'fallback')
			await page.evaluate(() => {
				Object.defineProperty(document, 'hidden', { value: true });
				document.dispatchEvent(new Event('visibilitychange'));
			});
		const result = await finish('completed');
		assert.equal(result.backgrounded, fault === 'fallback');
		assert.equal(result.records.GPU?.settings.backend, fault ? 'WebGL2' : 'WebGPU');
		if (!fault) {
			const memory = result.records.VRAM?.measured;
			assert.ok(
				memory?.kind === 'buffer' &&
					memory.uniqueBytes === 32 * MiB &&
					memory.comparedBytes === 64 * MiB
			);
		} else assert.equal(result.records.VRAM, undefined);
		await page.goto(origin + '/history');
		await page.waitForURL(origin + '/history');
		assert.deepEqual(await exportFile(), result);
	}
	// Keep both real results, but give them the same start time.
	const pair = (await storedRuns(page, 'quick')) as Suite[];
	pair[1].startedAt = pair[0].startedAt;
	const group = { name: 'quick', token: 'comparison', runs: pair };
	await putGroup(page, group);
	await page.reload();
	await page.getByText('Compare Quick Checks').click();
	await page.getByText('Backend changed').waitFor();
	await page.getByText('Background run', { exact: true }).first().waitFor();
	await page.getByText('completed → skipped').waitFor();
	const gpuDetails = page.getByLabel('GPU measurement details');
	await gpuDetails.click();
	await page
		.locator('.pair details[open]')
		.getByText('Baseline · completed', { exact: true })
		.waitFor();
	await gpuDetails.click();
	await page.getByText('Swap runs').click();
	await page.getByText('skipped → completed').waitFor();
	await putGroup(page, { ...group, runs: [pair[1], ...pair] });
	await page.evaluate(() => window.dispatchEvent(new Event('vigilum:history')));
	const selectors = page.getByRole('region', { name: 'Compare Quick Checks' }).locator('select');
	await selectors.first().locator('option').nth(2).waitFor({ state: 'attached' });
	assert.deepEqual(
		await selectors.evaluateAll((nodes) =>
			nodes.map((n) => (n as HTMLSelectElement).selectedIndex)
		),
		[1, 2]
	);
	await page.getByText('skipped → completed').waitFor();
	const viewport = page.viewportSize();
	assert.ok(viewport);
	await page.setViewportSize({ width: 320, height: 640 });
	await page.getByLabel('Use dark theme').click();
	const cells = page.locator('.pair').first().locator('.reading');
	const [left, right] = await cells.evaluateAll((nodes) =>
		nodes.map((n) => n.getBoundingClientRect())
	);
	assert.ok(left.right <= right.left && left.top === right.top);
	await page.getByLabel('Baseline').focus();
	assert.equal(
		await page.getByLabel('Baseline').evaluate((el) => getComputedStyle(el).outlineOffset),
		'-2px'
	);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await page.getByLabel('Use light theme').click();
	await page.setViewportSize(viewport);
	console.log('History comparison and exports passed');
	for (const fault of ['denied', 'restricted']) {
		await go('/quick?' + fault);
		await start.click();
		const result = await finish(fault === 'denied' ? 'completed' : 'incomplete');
		assert.ok(result.kind === 'quick');
		assert.equal(result.records.GPU?.settings.backend, 'WebGL2');
		const expected = fault === 'denied' ? 'completed' : 'unavailable';
		assert.deepEqual(
			result.summary.checks.map((c) => c.status),
			[expected, expected, 'skipped', expected]
		);
	}
	for (const fault of ['bad-gpu', 'none']) {
		await go('/quick?' + fault);
		await start.click();
		const data = await finish(fault === 'none' ? 'incomplete' : 'failed');
		if (fault === 'bad-gpu') {
			assert.equal(data.records.GPU?.reason, 'mismatch');
			assert.ok(!data.records.RAM);
		} else assert.equal(data.records.GPU?.status, 'unavailable');
	}
	for (const fault of [
		'setup-stall',
		'allocation',
		'lost-context',
		'',
		'volume',
		'late',
		'gl',
		'cpu',
		'ram',
		'stop',
		'hidden'
	]) {
		await go('/combined?' + fault);
		await page.getByLabel('Duration').fill('3');
		if (fault === 'volume')
			await page.getByRole('combobox', { name: 'Scene' }).selectOption('volume');
		await start.click();
		if (!fault || fault === 'volume') {
			await fps.waitFor();
			assert.deepEqual(await fps.locator('dt').allTextContents(), [
				'Latest render FPS',
				'Run avg. FPS',
				'Latest ms/frame'
			]);
			assert.match(await graph.innerText(), /updates the preview separately/);
			const [live, average, frameMs] = (await fps.locator('dd').allTextContents()).map(Number);
			assert.ok(live > 0 && average > 0 && frameMs > 0);
			assert.ok((live - 0.05) * (frameMs - 0.005) <= 1000);
			assert.ok((live + 0.05) * (frameMs + 0.005) >= 1000);
			assert.ok(await graph.isVisible());
		}
		if (fault === 'stop' || fault === 'hidden') {
			await page.getByText(/s verified together/).waitFor();
			if (fault === 'stop') await stop.click();
			else
				await page.evaluate(() => {
					Object.defineProperty(document, 'hidden', { value: true });
					document.dispatchEvent(new Event('visibilitychange'));
				});
		}
		const data = await finish(
			!fault || fault === 'volume' || fault === 'hidden'
				? 'completed'
				: fault === 'stop'
					? 'stopped'
					: 'failed'
		);
		assert.ok(data.kind === 'combined');
		assert.equal(data.backgrounded, fault === 'hidden');
		if (fault === 'setup-stall') {
			assert.equal(data.records.RAM?.reason, 'protection');
			assert.equal(data.overlapMs, 0);
		}
		if (fault === 'allocation') {
			const ram = data.records.RAM;
			assert.equal(ram?.reason, 'allocation');
			assert.ok(ram?.measured?.kind === 'buffer');
			assert.equal(ram.measured.allocatedBytes, 128 * MiB);
			assert.equal(ram.measured.uniqueBytes, 0);
			assert.equal(data.overlapMs, 0);
			const text = await page.locator('main').innerText();
			assert.match(text, /256 MiB requested · 128 MiB allocated · 0 MiB verified/);
			assert.match(text, /RAM verification never started/);
		}
		if (fault === 'ram') {
			assert.equal(data.records.RAM?.reason, 'execution');
			// Retry in the same document so navigation cannot clean up a leaked pool.
			for (let retry = 0; retry < 2; retry++) {
				await page.getByRole('button', { name: 'Run again', exact: true }).click();
				const next = await finish('failed');
				assert.equal(next.records.RAM?.reason, 'execution');
			}
		}
		if (data.status === 'completed') {
			assert.ok(data.overlapMs >= 3000);
			assert.equal(readSuite({ ...data, overlapMs: 100 }), null);
			assert.equal(readSuite({ ...data, window: { ...data.window, CPU: null } }), null);
		}
	}
	await go('/combined');
	const unit = page.getByRole('combobox', { name: 'Unit', exact: true });
	await unit.selectOption({ label: 'GiB' });
	const requested = page.getByRole('spinbutton', { name: 'RAM (GiB)', exact: true });
	assert.equal(await requested.inputValue(), '0.25');
	await requested.fill('32');
	await page.getByLabel('Available RAM (GiB)').fill('21');
	assert.ok(await start.isDisabled());
	const hint = page.locator('form [role="status"]').first();
	assert.match(await hint.innerText(), /Best effort.*16\.75 GiB/);
	await page.getByLabel('RAM allocation').selectOption({ label: 'Best effort' });
	assert.ok(await start.isEnabled());
	assert.match(await hint.innerText(), /16\.75 GiB of 32 GiB requested/);
	await unit.selectOption({ label: 'MiB' });
	assert.equal(await page.getByLabel('RAM (MiB)').inputValue(), '32768');
	await go('/combined?partial');
	const buffers = page.getByLabel('Buffer type');
	if (await buffers.count()) {
		await page.locator('form summary').filter({ hasText: 'How it works' }).click();
		await buffers.selectOption('resizable');
	}
	await page.getByLabel('Duration').fill('1');
	const allocationMode = page.getByLabel('RAM allocation');
	assert.equal(await allocationMode.locator('option:checked').innerText(), 'Exact');
	await allocationMode.selectOption({ label: 'Best effort' });
	await start.click();
	const partial = await finish('partial');
	assert.ok(partial.kind === 'combined' && partial.overlapMs >= 1000);
	assert.equal(partial.records.RAM?.status, 'partial');
	assert.equal(
		partial.records.RAM?.plan.mode === 'ram' && !!partial.records.RAM.plan.resizable,
		!!(await buffers.count())
	);
	assert.equal(
		partial.records.RAM?.measured?.kind === 'buffer' && partial.records.RAM.measured.uniqueBytes,
		128 * MiB
	);
	const render = savedRender(partial);
	assert.ok(render?.history.length && render.average);
	assert.equal(render.memory, 128 * MiB);
	assert.match(compareFps(render, render), /full RAM coverage/);
	assert.equal(partial.records.GPU?.status, 'completed');
	assert.equal(partial.records.CPU.reason, 'verified');
	assert.equal(readSuite({ ...partial, status: 'completed' }), null);
	assert.match(
		await page.locator('main').innerText(),
		/256 MiB requested · 128 MiB allocated · 128 MiB verified/
	);
	for (const mode of ['custom', 'continuous', 'until-stop']) {
		await go('/combined?trace');
		if (await buffers.count()) {
			await page.locator('form summary').filter({ hasText: 'How it works' }).click();
			await buffers.selectOption('resizable');
		}
		await page.getByLabel('Duration').fill(mode === 'until-stop' ? '0' : '2');
		await page.getByText('Advanced graphics', { exact: true }).click();
		await page.getByLabel('Resolution').selectOption({ index: 0 });
		if (mode !== 'until-stop') await page.getByLabel('Worker profile').selectOption(mode);
		if (mode === 'custom') {
			await page.getByLabel('CPU workers', { exact: true }).fill('2');
			const ram = page.getByLabel('RAM workers', { exact: true });
			await ram.fill('3');
			assert.ok(await start.isDisabled());
			await ram.fill('2');
		}
		await start.click();
		if (mode === 'until-stop') {
			await page.getByText('Testing until stopped', { exact: true }).waitFor();
			assert.equal(await page.getByRole('progressbar', { name: 'Test timer' }).count(), 0);
			await page.getByText(/s verified together/).waitFor();
			await fps.waitFor();
			await page.waitForTimeout(1400);
			await stop.click();
		}
		const result = await finish(mode === 'until-stop' ? 'stopped' : 'completed');
		await page
			.getByText(/s total$/)
			.first()
			.waitFor();
		assert.equal(await page.locator('form [role="timer"]').count(), 0);
		assert.ok(
			result.kind === 'combined' &&
				result.method === 'combined/5' &&
				result.allocation &&
				result.window.first
		);
		if (mode === 'until-stop') {
			assert.ok(await graph.isVisible());
			await page.getByLabel('Duration').fill('1');
			assert.equal(await graph.count(), 0);
		}
		const { allocation, window: w, records } = result;
		assert.equal(readSuite({ ...result, allocation: { ...allocation, cpuWorkers: 0 } }), null);
		assert.equal(readSuite({ ...result, window: { ...w, startMs: 0 } }), null);
		assert.equal(allocation.profile, mode === 'until-stop' ? 'balanced' : mode);
		assert.equal(result.cpuSettings.samplesPerPixel, mode === 'continuous' ? 192 : 32);
		if (mode === 'custom') {
			assert.equal(records.CPU.workers, 2);
			const ram = records.RAM?.measured;
			assert.ok(ram?.kind === 'buffer' && ram.readyWorkers === 2);
			const trace = await page.evaluate(
				() => Reflect.get(window, 'trace') as Record<string, number>
			);
			assert.equal(trace.tiles, records.CPU.tiles);
			assert.equal(trace.ramBytes, ram.comparedBytes);
			assert.ok(records.GPU?.measured?.kind === 'graphics');
			assert.equal(trace.reads, 5 * records.GPU.measured.matchedFrames);
			const start = Math.max(trace.firstCPU, trace.firstGPU, trace.firstRAM);
			const end = Math.min(trace.lastCPU, trace.lastGPU, trace.lastRAM);
			assert.ok(end - start >= 1990 && result.overlapMs <= end - start + 10);
			console.log(
				'Independent observed interval',
				end - start,
				'verified lower bound',
				result.overlapMs
			);
		}
	}
	await checkPresets(
		page,
		async (mode) => {
			await go('/combined');
			await page.getByLabel('Duration').fill('1');
			const ram = page.getByLabel('RAM (MiB)');
			await ram.fill('129');
			assert.ok(await start.isDisabled());
			await ram.fill('128');
			await page.getByRole('combobox', { name: 'Scene' }).selectOption(mode);
		},
		async (plan) => {
			await start.click();
			const { records } = await finish('completed');
			assert.deepEqual(records.GPU?.plan, plan);
			assert.deepEqual(records.RAM?.plan, {
				mode: 'ram',
				durationMs: 1000,
				policy: 'hold',
				workers: 1,
				bytes: 128 * MiB
			});
		}
	);
	for (const backend of ['cpu', 'ram', 'gl']) {
		await go('/combined?stall-' + backend);
		await page.getByLabel('Duration').fill('1');
		await page.getByLabel('RAM (MiB)').fill('128');
		await page.getByText('Advanced graphics', { exact: true }).click();
		await page.getByLabel('Resolution').selectOption({ index: 0 });
		await start.click();
		const { records } = await finish('failed');
		assert.equal(
			(backend === 'cpu' ? records.CPU : backend === 'ram' ? records.RAM : records.GPU)?.reason,
			'timeout'
		);
	}
	await go('/quick');
	await start.click();
	await stop.click();
	await finish('stopped');
	await go('/combined');
	await start.click();
	await page.getByText(/s verified together/).waitFor();
	const active = page.workers();

	assert.ok(active.length >= 2);
	const closed = Promise.all(
		active.map((worker) => worker.waitForEvent('close', { timeout: 3000 }))
	);
	await Promise.all([
		page.waitForEvent('dialog').then((dialog) => dialog.dismiss()),
		page.locator('header .logo').click()
	]);
	assert.equal(page.url(), origin + '/combined');
	assert.ok(await stop.isVisible());
	await Promise.all([
		page.waitForEvent('dialog').then((dialog) => dialog.accept()),
		page.locator('header .logo').click()
	]);
	await closed;
	await page.waitForURL(origin + '/');
	await page.waitForLoadState('networkidle');
	assert.equal(page.workers().length, 0);
	const other = await page.context().newPage();
	await other.goto(origin + '/history');
	await other.waitForLoadState('networkidle');
	await other.getByLabel('Session type').selectOption('combined');
	await go('/combined');
	await page.setViewportSize({ width: 320, height: 640 });
	await start.focus();
	await page.keyboard.press('Enter');
	await stop.waitFor();
	await page.getByText(/s verified together/).waitFor();
	other.once('dialog', (d) => void d.accept());
	await other.getByText('Clear Combined history').click();
	await other.locator('article').first().waitFor({ state: 'detached' });
	await stop.focus();
	await page.keyboard.press('Enter');
	await page
		.getByRole('alert')
		.filter({ hasText: 'History was cleared during this run' })
		.waitFor();
	assert.equal((await exportFile()).status, 'stopped');
	await other.reload();
	await other.waitForLoadState('networkidle');
	assert.deepEqual(
		await other.evaluate(() =>
			Object.keys(localStorage).filter((key) => key.startsWith('vigilum.combined.'))
		),
		[]
	);
	await other.close();
	await assertCleared(page, 'combined');
	console.log('Keyboard stop and concurrent history clear passed');
	assert.deepEqual(errors, []);
}
const server = await preview({
	preview: { host: '127.0.0.1', port: 43920, strictPort: true, open: false }
});
try {
	const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
	try {
		console.log(browser.version());
		const context = await browser.newContext();
		await exercise(await context.newPage());
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
console.log('Verified suite: suites');
