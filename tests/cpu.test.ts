import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpu, renderTotals, cpuV1, cpuV2, cpuV3, cpuV4 } from '../src/lib/benchmarks/methods.ts';
import { render } from '../src/lib/benchmarks/cpu/scene.ts';
import {
	checkPixels,
	checksum,
	scenes,
	probes,
	referencePixels,
	referenceScene,
	tileBounds
} from '../src/lib/benchmarks/cpu/verification.ts';
import { TileLedger } from '../src/lib/benchmarks/cpu/ledger.ts';
import { makeResult, readCpuResult, type Observation } from '../src/lib/benchmarks/cpu/result.ts';
import { referencePixel } from './reference-scene.ts';

await test('all pixels in a small frame match the independent ray solver, even in split strips', () => {
	const scene = { width: 28, height: 16, depth: 5, samplesPerPixel: 8 };
	const { pixels, primarySamples } = render(scene, { x: 0, y: 0, ...scene });
	assert.equal(primarySamples, 3584);
	const expected = [];
	for (let y = 0; y < scene.height; y++)
		for (let x = 0; x < scene.width; x++) expected.push(...referencePixel(scene, x, y));
	assert.deepEqual([...pixels], expected);
	for (const y of [8, 0]) {
		const strip = render(scene, { x: 0, y, width: 28, height: 8 });
		assert.deepEqual(strip.pixels, pixels.slice(y * 112, (y + 8) * 112));
	}
});

await test('finite and periodic reference colours agree with the independent solver at the specified tolerances', () => {
	for (const mode of ['standard', 'extreme', 'continuous', 'small'] as const) {
		for (const [x, y, r, g, b] of probes(mode)) {
			const region = { x, y, width: 1, height: 1 };
			const { pixels } = render(scenes[mode], region);
			assert.deepEqual(referencePixel(scenes[mode], x, y), [r, g, b, 255]);
			assert.equal(checkPixels(pixels, region, probes(mode), 2), 1);
			pixels[0] = r + 2;
			assert.equal(checkPixels(pixels, region, probes(mode), 2), 1);
			pixels[0]++;
			assert.throws(() => checkPixels(pixels, region, probes(mode), 2));
		}
	}
	for (const [x, y, r, g, b] of referencePixels) {
		assert.deepEqual(referencePixel(referenceScene, x, y), [r, g, b, 255]);
		const region = { x, y, width: 1, height: 1 };
		const { pixels } = render(referenceScene, region);
		assert.equal(checkPixels(pixels, region, referencePixels, 1), 1);
		pixels[2] = b + 2;
		assert.throws(() => checkPixels(pixels, region, referencePixels, 1));
	}
	const region = { x: 1190, y: 790, width: 1, height: 1 };
	assert.throws(() =>
		checkPixels(render(cpu.continuous, region).pixels, region, probes('standard'), 2)
	);
});

await test('a marker exists only between its real start and checked completion', () => {
	const ledger = new TileLedger(8, 'standard', 1, true);
	const [task] = ledger.assignBatch(0);
	const { pixels, primarySamples } = render(cpu.standard, tileBounds(task.tile));
	const done = {
		...task,
		type: 'rendered' as const,
		pixels,
		samples: primarySamples,
		matched: 0,
		hash: checksum(pixels)
	};
	assert.deepEqual(ledger.active, [null]);
	assert.throws(() => ledger.accept(0, done));
	ledger.accept(0, { ...task, type: 'started' });
	assert.deepEqual(ledger.active, [0]);
	assert.throws(() => ledger.accept(0, { ...task, type: 'started' }));
	for (const change of [
		{ worker: 1 },
		{ run: 7 },
		{ pass: 1 },
		{ tile: 1 },
		{ samples: 0 },
		{ matched: 1 },
		{ hash: done.hash + 1 },
		{ pixels: pixels.slice(4) }
	]) {
		assert.throws(() => ledger.accept(0, { ...done, ...change }));
	}
	pixels[3] = 0;
	assert.throws(() => ledger.accept(0, done));
	pixels[3] = 255;
	assert.equal(ledger.tiles, 0);
	ledger.accept(0, done);
	assert.throws(() => ledger.accept(0, done));
	assert.equal(ledger.tiles, 1);
	assert.deepEqual(ledger.active, [null]);
});

