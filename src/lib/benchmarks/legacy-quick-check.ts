import { isRecord } from './evidence.ts';

const legacyVramBytes = 32 * 1024 ** 2;

// Historical summaries lack per-stage evidence. Screen contradictions without promoting
// any earlier record to a current verified result or parsing localized display strings.
export function classifyLegacyQuickCheck(
	input: unknown
): 'unsupported' | 'inconsistent' | 'summary' {
	if (
		!isRecord(input) ||
		input.application !== 'Vigilum' ||
		input.kind !== 'quick-check' ||
		input.exportSchemaVersion !== 1 ||
		!isRecord(input.result) ||
		input.result.workloadVersion !== 'vigilum-quick-check-2'
	)
		return 'unsupported';

	const {
		checks,
		gpuBackend,
		vramCheckedBytes: bytes,
		vramCoverageIsLowerBound: partial
	} = input.result;
	if (
		!isRecord(checks) ||
		!isRecord(checks.CPU) ||
		!isRecord(checks.GPU) ||
		!isRecord(checks.VRAM) ||
		!isRecord(checks.RAM) ||
		typeof bytes !== 'number' ||
		!Number.isSafeInteger(bytes) ||
		bytes < 0 ||
		bytes > legacyVramBytes ||
		typeof partial !== 'boolean' ||
		(gpuBackend !== null && gpuBackend !== 'webgpu' && gpuBackend !== 'webgl2')
	)
		return 'inconsistent';

	const stages = [checks.CPU, checks.GPU, checks.VRAM, checks.RAM];
	for (const [index, stage] of stages.entries()) {
		if (
			typeof stage.detail !== 'string' ||
			typeof stage.status !== 'string' ||
			!['completed', 'unavailable', 'interrupted', 'not-run', 'skipped'].includes(stage.status) ||
			(stage.status === 'skipped' && index !== 2) ||
			(index > 0 && stages[index - 1].status === 'not-run' && stage.status !== 'not-run')
		)
			return 'inconsistent';
	}
	const vram = checks.VRAM.status;
	if (checks.GPU.status === 'completed' && gpuBackend === null) return 'inconsistent';
	if (
		(checks.GPU.status === 'unavailable' || checks.GPU.status === 'not-run') &&
		gpuBackend !== null
	)
		return 'inconsistent';
	if (gpuBackend !== 'webgpu' && (bytes !== 0 || (vram !== 'skipped' && vram !== 'not-run')))
		return 'inconsistent';
	if (gpuBackend === 'webgpu' && vram === 'skipped') return 'inconsistent';
	if (vram === 'completed' && (bytes !== legacyVramBytes || partial)) return 'inconsistent';
	if (vram === 'not-run' && bytes !== 0) return 'inconsistent';

	const complete = stages.every(
		(stage) => stage.status === 'completed' || stage.status === 'skipped'
	);
	if (complete) return input.status === 'completed' ? 'summary' : 'inconsistent';
	return input.status === 'failed' || input.status === 'stopped' ? 'summary' : 'inconsistent';
}
