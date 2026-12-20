import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	beginQuickCheck,
	readQuickCheck,
	recordStage,
	type StageReport
} from '../src/lib/benchmarks/quick-check.ts';
import { classifyLegacyQuickCheck } from '../src/lib/benchmarks/legacy-quick-check.ts';

const cpu = {
	stage: 'CPU',
	status: 'completed',
	evidence: {
		elapsedMs: 750,
		workers: 2,
		uniqueTiles: 1296,
		primarySamples: 10616832,
		matchedProbes: 5,
		errors: 0
	}
} as const;
const compute = {
	stage: 'GPU',
	status: 'completed',
	backend: 'webgpu',
	evidence: {
		elapsedMs: 8001,
		submittedBatches: 10,
		verifiedBatches: 10,
		verifiedValues: 163840,
		errors: 0
	}
} as const;
const fallback = {
	stage: 'GPU',
	status: 'completed',
	backend: 'webgl2',
	fallback: 'webgpu-unavailable',
	evidence: { verifiedSpanMs: 8000, matchedFrames: 9, longestGapMs: 1000, errors: 0 }
} as const;
const vram = {
	stage: 'VRAM',
	status: 'completed',
	evidence: {
		allocatedBytes: 33554432,
		uniqueBytes: 33554432,
		comparedBytes: 67108864,
		completedPasses: 2,
		errors: 0
	}
} as const;
const ram = {
	stage: 'RAM',
	status: 'completed',
	evidence: {
		elapsedMs: 15001,
		commonMs: 15000,
		allocatedBytes: 134217728,
		uniqueBytes: 134217728,
		writtenBytes: 402653184,
		comparedBytes: 268435456,
		completedPasses: 2,
		errors: 0
	}
} as const;
const skipped = { stage: 'VRAM', status: 'skipped' };

function run(...reports: StageReport[]) {
	return reports.reduce(recordStage, beginQuickCheck());
}

function stored(...checks: unknown[]) {
	return {
		kind: 'quick-check',
		schemaVersion: 2,
		method: 'quick-check/2',
		status: 'completed',
		checks
	};
}

await test('WebGPU needs four successes. WebGL2 accounts for its automatic skip', () => {
	const full = run(cpu, compute, vram, ram);
	const reduced = run(cpu, fallback, ram);
	assert.deepEqual(full, stored(cpu, compute, vram, ram));
	assert.deepEqual(reduced, stored(cpu, fallback, skipped, ram));
	for (const result of [full, reduced]) {
		assert.deepEqual(readQuickCheck(JSON.parse(JSON.stringify(result))), result);
	}
	assert.throws(() => run(cpu, fallback, vram));
	assert.throws(() => run(cpu, compute, ram));
	assert.throws(() => run(cpu, cpu));
	assert.throws(() => recordStage(full, ram));
});

await test('an unavailable workload remains visible and other independent checks may run', () => {
	const noGraphics = run(cpu, { stage: 'GPU', status: 'unavailable' }, ram);
	assert.equal(noGraphics.status, 'incomplete');
	assert.deepEqual(noGraphics.checks[2], skipped);
	const noWorkers = run({ stage: 'CPU', status: 'unavailable' }, compute, vram, {
		stage: 'RAM',
		status: 'unavailable'
	});
	const noVram = run(cpu, compute, { stage: 'VRAM', status: 'unavailable' }, ram);
	for (const result of [noGraphics, noWorkers, noVram]) {
		assert.equal(result.status, 'incomplete');
		assert.deepEqual(readQuickCheck(result), result);
		assert.equal(readQuickCheck({ ...result, status: 'completed' }), null);
	}
});

await test('stop, interruption and failure are terminal at every stage', () => {
	const reports = [cpu, compute, vram, ram];
	for (const [index, report] of reports.entries()) {
		for (const status of ['stopped', 'interrupted', 'failed'] as const) {
			const result = run(...reports.slice(0, index), { stage: report.stage, status });
			assert.equal(result.status, status);
			assert.deepEqual(readQuickCheck(result), result);
			assert.equal(readQuickCheck({ ...result, status: 'completed' }), null);
			assert.throws(() => recordStage(result, report));
		}
	}
	assert.throws(() => run(cpu, { stage: 'GPU', status: 'failed' }, fallback));
});

await test('reject contradictions, unsupported versions, stale reports and incomplete sessions', () => {
	const valid = stored(cpu, compute, vram, ram);
	for (const bad of [
		null,
		[],
		{},
		{ ...valid, method: 'unknown' },
		{ ...valid, schemaVersion: 3 },
		{ ...valid, vramCheckedBytes: 0 },
		run(cpu),
		stored(cpu, compute, vram),
		stored(cpu, compute, skipped, ram),
		stored(cpu, fallback, vram, ram),
		stored(cpu, fallback, ram),
		stored(cpu, fallback, { ...skipped, evidence: vram.evidence }, ram),
		stored(cpu, { ...fallback, fallback: 'verification-error' }, skipped, ram),
		stored(cpu, compute, vram, ram, ram),
		stored(cpu, compute, ram, vram),
		stored({ stage: 'CPU', status: 'interrupted' }, compute, vram, ram)
	]) {
		assert.equal(readQuickCheck(bad), null);
	}
});

