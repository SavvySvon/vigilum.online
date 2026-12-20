import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, firefox, webkit, devices, type Page, type Locator } from 'playwright-core';
import { preview } from 'vite';
import { readSuite } from '../../src/lib/benchmarks/suite-result.ts';
import { readMeasurement } from '../../src/lib/benchmarks/measurement.ts';
import { readCpuResult } from '../../src/lib/benchmarks/cpu/result.ts';
import { MiB } from '../../src/lib/benchmarks/methods.ts';
import { pages } from '../../src/lib/pages.ts';
import {
	assertCleared,
	delayedHistory,
	historyRecovery,
	concurrentHistory,
	putGroup
} from './history.ts';

const port = 43923;
const origin = 'http://127.0.0.1:' + port;
const profiles = [
	{ name: 'Chrome', engine: chromium },
	{ name: 'Firefox', engine: firefox },
	{ name: 'WebKit', engine: webkit },
	{ name: 'iPhone 15', engine: webkit },
	{ name: 'iPad Mini', engine: webkit },
	{ name: 'Pixel 8', engine: chromium }
];
async function exercise(page: Page, touch: boolean) {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.setDefaultTimeout(12000);
	const activate = (control: Locator) => (touch ? control.tap() : control.click());
	async function go(path: string) {
		await page.goto(origin + path);
		await page.locator('.mast.interactive').waitFor();
	}
	async function checkWidth() {
		assert.ok(
			await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
			page.url()
		);
	}
	const saved: unknown[] = [];
	async function download(name = 'Export JSON'): Promise<unknown> {
		const button = page.getByRole('button', { name, exact: true }).first();
		await button.waitFor({ timeout: 90000 });
		await checkWidth();
		const [file] = await Promise.all([page.waitForEvent('download'), activate(button)]);
		const data: unknown = JSON.parse(await readFile(await file.path(), 'utf8'));
		await file.delete();
		return data;
	}
	async function recordRun() {
		const raw = await download();
		saved.unshift(raw);
		return raw;
	}
	for (const path of Object.keys(pages)) {
		await go(path);
		await checkWidth();
	}
	await go('/');
	const guide = page.getByRole('region', { name: 'Understanding your results' });
	const question = guide.locator('summary').filter({ hasText: 'refresh rate' });
	await activate(question);
	await guide.getByText('Several frames can finish').waitFor();
	await checkWidth();
	await activate(question);
	assert.equal(await guide.getByText('Several frames can finish').isVisible(), false);
	assert.equal(await guide.getByRole('link').getAttribute('href'), '/methods');
	assert.equal(await page.getByRole('button', { name: /board animation/i }).count(), 0);
	const board = page.locator('.model');
	const states = () =>
		board.evaluate((el) => el.getAnimations({ subtree: true }).map((a) => a.playState));
	assert.deepEqual(await states(), Array(5).fill('running'));
	const cpu = page.locator('.model .cpu');
	await page.locator('.model').scrollIntoViewIfNeeded();
	const box = await cpu.boundingBox();
	assert.ok(box);
	const x = box.x + box.width / 2,
		y = box.y + box.height / 2;
	if (touch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
	await page.locator('.caption').getByText('Processor', { exact: true }).waitFor();
	if (touch) {
		await activate(page.getByLabel('Navigation', { exact: true }));
		await activate(page.getByRole('link', { name: 'Quick Check', exact: true }));
		await page.waitForURL(origin + '/quick');
	} else await go('/quick');
	const start = page.getByRole('button', { name: /^Start/ }).first();
	await activate(start);
	await page.getByRole('button', { name: 'Stop', exact: true }).waitFor();
	await checkWidth();
	const quick = readSuite(await recordRun());
	assert.ok(quick?.kind === 'quick');
	assert.equal(quick.status, 'completed', JSON.stringify(quick.records));
	const backend = quick.records.GPU?.settings.backend;
	assert.ok(backend === 'WebGPU' || backend === 'WebGL2');
	assert.equal(quick.summary.checks[2].status, backend === 'WebGPU' ? 'completed' : 'skipped');
	await page.reload();
	await page.locator('.mast.interactive').waitFor();
	await activate(page.getByRole('link', { name: 'History', exact: true }));
	await page.getByRole('dialog').waitFor();
	assert.deepEqual(readSuite(await download()), quick);
	await activate(page.getByLabel('Close History'));
	await page.getByRole('dialog').waitFor({ state: 'hidden' });
	console.log(
		'Quick Check and saved export',
		backend,
		quick.summary.checks.map((item) => item.status)
	);

	await go('/gpu');
	await page.getByLabel('Workload').selectOption('vram');
	await page.getByLabel('GPU buffer budget').fill('4');
	await activate(start);
	const vram = readMeasurement(await recordRun());
	assert.ok(vram?.plan.mode === 'vram');
	if (backend === 'WebGPU') {
		assert.equal(vram.status, 'completed');
		assert.ok(vram.measured?.kind === 'buffer');
		assert.equal(vram.measured.uniqueBytes, 4 * MiB);
		assert.equal(vram.measured.comparedBytes, 8 * MiB);
	} else {
		assert.equal(vram.status, 'unavailable');
		assert.equal(vram.measured, null);
		assert.equal(vram.calculated.rate, null);
	}

	await go('/cpu');
	await activate(start);
	await page.waitForFunction(() => Number(document.querySelector('progress')?.value) > 0);
	await activate(page.getByRole('button', { name: 'Stop', exact: true }));
	const stopped = readCpuResult(await recordRun());
	assert.equal(stopped?.status, 'stopped');
	assert.equal(stopped?.calculated.index, null);

	await go('/ram');
	await page.getByLabel('Memory budget').fill('128');
	await activate(start);
	const ram = readMeasurement(await recordRun());
	assert.ok(ram?.status === 'completed' && ram.measured?.kind === 'buffer');
	assert.equal(ram.measured.uniqueBytes, 128 * MiB);

	const charts: string[] = [];
	for (const mode of ['spheres', 'volume', 'exact', 'best-effort']) {
		const combined = mode === 'exact' || mode === 'best-effort';
		await go(combined ? '/combined' : '/gpu');
		if (combined) {
			await page.getByLabel('RAM (MiB)').fill('128');
			if (mode === 'best-effort')
				await page.getByLabel('RAM allocation').selectOption({ label: 'Best effort' });
		} else await page.getByLabel('Workload').selectOption(mode);
		await page.getByLabel('Duration').fill('1');
		await activate(page.getByRole('button', { name: 'Light', exact: true }));
		await activate(start);
		const raw = await recordRun();
		const points = await page
			.getByLabel('Render FPS history')
			.locator('polyline')
			.getAttribute('points');
		assert.ok(points);
		charts.unshift(points);
		if (combined) {
			const result = readSuite(raw);
			assert.ok(
				result?.kind === 'combined' && result.status === 'completed' && result.overlapMs >= 1000,
				JSON.stringify(raw)
			);
		} else {
			const result = readMeasurement(raw);
			assert.ok(result?.plan.mode === mode && result.status === 'completed', JSON.stringify(raw));
		}
	}
	await go('/history');
	const rows = page.locator('article').filter({ hasText: 'FPS history' });
	await rows.first().waitFor();
	assert.deepEqual(await download('Export all (' + saved.length + ')'), {
		runs: saved,
		legacySummaries: []
	});
	assert.equal(await rows.count(), charts.length);
	for (const [i, points] of charts.entries()) {
		const row = rows.nth(i);
		await activate(row.getByText('FPS history', { exact: true }));
		assert.equal(await row.locator('polyline').getAttribute('points'), points);
	}
	await activate(page.getByRole('button', { name: 'Compare FPS' }));
	const comparison = page.getByRole('region', { name: 'Compare FPS' });
	await comparison.waitFor();
	assert.equal(await comparison.locator('polyline').count(), 2);
	await comparison.getByText(/RAM methods differ/).waitFor();
	await comparison.getByText(/· Exact$/).waitFor();
	await comparison.getByText(/· Best effort$/).waitFor();
	await comparison.getByLabel('Baseline').selectOption({ index: 2 });
	await comparison.getByText(/different tests/).waitFor();
	await activate(comparison.getByRole('button', { name: 'Swap runs' }));
	await checkWidth();
	await activate(page.getByRole('button', { name: 'Close comparison' }));
	// The two different scenes must remain selectable even on a coarse clock.
	const scenes = saved
		.map((raw) => readMeasurement(raw))
		.filter((r) => r?.measured?.kind === 'graphics');
	assert.equal(scenes.length, 2);
	const [volume, spheres] = scenes;
	assert.ok(volume && spheres);
	await putGroup(page, {
		name: 'gpu',
		token: 'comparison',
		runs: [volume, { ...spheres, startedAt: volume.startedAt }]
	});
	await go('/history');
	await page.getByLabel('Session type').selectOption('gpu');
	await activate(page.getByRole('button', { name: 'Compare FPS' }));
	const selections = () =>
		comparison
			.locator('select')
			.evaluateAll((nodes) => nodes.map((n) => (n as HTMLSelectElement).selectedIndex));
	await comparison.waitFor();
	assert.deepEqual(await selections(), [1, 0]);
	// Short runs can have identical plot coordinates, even across different scenes.
	const plots = async () => ({
		scenes: await comparison.getByText(/^webgl-.* s rendered$/).allTextContents(),
		points: await comparison
			.locator('polyline')
			.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('points')))
	});
	const before = await plots();
	assert.equal(before.points.length, 2);
	assert.ok(before.points.every(Boolean));
	assert.equal(before.scenes.length, 2);
	assert.deepEqual(
		before.scenes.map((label) => label.split(' ')[0]).sort(),
		[volume.method, spheres.method].sort()
	);
	await activate(comparison.getByRole('button', { name: 'Swap runs' }));
	assert.deepEqual(await selections(), [0, 1]);
	assert.deepEqual(await plots(), {
		scenes: before.scenes.reverse(),
		points: before.points.reverse()
	});
	await activate(page.getByRole('button', { name: 'Close comparison' }));
	await page.getByLabel('Session type').selectOption('all');
	await Promise.all([
		page.waitForEvent('dialog').then((dialog) => dialog.accept()),
		activate(page.getByRole('button', { name: 'Clear all history' }))
	]);
	await page.getByText('History cleared.').waitFor();
	assert.equal(await page.locator('article').count(), 0);
	await assertCleared(page);
	assert.deepEqual(
		await page.evaluate(() =>
			Object.keys(localStorage).filter((key) => /history|generation/.test(key))
		),
		[]
	);
	assert.deepEqual(errors, []);
}
const server = await preview({
	preview: { host: '127.0.0.1', port, strictPort: true, open: false }
});
try {
	for (const { name, engine } of profiles) {
		const browser = await engine.launch(engine === chromium ? { channel: 'chromium' } : {});
		try {
			const device = devices[name];
			console.log(name, engine.name(), browser.version(), device ? 'emulated' : 'desktop');
			await exercise(await browser.newPage(device), !!device);
			if (!device) {
				await concurrentHistory(browser, origin);
				await historyRecovery(browser, origin);
				await delayedHistory(browser, origin);
			}
			console.log('Passed', name);
		} finally {
			await browser.close();
		}
	}
} finally {
	await server.close();
}
