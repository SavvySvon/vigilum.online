import { limitRam } from './ram-limit.ts';
import { checkPresets } from './presets.ts';
import { storedRuns } from './history.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { chromium, type Page, type Locator } from 'playwright-core';
import { preview } from 'vite';
import { readMeasurement } from '../../src/lib/benchmarks/measurement.ts';
import { MiB } from '../../src/lib/benchmarks/methods.ts';
import type { Reason } from '../../src/lib/benchmarks/workloads.ts';

assert.equal(process.argv.length, 2);
const origin = 'http://127.0.0.1:43919';
async function download(area: Locator) {
	const pending = area.page().waitForEvent('download');
	await area.getByRole('button', { name: 'Export JSON' }).first().click();
	const file = await pending;
	const path = await file.path();
	const record = readMeasurement(JSON.parse(await readFile(path, 'utf8')));
	assert.ok(record, 'Invalid result');
	const check = spawnSync(process.execPath, ['scripts/verify-workload.ts', path], {
		encoding: 'utf8'
	});
	assert.equal(check.status, 0, check.stderr);
	await file.delete();
	return record;
}

// All fault injection stays in the test browser, outside the application.
function instrument() {
	if (new URL(location.href).searchParams.get('fault') === 'fixed-buffer')
		Object.defineProperty(ArrayBuffer.prototype, 'resize', { value: undefined });
	// Save the native methods for invocation with the original receiver via call/apply.
	function original<T, K extends keyof T>(prototype: T, key: K) {
		return prototype[key];
	}
	const fault = new URL(location.href).searchParams.get('fault') ?? '';
	if (fault === 'three-processors')
		Object.defineProperty(navigator, 'hardwareConcurrency', { value: 3 });
	if (fault === 'no-helper')
		Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', { value: undefined });
	if (fault === 'no-locks') Object.defineProperty(navigator, 'locks', { value: undefined });
	if (fault === 'quota-save')
		IDBObjectStore.prototype.put = () => {
			throw new DOMException('full', 'QuotaExceededError');
		};
	const root = document.documentElement;
	let devices = 0,
		workers = 0,
		contexts = 0;
	function counts() {
		if (document.documentElement)
			document.documentElement.dataset.live = String(devices + workers + contexts);
	}
	window.addEventListener('DOMContentLoaded', counts);
	if (fault === 'no-gpu') Object.defineProperty(navigator, 'gpu', { value: undefined });
	if (fault.startsWith('reference-'))
		Object.defineProperty(navigator, 'hardwareConcurrency', { value: 6 });
	if (fault === 'no-worker') Object.defineProperty(window, 'Worker', { value: undefined });
	if (fault === 'no-gl')
		Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null });
	if (typeof GPUAdapter !== 'undefined') {
		const request = original(GPUAdapter.prototype, 'requestDevice');
		GPUAdapter.prototype.requestDevice = async function (options) {
			const device = await request.call(this, options);
			devices++;
			counts();
			const destroy = device.destroy.bind(device);
			device.destroy = () => {
				devices--;
				counts();
				destroy();
			};
			if (fault === 'device') setTimeout(destroy, 0);
			return device;
		};
		if (fault === 'gpu-allocation' || fault.startsWith('refuse-third')) {
			const pop = original(GPUDevice.prototype, 'popErrorScope');
			let scopes = 0;
			GPUDevice.prototype.popErrorScope = async function () {
				const error = await pop.call(this);
				return ++scopes === (fault === 'gpu-allocation' ? 1 : 3)
					? new GPUOutOfMemoryError('Injected allocation failure')
					: error;
			};
		}
		if (fault === 'repeat') {
			const write = original(GPUQueue.prototype, 'writeBuffer');
			GPUQueue.prototype.writeBuffer = function (...args) {
				const data = args[2];
				if (data instanceof Uint32Array && data[0] === 2) data[0] = 1;
				write.apply(this, args);
			};
		}
		const map = original(GPUBuffer.prototype, 'mapAsync');
		let calls = 0;
		GPUBuffer.prototype.mapAsync = async function (...args) {
			const index = ++calls;
			await map.apply(this, args);
			if (fault === 'delay' + index) {
				document.documentElement.dataset.waiting = 'yes';
				await new Promise<void>((resolve) =>
					window.addEventListener('release', () => resolve(), { once: true })
				);
			}
		};
		const get = original(GPUBuffer.prototype, 'getMappedRange');
		let reads = 0;
		GPUBuffer.prototype.getMappedRange = function (...args) {
			const data = get.apply(this, args);
			reads++;
			if (fault === 'corrupt' + reads || (fault === 'refuse-third-corrupt' && reads === 16))
				new Uint32Array(data)[data.byteLength / 4 - 1] ^= 1;
			if (fault === 'truncate') return data.slice(4);
			return data;
		};
	}
	if (typeof WebGL2RenderingContext !== 'undefined') {
		const gl = WebGL2RenderingContext.prototype;
		const draw = original(gl, 'drawArrays');
		if (fault === 'queue') {
			const insert = original(gl, 'fenceSync');
			const remove = original(gl, 'deleteSync');
			const read = original(gl, 'readPixels');
			const pending = new Set<WebGLSync>();
			gl.fenceSync = function (...args) {
				const fence = insert.apply(this, args);
				if (fence) pending.add(fence);
				if (pending.size > 2) throw new Error('Exceeded two pending bands');
				if (pending.size === 2) document.documentElement.dataset.pipelined = 'yes';
				return fence;
			};
			gl.deleteSync = function (fence) {
				if (fence) pending.delete(fence);
				remove.call(this, fence);
			};
			gl.readPixels = new Proxy(read, {
				apply(target, self, args: unknown[]) {
					if (pending.size) throw new Error('Sampled before frame completion');
					Reflect.apply(target, self, args);
				}
			});
		}
		if (fault === 'drop-last') {
			gl.texSubImage2D = new Proxy(original(gl, 'texSubImage2D'), {
				apply(target, self, args: unknown[]) {
					const values = args[8];
					if (values instanceof Float32Array) values[128 * 4] += 10;
					Reflect.apply(target, self, args);
				}
			});
		}
		const seen = new WeakSet<WebGL2RenderingContext>();
		gl.drawArrays = function (...args) {
			if (!seen.has(this)) {
				seen.add(this);
				contexts++;
				counts();
				this.canvas.addEventListener(
					'webglcontextlost',
					() => {
						contexts--;
						counts();
					},
					{ once: true }
				);
				if (fault === 'context')
					setTimeout(() => this.getExtension('WEBGL_lose_context')?.loseContext(), 0);
			}
			draw.apply(this, args);
		};
		gl.readPixels = new Proxy(original(gl, 'readPixels'), {
			apply(target, self, args: unknown[]) {
				Reflect.apply(target, self, args);
				const pixels = args[6];
				if (pixels instanceof Uint8Array) {
					if (fault === 'blank') pixels.fill(0);
					if ((fault === 'pixel' && args[0] !== 0) || (fault === 'tag' && args[0] === 0))
						pixels[0] ^= 128;
				}
			}
		});
	}
	if (typeof Worker !== 'undefined') {
		const Original = Worker;
		window.Worker = class extends Original {
			constructor(...args: ConstructorParameters<typeof Original>) {
				super(...args);
				const index = ++workers;
				if (fault === 'reference-stop') document.documentElement.dataset.preparing = 'yes';
				counts();
				this.addEventListener('message', (event: MessageEvent<{ type: string }>) => {
					if (event.data instanceof Uint32Array && fault === 'reference-short') {
						event.stopImmediatePropagation();
						this.onmessage?.(new MessageEvent('message', { data: event.data.subarray(1) }));
						return;
					}
					if (fault === 'reference-stop') event.stopImmediatePropagation();
					if (event.data.type === 'progress' && fault === 'wrong-chunk')
						Object.assign(event.data, { chunk: 999 });
					if (event.data.type === 'progress' && fault === 'clock')
						Object.assign(event.data, { elapsedMs: 9000 });
					if (event.data.type === 'ready' && fault === 'stagger' && index === 2) {
						event.stopImmediatePropagation();
						setTimeout(() => {
							this.onmessage?.(event);
						}, 350);
					}
					if (event.data.type === 'ready' && fault === 'timeout') {
						const now = performance.now.bind(performance);
						performance.now = () => now() + 121000;
					}
					if (event.data.type === 'ready' && fault === 'quota') event.data.type = 'allocation';
					if (event.data.type === 'progress' && fault === 'memory') event.data.type = 'mismatch';
				});
			}
			terminate() {
				workers--;
				counts();
				super.terminate();
			}
		};
	}
	if (root) counts();
}

