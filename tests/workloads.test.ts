import { savedRender, compareFps } from '../src/lib/benchmarks/saved-render.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillReference, verifyBatch, verifyMemory } from '../src/lib/benchmarks/gpu/kernel.ts';
import { marker, probes, checkFrame } from '../src/lib/benchmarks/gpu/scene.ts';
import {
	appendCheckpoint,
	frameIntervals,
	type Checkpoint
} from '../src/lib/benchmarks/gpu/frame-rate.ts';
import { bandHeight, fenceDelay } from '../src/lib/benchmarks/gpu/webgl.ts';
import { frontIndex, positionBall } from '../src/lib/benchmarks/gpu/spheres.ts';
import { word, compareBlock } from '../src/lib/benchmarks/ram/pattern.ts';
import { MiB, quick, timeouts } from '../src/lib/benchmarks/methods.ts';
import { complete, measurement, rate, readMeasurement } from '../src/lib/benchmarks/measurement.ts';
import {
	validPlan,
	type Frames,
	type Plan,
	type Evidence
} from '../src/lib/benchmarks/workloads.ts';

await test('independent unsigned arithmetic and per-submission salt protect every word', () => {
	const mask = 0xffffffffn;
	for (const rounds of [256, 2048, 4096]) {
		const reference = new Uint32Array(64);
		fillReference(reference.subarray(0, 32), 0, rounds);
		fillReference(reference.subarray(32), 32, rounds);
		for (let i = 0; i < 64; i++) {
			let v = BigInt(i);
			for (let j = 0n; j < BigInt(rounds); j++) {
				v = ((v ^ (v >> 16n)) * 0x7feb352dn + j) & mask;
				v = ((v ^ (v >> 15n)) * 0x846ca68bn) & mask;
			}
			assert.equal(reference[i], Number(v));
		}
		for (const tag of [1, 32, 64]) {
			const data = reference.map((_, i) => reference[(i + tag) & 63] ^ Math.imul(tag, 0x9e3779b9));
			verifyBatch(data, reference, tag, 64);
			assert.throws(() => verifyBatch(data, reference, tag + 1, 64));
			assert.throws(() => verifyBatch(data.subarray(1), reference, tag, 64));
			data[tag - 1] ^= 1;
			assert.throws(() => verifyBatch(data, reference, tag, 64));
		}
	}
});

await test('complementary patterns check each address and reject a late mismatch', () => {
	const data = new Uint32Array(100).map((_, i) => Math.imul(i + 128, 0x9e3779b9) ^ 0x85ebca6b);
	verifyMemory(data, 128, 0);
	assert.throws(() => verifyMemory(data, 127, 0));
	const inverted = data.map((v) => ~v);
	verifyMemory(inverted, 128, 1);
	inverted[99] ^= 1;
	assert.throws(() => verifyMemory(inverted, 128, 1));
	const words = data.map((_, i) => word(4, i, 0));
	assert.notEqual(words[0], word(5, 0, 0));
	assert.ok(compareBlock(words, 4, 0, 0, 100));
	assert.equal(words[1], ~word(4, 1, 0) >>> 0);
	words[99] ^= 1;
	assert.ok(!compareBlock(words, 4, 1, 0, 100));
});

