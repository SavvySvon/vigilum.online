import assert from 'node:assert/strict';
import test from 'node:test';
import { MiB, renderTotals } from '../src/lib/benchmarks/methods.ts';
import {
	ramTarget,
	defaultScene,
	graphicsPlan,
	automaticRamWorkers,
	memoryBudget,
	memoryPlan,
	quickRam
} from '../src/lib/benchmarks/plans.ts';
import { validPlan } from '../src/lib/benchmarks/workloads.ts';
import { scenes, tileBounds, validTileSamples } from '../src/lib/benchmarks/cpu/verification.ts';

await test('WebGL2 bounds, aspect ratio and inactive controls', () => {
	const scene = defaultScene();
	const p = graphicsPlan('spheres', scene, 1000);
	assert.deepEqual(p, {
		mode: 'spheres',
		durationMs: 1000,
		width: 960,
		height: 540,
		steps: 64,
		samples: 4,
		spheres: 32
	});
	for (const [key, min, max] of [
		['steps', 16, 512],
		['spheres', 1, 8192]
	] as const) {
		for (const v of [min - 1, min, min + 0.5, max, max + 1, NaN, Infinity]) {
			assert.equal(validPlan({ ...p, [key]: v }), v === min || v === max);
		}
	}
	for (const samples of [0, 1, 2, 4, 4.5, 9, 10, NaN])
		assert.equal(validPlan({ ...p, samples }), [1, 4, 9].includes(samples));
	for (const height of [179, 180, 360, 540, 720, 1080, 1081, 1440, 2160, 2161]) {
		const plan = graphicsPlan('volume', { ...scene, height, spheres: NaN }, 0);
		assert.equal(plan.spheres, 0);
		assert.equal(validPlan(plan), [180, 360, 540, 720, 1080, 1440, 2160].includes(height));
		assert.equal(validPlan({ ...plan, width: plan.width + 1 }), false);
		assert.equal(validPlan({ ...plan, spheres: 1 }), false);
	}
	for (const ms of [-1000, 0, 500, 1000, 3600000, 3601000])
		assert.equal(validPlan({ ...p, durationMs: ms }), [0, 1000, 3600000].includes(ms));
});

await test('RAM suggestions never replace the request and worker counts respect chunks and processors', () => {
	for (const bytes of [0, -1, 127 * MiB, 129 * MiB, 128 * MiB + 0.01, NaN, Infinity, 2 ** 53]) {
		const budget = memoryBudget(bytes, 12);
		assert.equal(budget.bytes, bytes);
		assert.equal(budget.valid, false);
		assert.equal(budget.workers, 0);
		assert.equal(validPlan(memoryPlan(budget, 'hold', 1000)), false);
		assert.equal(budget.upper - budget.lower, 128 * MiB);
		assert.ok(budget.lower > 0 && Number.isSafeInteger(budget.upper));
	}
	for (const [gib, processors, workers] of [
		[0.125, 2, 1],
		[0.25, 2, 2],
		[1, 4, 4],
		[1, 12, 8],
		[1, 0, 1],
		[4, 31, 31],
		[5, 64, 32]
	]) {
		const bytes = gib * 1024 * MiB;
		const budget = memoryBudget(bytes, processors);
		assert.equal(budget.chunks, gib * 8);
		assert.equal(budget.workers, workers);
		for (const policy of ['once', 'hold', 'continuous'] as const) {
			const p = memoryPlan(budget, policy, 15000);
			assert.deepEqual(p, {
				mode: 'ram',
				bytes,
				workers,
				policy,
				durationMs: policy === 'hold' ? 15000 : 0
			});
			assert.ok(validPlan(p));
			assert.ok(!validPlan({ ...p, workers: 33 }));
		}
	}
	const large = memoryBudget(16 * 1024 * MiB, 8);
	assert.equal(memoryPlan(large, 'once', 0).resizable, true);
	assert.equal(memoryPlan(large, 'once', 0, true, 'fixed').resizable, undefined);
	assert.equal(
		memoryPlan(memoryBudget(128 * MiB, 1), 'once', 0, true, 'resizable').resizable,
		true
	);
	assert.ok(validPlan(quickRam));
	assert.ok(!validPlan({ ...quickRam, resizable: true }));
	assert.ok(!validPlan({ ...quickRam, durationMs: 0 }));
});

await test('automatic RAM scheduling balances full chunks without changing manual limits', () => {
	for (const [chunks, limit, expected] of [
		[0, 0, 0],
		[1, 1, 1],
		[4, 3, 2],
		[16, 12, 8],
		[32, 12, 8],
		[13, 12, 12],
		[32, 32, 32]
	]) {
		const budget = memoryBudget(chunks * 128 * MiB, limit);
		assert.equal(automaticRamWorkers(budget), expected);
		assert.equal(budget.workers, limit);
	}
});
await test('full and small renders cover each pixel exactly once', () => {
	for (const [mode, n] of [
		['standard', 8160],
		['small', 1296]
	] as const) {
		const method = scenes[mode];
		const covered = new Uint8Array(method.width * method.height);
		assert.equal(renderTotals(method).tiles, n);
		for (let t = 0; t < n; t++) {
			const area = tileBounds(t, mode);
			for (let y = area.y; y < area.y + area.height; y++) {
				const offset = y * method.width;
				for (let x = area.x; x < area.x + area.width; x++) covered[offset + x]++;
			}
		}
		assert.ok(covered.every((n) => n === 1));
		assert.ok(validTileSamples(method, n, covered.length * method.samplesPerPixel));
	}
});

await test('partial evidence allows a short edge row in any completion order', () => {
	const scene = { width: 8, height: 7, tileSize: 4, samplesPerPixel: 2 };
	for (const [tiles, possible] of [
		[0, [0]],
		[1, [24, 32]],
		[2, [48, 56, 64]],
		[3, [80, 88]],
		[4, [112]],
		[5, []]
	] as [number, number[]][]) {
		for (let count = 0; count <= 160; count++)
			assert.equal(validTileSamples(scene, tiles, count), possible.includes(count));
	}
	assert.ok(!validTileSamples({ ...scene, width: 7 }, 1, 32));
});

await test('large RAM requests leave room for other applications', () => {
	const gib = 1024 * MiB;
	for (const available of [undefined, NaN, Infinity, 0, -1, 1, 1.124]) {
		assert.equal(ramTarget(32 * gib, available, true), 0);
	}
	assert.equal(ramTarget(17 * gib, 21, false), 0);
	assert.equal(ramTarget(17 * gib, 22, false), 17 * gib);
	assert.equal(ramTarget(32 * gib, 32, false), 0);
	assert.equal(ramTarget(32 * gib, 22, true), 17.5 * gib);
	assert.equal(ramTarget(32 * gib, 32, true), 25.5 * gib);
	assert.equal(ramTarget(gib, 1.125, true), 128 * MiB);
	assert.equal(ramTarget(gib, 22, true), gib);
	assert.equal(ramTarget(128 * MiB, undefined, false), 128 * MiB);
});
