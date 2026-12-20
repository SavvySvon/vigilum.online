import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	cpu,
	fixedCompute,
	isRamBudget,
	quick,
	renderTotals
} from '../src/lib/benchmarks/methods.ts';
import { cpuIndex, fixedThroughput } from '../src/lib/benchmarks/evidence.ts';

await test('the finite render methods include the clipped bottom row of tiles', () => {
	assert.deepEqual(renderTotals(cpu.standard), { tiles: 8160, primarySamples: 1592524800 });
	assert.deepEqual(renderTotals(cpu.extreme), { tiles: 8160, primarySamples: 3981312000 });
	assert.deepEqual(renderTotals(quick.cpu), { tiles: 1296, primarySamples: 10616832 });
	assert.equal(cpu.continuous.id, 'cpu-continuous/5');
	assert.equal(cpu.extreme.id, 'cpu-extreme/5');
	for (const method of Object.values(cpu)) assert.equal(method.previewIntervalMs, 32);
});

await test('CPU index uses raw milliseconds and is specific to the selected work', () => {
	const run = {
		elapsedMs: 283720,
		workers: 4,
		uniqueTiles: 8160,
		primarySamples: 1592524800,
		matchedProbes: 5,
		errors: 0
	};
	assert.equal(cpuIndex('standard', run), 1000000 / 283720);
	assert.equal(cpuIndex('standard', { ...run, elapsedMs: 12.5 }), 80000);
	assert.equal(cpuIndex('continuous', run), null);
	assert.equal(cpuIndex('extreme', run), null);
	assert.equal(cpuIndex('extreme', { ...run, primarySamples: 3981312000 }), 1000000 / 283720);
	for (const patch of [
		{ workers: 0 },
		{ workers: 1.1 },
		{ uniqueTiles: 8159 },
		{ primarySamples: 1592524799 },
		{ matchedProbes: 4 },
		{ errors: 1 },
		{ elapsedMs: 0 },
		{ elapsedMs: NaN },
		{ elapsedMs: Infinity },
		{ elapsedMs: -1 }
	]) {
		assert.equal(cpuIndex('standard', { ...run, ...patch }), null);
	}
});

await test('fixed compute needs the full queue drained, every value checked and a resolved clock', () => {
	assert.deepEqual(fixedCompute, {
		id: 'gpu-fixed/3',
		batches: 256,
		valuesPerBatch: 262144,
		rounds: 4096,
		workgroupSize: 64,
		queueDepth: 4
	});
	const run = {
		elapsedMs: 39.3,
		submittedBatches: 256,
		verifiedBatches: 256,
		verifiedValues: 67108864,
		errors: 0
	};
	assert.equal(fixedThroughput(run), 67108864000 / 39.3);
	for (const patch of [
		{ submittedBatches: 257 },
		{ verifiedValues: 67108863 },
		{ verifiedBatches: 255 },
		{ submittedBatches: 255, verifiedBatches: 255, verifiedValues: 66846720 },
		{ elapsedMs: 0 },
		{ elapsedMs: Infinity },
		{ elapsedMs: Number.MIN_VALUE },
		{ errors: 1 }
	]) {
		assert.equal(fixedThroughput({ ...run, ...patch }), null);
	}
});

await test('RAM accepts exact 128 MiB multiples without silently rounding requests', () => {
	for (const size of [0, 127, 129, 255, -128, NaN, Infinity, 2 ** 33]) {
		assert.equal(isRamBudget(size * 1048576), false);
	}
	for (const size of [128, 256, 65536]) assert.equal(isRamBudget(size * 1048576), true);
});
