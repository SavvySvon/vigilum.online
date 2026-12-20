import assert from 'node:assert/strict';
import test from 'node:test';
import { measurement } from '../src/lib/benchmarks/measurement.ts';
import { compareFps, savedRender } from '../src/lib/benchmarks/saved-render.ts';
import { quick, timeouts } from '../src/lib/benchmarks/methods.ts';
import {
	workerAllocation,
	validAllocation,
	fallback,
	quickScene,
	quickRam
} from '../src/lib/benchmarks/plans.ts';
import { readSuite, suiteResult, type Sample } from '../src/lib/benchmarks/suite-result.ts';
import { comparisonValue, delta } from '../src/lib/benchmarks/summary.ts';

const date = '2026-01-01T00:00:00.000Z';
function cpu(passes: number): Sample {
	return {
		backgrounded: false,
		workers: 2,
		ready: 2,
		elapsedMs: 8200,
		tiles: 1296 * passes,
		primarySamples: 10616832 * passes,
		matchedProbes: 5 * passes,
		passes,
		digest: '000000ff',
		reason: 'verified'
	};
}
const GPU = measurement(
	fallback,
	date,
	null,
	{
		kind: 'graphics',
		frames: 161,
		matchedFrames: 9,
		matchedPixels: 27,
		longestGapMs: 1030,
		elapsedMs: 8050
	},
	'verified'
);
function memory(hold: boolean, passes = 3) {
	const bytes = quick.ram.bufferBytes;
	const elapsedMs = hold ? 8300 : 15010;
	return measurement(
		hold ? { ...quickRam, policy: 'hold', durationMs: 8000 } : quickRam,
		date,
		null,
		{
			kind: 'buffer',
			allocatedBytes: bytes,
			uniqueBytes: bytes,
			comparedBytes: bytes * passes,
			writtenBytes: bytes * (passes + 1),
			completedPasses: passes,
			readyWorkers: 1,
			setupMs: 50,
			elapsedMs,
			commonMs: elapsedMs
		},
		'verified'
	);
}

await test('Combined worker profiles respect reported processors and RAM partitions', () => {
	const bytes = quick.ram.bufferBytes * 3;
	for (const count of [null, 1, 2, 12, 64, 256]) {
		const balanced = workerAllocation('balanced', count);
		const full = workerAllocation('continuous', count);
		assert.equal(balanced.cpuWorkers, Math.max(1, (count ?? 1) - 2));
		assert.equal(full.cpuWorkers, count ?? 1);
		assert.ok(validAllocation(full, bytes) && validAllocation(balanced, bytes));
		assert.ok(!validAllocation({ ...full, ramWorkers: 2 }, bytes));
	}
	assert.ok(validAllocation(workerAllocation('custom', 12, 4, 3), bytes));
	for (const [cpu, ram] of [
		[0, 1],
		[1, 4],
		[13, 3],
		[2, 0],
		[2, 1.5]
	])
		assert.ok(!validAllocation(workerAllocation('custom', 12, cpu, ram), bytes));
});
await test('Combined derives overlap from the earliest verified endpoint', () => {
	const records = { CPU: cpu(3), GPU, RAM: memory(true) };
	const times = { startMs: 500, CPU: 8560, GPU: 8501, RAM: 8520 };
	const run = suiteResult(date, records, times);
	assert.ok(run.kind === 'combined');
	assert.equal(run.status, 'completed');
	assert.equal(run.overlapMs, 8001);
	assert.deepEqual(readSuite(run), run);
	for (const part of ['CPU', 'GPU', 'RAM']) {
		for (const endpoint of [null, 8499, 10000]) {
			const changed = suiteResult(date, records, { ...times, [part]: endpoint });
			assert.equal(readSuite(changed), null);
		}
	}
	assert.equal(readSuite(suiteResult(date, { ...records, CPU: cpu(1) }, times)), null);
	assert.equal(readSuite(suiteResult(date, { ...records, RAM: memory(true, 1) }, times)), null);
	const failed = suiteResult(
		date,
		{ ...records, CPU: { ...records.CPU, reason: 'verification' } },
		times
	);
	assert.equal(readSuite(failed)?.status, 'failed');
	assert.equal(readSuite({ ...failed, status: 'completed' }), null);
});