await test('RAM verification preserves the pattern sequence across partial blocks and pass changes', () => {
	const expected = (i: number, pass: number) => {
		const seed = Math.imul(6, 0x9e3779b9) ^ Math.imul(pass >>> 1, 0xc2b2ae35);
		const mixed = seed ^ Math.imul(i, 0x85ebca6b);
		const value = Math.imul(mixed ^ (mixed >>> 16), 0x7feb352d);
		return (pass % 2 ? ~value : value) >>> 0;
	};
	const data = Uint32Array.from({ length: 130 }, (_, i) => expected(i, 0));
	for (let pass = 0; pass < 6; pass++) {
		assert.ok(compareBlock(data, 5, pass, 1, 128));
		for (let i = 1; i <= 128; i++) assert.equal(data[i], expected(i, pass + 1));
		assert.equal(data[0], expected(0, 0));
		assert.equal(data[129], expected(129, 0));
	}
	data[128] ^= 1;
	assert.equal(compareBlock(data, 5, 6, 1, 128), false);
});
await test('GPU buffer versions require exact budgets, separate addresses and both full passes', () => {
	const bytes = 68 * MiB;
	const plan = { mode: 'vram', bytes } as const;
	for (const size of [0, 1, 5, 31, 1028, Infinity, NaN])
		assert.ok(!validPlan({ ...plan, bytes: size * MiB }));
	for (const size of [4, 32, 68, 1024]) assert.ok(validPlan({ ...plan, bytes: size * MiB }));
	const evidence = {
		kind: 'buffer',
		allocatedBytes: bytes,
		uniqueBytes: bytes,
		comparedBytes: bytes * 2,
		writtenBytes: bytes * 2,
		elapsedMs: 100,
		completedPasses: 2,
		setupMs: 0,
		readyWorkers: 0
	} as const;
	const record = measurement(plan, '2026-01-01T00:00:00.000Z', null, evidence, 'verified');
	assert.deepEqual(readMeasurement(record), record);
	assert.equal(record.calculated.rate, bytes * 20);
	const best = { ...plan, bytes: 128 * MiB, bestEffort: true } as const;
	const partial = measurement(best, record.startedAt, null, evidence, 'verified');
	assert.equal(partial.status, 'partial');
	assert.equal(partial.calculated.rate, bytes * 20);
	assert.deepEqual(readMeasurement(partial), partial);
	assert.equal(readMeasurement({ ...partial, status: 'completed' }), null);
	assert.equal(readMeasurement({ ...partial, method: record.method }), null);
	assert.equal(readMeasurement({ ...partial, plan: { ...best, bestEffort: false } }), null);
	assert.equal(validPlan({ mode: 'vram', bestEffort: true }), false);
	assert.equal(
		complete(best, { ...evidence, completedPasses: 1, comparedBytes: bytes, writtenBytes: bytes }),
		false
	);
	for (const size of [0, 67, 132]) {
		const n = size * MiB;
		assert.equal(
			complete(best, {
				...evidence,
				allocatedBytes: n,
				uniqueBytes: n,
				comparedBytes: n * 2,
				writtenBytes: n * 2
			}),
			false
		);
	}
	for (const changes of [
		{ allocatedBytes: bytes / 2 },
		{ uniqueBytes: bytes * 2 },
		{ comparedBytes: bytes * 2 - MiB },
		{ completedPasses: 1 },
		{ writtenBytes: bytes }
	])
		assert.equal(complete(plan, { ...evidence, ...changes }), false);
	assert.equal(readMeasurement({ ...record, method: 'gpu-buffer/1' }), null);
	const old = measurement(
		{ mode: 'vram' },
		record.startedAt,
		null,
		{
			...evidence,
			allocatedBytes: 32 * MiB,
			uniqueBytes: 32 * MiB,
			writtenBytes: 64 * MiB,
			comparedBytes: 64 * MiB
		},
		'verified'
	);
	assert.equal(old.method, 'gpu-buffer/3');
	assert.equal(record.settings.backend, 'WebGPU');
	for (const [sample, method] of [
		[old, 'gpu-buffer/1'],
		[record, 'gpu-buffer/2']
	] as const) {
		const previous = JSON.parse(JSON.stringify(sample)) as Record<string, unknown>;
		previous.method = method;
		delete previous.appVersion;
		assert.equal(readMeasurement(previous), null);
		Reflect.deleteProperty(previous.settings as object, 'transferBytes');
		assert.deepEqual(readMeasurement(previous), previous);
	}
	assert.equal(readMeasurement({ ...record, appVersion: 'not a version' }), null);
	assert.deepEqual(readMeasurement(old), old);
});
await test('a correct marker alone or a stale marker cannot verify a scene', () => {
	for (const mode of ['spheres', 'volume'] as const) {
		const sample = probes(
			{ mode, width: 320, height: 180, spheres: 8, steps: 16, durationMs: 1000 },
			0
		);
		const read = (x: number) =>
			new Uint8Array([...(x ? (sample.find((p) => p.x === x)?.rgb ?? []) : marker(510)), 255]);
		checkFrame(510, sample, read);
		const shifted = (offset: number) => (x: number) => {
			const pixel = read(x);
			if (x === sample[0].x) pixel[0] += pixel[0] < 128 ? offset : -offset;
			return pixel;
		};
		checkFrame(510, sample, shifted(3));
		assert.throws(() => checkFrame(510, sample, shifted(4)));
		assert.throws(() => checkFrame(510, sample.slice(1), read));
		assert.throws(() => checkFrame(511, sample, read));
		assert.throws(() =>
			checkFrame(510, sample, (x) => (x ? new Uint8Array([0, 0, 0, 255]) : read(x)))
		);
		assert.throws(() => checkFrame(510, [], read));
	}
});