await test('both live and stored evidence reject a single inconsistent counter', () => {
	const cases: [
		typeof cpu | typeof compute | typeof fallback | typeof vram | typeof ram,
		Record<string, number>[]
	][] = [
		[cpu, [{ workers: 3 }, { uniqueTiles: 1295 }, { errors: 1 }]],
		[
			compute,
			[
				{ verifiedValues: 0 },
				{ elapsedMs: 7999 },
				{ elapsedMs: 23000 },
				{ verifiedBatches: 9 },
				{ errors: 1 }
			]
		],
		[
			fallback,
			[
				{ verifiedSpanMs: 7999 },
				{ longestGapMs: 5001 },
				{ matchedFrames: 1 },
				{ matchedFrames: 10 },
				{ matchedFrames: 11 },
				{ matchedFrames: 11, longestGapMs: 800 },
				{ errors: 1 }
			]
		],
		[
			vram,
			[
				{ completedPasses: 1 },
				{ uniqueBytes: 67108864 },
				{ comparedBytes: 33554432 },
				{ errors: 1 }
			]
		],
		[
			ram,
			[
				{ elapsedMs: 14999 },
				{ allocatedBytes: 0 },
				{ writtenBytes: 1 },
				{ commonMs: 14999 },
				{ commonMs: 15002 },
				{ completedPasses: 0 },
				{ uniqueBytes: 134217727 },
				{ comparedBytes: 0 },
				{ errors: 1 }
			]
		]
	];
	for (const [report, patches] of cases) {
		const live = report === fallback ? [cpu, fallback, ram] : [cpu, compute, vram, ram];
		for (const patch of patches) {
			const changed = structuredClone(live);
			Object.assign(changed[live.findIndex((item) => item === report)].evidence, patch);
			assert.throws(() => run(...changed));
			const saved: unknown[] = [...changed];
			if (report === fallback) saved.splice(2, 0, skipped);
			assert.equal(readQuickCheck(stored(...saved)), null);
		}
	}
});

await test('accepted reports are independent of subsequent worker mutations', () => {
	const evidence = { ...cpu.evidence, errors: 0 };
	const state = run({ ...cpu, evidence });
	evidence.errors = 1;
	assert.deepEqual(state.checks[0], cpu);
	const result = run(cpu, fallback, ram);
	assert.ok(Object.isFrozen(result));
	assert.ok(Object.isFrozen(result.checks));
	assert.ok(result.checks.every(Object.isFrozen));
	const first = result.checks[0];
	assert.ok(first.status === 'completed' && Object.isFrozen(first.evidence));
});

await test('historical contradictions are caught without claiming evidence for old summaries', () => {
	const success = { status: 'completed', detail: 'Checked' };
	const snapshot = {
		application: 'Vigilum',
		kind: 'quick-check',
		exportSchemaVersion: 1,
		status: 'completed',
		result: {
			workloadVersion: 'vigilum-quick-check-2',
			gpuBackend: 'webgpu',
			vramCheckedBytes: 33554432,
			vramCoverageIsLowerBound: false,
			checks: {
				CPU: { ...success },
				GPU: { ...success },
				VRAM: { ...success },
				RAM: { ...success }
			}
		}
	};
	assert.equal(classifyLegacyQuickCheck(snapshot), 'summary');
	assert.equal(readQuickCheck(snapshot), null);
	snapshot.result.checks.CPU.status = 'interrupted';
	assert.equal(classifyLegacyQuickCheck(snapshot), 'inconsistent');
	snapshot.result.checks.CPU.status = 'completed';
	snapshot.result.gpuBackend = 'webgl2';
	assert.equal(classifyLegacyQuickCheck(snapshot), 'inconsistent');
	snapshot.result.checks.VRAM.status = 'skipped';
	assert.equal(classifyLegacyQuickCheck(snapshot), 'inconsistent');
	snapshot.result.vramCheckedBytes = 0;
	assert.equal(classifyLegacyQuickCheck(snapshot), 'summary');
	snapshot.status = 'failed';
	snapshot.result.checks.GPU.status = 'not-run';
	assert.equal(classifyLegacyQuickCheck(snapshot), 'inconsistent');
	snapshot.result.workloadVersion = 'unexpected';
	assert.equal(classifyLegacyQuickCheck(snapshot), 'unsupported');
});