function combinedRun(startMs: number, shift = 0) {
	const graphics = measurement(
		quickScene,
		date,
		null,
		{
			kind: 'graphics',
			frames: 161,
			submittedFrames: 161,
			lastMatchedFrame: 161,
			matchedFrames: 10,
			matchedPixels: 40,
			checkpoints: Array.from({ length: 10 }, (_, i) => ({
				frame: i === 9 ? 161 : 1 + i * 18,
				elapsedMs: i === 9 ? 9050 : i * 1010
			})),
			longestGapMs: 1010,
			elapsedMs: 9050
		},
		'verified',
		false,
		{ sharedClock: true }
	);
	return suiteResult(
		date,
		{ CPU: cpu(3), GPU: graphics, RAM: memory(true) },
		{
			first: { CPU: startMs + shift, GPU: 100 + shift, RAM: startMs + shift },
			startMs: startMs + shift,
			CPU: startMs + 8100 + shift,
			GPU: 9150 + shift,
			RAM: startMs + 8110 + shift
		},
		workerAllocation('balanced', 4)
	);
}

await test('Combined FPS comparisons require matching RAM methods even at full coverage', () => {
	const run = combinedRun(600);
	assert.ok(run.kind === 'combined');
	const ram = run.records.RAM;
	assert.ok(ram?.plan.mode === 'ram' && ram.measured?.kind === 'buffer');
	const RAM = measurement({ ...ram.plan, bestEffort: true }, date, null, ram.measured, 'verified');
	const exact = readSuite(run);
	const best = readSuite({ ...run, records: { ...run.records, RAM } });
	assert.ok(exact?.status === 'completed' && best?.status === 'completed');
	const a = savedRender(exact);
	const b = savedRender(best);
	assert.ok(a?.average && b?.average);
	assert.equal(a.memory, b.memory);
	for (const [baseline, other] of [
		[a, b],
		[b, a]
	]) {
		assert.match(compareFps(baseline, other), /RAM methods differ/);
		assert.match(compareFps(baseline, { ...other, average: 1 }), /RAM methods differ/);
		assert.match(compareFps(baseline, baseline), /unchanged/);
	}
});

await test('Combined uses the GPU lead-in when checking the final readback deadline', () => {
	const current = combinedRun(600);
	assert.equal(readSuite(current)?.status, 'completed');
	assert.equal(current.method, 'combined/5');
	assert.equal(current.cpuSettings.maxBatchTiles, 8);
	assert.ok(current.appVersion);
	assert.equal(readSuite({ ...current, appVersion: '8.0.0' }), null);
	const archived = JSON.parse(
		JSON.stringify(current, (key, value: unknown) => (key === 'appVersion' ? undefined : value))
	) as Record<string, unknown>;
	archived.method = 'combined/4';
	assert.equal(readSuite(archived), null);
	Reflect.deleteProperty(archived.cpuSettings as object, 'maxBatchTiles');
	assert.deepEqual(readSuite(archived), archived);
	assert.equal(readSuite(combinedRun(100)), null);
});

await test('Combined enforces the shared initialization deadline', () => {
	const atLimit = timeouts.setupMs - 600;
	assert.equal(readSuite(combinedRun(600, atLimit))?.status, 'completed');
	for (const shift of [atLimit + 1, 180000 - 600]) {
		const late = combinedRun(600, shift);
		assert.equal(readSuite({ ...late, status: 'completed' }), null);
		assert.notEqual(late.status, 'completed');
	}
});

await test('Combined verified work must fit between suite origin and its own endpoint', () => {
	const current = combinedRun(600);
	assert.ok(current.kind === 'combined');
	const { records, window, allocation } = current;
	const CPU = records.CPU;
	const ram = records.RAM;
	assert.ok(ram?.measured?.kind === 'buffer');
	const plan = ram.plan;
	const buffer = ram.measured;
	function withRam(commonMs: number, elapsedMs: number, setupMs = buffer.setupMs) {
		return measurement(plan, date, null, { ...buffer, commonMs, elapsedMs, setupMs }, 'verified');
	}
	for (const patch of [
		{ CPU: { ...CPU, elapsedMs: 82000 } },
		{ RAM: withRam(83000, 83000) },
		{ RAM: withRam(8700, 8800) },
		{ RAM: withRam(8100, 8200, 605) }
	]) {
		const run = suiteResult(date, { ...records, ...patch }, window, allocation);
		assert.equal(readSuite({ ...run, status: 'completed' }), null);
		assert.notEqual(run.status, 'completed');
	}
	// The final RAM report can arrive later than the projected worker endpoint.
	const delayed = suiteResult(date, { ...records, RAM: withRam(8300, 9500) }, window, allocation);
	assert.equal(readSuite(delayed)?.status, 'completed');
	// Interrupted CPU time can include an unfinished pass after the last endpoint.
	const stopped = suiteResult(
		date,
		{ ...records, CPU: { ...CPU, reason: 'stop', elapsedMs: 9800 } },
		window,
		allocation
	);
	assert.equal(readSuite(stopped)?.status, 'stopped');
});

