import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from 'playwright-core';
import { readSuite } from '../../src/lib/benchmarks/suite-result.ts';
import { readMeasurement } from '../../src/lib/benchmarks/measurement.ts';

const key = 'vigilum.ram.history.1';
const lock = 'vigilum-history-v1';

// Check committed data independently of the application's History reader.
async function storedGroups(page: Page) {
	return page.evaluate(
		() =>
			new Promise<{ name: string; runs: unknown[] }[]>((resolve, reject) => {
				const open = indexedDB.open('vigilum-history');
				open.onerror = () => reject(new Error('History database could not open'));
				open.onsuccess = () => {
					const db = open.result;
					try {
						const request = db.transaction('groups').objectStore('groups').getAll();
						request.onerror = () => reject(new Error('Could not read History'));
						request.onsuccess = () => resolve(request.result);
					} catch {
						reject(new Error('Missing History store'));
					} finally {
						db.close();
					}
				};
			})
	);
}

export async function storedRuns(page: Page, category: string) {
	return (await storedGroups(page)).find((group) => group.name === category)?.runs ?? [];
}
export async function assertCleared(page: Page, category?: string) {
	const groups = await storedGroups(page);
	assert.deepEqual(
		groups.filter((group) => !category || group.name === category),
		[]
	);
}

// Queue behind existing requests before releasing our previous hold. This
// lets both tabs reach the same operation without relying on render speed.
async function holdAfterQueue(page: Page) {
	await page.evaluate(
		(name) =>
			new Promise<void>((ready) => {
				void navigator.locks.request(
					name,
					() =>
						new Promise<void>((release) => {
							window.addEventListener('unlock', () => release(), { once: true });
							ready();
						})
				);
				window.dispatchEvent(new Event('unlock'));
			}),
		lock
	);
}

async function waitForBoth(page: Page) {
	await page.waitForFunction(
		async (name) =>
			(await navigator.locks.query()).pending?.filter((item) => item.name === name).length === 2,
		lock
	);
}

async function exportedRun(page: Page) {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export JSON', exact: true }).click()
	]);
	const raw: unknown = JSON.parse(await readFile(await file.path(), 'utf8'));
	await file.delete();
	assert.equal(readMeasurement(raw)?.status, 'completed');
	return raw;
}

export async function concurrentHistory(browser: Browser, origin: string) {
	const context = await browser.newContext();
	try {
		const tabs = await Promise.all([context.newPage(), context.newPage()]);
		const [first] = tabs;
		await Promise.all(
			tabs.map(async (page, i) => {
				await page.goto(origin + '/ram');
				await page.locator('.mast.interactive').waitFor();
				await page.getByLabel('Workload').selectOption('once');
				await page.getByLabel('Memory budget').fill(String(128 * (i + 1)));
			})
		);
		const startBoth = () =>
			Promise.all(
				tabs.map((page) =>
					page.getByRole('button', { name: /^(Start RAM test|Run again)$/ }).click()
				)
			);
		const stored = () => storedRuns(first, 'ram');

		// Hold the real lock so both first starts queue against empty storage.
		await holdAfterQueue(first);
		await startBoth();
		assert.equal(
			await first.evaluate(() => localStorage.getItem('vigilum.ram.generation.1')),
			null
		);
		await waitForBoth(first);
		// Allow initialization, then hold both completed saves in the queue.
		await holdAfterQueue(first);
		await waitForBoth(first);
		assert.deepEqual(await stored(), []);
		await first.evaluate(() => window.dispatchEvent(new Event('unlock')));
		const runs = await Promise.all(tabs.map(exportedRun));
		await first.evaluate((name) => navigator.locks.request(name, () => {}), lock);
		const saved = await stored();
		assert.deepEqual(new Set(saved), new Set(runs));
		for (const page of tabs) assert.equal(await page.getByRole('alert').count(), 0);

		// Race for the final slot. The losing tab must still export its result.
		const previous = Array.from({ length: 47 }, () => saved[0]);
		await first.evaluate(
			({ key, previous }) => localStorage.setItem(key, JSON.stringify(previous)),
			{ key, previous }
		);
		await startBoth();
		const next = await Promise.all(tabs.map(exportedRun));
		const full = tabs.map((page) => page.getByRole('alert').filter({ hasText: 'History is full' }));
		await Promise.race(full.map((alert) => alert.waitFor()));
		const rejected = await Promise.all(full.map((alert) => alert.isVisible()));
		assert.equal(rejected.filter(Boolean).length, 1);
		assert.deepEqual(await stored(), [next[rejected.indexOf(false)], ...saved]);
		assert.equal(
			await first.evaluate((key) => localStorage.getItem(key), key),
			JSON.stringify(previous)
		);
		console.log('Simultaneous first saves and the final History slot passed');
	} finally {
		await context.close();
	}
}