await test('queued work stays uncredited until each tile starts and finishes in order', () => {
	const ledger = new TileLedger(2, 'standard', 1, true);
	const [first, next] = ledger.assignBatch(0);
	assert.equal(ledger.pending(0), 8);
	assert.deepEqual(ledger.assignBatch(0), []);
	assert.deepEqual(ledger.active, [null]);
	assert.throws(() => ledger.accept(0, { ...next, type: 'started' }));
	ledger.accept(0, { ...first, type: 'started' });
	assert.deepEqual(ledger.active, [first.tile]);
	assert.equal(ledger.tiles, 0);
	const { pixels, primarySamples } = render(cpu.standard, tileBounds(first.tile));
	const reply = {
		...first,
		type: 'rendered' as const,
		pixels,
		hash: checksum(pixels),
		matched: 0,
		samples: primarySamples
	};
	assert.throws(() => ledger.accept(0, { ...reply, tile: next.tile }));
	ledger.accept(0, reply);
	assert.deepEqual(ledger.active, [null]);
	assert.equal(ledger.pending(0), 7);
	assert.throws(() => ledger.accept(0, reply));
	ledger.accept(0, { ...next, type: 'started' });
	assert.deepEqual(ledger.active, [next.tile]);
	assert.equal(ledger.tiles, 1);
	assert.equal(ledger.primarySamples, primarySamples);
	const small = new TileLedger(3, 'small', 1, false);
	assert.equal(small.assignBatch(0).length, 1);
	assert.deepEqual(small.assignBatch(0), []);
	const repeated = new TileLedger(3, 'small', 10, false, true);
	const tasks = repeated.assignBatch(0);
	assert.equal(tasks.length, 8);
	assert.deepEqual(repeated.assignBatch(0), []);
	assert.throws(() => repeated.accept(0, { ...tasks[1], type: 'started' }), /Unexpected CPU tile/);
	assert.equal(repeated.tiles, 0);
	assert.equal(repeated.primarySamples, 0);
	const extreme = new TileLedger(4, 'extreme', 1, true);
	assert.equal(extreme.assignBatch(0).length, 4);
});

await test('out-of-order completion requires the last outstanding tile and preserves the full frame fingerprint', () => {
	for (const pool of [1, 7, 256]) {
		const ledger = new TileLedger(3, 'continuous', pool, false);
		const pending = Array.from({ length: pool }, (_, i) =>
			ledger.assignBatch(i).toReversed()
		).flat();
		const seen = new Set<number>();
		while (pending.length) {
			const task = pending.pop()!;
			assert.ok(!seen.has(task.tile));
			seen.add(task.tile);
			const region = tileBounds(task.tile);
			const matched = probes('continuous').filter(
				([x, y]) => Math.floor(x / 16) + 120 * Math.floor(y / 16) === task.tile
			).length;
			const reply = {
				...task,
				type: 'rendered' as const,
				matched,
				hash: task.tile,
				samples: region.width * region.height * 192
			};
			assert.equal(ledger.frames, 0);
			ledger.accept(task.worker, reply);
			if (seen.size === renderTotals(cpu.continuous).tiles) break;
			const more = ledger.assignBatch(task.worker);
			if (pool === 1 && seen.size === 12) assert.equal(more.length, 12);
			assert.ok(ledger.pending(task.worker) <= 24);
			pending.unshift(...more.toReversed());
		}
		assert.equal(seen.size, 8160);
		assert.ok(!pending.length);
		assert.equal(ledger.frames, 1);
		assert.equal(ledger.matches, 5);
		assert.equal(ledger.primarySamples, 398131200);
		assert.deepEqual(tileBounds(8159), { x: 1904, y: 1072, width: 16, height: 8 });
		const [task] = ledger.assignBatch(0);
		assert.equal(task.pass, 1);
		assert.throws(() =>
			ledger.accept(0, { ...task, type: 'rendered', samples: 49152, matched: 0, hash: 1 })
		);
		assert.equal(ledger.tiles, 8160);
	}
});