await test('Quick Check rebuilds the skip decision and rejects extra or altered evidence', () => {
	const records = { CPU: cpu(1), GPU, RAM: memory(false) };
	const run = suiteResult(date, records, null);
	assert.ok(run.kind === 'quick');
	assert.equal(readSuite(run)?.status, 'completed');
	assert.equal(run.summary.checks[2].status, 'skipped');
	assert.equal(
		readSuite({ ...run, records: { ...records, GPU: { ...GPU, appVersion: '7.0.0' } } }),
		null
	);
	const background = suiteResult(date, { ...records, GPU: { ...GPU, backgrounded: true } }, null);
	assert.equal(readSuite(background)?.backgrounded, true);
	assert.equal(delta('GPU', run, background), 'Background run');
	assert.equal(readSuite({ ...background, backgrounded: false }), null);
	assert.equal(readSuite({ ...run, schemaVersion: 1 }), null);
	assert.equal(readSuite({ ...run, records: { ...records, VRAM: GPU } }), null);
	assert.equal(readSuite({ ...run, cpuSamplesPerSecond: 123 }), null);
	assert.equal(
		readSuite({ ...run, summary: { ...run.summary, checks: run.summary.checks.slice(0, 3) } }),
		null
	);
	for (const change of [
		{ tiles: 1295 },
		{ primarySamples: 0 },
		{ matchedProbes: 4 },
		{ elapsedMs: 0 },
		{ workers: 3 },
		{ ready: 1 },
		{ digest: null }
	]) {
		assert.equal(
			readSuite({ ...run, records: { ...records, CPU: { ...records.CPU, ...change } } }),
			null
		);
	}
	const other = suiteResult(
		date,
		{ ...records, CPU: { ...records.CPU, ready: 1, workers: 1 } },
		null
	);
	assert.equal(delta('CPU', run, other), 'Workers changed');
	const faster = suiteResult(date, { ...records, CPU: { ...records.CPU, elapsedMs: 8100 } }, null);
	assert.equal(delta('CPU', run, faster), '−100 ms render time');
	assert.equal(delta('CPU', faster, run), '+100 ms render time');
	assert.equal(delta('RAM', run, run), 'No change');
	assert.equal(comparisonValue('CPU', run.records), '8,200 ms');
	assert.equal(comparisonValue('VRAM', run.records), 'skipped');
	assert.equal(comparisonValue('GPU', run.records), '19.876 render FPS');
});

await test('earlier suite records retain their original scene and memory methods', () => {
	const CPU = cpu(1);
	delete CPU.backgrounded;
	const records = {
		CPU,
		GPU: measurement(fallback, date, null, GPU.measured, 'verified', null),
		RAM: measurement(quickRam, date, null, memory(false).measured, 'verified', null)
	};
	const old = suiteResult(date, records, null);
	assert.equal(old.schemaVersion, 1);
	assert.equal(old.records.GPU?.method, 'webgl-spheres/1');
	assert.equal(old.records.RAM?.method, 'ram-patterns/2');
	assert.deepEqual(readSuite(JSON.parse(JSON.stringify(old))), old);
	assert.equal(readSuite({ ...old, records: { ...records, GPU } }), null);
});

await test('a partial CPU pass can only miss probes on unfinished tiles', () => {
	for (const combined of [false, true]) {
		const full = cpu(combined ? 3 : 1);
		const sample: Sample = {
			...full,
			tiles: full.tiles - 1,
			primarySamples: full.primarySamples - 8192,
			passes: full.passes - 1,
			digest: combined ? full.digest : null,
			reason: 'stop'
		};
		const read = (missing: number) => {
			const CPU = { ...sample, matchedProbes: full.matchedProbes - missing };
			const run = combined
				? suiteResult(
						date,
						{ CPU, GPU, RAM: memory(true) },
						{ startMs: 500, CPU: 8560, GPU: 8501, RAM: 8520 }
					)
				: suiteResult(date, { CPU }, null);
			return readSuite(run);
		};
		assert.equal(read(0)?.status, 'stopped');
		assert.equal(read(1)?.status, 'stopped');
		for (const missing of [-1, 2, 5]) assert.equal(read(missing), null);
	}
});

await test('Interrupted stages preserve partial evidence without downstream successes', () => {
	const CPU: Sample = {
		...cpu(0),
		reason: 'hidden',
		digest: null,
		tiles: 2,
		primarySamples: 16384
	};
	const partial = suiteResult(date, { CPU }, null);
	assert.equal(readSuite(partial)?.status, 'interrupted');
	assert.equal(readSuite({ ...partial, records: { CPU, GPU } }), null);
	assert.equal(readSuite({ ...partial, status: 'completed' }), null);
});