async function exercise(page: Page) {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('request', (req) => {
		if (!req.url().startsWith(origin) || req.method() !== 'GET')
			errors.push('Unexpected network request');
	});
	page.setDefaultTimeout(15000);
	await page.addInitScript(limitRam);
	await page.addInitScript(instrument);
	const area = page.getByRole('region', { name: 'Test monitor' });
	const history = page.getByRole('dialog', { name: 'History' });
	const fps = area.getByLabel('Render performance');
	const graph = area.getByLabel('Render FPS history');
	async function showHistory() {
		await page.waitForLoadState('networkidle');
		await page.getByRole('link', { name: 'History', exact: true }).click();
		await history.getByLabel('Session type').selectOption(new URL(page.url()).pathname.slice(1));
	}
	const start = page.getByRole('button', { name: /^(Start (RAM|GPU) test|Run again)$/ });
	const stop = page.getByRole('button', { name: 'Stop', exact: true });
	const idle = async () => {
		await page.waitForFunction(() => document.documentElement.dataset.live === '0');
	};
	async function open(mode: string, fault = '', seconds = 1) {
		const ram = ['once', 'hold', 'continuous'].includes(mode);
		await page.goto(origin + (ram ? '/ram' : '/gpu') + '?fault=' + fault);
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Workload').selectOption(mode);
		const duration = page.getByLabel('Duration');
		if (await duration.count()) await duration.fill(String(seconds));
	}
	async function finish(reason: Reason) {
		await area.getByText('Export JSON').waitFor({ timeout: 30000 });
		const record = await download(area);
		assert.equal(record.reason, reason, JSON.stringify(record));
		assert.equal(
			await page
				.locator('main')
				.getByRole('link', { name: /Support Vigilum/ })
				.count(),
			record.status === 'completed' ? 1 : 0
		);
		assert.equal(record.calculated.rate !== null, reason === 'verified');
		await showHistory();
		assert.deepEqual(await download(history), record);
		await page.keyboard.press('Escape');
		await idle();
		console.log(
			record.method,
			reason,
			record.measured?.elapsedMs ?? 'no interval',
			record.reportedAdapter ?? ''
		);
		return record;
	}
	for (const mode of ['fixed', 'timed', 'sustained', 'vram', 'spheres', 'volume', 'once', 'hold']) {
		await open(mode, mode === 'hold' ? 'stagger' : '', mode === 'volume' ? 3 : 1);
		if (mode === 'fixed') {
			await page.evaluate(() =>
				localStorage.setItem(
					'vigilum.gpu.history.1',
					JSON.stringify([{ method: 'unknown/99', schemaVersion: 99 }])
				)
			);
		}
		if (mode === 'hold') {
			const amount = page.getByLabel('Memory budget');
			for (const n of [127, 129, 255]) {
				await amount.fill(String(n));
				assert.ok(await start.isDisabled());
			}
			await amount.fill('256');
			await page.getByRole('combobox', { name: /Unit/ }).selectOption({ label: 'GiB' });
			assert.equal(await amount.inputValue(), '0.25');
		}
		await start.click();
		const r = await finish('verified');
		assert.equal(await fps.count(), 0);
		assert.equal(await graph.count(), Number(r.measured?.kind === 'graphics'));
		if (r.measured?.kind === 'graphics') {
			const end = await graph.locator('.axis span').last().innerText();
			assert.ok(Math.abs(parseFloat(end) * 1000 - r.measured.elapsedMs) < 0.51);
		}
		if (mode === 'fixed' || mode === 'timed' || mode === 'sustained') {
			assert.ok(r.measured?.kind === 'compute' && 'rounds' in r.settings);
			assert.equal(r.settings.rounds, mode === 'fixed' ? 4096 : mode === 'sustained' ? 2048 : 256);
			assert.equal(r.measured.verifiedBatches, r.measured.submittedBatches);
			if (mode === 'sustained') {
				assert.equal(r.method, 'gpu-sustained/2');
				assert.equal(r.measured.verifiedValues, r.measured.submittedValues);
				assert.equal(r.measured.peakPending, 4);
				const altered = {
					...r,
					measured: {
						...r.measured,
						submittedBatches: 5,
						verifiedBatches: 5,
						submittedValues: 98304,
						verifiedValues: 98304,
						maxBatch: 32768
					},
					calculated: { ...r.calculated, rate: (98304 * 1000) / r.measured.elapsedMs }
				};
				assert.equal(readMeasurement(altered), null);
				await page.evaluate((bad) => {
					const key = 'vigilum.gpu.history.1';
					const entries = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[];
					localStorage.setItem(key, JSON.stringify([bad, ...entries]));
				}, altered);
				await page.reload();
				await showHistory();
				await history.getByRole('button', { name: 'Export JSON' }).first().waitFor();
				assert.equal(await history.getByRole('button', { name: 'Export JSON' }).count(), 3);
				assert.deepEqual(await download(history), r);
			}
			if (mode === 'fixed') {
				assert.equal(r.method, 'gpu-fixed/3');
				assert.equal(r.measured.verifiedValues, 67108864);
				assert.equal(r.measured.verifiedBatches, 256);
				assert.equal(
					await area.getByRole('progressbar', { name: 'Batches verified' }).getAttribute('value'),
					'256'
				);
			}
		}
		if (mode === 'vram') {
			assert.equal(
				await area.getByRole('progressbar', { name: 'Readback compared' }).getAttribute('value'),
				'64'
			);
		}
		if (mode === 'hold') {
			assert.ok(
				r.measured?.kind === 'buffer' && r.measured.readyWorkers === 2 && r.measured.setupMs >= 350
			);
			assert.equal(r.measured.uniqueBytes, 256 * MiB);
			assert.ok(
				r.measured.elapsedMs >= 1000 &&
					r.measured.commonMs !== undefined &&
					r.measured.commonMs >= 1000
			);
		}
		if (mode === 'fixed') {
			await page.reload();
			const stored: unknown = await page.evaluate(
				() => JSON.parse(localStorage.getItem('vigilum.gpu.history.1') ?? '[]') as unknown
			);
			assert.deepEqual(stored, [{ method: 'unknown/99', schemaVersion: 99 }]);
			assert.deepEqual(await storedRuns(page, 'gpu'), [r]);
			await showHistory();
			await history.getByRole('button', { name: 'Export JSON' }).first().waitFor();
			assert.equal(await history.getByRole('button', { name: 'Export JSON' }).count(), 1);
			assert.deepEqual(await download(history), r);
		}
	}
	for (const [count, fault] of [
		[1, ''],
		[2, ''],
		[128, ''],
		[129, ''],
		[129, 'drop-last'],
		[512, ''],
		[8192, '']
	] as const) {
		await open('spheres', fault);
		await page.getByRole('button', { name: 'Light', exact: true }).click();
		await page.getByText('Advanced graphics', { exact: true }).click();
		await page.getByLabel('Resolution').selectOption({ index: 0 });
		await page.getByLabel('Spheres', { exact: true }).fill(String(count));
		await start.click();
		const result = await finish(fault ? 'mismatch' : 'verified');
		assert.equal(result.method, 'webgl-spheres/6');
		assert.ok(
			result.plan.mode === 'spheres' && result.plan.spheres === count && result.plan.height === 180
		);
		if (!fault) {
			const e = result.measured;
			assert.ok(e?.kind === 'graphics');
			assert.equal(e.frames, e.submittedFrames);
			assert.equal(e.frames, e.lastMatchedFrame);
			assert.equal(e.matchedPixels, e.matchedFrames * 4);
			assert.equal(result.calculated.rate, ((e.frames - 1) * 1000) / e.elapsedMs);
		}
	}
	for (const mode of ['spheres', 'volume'] as const) {
		await open(mode, 'queue');
		await page.getByRole('button', { name: 'Heavy', exact: true }).click();
		await start.click();
		await finish('verified');
		assert.equal(await page.locator('html').getAttribute('data-pipelined'), 'yes');
	}
	await open('volume');
	await page.getByText('Advanced graphics', { exact: true }).click();
	await page.getByLabel('Resolution').selectOption({ index: 0 });
	await page.getByLabel('Steps', { exact: true }).fill('512');
	await page.getByLabel('Rays per pixel').selectOption({ label: '9×' });
	await start.click();
	const volume = await finish('verified');
	assert.equal(volume.method, 'webgl-volume/4');
	assert.ok(
		volume.plan.mode === 'volume' && volume.plan.steps === 512 && volume.plan.samples === 9
	);
	for (const [mode, fault, reason] of [
		['fixed', 'no-worker', 'verified'],
		['fixed', 'reference-short', 'execution'],
		['sustained', 'no-worker', 'verified'],
		['sustained', 'reference-short', 'execution'],
		['sustained', 'corrupt16', 'mismatch'],
		['fixed', 'corrupt1', 'mismatch'],
		['fixed', 'corrupt128', 'mismatch'],
		['fixed', 'corrupt256', 'mismatch'],
		['fixed', 'truncate', 'mismatch'],
		['fixed', 'repeat', 'mismatch'],
		['fixed', 'device', 'lost'],
		['vram', 'corrupt64', 'mismatch'],
		['spheres', 'pixel', 'mismatch'],
		['volume', 'blank', 'mismatch'],
		['volume', 'tag', 'mismatch'],
		['spheres', 'context', 'lost'],
		['once', 'memory', 'mismatch'],
		['once', 'quota', 'allocation'],
		['once', 'wrong-chunk', 'execution'],
		['once', 'clock', 'execution'],
		['once', 'timeout', 'timeout'],
		['hold', 'no-worker', 'unavailable'],
		['once', 'no-helper', 'verified'],
		['fixed', 'no-gpu', 'unavailable'],
		['spheres', 'no-gpu', 'verified'],
		['volume', 'no-gl', 'unavailable']
	] as const) {
		await open(mode, fault);
		await start.click();
		const r = await finish(reason);
		if (fault === 'quota') {
			assert.equal(r.measured, null);
			const text = await area.innerText();
			assert.match(text, /128 MiB requested · 0 MiB allocated · 0 MiB verified/);
			assert.match(text, /RAM verification never started/);
			assert.doesNotMatch(text, /Some work may be unverified/);
		}
		if (mode === 'vram')
			assert.ok(
				r.measured?.kind === 'buffer' &&
					r.measured.completedPasses === 1 &&
					r.measured.comparedBytes === 63 * MiB
			);
	}
	// The full suite saves more than 50 runs. Reset between groups after checking their exports.
	async function clearTestHistory() {
		await open('once');
		await showHistory();
		await history.getByLabel('Session type').selectOption('all');
		page.once('dialog', (d) => void d.accept());
		await history.getByRole('button', { name: 'Clear all history' }).click();
		await history.getByText('History cleared.').waitFor();
		await page.keyboard.press('Escape');
	}
	await clearTestHistory();
	for (const fault of ['setup-stall', 'slow-setup', 'expired-chunk']) {
		await open('once', fault);
		await page.getByLabel('Memory budget').fill('256');
		if (fault === 'setup-stall')
			await page.getByLabel('RAM allocation').selectOption({ label: 'Best effort' });
		await start.click();
		if (fault === 'setup-stall') await page.getByRole('timer').waitFor();
		const result = await finish('protection');
		assert.equal(result.status, 'failed');
		if (fault === 'setup-stall') {
			assert.ok(result.measured?.kind === 'buffer');
			assert.equal(result.measured.allocatedBytes, 128 * MiB);
			assert.equal(result.measured.uniqueBytes, 0);
		} else if (fault === 'slow-setup') {
			assert.ok(
				result.measured?.kind === 'buffer' &&
					result.measured.setupMs >= 2350 &&
					result.measured.uniqueBytes === 0
			);
		} else assert.equal(result.measured, null);
	}
	for (const fault of ['partial', '', 'fixed-buffer']) {
		await open('once', fault);
		const buffers = page.getByLabel('Buffer type');
		if (await buffers.count()) {
			await page.locator('form summary').filter({ hasText: 'How it works' }).click();
			await buffers.selectOption('resizable');
		}
		const allocationMode = page.getByLabel('RAM allocation');
		assert.equal(await allocationMode.locator('option:checked').innerText(), 'Exact');
		await allocationMode.selectOption({ label: 'Best effort' });
		await page.getByLabel('Memory budget').fill('256');
		await page.getByLabel('RAM workers').selectOption('1');
		await start.click();
		const result = await finish('verified');
		const reduced = fault === 'partial';
		assert.equal(result.status, reduced ? 'partial' : 'completed');
		assert.equal(
			result.plan.mode === 'ram' && !!result.plan.resizable,
			await page.evaluate(() => typeof ArrayBuffer.prototype.resize === 'function')
		);
		assert.ok(result.measured?.kind === 'buffer');
		assert.equal(result.measured.uniqueBytes, (reduced ? 128 : 256) * MiB);
		assert.equal(result.measured.uniqueBytes, result.measured.allocatedBytes);
	}
	for (const [fault, best, reason] of [
		['', true, 'verified'],
		['refuse-third', true, 'verified'],
		['gpu-allocation', true, 'allocation'],
		['refuse-third-corrupt', true, 'mismatch'],
		['refuse-third', false, 'allocation']
	] as const) {
		await open('vram', fault);
		await page.getByLabel('GPU buffer budget').fill(best ? '12' : '68');
		const allocation = page.getByLabel('VRAM allocation');
		assert.equal(await allocation.locator('option:checked').innerText(), 'Exact');
		if (best) await allocation.selectOption({ label: 'Best effort' });
		await start.click();
		const result = await finish(reason);
		if (fault === 'gpu-allocation') {
			assert.equal(result.measured, null);
			continue;
		}
		const e = result.measured;
		assert.ok(e?.kind === 'buffer');
		assert.equal(e.allocatedBytes, (best ? (fault ? 8 : 12) : 64) * MiB);
		if (reason === 'verified') {
			assert.equal(result.status, fault ? 'partial' : 'completed');
			assert.equal(e.completedPasses, 2);
			assert.equal(e.uniqueBytes, e.allocatedBytes);
			assert.equal(e.comparedBytes, 2 * e.allocatedBytes);
			if (fault) assert.match(await area.innerText(), /Partial coverage/);
		} else {
			assert.equal(result.status, 'failed');
			assert.equal(e.comparedBytes, best ? 15 * MiB : 0);
		}
	}
	for (const size of [4, 68, 128]) {
		await open('vram');
		const budget = page.getByLabel('GPU buffer budget');
		for (const invalid of ['0', '3', '5', '1028']) {
			await budget.fill(invalid);
			assert.ok(await start.isDisabled());
		}
		await budget.fill(String(size));
		await start.click();
		const record = await finish('verified');
		const e = record.measured;
		assert.equal(record.method, 'gpu-buffer/3');
		assert.ok(e?.kind === 'buffer');
		assert.equal(e.uniqueBytes, size * MiB);
		assert.equal(e.comparedBytes, size * 2 * MiB);
		assert.equal(e.completedPasses, 2);
		assert.equal(readMeasurement({ ...record, plan: { mode: 'vram', bytes: 32 * MiB } }), null);
	}
	for (const [fault, reason] of [
		['corrupt33', 'mismatch'],
		['corrupt70', 'mismatch'],
		['corrupt136', 'mismatch'],
		['gpu-allocation', 'allocation'],
		['truncate', 'mismatch'],
		['no-gpu', 'unavailable']
	] as const) {
		await open('vram', fault);
		await page.getByLabel('GPU buffer budget').fill('68');
		await start.click();
		const record = await finish(reason);
		if (fault === 'corrupt70')
			assert.ok(
				record.measured?.kind === 'buffer' &&
					record.measured.comparedBytes === 69 * MiB &&
					record.measured.completedPasses === 1
			);
		if (fault === 'corrupt136')
			assert.ok(record.measured?.kind === 'buffer' && record.measured.comparedBytes === 135 * MiB);
	}
	for (const manual of [false, true]) {
		await open('hold', 'three-processors');
		await page.getByLabel('Memory budget').fill('512');
		const workers = page.getByLabel('RAM workers');
		assert.equal(await workers.locator('option:checked').innerText(), 'Automatic · 2');
		if (manual) await workers.selectOption({ label: '3' });
		await start.click();
		const { measured: e } = await finish('verified');
		assert.ok(e?.kind === 'buffer' && e.readyWorkers === (manual ? 3 : 2));
		assert.equal(e.allocatedBytes, 512 * MiB);
		assert.equal(e.uniqueBytes, e.allocatedBytes);
		assert.equal(e.comparedBytes, e.completedPasses * e.allocatedBytes);
		assert.ok(e.commonMs !== undefined && e.commonMs >= 1000);
	}
	for (const n of [1, 2, 3]) {
		await open('once');
		await page.getByLabel('Memory budget').fill('384');
		await page.getByLabel('RAM workers').selectOption({ label: String(n) });
		await start.click();
		const record = await finish('verified');
		const e = record.measured;
		assert.ok(
			e?.kind === 'buffer' &&
				e.readyWorkers === n &&
				e.uniqueBytes === 384 * MiB &&
				e.comparedBytes === 384 * MiB
		);
		console.log('RAM workers', n, 'MiB/s', Math.round(384000 / e.elapsedMs));
	}
	for (const fault of ['no-locks', 'quota-save', 'busy']) {
		await open('once', fault);
		if (fault === 'busy') {
			await page.evaluate(
				() =>
					new Promise<void>((resolve) => {
						void navigator.locks.request(
							'vigilum-history-v1',
							() =>
								new Promise<void>((release) => {
									window.addEventListener('release', () => release(), { once: true });
									resolve();
								})
						);
					})
			);
		}
		const before = await storedRuns(page, 'ram');
		await start.click();
		await area
			.getByRole('alert')
			.filter({ hasText: fault === 'busy' ? /Another tab/ : /unavailable/ })
			.waitFor();
		assert.equal((await download(area)).status, 'completed');
		assert.deepEqual(await storedRuns(page, 'ram'), before);
		await page.evaluate(() => window.dispatchEvent(new Event('release')));
		await idle();
	}
	console.log('Blocked, busy and full storage preserved verified RAM exports');
	for (const [mode, end] of [
		['fixed', 'release'],
		['fixed', 'stop'],
		['vram', 'release'],
		['vram', 'stop']
	] as const) {
		await open(mode, mode === 'fixed' ? 'delay256' : 'delay16');
		await start.click();
		await page.waitForFunction(() => document.documentElement.dataset.waiting === 'yes');
		assert.ok(await stop.isVisible());
		assert.equal(await area.getByText('Export JSON').count(), 0);
		if (end === 'stop') await stop.click();
		await page.evaluate(() => {
			window.dispatchEvent(new Event('release'));
		});
		await finish(end === 'stop' ? 'stopped' : 'verified');
	}
	await open('continuous');
	for (let i = 0; i < 10; i++) {
		await start.click();
		if (i > 0) await area.getByText('Running', { exact: true }).waitFor();
		await stop.click();
		await start.waitFor();
		await idle();
	}
	await finish('stopped');
	await open('volume', '', 2);
	await page.getByRole('button', { name: 'Light', exact: true }).click();
	await start.click();
	await page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { value: true });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	const hidden = await finish('verified');
	assert.equal(hidden.backgrounded, true);
	assert.ok(
		hidden.plan.mode === 'volume' && hidden.plan.height === 360 && hidden.plan.steps === 16
	);
	assert.ok(hidden.measured?.kind === 'graphics' && hidden.measured.matchedFrames >= 2);
	await open('continuous', '', 0);
	await start.click();
	await area.getByText('Running', { exact: true }).waitFor();
	await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
	await finish('hidden');
	for (const scene of ['spheres', 'volume']) {
		await open(scene, '', 0);
		await start.click();
		await area.getByText(/Frames sampled/).waitFor();
		const preview = async () =>
			page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
				const thumbnail = document.createElement('canvas');
				thumbnail.width = 32;
				thumbnail.height = 18;
				const ctx = thumbnail.getContext('2d')!;
				ctx.drawImage(canvas, 0, 0, 32, 18);
				return Array.from(ctx.getImageData(0, 0, 32, 18).data).filter((_, i) => i % 4 !== 3);
			});
		const first = await preview();
		assert.ok(
			first.some((v) => v > 100),
			scene + ' preview is blank'
		);
		await page.waitForFunction(() => document.querySelector('canvas')?.width === 960);
		await page.waitForTimeout(450);
		const next = await preview();
		assert.ok(next.some((v) => v > 100));
		assert.notDeepEqual(next, first);
		await fps.waitFor();
		await graph.waitFor();
		assert.deepEqual(await fps.locator('dt').allTextContents(), [
			'Latest render FPS',
			'Run avg. FPS',
			'Latest ms/frame'
		]);
		assert.match(await graph.innerText(), /updates the preview separately/);
		const [live, average, frameMs] = (await fps.locator('dd').allTextContents()).map(Number);
		assert.ok(live > 0 && average > 0 && frameMs > 0);
		// Both numbers describe the same interval, rounded to one and two decimal places.
		assert.ok((live - 0.05) * (frameMs - 0.005) <= 1000);
		assert.ok((live + 0.05) * (frameMs + 0.005) >= 1000);
		await stop.click();
		await finish('stopped');
		assert.match(await area.innerText(), /Some work may be unverified/);
		assert.equal(await fps.count(), 0);
		assert.ok(await graph.isVisible());
		await page.getByLabel('Workload').selectOption('fixed');
		assert.equal(await graph.count(), 0);
	}
	await open('spheres', '', 0);
	await start.click();
	await area.getByText('Running', { exact: true }).waitFor();
	await page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { value: true });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await area.getByText(/Frames sampled/).waitFor();
	await stop.click();
	assert.equal((await finish('stopped')).backgrounded, true);
	for (const mode of ['fixed', 'sustained']) {
		await open(mode, 'reference-stop', 0);
		await start.click();
		await page.waitForFunction(() => document.documentElement.dataset.preparing === 'yes');
		await stop.click();
		await finish('stopped');
	}
	await open('sustained', '', 0);
	await start.click();
	await area.getByText('Running', { exact: true }).waitFor();
	await stop.click();
	await finish('stopped');
	await clearTestHistory();
	await checkPresets(page, open, async (plan) => {
		await start.click();
		assert.deepEqual((await finish('verified')).plan, plan);
	});
	for (const route of ['ram', 'gpu']) {
		await page.goto(origin + '/?module=' + route);
		await page.waitForURL(origin + '/' + route);
		for (const width of [320, 390, 768, 1440]) {
			await page.setViewportSize({ width, height: 760 });
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		}
	}
	assert.deepEqual(errors, []);
}
const server = await preview({
	preview: { host: '127.0.0.1', port: 43919, strictPort: true, open: false }
});
try {
	const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
	try {
		console.log('Chromium', browser.version());
		await exercise(await browser.newPage());
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
console.log('Verified suite: workloads');
