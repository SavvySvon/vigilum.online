import { fixedCompute } from '../methods.ts';
import { requireMatch } from '../workloads.ts';

// Rotate the input domain and salt the output for every submission. The CPU
// computes the entire permutation once before timed submissions.
export const computeShader = (rounds: number) => `
@group(0) @binding(0) var<storage,read_write> output: array<u32>;
@group(0) @binding(1) var<uniform> params: vec2u;
@compute @workgroup_size(${fixedCompute.workgroupSize})
fn main(@builtin(global_invocation_id) id: vec3u){
	let tag=params.x;
	var v=(id.x + tag) & params.y;
	for(var i=0u; i<${rounds}u; i++){
		v = (v ^ (v >> 16u)) * 0x7feb352du + i;
		v = (v ^ (v >> 15u)) * 0x846ca68bu;
	}
	output[id.x]=v ^ (tag*0x9e3779b9u);
}`;

// Keep intermediates in 32-bit integer arithmetic. Unsigned shifts and the
// final Uint32Array store preserve the same bits as WGSL u32 operations.
function mix(value: number, round: number) {
	value = (Math.imul(value ^ (value >>> 16), 0x7feb352d) + round) | 0;
	return Math.imul(value ^ (value >>> 15), 0x846ca68b);
}

// Interleave four independent inputs so each multiply needn't wait for
// the preceding input's result. All compute capacities are multiples of four.
export function fillReference(reference: Uint32Array, first: number, rounds: number) {
	for (let offset = 0; offset < reference.length; offset += 4) {
		const i = first + offset;
		let a = i,
			b = i + 1,
			c = i + 2,
			d = i + 3;
		for (let round = 0; round < rounds; round++) {
			a = mix(a, round);
			b = mix(b, round);
			c = mix(c, round);
			d = mix(d, round);
		}
		reference[offset] = a;
		reference[offset + 1] = b;
		reference[offset + 2] = c;
		reference[offset + 3] = d;
	}
}

export function verifyBatch(data: Uint32Array, reference: Uint32Array, tag: number, size: number) {
	requireMatch(
		data.length === size && size > 0 && size <= reference.length && (size & (size - 1)) === 0
	);
	const salt = Math.imul(tag, 0x9e3779b9);
	for (let i = 0; i < size; i++) {
		if (data[i] !== (reference[(i + tag) & (size - 1)] ^ salt) >>> 0) requireMatch(false);
	}
}

export const memoryShader = `
@group(0) @binding(0) var<storage,read_write> output: array<u32>;
@group(0) @binding(1) var<uniform> params: vec2u;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
	output[id.x]=(((id.x + params.y) * 0x9e3779b9u) ^ 0x85ebca6bu) ^ params.x;
}`;

export function verifyMemory(data: Uint32Array, firstWord: number, pass: number) {
	requireMatch(data.length > 0 && (pass === 0 || pass === 1));
	for (let i = 0; i < data.length; i++) {
		const pattern = Math.imul(firstWord + i, 0x9e3779b9) ^ 0x85ebca6b;
		if (data[i] !== (pass === 0 ? pattern : ~pattern) >>> 0) requireMatch(false);
	}
}
