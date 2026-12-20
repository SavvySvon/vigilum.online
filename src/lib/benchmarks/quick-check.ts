import { quick } from './methods.ts';
import {
	isRecord,
	hasFields,
	validCompute,
	validQuickBuffer,
	validQuickFrames,
	validRender,
	type RamEvidence,
	type BufferEvidence,
	type ComputeEvidence,
	type FrameEvidence,
	type RenderEvidence
} from './evidence.ts';

export const parts = ['CPU', 'GPU', 'VRAM', 'RAM'] as const;
export type Part = (typeof parts)[number];

type Completed =
	| { stage: 'CPU'; evidence: RenderEvidence }
	| { stage: 'GPU'; backend: 'webgpu'; evidence: ComputeEvidence }
	| { stage: 'GPU'; backend: 'webgl2'; fallback: 'webgpu-unavailable'; evidence: FrameEvidence }
	| { stage: 'VRAM'; evidence: BufferEvidence }
	| { stage: 'RAM'; evidence: RamEvidence };

export type StageReport = Readonly<
	| (Completed & { status: 'completed' })
	| { stage: Part; status: 'unavailable' }
	| { stage: Part; status: 'stopped' | 'interrupted' | 'failed' }
>;

type Entry = StageReport | Readonly<{ stage: 'VRAM'; status: 'skipped' }>;
type Checks = readonly Entry[];

export type QuickCheckResult = Readonly<{
	kind: 'quick-check';
	schemaVersion: 2;
	method: typeof quick.id;
	status: 'completed' | 'incomplete' | 'failed' | 'stopped' | 'interrupted';
	checks: Checks;
}>;

export type QuickCheckState =
	Readonly<{ status: 'running'; next: Part; checks: Checks }> | QuickCheckResult;

export function beginQuickCheck(): QuickCheckState {
	return Object.freeze({ status: 'running', next: parts[0], checks: Object.freeze([]) });
}

function validReport(report: unknown): report is StageReport {
	if (!isRecord(report) || !parts.some((stage) => stage === report.stage)) return false;
	if (report.status !== 'completed') {
		return (
			hasFields(report, 'stage', 'status') &&
			(report.status === 'failed' ||
				report.status === 'interrupted' ||
				report.status === 'unavailable' ||
				report.status === 'stopped')
		);
	}
	const data = report.evidence;
	const fields = ['stage', 'status', 'evidence'];
	switch (report.stage) {
		case 'CPU':
			return hasFields(report, ...fields) && validRender('small', data);
		case 'GPU':
			if (report.backend === 'webgpu')
				return hasFields(report, ...fields, 'backend') && validCompute(quick.gpu, data);
			return (
				hasFields(report, ...fields, 'backend', 'fallback') &&
				report.backend === 'webgl2' &&
				report.fallback === 'webgpu-unavailable' &&
				validQuickFrames(data)
			);
		case 'VRAM':
			return hasFields(report, ...fields) && validQuickBuffer('VRAM', data);
		case 'RAM':
			return hasFields(report, ...fields) && validQuickBuffer('RAM', data);
		default:
			return false;
	}
}

function finish(checks: Checks, status: QuickCheckResult['status']): QuickCheckResult {
	return Object.freeze({
		kind: 'quick-check',
		schemaVersion: 2,
		method: quick.id,
		status,
		checks: Object.freeze(checks)
	});
}

// Both live reports and saved JSON must follow the same order and terminal rules.
function accept(state: QuickCheckState, report: unknown): QuickCheckState | null {
	if (state.status !== 'running' || !validReport(report) || report.stage !== state.next)
		return null;
	// Stage evidence contains only validated primitive counters.
	const snapshot = { ...report };
	if (snapshot.status === 'completed') snapshot.evidence = Object.freeze({ ...snapshot.evidence });
	const checks: Entry[] = [...state.checks, Object.freeze(snapshot)];
	if (report.status !== 'completed' && report.status !== 'unavailable') {
		return finish(checks, report.status);
	}
	if (report.stage === 'GPU' && (report.status === 'unavailable' || report.backend === 'webgl2')) {
		checks.push(Object.freeze({ stage: 'VRAM', status: 'skipped' }));
	}
	const next = parts[checks.length];
	if (next) return Object.freeze({ status: 'running', next, checks: Object.freeze(checks) });
	return finish(
		checks,
		checks.some((check) => check.status === 'unavailable') ? 'incomplete' : 'completed'
	);
}

export function recordStage(state: QuickCheckState, report: StageReport): QuickCheckState {
	const next = accept(state, report);
	if (!next) throw new Error('Unexpected Quick Check stage or inconsistent evidence');
	return next;
}

export function readQuickCheck(input: unknown): QuickCheckResult | null {
	if (
		!isRecord(input) ||
		input.kind !== 'quick-check' ||
		input.schemaVersion !== 2 ||
		input.method !== quick.id ||
		!hasFields(input, 'kind', 'schemaVersion', 'method', 'status', 'checks') ||
		!Array.isArray(input.checks) ||
		input.checks.length > parts.length
	)
		return null;

	let state = beginQuickCheck();
	for (let i = 0; i < input.checks.length; i++) {
		const entry: unknown = input.checks[i];
		// Skips come only from the backend decision. Require the stored entry to agree.
		if (state.checks[i]?.status === 'skipped') {
			if (
				!isRecord(entry) ||
				entry.stage !== 'VRAM' ||
				entry.status !== 'skipped' ||
				!hasFields(entry, 'stage', 'status')
			)
				return null;
			continue;
		}
		const next = accept(state, entry);
		if (!next) return null;
		state = next;
	}
	return state.status !== 'running' && state.status === input.status ? state : null;
}