await test('large pools leave tiles for refill and never credit a slow worker early', () => {
	const pool = 256;
	const ledger = new TileLedger(14, 'continuous', pool, false);
	const queues = Array.from({ length: pool }, (_, i) => ledger.assignBatch(i));
	const initial = queues.flat();
	assert.equal(new Set(initial.map((t) => t.tile)).size, initial.length);
	assert.ok(initial.length <= 8160 / 4);
	assert.ok(queues.every((q) => q.length > 0));
	const worker = 1;
	for (const task of queues[worker]) {
		ledger.accept(worker, { ...task, type: 'rendered', samples: 49152, matched: 0, hash: 1 });
	}
	const refill = ledger.assignBatch(worker);
	assert.ok(refill.length > 0 && refill[0].tile === initial.length);
	assert.equal(ledger.pending(0), queues[0].length);
	assert.equal(ledger.tilesByWorker[0], 0);
	assert.equal(ledger.tilesByWorker[worker], queues[worker].length);
	assert.equal(ledger.tiles, queues[worker].length);
	assert.equal(ledger.frames, 0);
});

const valid: Observation = {
	mode: 'standard',
	backgrounded: false,
	startedAt: '2026-01-01T00:00:00.000Z',
	preview: true,
	reportedProcessors: 4,
	requestedWorkers: 4,
	readyWorkers: 4,
	tilesByWorker: [2020, 2060, 2040, 2040],
	elapsedMs: 12345.67,
	tiles: 8160,
	primarySamples: 1592524800,
	matchedProbes: 5,
	frames: 1,
	lastFrameDigest: 'abcdef01',
	reason: 'verified'
};

await test('Extreme and Continuous exports retain their dispatch version', () => {
	for (const mode of ['extreme', 'continuous'] as const) {
		const extreme = mode === 'extreme';
		const result = makeResult({
			...valid,
			mode,
			primarySamples: extreme ? 3981312000 : 398131200,
			reason: extreme ? 'verified' : 'stop'
		});
		assert.deepEqual(readCpuResult(result), result);
		assert.equal(result.calculated.index, extreme ? 1_000_000 / 12345.67 : null);
		const { previewIntervalMs, ...settings } = cpuV4[mode];
		const { backgrounded, tilesByWorker, ...observation } = result.observation;
		assert.deepEqual(tilesByWorker, valid.tilesByWorker);
		assert.equal(backgrounded, false);
		const prior = {
			...result,
			schemaVersion: 1,
			observation,
			settings: { ...settings, id: 'cpu-' + mode + '/2', maxBatchTiles: extreme ? 2 : 8 }
		};
		assert.deepEqual(readCpuResult(prior), prior);
		assert.equal(
			readCpuResult({ ...prior, settings: { ...prior.settings, previewIntervalMs } }),
			null
		);
		assert.equal(
			readCpuResult({ ...prior, settings: { ...prior.settings, id: settings.id } }),
			null
		);
	}
});