export async function putGroup(page: Page, row: unknown) {
	await page.evaluate(
		(row) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('vigilum-history');
				open.onerror = () => reject(Error('Could not open test database'));
				open.onsuccess = () => {
					const db = open.result;
					const tx = db.transaction('groups', 'readwrite');
					tx.oncomplete = () => resolve();
					tx.onabort = () => reject(Error('Could not seed test group'));
					tx.objectStore('groups').put(row);
					db.close();
				};
			}),
		row
	);
}

// Hold a real open request behind a database deletion, then a real write
// behind an older transaction. The isolated browser context owns all data.
export async function delayedHistory(browser: Browser, origin: string) {
	const page = await browser.newPage();
	page.setDefaultTimeout(12000);
	try {
		await page.goto(origin + '/quick');
		await page.locator('.mast.interactive').waitFor();
		const start = page.locator('form button[type=submit]');
		const stop = page.locator('form .stop');
		const download = page.getByRole('button', { name: 'Export JSON', exact: true });
		for (const delay of ['open', 'transaction']) {
			await page.evaluate(
				(delay) =>
					new Promise<void>((resolve, reject) => {
						const open = indexedDB.open('vigilum-history', 1);
						open.onupgradeneeded = () =>
							open.result.createObjectStore('groups', { keyPath: 'name' });
						open.onerror = () => reject(Error('Could not set up storage delay'));
						open.onsuccess = () => {
							const db = open.result;
							if (delay === 'open') {
								window.addEventListener('release-storage', () => db.close(), { once: true });
								const deletion = indexedDB.deleteDatabase('vigilum-history');
								deletion.onblocked = () => resolve();
							} else {
								const tx = db.transaction('groups', 'readwrite');
								const store = tx.objectStore('groups');
								let held = true;
								window.addEventListener(
									'release-storage',
									() => {
										held = false;
									},
									{ once: true }
								);
								const deadline = performance.now() + 15000;
								function hold() {
									if (held && performance.now() < deadline) store.get('quick').onsuccess = hold;
								}
								hold();
								db.close();
								resolve();
							}
						};
					}),
				delay
			);
			await start.click();
			await stop.click();
			await download.waitFor({ timeout: 3000 });
			assert.ok(await start.isEnabled());
			const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
			const raw: unknown = JSON.parse(await readFile(await file.path(), 'utf8'));
			await file.delete();
			assert.equal(readSuite(raw)?.status, 'stopped');
			await page.getByText(/Run not saved/).waitFor();
			await page.evaluate(() => window.dispatchEvent(new Event('release-storage')));
			// Queue a fresh open after the stalled request. A late save must not
			// create even an empty generation marker.
			await page.evaluate(
				() =>
					new Promise<void>((resolve, reject) => {
						const open = indexedDB.open('vigilum-history', 1);
						open.onupgradeneeded = () =>
							open.result.createObjectStore('groups', { keyPath: 'name' });
						open.onerror = () => reject(Error('Could not reopen History'));
						open.onsuccess = () => {
							open.result.close();
							resolve();
						};
					})
			);
			assert.deepEqual(await storedGroups(page), []);
		}
		await start.click();
		await stop.click();
		await download.waitFor();
		await page.getByRole('link', { name: 'History', exact: true }).click();
		await page.getByRole('dialog').getByText('1 of 50 slots used').waitFor();
		assert.equal((await storedRuns(page, 'quick')).length, 1);
		console.log('Delayed History open and transaction preserved export, retry and save integrity');
	} finally {
		await page.close();
	}
}