await test('animated scene probes stay in bounds and distinct at supported limits', () => {
	for (const height of [180, 1080, 2160]) {
		const width = (height * 16) / 9;
		for (const spheres of [0, 1, 2, 3, 64, 129, 8192]) {
			for (const time of [0, 0.2, 1.6, 35.4, 62.8]) {
				const pixels = probes(
					{
						mode: spheres ? 'spheres' : 'volume',
						spheres,
						height,
						width,
						steps: 128,
						samples: 9,
						durationMs: 0
					},
					time
				);
				assert.equal(new Set(pixels.map((p) => p.y * width + p.x)).size, 4);
				for (const p of pixels) {
					assert.ok(p.x > 0 && p.x < width && p.y > 0 && p.y < height);
					assert.ok(p.rgb.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
					assert.ok(p.rgb.some((v) => v > 20));
				}
			}
		}
	}
});

await test('fence polling leaves headroom and avoids clamped timers and late wakeups', () => {
	assert.equal(fenceDelay(0, 0, false), 0);
	assert.equal(fenceDelay(2, 0, false), 0);
	assert.equal(fenceDelay(20, 0, true), 0);
	assert.equal(fenceDelay(20, 18, false), 0);
	const delay = fenceDelay(20, 0, false);
	assert.ok(delay > 0 && delay < 20);
	assert.equal(fenceDelay(20, 3, false), delay - 3);
	assert.equal(fenceDelay(500, 0, false), 32);
});

await test('render FPS uses timed frame markers, ignoring extra submissions and partial reports', () => {
	const first: Frames = {
		kind: 'graphics',
		frames: 1,
		lastMatchedFrame: 1,
		matchedFrames: 1,
		submittedFrames: 1,
		elapsedMs: 0,
		matchedPixels: 4,
		longestGapMs: 0
	};
	const start = appendCheckpoint([], first);
	assert.deepEqual(frameIntervals(start), []);
	assert.equal(appendCheckpoint(start, { ...first, frames: 33, submittedFrames: 34 }), start);
	const next = {
		...first,
		frames: 64,
		submittedFrames: 65,
		lastMatchedFrame: 61,
		matchedFrames: 2,
		elapsedMs: 1000
	};
	const fast = { ...next, frames: 12346, submittedFrames: 12346, lastMatchedFrame: 12346 };
	assert.equal(rate(fast), 12345);
	assert.equal(frameIntervals(appendCheckpoint(start, fast))[0].fps, 12345);
	const middle = appendCheckpoint(start, next);
	const end = {
		...next,
		frames: 85,
		submittedFrames: 86,
		lastMatchedFrame: 81,
		matchedFrames: 3,
		elapsedMs: 3000
	};
	const history = appendCheckpoint(middle, end);
	assert.deepEqual(frameIntervals(history), [
		{ start: 0, end: 1000, fps: 60, frameMs: 1000 / 60 },
		{ start: 1000, end: 3000, fps: 10, frameMs: 100 }
	]);
	assert.equal(rate(end), 80000 / 3000);
	assert.equal(appendCheckpoint(history, end), history);
	const tail = appendCheckpoint(history, { ...end, lastMatchedFrame: 82, elapsedMs: 3010 });
	assert.deepEqual(frameIntervals(tail).at(-1), {
		start: 1000,
		end: 3010,
		fps: 21000 / 2010,
		frameMs: 2010 / 21
	});
	let window: Checkpoint[] = [];
	for (let i = 0; i <= 100; i++)
		window = appendCheckpoint(window, {
			...first,
			frames: i + 1,
			lastMatchedFrame: i + 1,
			elapsedMs: 1000 * i
		});
	assert.equal(frameIntervals(window).length, 40);
	assert.equal(window[0].elapsedMs, 60000);
});

await test('saved FPS charts preserve verified endpoints and reject impossible checkpoint data', () => {
	const plan = {
		mode: 'volume',
		durationMs: 3000,
		width: 320,
		height: 180,
		spheres: 0,
		steps: 16,
		samples: 1
	} as const;
	const checkpoints = [
		{ frame: 1, elapsedMs: 0 },
		{ frame: 61, elapsedMs: 1000 },
		{ frame: 141, elapsedMs: 2500 },
		{ frame: 181, elapsedMs: 3040 }
	];
	const evidence: Frames = {
		kind: 'graphics',
		frames: 181,
		submittedFrames: 181,
		lastMatchedFrame: 181,
		matchedFrames: 4,
		matchedPixels: 16,
		elapsedMs: 3040,
		longestGapMs: 1500,
		checkpoints
	};
	const result = measurement(plan, new Date().toISOString(), null, evidence, 'verified');
	assert.equal(result.status, 'completed');
	assert.deepEqual(readMeasurement(JSON.parse(JSON.stringify(result))), result);
	const render = savedRender(result);
	assert.ok(render?.average);
	assert.equal(render.average, 180000 / 3040);
	assert.equal(result.method, 'webgl-volume/4');
	const previous = { ...result, method: 'webgl-volume/3', settings: { ...result.settings } };
	assert.equal(readMeasurement(previous), null);
	Reflect.deleteProperty(previous.settings, 'fencePolling');
	Reflect.deleteProperty(previous.settings, 'rateBasis');
	assert.deepEqual(readMeasurement(previous), previous);
	assert.equal(readMeasurement({ ...previous, method: result.method }), null);
	assert.equal(readMeasurement({ ...previous, method: 'webgl-spheres/5' }), null);
	const previousChart = savedRender(readMeasurement(previous)!);
	assert.ok(previousChart);
	assert.match(compareFps(previousChart, render), /scene versions/);
	assert.match(compareFps(render, { ...render, average: render.average * 1.25 }), /25% higher/);
	for (const patch of [
		{ backgrounded: true },
		{ method: 'combined/5' as const },
		{ average: null },
		{ plan: { ...plan, steps: 32 } },
		{ memory: 128 * MiB }
	]) {
		assert.doesNotMatch(compareFps(render, { ...render, ...patch }), /%/);
	}
	const withPoints = (value: unknown) =>
		readMeasurement({ ...result, measured: { ...evidence, checkpoints: value } });
	for (const invalid of [
		null,
		[],
		checkpoints.slice(1),
		[...checkpoints, ...checkpoints],
		checkpoints.with(1, { frame: 141, elapsedMs: 1000 }),
		checkpoints.with(2, { frame: 141, elapsedMs: 2400 }),
		checkpoints.with(2, { frame: 141, elapsedMs: 2600 }),
		checkpoints.with(1, { frame: 61, elapsedMs: 999 }),
		checkpoints.with(3, { frame: 180, elapsedMs: 3040 }),
		checkpoints.with(3, { frame: 181, elapsedMs: 3041 }),
		checkpoints.with(0, { frame: 2, elapsedMs: 0 }),
		checkpoints.with(1, { frame: 61, elapsedMs: Infinity }),
		checkpoints.with(2, { frame: 61.5, elapsedMs: 2500 }),
		[checkpoints[0], { ...checkpoints[1], fps: 1000 }, ...checkpoints.slice(2)]
	])
		assert.equal(withPoints(invalid), null);
	const older = { ...evidence };
	delete older.checkpoints;
	const old = readMeasurement({ ...result, measured: older });
	assert.ok(old);
	assert.equal(savedRender(old), undefined);
	const long = {
		...evidence,
		matchedFrames: 51,
		matchedPixels: 204,
		frames: 501,
		submittedFrames: 501,
		lastMatchedFrame: 501,
		longestGapMs: 1000,
		elapsedMs: 50000,
		checkpoints: Array.from({ length: 41 }, (_, i) => ({
			frame: 101 + 10 * i,
			elapsedMs: 10000 + 1000 * i
		}))
	};
	const stopped = measurement({ ...plan, durationMs: 0 }, result.startedAt, null, long, 'stopped');
	assert.deepEqual(readMeasurement(stopped), stopped);
	assert.equal(savedRender(stopped)?.average, null);
	assert.equal(
		readMeasurement({
			...stopped,
			measured: { ...long, checkpoints: long.checkpoints.with(0, { frame: 101, elapsedMs: 9999 }) }
		}),
		null
	);
});

await test('sphere edges stay inside the image and reverse at all four walls', () => {
	for (const height of [180, 540, 2160]) {
		for (const count of [1, 2, 8, 129, 8192]) {
			for (const t of [0, 0.12, 0.81, 7, 18.9, 3421.53]) {
				for (let i = 0; i < count; i++) {
					const [x, y, , r] = positionBall(i, count, t, height);
					assert.ok(Math.abs(x) + r <= 16 / 9 - 2 / height + 1e-12);
					assert.ok(Math.abs(y) + r <= 1 - 2 / height + 1e-12);
				}
			}
		}
		// The front sphere starts at phase .32 on X and .73 on Y.
		for (const [axis, phase, rate, limit] of [
			[0, 0.32, 0.28, 16 / 9],
			[1, 0.73, 0.42, 1]
		]) {
			const ball = (t: number) => positionBall(0, 1, t, height);
			for (const wall of [1, 2, 3, 4]) {
				const t = (wall - phase) / rate;
				const edge = ball(t)[axis];
				const sign = wall % 2 ? 1 : -1;
				assert.ok(Math.abs(sign * edge + ball(t)[3] + 2 / height - limit) < 1e-10);
				const before = ball(t - 0.01)[axis],
					after = ball(t + 0.01)[axis];
				assert.ok(sign * (edge - before) > 0 && Math.abs(before - after) < 1e-10);
				assert.ok(Math.abs(edge - 2 * after + ball(t + 0.02)[axis]) < 1e-10);
			}
		}
	}
});

await test('the three frame probes stay on separate front caps through a complete orbit', () => {
	for (let step = 0; step <= 2000; step++) {
		const balls = [0, 1, 2].map((slot) => positionBall(frontIndex(slot, 32), 32, step / 140, 180));
		for (let i = 0; i < balls.length; i++) {
			const [x, y, , r] = balls[i],
				[a, b, , s] = balls[(i + 1) % 3];
			assert.ok(Math.hypot(x - a, y - b) > r + s);
		}
	}
});

await test('bands divide the full image without dropping rows or exceeding the work budget', () => {
	for (const mode of ['spheres', 'volume'] as const) {
		for (const height of [180, 540, 2160]) {
			for (const samples of [1, 4, 9]) {
				const plan = {
					mode,
					height,
					width: (height * 16) / 9,
					samples,
					spheres: mode === 'spheres' ? 8192 : 0,
					steps: 512,
					durationMs: 1000
				};
				const rows = bandHeight(plan);
				const budget = (mode === 'spheres' ? 128 : 96) * 1024 ** 2;
				assert.ok(Number.isInteger(rows) && rows >= 1 && rows <= height);
				assert.ok(
					rows === 1 || rows * plan.width * samples * (plan.spheres || plan.steps) <= budget
				);
			}
		}
	}
});
await test('fenced graphics exports require a final sample, complete submissions and matching version', () => {
	const plan = {
		mode: 'spheres',
		durationMs: 1000,
		width: 320,
		height: 180,
		spheres: 8192,
		steps: 16,
		samples: 1
	} as const;
	const evidence = {
		kind: 'graphics',
		frames: 8,
		submittedFrames: 8,
		lastMatchedFrame: 8,
		matchedFrames: 2,
		matchedPixels: 8,
		elapsedMs: 1250,
		longestGapMs: 1250
	} as const;
	const result = measurement(plan, new Date().toISOString(), null, evidence, 'verified');
	assert.equal(result.method, 'webgl-spheres/6');
	const earlier = JSON.parse(JSON.stringify(result)) as typeof result & {
		settings: { secondaryRays?: string; motion?: string };
	};
	assert.equal(earlier.settings.motion, 'wall-to-wall');
	const v5 = { ...earlier, method: 'webgl-spheres/5' };
	assert.equal(readMeasurement(v5), null);
	Reflect.deleteProperty(earlier.settings, 'fencePolling');
	Reflect.deleteProperty(earlier.settings, 'rateBasis');
	assert.deepEqual(readMeasurement(v5), v5);
	delete earlier.settings.motion;
	assert.equal(readMeasurement(v5), null);
	assert.equal(readMeasurement(earlier), null);
	const v4 = { ...earlier, method: 'webgl-spheres/4' };
	assert.deepEqual(readMeasurement(v4), v4);
	assert.equal(readMeasurement({ ...result, method: v4.method }), null);
	delete earlier.settings.secondaryRays;
	assert.equal(readMeasurement(v4), null);
	assert.equal(readMeasurement(earlier), null);
	const old = { ...earlier, method: 'webgl-spheres/3' };
	assert.deepEqual(readMeasurement(old), old);
	assert.equal(readMeasurement({ ...result, method: old.method }), null);
	assert.equal(result.calculated.rate, 7 / 1.25);
	assert.deepEqual(readMeasurement(result), result);
	assert.equal(readMeasurement({ ...result, method: 'webgl-spheres/2' }), null);
	assert.equal(readMeasurement({ ...result, plan: { ...plan, samples: 2 } }), null);
	for (const patch of [
		{ frames: 7 },
		{ submittedFrames: 9 },
		{ lastMatchedFrame: 7 },
		{ lastMatchedFrame: 9 },
		{ matchedPixels: 6 },
		{ matchedFrames: 1 },
		{ submittedFrames: undefined },
		{ longestGapMs: 1251 }
	]) {
		const measured = { ...evidence, ...patch };
		assert.equal(complete(plan, measured), false);
		assert.equal(readMeasurement({ ...result, measured }), null);
	}
	const pending = measurement(
		plan,
		result.startedAt,
		null,
		{ ...evidence, submittedFrames: 9 },
		'stopped'
	);
	assert.deepEqual(readMeasurement(pending), pending);
	assert.equal(pending.calculated.rate, null);
});

await test('WebGL timing allows a short deadline read but requires real intermediate intervals', () => {
	const plan = {
		mode: 'spheres',
		durationMs: 2000,
		width: 320,
		height: 180,
		spheres: 8,
		steps: 16,
		samples: 1
	} as const;
	const valid = {
		kind: 'graphics',
		frames: 3,
		submittedFrames: 3,
		lastMatchedFrame: 3,
		matchedFrames: 3,
		matchedPixels: 12,
		elapsedMs: 2050,
		longestGapMs: 1200
	} as const;
	const run = measurement(plan, new Date().toISOString(), null, valid, 'verified');
	assert.equal(run.status, 'completed');
	assert.deepEqual(readMeasurement(run), run);
	const impossible = { ...valid, elapsedMs: 1200, longestGapMs: 600 };
	const short = { ...plan, durationMs: 1000 };
	// With a shared deadline the first second can elapse before the other engines are ready.
	assert.equal(complete(short, valid), false);
	const shared = measurement(short, run.startedAt, null, valid, 'verified', false, {
		sharedClock: true
	});
	assert.equal(shared.status, 'completed');
	assert.equal(readMeasurement(shared), null);
	assert.deepEqual(readMeasurement(shared, { sharedClock: true }), shared);
	assert.equal(complete(short, impossible), false);
	assert.equal(complete(short, impossible, true), false);
	assert.equal(
		readMeasurement({
			...run,
			plan: short,
			measured: impossible,
			calculated: { ...run.calculated, rate: 2000 / 1200 }
		}),
		null
	);
	assert.equal(readMeasurement({ ...run, measured: { ...valid, longestGapMs: 2051 } }), null);
	const extra = {
		...valid,
		frames: 4,
		submittedFrames: 4,
		lastMatchedFrame: 4,
		matchedFrames: 4,
		matchedPixels: 16
	};
	assert.equal(complete(plan, extra), false);
	for (const durationMs of [0, 3000]) {
		const partial = measurement({ ...plan, durationMs }, run.startedAt, null, valid, 'stopped');
		assert.equal(readMeasurement(partial), null);
		assert.ok(readMeasurement({ ...partial, measured: { ...valid, elapsedMs: 2200 } }));
	}
});

const hold = {
	mode: 'ram',
	bytes: 128 * MiB,
	workers: 1,
	policy: 'hold',
	durationMs: 1000
} as const;
const buffer = {
	kind: 'buffer',
	elapsedMs: 1100,
	allocatedBytes: 128 * MiB,
	writtenBytes: 256 * MiB,
	uniqueBytes: 128 * MiB,
	comparedBytes: 128 * MiB,
	completedPasses: 1,
	readyWorkers: 1,
	commonMs: 1100,
	setupMs: 4000
} as const;

await test('RAM setup must fit the watchdog even when the hold excludes setup', () => {
	const at = new Date(0).toISOString();
	const limit = { ...buffer, setupMs: timeouts.setupMs };
	const record = measurement(hold, at, null, limit, 'verified');
	assert.equal(readMeasurement(record)?.status, 'completed');
	for (const setupMs of [timeouts.setupMs + 1, 180000]) {
		const measured = { ...buffer, setupMs };
		assert.equal(readMeasurement({ ...record, measured }), null);
		assert.equal(complete(hold, measured), false);
	}
	assert.equal(readMeasurement(measurement(hold, at, null, null, 'timeout'))?.status, 'failed');
});

await test('timed WebGPU needs enough batch replies for the recorded span', () => {
	const at = new Date(0).toISOString();
	const size = quick.gpu.valuesPerBatch;
	const plan = { mode: 'timed', durationMs: timeouts.progressMs } as const;
	const sample = (elapsedMs: number, batches: number) => ({
		kind: 'compute' as const,
		elapsedMs,
		submittedBatches: batches,
		verifiedBatches: batches,
		submittedValues: size * batches,
		verifiedValues: size * batches,
		minBatch: size,
		maxBatch: size,
		queueDepth: 1,
		peakPending: 1
	});
	const record = measurement(plan, at, null, sample(plan.durationMs, 1), 'verified');
	assert.equal(readMeasurement(record)?.status, 'completed');
	for (const [elapsedMs, batches, durationMs] of [
		[60000, 1, 60000],
		[15001, 1, 15000],
		[31000, 2, 30000],
		[30000, 10, 15000]
	]) {
		const measured = sample(elapsedMs, batches);
		const altered = {
			...record,
			plan: { ...plan, durationMs },
			measured,
			calculated: { ...record.calculated, rate: (measured.verifiedValues * 1000) / elapsedMs }
		};
		assert.equal(readMeasurement(altered), null);
		assert.equal(complete(altered.plan, measured), false);
	}
	assert.ok(complete(plan, sample(29999, 2)));
	assert.ok(complete({ ...plan, durationMs: 60000 }, sample(60000, 4)));
});

await test('RAM completion excludes setup, missing workers and partial passes', () => {
	for (const n of [127, 128, 129, 255, 256])
		assert.equal(validPlan({ ...hold, bytes: n * MiB }), n === 128 || n === 256);
	assert.ok(complete(hold, buffer));
	assert.ok(complete(hold, { ...buffer, commonMs: 1010 }));
	assert.ok(!complete(hold, { ...buffer, commonMs: 999 }));
	assert.ok(!complete(hold, { ...buffer, elapsedMs: 999, commonMs: 999 }));
	assert.ok(
		!complete(
			{ ...hold, workers: 2, bytes: 256 * MiB },
			{
				...buffer,
				readyWorkers: 2,
				allocatedBytes: 256 * MiB,
				uniqueBytes: 256 * MiB,
				writtenBytes: 512 * MiB,
				comparedBytes: 256 * MiB,
				commonMs: 999
			}
		)
	);
	assert.ok(!complete(hold, { ...buffer, readyWorkers: 0 }));
	assert.ok(!complete({ ...hold, policy: 'continuous', durationMs: 0 }, buffer));
	assert.ok(
		!complete(hold, {
			...buffer,
			comparedBytes: 124 * MiB,
			uniqueBytes: 124 * MiB,
			writtenBytes: 252 * MiB,
			completedPasses: 0
		})
	);
});

await test('only consistent terminal records survive serialization', () => {
	const runs: [Plan, Evidence][] = [
		[hold, buffer],
		[
			{ mode: 'vram' },
			{
				kind: 'buffer',
				elapsedMs: 200,
				allocatedBytes: 32 * MiB,
				uniqueBytes: 32 * MiB,
				comparedBytes: 64 * MiB,
				writtenBytes: 64 * MiB,
				completedPasses: 2,
				readyWorkers: 0,
				setupMs: 0
			}
		],
		[
			{ mode: 'spheres', durationMs: 1000, width: 320, height: 180, spheres: 3, steps: 16 },
			{
				kind: 'graphics',
				elapsedMs: 1010,
				frames: 60,
				matchedFrames: 2,
				matchedPixels: 6,
				longestGapMs: 1010
			}
		],
		[
			{ mode: 'fixed', durationMs: 0 },
			{
				kind: 'compute',
				elapsedMs: 31.5,
				submittedBatches: 256,
				verifiedBatches: 256,
				submittedValues: 67108864,
				verifiedValues: 67108864,
				queueDepth: 4,
				peakPending: 4,
				minBatch: 262144,
				maxBatch: 262144
			}
		]
	];
	for (const [plan, e] of runs) {
		assert.ok(complete(plan, e));
		for (const reason of ['verified', 'hidden', 'stopped', 'mismatch'] as const) {
			const result = measurement(plan, new Date().toISOString(), null, e, reason);
			assert.deepEqual(readMeasurement(JSON.parse(JSON.stringify(result))), result);
			if (reason === 'verified') {
				const seconds = e.elapsedMs / 1000;
				const count =
					e.kind === 'graphics'
						? e.frames - 1
						: e.kind === 'compute'
							? e.verifiedValues
							: e.comparedBytes;
				const expected = count / seconds;
				assert.ok(
					result.calculated.rate !== null &&
						Math.abs(result.calculated.rate - expected) <= Number.EPSILON * expected
				);
			} else assert.equal(result.calculated.rate, null);
			assert.equal(readMeasurement({ ...result, backgrounded: 'true' }), null);
			assert.equal(readMeasurement({ ...result, backgrounded: undefined }), null);
			const oldRun = measurement(plan, result.startedAt, null, e, reason, null);
			assert.equal(oldRun.schemaVersion, 1);
			assert.deepEqual(readMeasurement(oldRun), oldRun);
			assert.equal(readMeasurement({ ...oldRun, backgrounded: true }), null);
			if (plan.mode === 'fixed') {
				assert.ok(e.kind === 'compute');
				for (const [method, rounds] of [
					['gpu-fixed/1', 256],
					['gpu-fixed/2', 4096]
				] as const) {
					const old: Record<string, unknown> = {
						...result,
						method,
						settings: { ...result.settings, rounds, initialValues: 65536, targetBatches: 64 },
						measured: {
							...e,
							submittedBatches: 64,
							verifiedBatches: 64,
							submittedValues: 4194304,
							verifiedValues: 4194304,
							minBatch: 65536,
							maxBatch: 65536
						},
						calculated: {
							...result.calculated,
							rate: reason === 'verified' ? 4194304000 / e.elapsedMs : null
						}
					};
					assert.deepEqual(readMeasurement(old), old);
					assert.equal(readMeasurement({ ...result, method }), null);
					assert.equal(readMeasurement({ ...old, method: result.method }), null);
					assert.equal(
						readMeasurement({ ...result, measured: old.measured, calculated: old.calculated }),
						null
					);
				}
			} else assert.equal(readMeasurement({ ...result, method: 'gpu-fixed/1' }), null);
			for (const patch of [
				{ method: 'invalid' },
				{ status: 'fake' },
				{ calculated: { ...result.calculated, rate: 1 } },
				{ measured: { ...e, elapsedMs: -1 } },
				{ plan: { ...plan, extra: true } }
			]) {
				assert.equal(readMeasurement({ ...result, ...patch }), null);
			}
		}
		if (e.kind === 'graphics')
			assert.ok(!complete(plan, { ...e, elapsedMs: 5001, longestGapMs: 5001 }));
		if (e.kind === 'compute')
			assert.ok(!complete(plan, { ...e, verifiedBatches: 255, verifiedValues: 255 * 262144 }));
	}
});

await test('Sustained evidence accounts for growth windows, pending work and a later shrink', () => {
	const plan = { mode: 'sustained', durationMs: 1000 } as const;
	const base = 16384;
	const start = new Date().toISOString();
	function batches(sizes: number[], pending = 0) {
		const sum = (items: number[]) => items.reduce((a, b) => a + b, 0) * base;
		return {
			kind: 'compute' as const,
			elapsedMs: 1001,
			submittedBatches: sizes.length,
			verifiedBatches: sizes.length - pending,
			submittedValues: sum(sizes),
			verifiedValues: sum(sizes.slice(0, sizes.length - pending)),
			queueDepth: 4,
			peakPending: 4,
			minBatch: base,
			maxBatch: Math.max(...sizes) * base
		};
	}
	const first = Array<number>(11).fill(1);
	const original = measurement(plan, start, null, batches(first.slice(0, 5)), 'verified');
	assert.deepEqual(readMeasurement(original), original);
	assert.equal(
		complete(plan, {
			...batches(first.slice(0, 5)),
			elapsedMs: 5 * timeouts.progressMs + 1
		}),
		false
	);
	assert.equal(original.method, 'gpu-sustained/2');
	const previous = {
		...original,
		method: 'gpu-sustained/1',
		settings: { ...original.settings, rounds: 256 }
	};
	assert.deepEqual(readMeasurement(previous), previous);
	assert.equal(readMeasurement({ ...previous, method: original.method }), null);
	assert.equal(readMeasurement({ ...original, method: previous.method }), null);
	const impossible = batches([1, 1, 1, 1, 2]);
	assert.equal(measurement(plan, start, null, impossible, 'verified').status, 'failed');
	assert.equal(
		readMeasurement({
			...original,
			measured: impossible,
			calculated: {
				...original.calculated,
				rate: (impossible.verifiedValues * 1000) / impossible.elapsedMs
			}
		}),
		null
	);
	const prior = [...first];
	for (let peak = 2; peak <= 128; peak *= 2) {
		assert.ok(!complete(plan, batches([...prior.slice(1), peak])));
		assert.ok(complete(plan, batches([...prior, peak])));
		// Three original slots can still be pending while one slot advances.
		const interim = batches([...prior.slice(3), peak, 1, 1, 1], 3);
		assert.ok(!complete(plan, interim));
		const stopped = measurement(plan, start, null, interim, 'stopped');
		assert.deepEqual(readMeasurement(stopped), stopped);
		prior.push(...Array<number>(8).fill(peak));
	}
	const shrunk = batches([...prior, ...Array<number>(11).fill(128), 64, 64, 64]);
	for (const schema of [null, false]) {
		const completed = measurement(plan, start, null, shrunk, 'verified', schema);
		assert.equal(completed.status, 'completed');
		assert.deepEqual(readMeasurement(completed), completed);
	}
	const pending = batches([...prior, 128, 64], 1);
	assert.equal(
		readMeasurement(
			measurement(
				plan,
				start,
				null,
				{ ...pending, submittedValues: pending.verifiedValues + 3 * base },
				'stopped'
			)
		),
		null
	);
});

await test('Best effort verifies the entire retained allocation without counting the missing chunks', () => {
	const plan = { ...hold, bytes: 256 * MiB, workers: 2, bestEffort: true } as const;
	const limited = { ...plan, bytes: 1024 * MiB, limitBytes: 128 * MiB };
	assert.equal(
		readMeasurement(measurement(limited, new Date(0).toISOString(), null, buffer, 'verified'))
			?.status,
		'partial'
	);
	for (const limitBytes of [0, 127 * MiB, limited.bytes, limited.bytes + 128 * MiB])
		assert.equal(validPlan({ ...limited, limitBytes }), false);
	assert.equal(validPlan({ ...hold, bytes: limited.bytes, limitBytes: 128 * MiB }), false);
	const larger = {
		...buffer,
		allocatedBytes: 256 * MiB,
		uniqueBytes: 256 * MiB,
		comparedBytes: 256 * MiB,
		writtenBytes: 512 * MiB,
		readyWorkers: 2,
		completedPasses: 1
	};
	assert.ok(complete(plan, larger));
	assert.equal(complete(limited, larger), false);
	const at = new Date(0).toISOString();
	const extended = measurement({ ...plan, resizable: true }, at, null, buffer, 'verified');
	assert.equal(readMeasurement(extended)?.status, 'partial');
	assert.equal(readMeasurement({ ...extended, plan }), null);
	assert.equal(
		readMeasurement({ ...extended, settings: { ...extended.settings, maxByteLength: 0 } }),
		null
	);
	assert.equal(readMeasurement({ ...extended, plan: { ...plan, resizable: false } }), null);
	const partial = measurement(plan, at, null, buffer, 'verified');
	assert.equal(readMeasurement(partial)?.status, 'partial');
	assert.equal(partial.calculated.rate, (buffer.comparedBytes * 1000) / buffer.elapsedMs);
	assert.equal(readMeasurement({ ...partial, status: 'completed' }), null);
	assert.equal(readMeasurement({ ...partial, plan: { ...plan, bestEffort: false } }), null);
	assert.equal(
		readMeasurement({ ...partial, plan: { ...plan, bytes: 128 * MiB, workers: 1 } }),
		null
	);
	assert.equal(complete({ ...hold, bytes: plan.bytes }, buffer), false);
	assert.equal(complete(plan, { ...buffer, commonMs: 999 }), false);
	assert.equal(complete(plan, { ...buffer, readyWorkers: 0 }), false);
	assert.equal(complete(plan, { ...buffer, readyWorkers: 2 }), false);
	assert.equal(complete(plan, null), false);
	assert.equal(
		validPlan({ ...hold, bestEffort: true, policy: 'budget', durationMs: quick.ram.durationMs }),
		false
	);
	for (const reason of ['stopped', 'timeout', 'mismatch'] as const) {
		const result = measurement(plan, at, null, buffer, reason);
		assert.equal(readMeasurement(result)?.status, reason === 'stopped' ? 'stopped' : 'failed');
		assert.equal(result.calculated.rate, null);
	}
});
