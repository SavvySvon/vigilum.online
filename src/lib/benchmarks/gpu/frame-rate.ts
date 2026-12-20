import { hasFields, isRecord } from '../evidence.ts';
import { webgl } from '../methods.ts';
import type { Frames } from '../workloads.ts';

const intervalLimit = 40;
export type Checkpoint = { frame: number; elapsedMs: number };

// Submission reports can advance the counters without a new timed readback.
export function appendCheckpoint(history: Checkpoint[], sample: Frames) {
	const { lastMatchedFrame: frame, elapsedMs } = sample;
	const last = history.at(-1);
	if (!frame || (last && (frame <= last.frame || elapsedMs <= last.elapsedMs))) return history;

	return [...history.slice(-intervalLimit), { frame, elapsedMs }];
}

export function frameIntervals(history: Checkpoint[]) {
	// Keep the raw readbacks intact. Only combine a short final interval when plotting.
	const last = history.at(-1),
		previous = history.at(-2);
	const points =
		history.length > 2 &&
		last &&
		previous &&
		last.elapsedMs - previous.elapsedMs < webgl.sampleIntervalMs / 2
			? [...history.slice(0, -2), last]
			: history;
	return points.slice(1).map((end, i) => {
		const start = points[i];
		const frames = end.frame - start.frame;
		const duration = end.elapsedMs - start.elapsedMs;
		return {
			start: start.elapsedMs,
			end: end.elapsedMs,
			fps: (1000 * frames) / duration,
			frameMs: duration / frames
		};
	});
}

// Check the retained suffix against the full-run counters and the GPU clock.
export function validCheckpoints(sample: Frames, deadlineMs: number | null) {
	const points = sample.checkpoints;
	if (
		!Array.isArray(points) ||
		points.length < 2 ||
		points.length !== Math.min(sample.matchedFrames, intervalLimit + 1)
	)
		return false;
	const omitted = sample.matchedFrames - points.length;
	const { sampleIntervalMs } = webgl;
	const tolerance = 0.00001; // Subtraction of floating-point timestamps.
	let longest = 0;
	for (let i = 0; i < points.length; i++) {
		const point: unknown = points[i];
		if (
			!isRecord(point) ||
			!hasFields(point, 'frame', 'elapsedMs') ||
			typeof point.frame !== 'number' ||
			!Number.isSafeInteger(point.frame) ||
			typeof point.elapsedMs !== 'number' ||
			!Number.isFinite(point.elapsedMs)
		)
			return false;
		if (!i) {
			if (omitted === 0 && (point.frame !== 1 || point.elapsedMs !== 0)) return false;
			if (
				point.frame < omitted + 1 ||
				point.elapsedMs < omitted * sampleIntervalMs - tolerance ||
				point.elapsedMs > omitted * sample.longestGapMs + tolerance
			)
				return false;
			continue;
		}
		const previous = points[i - 1];
		const gap = point.elapsedMs - previous.elapsedMs;
		const terminal = i === points.length - 1;
		if (
			point.frame <= previous.frame ||
			gap <= 0 ||
			gap > sample.longestGapMs + tolerance ||
			!Number.isFinite(((point.frame - previous.frame) * 1000) / gap)
		)
			return false;
		if (deadlineMs && previous.elapsedMs >= deadlineMs) return false;
		if (
			gap < sampleIntervalMs - tolerance &&
			(!terminal || deadlineMs === 0 || (deadlineMs !== null && point.elapsedMs < deadlineMs))
		)
			return false;
		longest = Math.max(longest, gap);
	}
	if (
		longest < sample.longestGapMs - tolerance &&
		(!omitted ||
			points[0].elapsedMs < sample.longestGapMs + (omitted - 1) * sampleIntervalMs - tolerance)
	)
		return false;
	const last = points[points.length - 1];
	return last.frame === sample.lastMatchedFrame && last.elapsedMs === sample.elapsedMs;
}