export async function historyRecovery(browser: Browser, origin: string) {
	const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
	page.setDefaultTimeout(12000);
	try {
		const start = async () => {
			await page.goto(origin + '/ram');
			await page.locator('.mast.interactive').waitFor();
			await page.getByLabel('Workload').selectOption('once');
			await page.getByRole('button', { name: /^(Start RAM test|Run again)$/ }).click();
			return exportedRun(page);
		};
		const history = async () => {
			await page.goto(origin + '/history');
			await page.getByLabel('Session type').waitFor();
		};
		const checkExport = async (expected: unknown[]) => {
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				page
					.getByRole('button', { name: 'Export all (' + expected.length + ')', exact: true })
					.click()
			]);
			assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')) as unknown, {
				runs: expected,
				legacySummaries: []
			});
			await file.delete();
		};
		const remove = async (name: string, accept = true) => {
			page.once('dialog', (d) => void (accept ? d.accept() : d.dismiss()));
			await page.getByRole('button', { name: 'Remove ' + name + ' list' }).click();
			if (accept) await page.getByText('Unreadable list removed.').waitFor();
		};
		const run = await start();
		await page.evaluate((key) => localStorage.setItem(key, 'broken'), key);
		await putGroup(page, { name: 'gpu', runs: 'broken' });
		await history();
		await page.getByText('Unreadable older RAM list').waitFor();
		await page.getByText('Unreadable current GPU list').waitFor();
		assert.equal(await page.getByText('Clear all history').count(), 0);
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await checkExport([run]);
		await remove('older RAM', false);
		assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), 'broken');
		await start();
		await page.getByRole('alert').filter({ hasText: 'Automatic saving is paused' }).waitFor();
		assert.deepEqual(await storedRuns(page, 'ram'), [run]);
		await history();
		await remove('older RAM');
		assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null);
		await page.getByText('Unreadable current GPU list').waitFor();
		await remove('current GPU');
		await page.getByText('1 of 50 slots used').waitFor();
		await assertCleared(page, 'gpu');
		await checkExport([run]);
		const fresh = await start();
		await history();
		await checkExport([fresh, run]);
		// A broken marker and one invalid entry must not conceal a valid sibling.
		await putGroup(page, { name: 'ram', runs: [null, fresh] });
		await page.evaluate(({ key, run }) => localStorage.setItem(key, JSON.stringify([run])), {
			key,
			run
		});
		await history();
		await page.getByText('3 of 50 slots used').waitFor();
		await checkExport([fresh, run]);
		await putGroup(page, { name: 'ram', runs: null });
		await history();
		await checkExport([run]);
		await putGroup(page, { name: 'ram', token: 'restored', runs: [fresh] });
		page.once('dialog', (d) => void d.accept());
		await page.getByRole('button', { name: 'Remove current RAM list' }).click();
		await page.getByText('That list changed. Nothing was removed.').waitFor();
		await checkExport([fresh, run]);
		await page.addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				get() {
					throw new DOMException('Storage blocked', 'SecurityError');
				}
			});
		});
		await history();
		await page.getByText(/Some browser storage is unavailable/).waitFor();
		await checkExport([fresh]);
		assert.equal(await page.getByRole('button', { name: /^(Remove|Clear)/ }).count(), 0);
		console.log('History recovery preserved readable runs, exports and restored lists');
	} finally {
		await page.close();
	}
}
