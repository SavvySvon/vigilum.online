import { MiB } from '../methods.ts';
export const blockBytes = 4 * MiB;
export type Request =
	| {
			type: 'prepare';
			resizable?: true;
			first: number;
			deadline: number;
			chunkDeadline: number;
			stride?: number;
	  }
	| { type: 'pass'; pass: number };
export type Reply =
	| { type: 'ready'; chunks: number }
	| { type: 'progress'; chunk: number; pass: number; bytes: number; elapsedMs: number }
	| { type: 'allocation' }
	| { type: 'timeout' | 'protection' }
	| { type: 'mismatch' };

function seedFor(chunk: number, pass: number) {
	return Math.imul(chunk + 1, 0x9e3779b9) ^ Math.imul(pass >>> 1, 0xc2b2ae35);
}
function pattern(seed: number, index: number) {
	const mixed = seed ^ Math.imul(index, 0x85ebca6b);
	return Math.imul(mixed ^ (mixed >>> 16), 0x7feb352d);
}
export function word(chunk: number, index: number, pass: number) {
	const value = pattern(seedFor(chunk, pass), index);
	return (pass & 1 ? ~value : value) >>> 0;
}

export function compareBlock(
	buffer: Uint32Array,
	chunk: number,
	pass: number,
	offset: number,
	length: number
) {
	if (length <= 0 || offset < 0 || offset + length > buffer.length) return false;
	// Even passes write the complement of the verified word. Only odd passes
	// need a new seed for the next pattern.
	const seed = seedFor(chunk, pass);
	const next = seedFor(chunk, pass + 1);
	// Compare the same 32 bits as signed integers, matching Math.imul.
	const invertMask = -(pass & 1);
	for (let i = offset; i < offset + length; i++) {
		const value = pattern(seed, i);
		if ((buffer[i] | 0) !== (value ^ invertMask)) return false;
		buffer[i] = invertMask ? pattern(next, i) : ~value;
	}
	return true;
}
