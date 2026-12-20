import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { Graphics } from '../../src/lib/benchmarks/workloads.ts';

// Independent fixtures pin the visible choices and exported method settings.
export async function checkPresets(
	page: Page,
	runSetup: (mode: Graphics['mode']) => Promise<void>,
	run: (plan: Graphics) => Promise<void>
) {
	for (const mode of ['spheres', 'volume'] as const) {
		for (const [label, width, height, steps, count, samples] of [
			['Light', 640, 360, 16, 8, 1],
			['Standard', 960, 540, 64, 32, 4],
			['Heavy', 1280, 720, 128, 128, 4],
			['Extreme', 1920, 1080, 256, 256, 4]
		] as const) {
			const preset = page.getByRole('button', { name: label, exact: true });
			await runSetup(mode);
			await preset.click();
			await page.getByText('Advanced graphics', { exact: true }).click();
			assert.equal(await preset.getAttribute('aria-pressed'), 'true');
			assert.equal(
				await page.getByLabel('Resolution').locator('option:checked').innerText(),
				width + ' × ' + height
			);
			assert.equal(await page.getByLabel('Steps', { exact: true }).inputValue(), String(steps));
			assert.equal(
				await page.getByLabel('Rays per pixel').locator('option:checked').innerText(),
				samples + '×'
			);
			const spheres = page.getByLabel('Spheres', { exact: true });
			if (mode === 'spheres') assert.equal(await spheres.inputValue(), String(count));
			else assert.equal(await spheres.count(), 0);
			await run({
				mode,
				width,
				height,
				steps,
				samples,
				spheres: mode === 'spheres' ? count : 0,
				durationMs: 1000
			});
		}
	}
}