await test('stored settings and calculations must reconstruct from the observed run', () => {
	const result = makeResult(valid);
	assert.equal(result.settings.id, 'cpu-standard/5');
	assert.equal(result.schemaVersion, 3);
	assert.ok(Object.isFrozen(result.observation.tilesByWorker));
	assert.throws(() => makeResult({ ...valid, tilesByWorker: [0, 0, 0, 8160] }));
	assert.throws(() => makeResult({ ...valid, reportedProcessors: 1 }));
	assert.throws(() => makeResult({ ...valid, elapsedMs: Number.MIN_VALUE }));
	const background = makeResult({ ...valid, backgrounded: true });
	assert.deepEqual(readCpuResult(background), background);
	assert.equal(background.calculated.index, result.calculated.index);
	const { tilesByWorker, ...v4 } = valid;
	const archived = { ...result, schemaVersion: 2, settings: cpuV4.standard, observation: v4 };
	assert.deepEqual(readCpuResult(archived), archived);
	assert.equal(readCpuResult({ ...archived, observation: valid }), null);
	assert.equal(readCpuResult({ ...result, observation: v4 }), null);
	assert.deepEqual(result.observation.tilesByWorker, tilesByWorker);
	const { backgrounded, ...old } = v4;
	assert.equal(backgrounded, false);
	const observation = { ...old, primarySamples: 398131200 };
	for (const version of [cpuV1, cpuV2, cpuV3]) {
		const prior = {
			...result,
			schemaVersion: 1,
			observation,
			settings: version.standard,
			calculated: { ...result.calculated, primarySamplesPerSecond: (398131200 * 1000) / 12345.67 }
		};
		assert.deepEqual(readCpuResult(prior), prior);
		assert.equal(readCpuResult({ ...prior, settings: cpu.standard }), null);
		assert.equal(
			readCpuResult({ ...prior, observation: { ...observation, backgrounded: false } }),
			null
		);
		assert.equal(
			readCpuResult({
				...prior,
				observation: { ...observation, primarySamples: valid.primarySamples }
			}),
			null
		);
	}
	assert.equal(
		readCpuResult({ ...result, settings: { ...result.settings, previewIntervalMs: 0 } }),
		null
	);
	assert.ok(result.appVersion);
	const { appVersion, ...archive } = result;
	assert.equal(readCpuResult({ ...result, appVersion: appVersion + ' invalid' }), null);
	assert.deepEqual(readCpuResult(archive), archive);
	assert.equal(result.calculated.index, 1000000 / 12345.67);
	assert.deepEqual(readCpuResult(JSON.parse(JSON.stringify(result))), result);
	for (const patch of [
		{ tiles: 8159 },
		{ tilesByWorker: [8160, 0, 0, 0] },
		{ tilesByWorker: [1, 1, 1, 8156] },
		{ tilesByWorker: [2040, 2040, 2040, 2040, 0] },
		{ tilesByWorker: [2040, 2040, 2039.5, 2040.5] },
		{ backgrounded: undefined },
		{ backgrounded: 1 },
		{ primarySamples: 398131200 },
		{ mode: 'continuous' },
		{ frames: 0 },
		{ matchedProbes: 4 },
		{ primarySamples: 0 },
		{ elapsedMs: 0 },
		{ elapsedMs: 12345 },
		{ requestedWorkers: 5 },
		{ readyWorkers: 3 },
		{ lastFrameDigest: null },
		{ preview: false },
		{ reason: 'stop' }
	]) {
		assert.equal(readCpuResult({ ...result, observation: { ...valid, ...patch } }), null);
	}
	for (const patch of [
		{ schemaVersion: 2 },
		{ timing: 'unknown' },
		{ indexVersion: 'unknown' },
		{ status: 'failed' },
		{ settings: { ...result.settings, samplesPerPixel: 3 } },
		{ calculated: { ...result.calculated, index: 1 } }
	]) {
		assert.equal(readCpuResult({ ...result, ...patch }), null);
	}
	assert.throws(() => makeResult({ ...valid, mode: 'continuous' }));
	for (const reason of ['hidden', 'timeout', 'stop', 'worker', 'verification'] as const) {
		const partial = makeResult({
			...valid,
			frames: 0,
			tiles: 1,
			tilesByWorker: [0, 1, 0, 0],
			primarySamples: 196608,
			matchedProbes: 0,
			lastFrameDigest: null,
			reason
		});
		assert.equal(partial.calculated.index, null);
		assert.deepEqual(readCpuResult(partial), partial);
	}
});
