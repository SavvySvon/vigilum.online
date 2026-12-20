import { isAccessError } from '../availability.ts';
import { timeouts, fixedCompute, videoMemory, quick, computeRounds } from '../methods.ts';
import {
	checkAbort,
	growthWindow,
	gpuBuffer,
	maxBatchValues,
	requireMatch,
	WorkloadError,
	type Batches,
	type Compute,
	type VideoMemory,
	type Coverage,
	type Progress
} from '../workloads.ts';
import { computeShader, memoryShader, verifyBatch, verifyMemory } from './kernel.ts';
import { prepareReference } from './reference.ts';

// WebGPU bit flags, kept local so loading the module also works without WebGPU.
const MAP_READ = 1,
	COPY_SRC = 4,
	COPY_DST = 8,
	UNIFORM = 64,
	STORAGE = 128;

function storageBuffer(device: GPUDevice, bytes: number) {
	return device.createBuffer({ size: bytes, usage: STORAGE | COPY_SRC });
}

function slot(
	device: GPUDevice,
	pipeline: GPUComputePipeline,
	bytes: number,
	readBytes = bytes,
	staging?: GPUBuffer,
	output = storageBuffer(device, bytes)
) {
	const parameters = device.createBuffer({ size: 8, usage: UNIFORM | COPY_DST });
	const read = staging ?? device.createBuffer({ size: readBytes, usage: MAP_READ | COPY_DST });
	const bindings = device.createBindGroup({
		layout: pipeline.getBindGroupLayout(0),
		entries: [
			{ binding: 0, resource: { buffer: output } },
			{ binding: 1, resource: { buffer: parameters } }
		]
	});
	function encode(workgroups: number, tag: number, mask: number) {
		device.queue.writeBuffer(parameters, 0, new Uint32Array([tag, mask]));
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginComputePass();
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, bindings);
		pass.dispatchWorkgroups(workgroups);
		pass.end();
		return encoder;
	}
	async function compare(
		encoder: GPUCommandEncoder,
		offset: number,
		length: number,
		check: (words: Uint32Array, relativeOffset: number) => void,
		chunkBytes = length
	) {
		encoder.copyBufferToBuffer(output, offset, read, 0, length);
		device.queue.submit([encoder.finish()]);
		await read.mapAsync(MAP_READ, 0, length);
		try {
			for (let pos = 0; pos < length; pos += chunkBytes) {
				const buffer = read.getMappedRange(pos, chunkBytes);
				requireMatch(buffer.byteLength === chunkBytes);
				check(new Uint32Array(buffer), pos);
			}
		} finally {
			read.unmap();
		}
	}
	return { encode, compare, read };
}

async function runMemory(
	device: GPUDevice,
	pipeline: GPUComputePipeline,
	signal: AbortSignal,
	report: Progress,
	plan: VideoMemory
) {
	const { chunkBytes, passes } = gpuBuffer;
	const segments = [];
	let staging: GPUBuffer | undefined;
	// Map one transfer at a time. Keep verification and credit at 1 MiB
	// granularity, including when the last word of a transfer fails.
	const { transferBytes } = videoMemory;
	const requested = plan.bytes ?? gpuBuffer.bufferBytes;
	const segmentBytes = plan.bestEffort ? videoMemory.stepBytes : videoMemory.segmentBytes;
	let bufferBytes = 0;
	while (bufferBytes < requested) {
		const base = bufferBytes;
		checkAbort(signal);
		const length = Math.min(segmentBytes, requested - base);
		if (
			length > device.limits.maxStorageBufferBindingSize ||
			length > device.limits.maxBufferSize ||
			length / 1024 > device.limits.maxComputeWorkgroupsPerDimension
		)
			throw new WorkloadError('unavailable');
		device.pushErrorScope('out-of-memory');
		// Only a refused data buffer can reduce the target. Binding, staging
		// and verification errors must still fail the run.
		const output = storageBuffer(device, length);
		const error = await device.popErrorScope();
		checkAbort(signal);
		if (error) {
			output.destroy();
			if (!bufferBytes || !(error instanceof GPUOutOfMemoryError))
				throw new WorkloadError('allocation');
			break;
		}
		const buffer = slot(device, pipeline, length, transferBytes, staging, output);
		staging = buffer.read;
		segments.push({ base, length, buffer });
		bufferBytes += length;
	}
	const state: Coverage = {
		kind: 'buffer',
		elapsedMs: 0,
		allocatedBytes: bufferBytes,
		uniqueBytes: 0,
		comparedBytes: 0,
		writtenBytes: 0,
		completedPasses: 0,
		setupMs: 0,
		readyWorkers: 0
	};
	if (plan.bytes !== undefined) report({ ...state });
	if (bufferBytes < requested && !plan.bestEffort) throw new WorkloadError('allocation');
	const start = performance.now();
	for (let pass = 0; pass < passes; pass++) {
		for (const { base, length, buffer } of segments) {
			checkAbort(signal);
			const write = buffer.encode(length / 1024, pass ? 0xffffffff : 0, base / 4);
			device.queue.submit([write.finish()]);
		}
		for (const { base, length, buffer } of segments) {
			for (let offset = 0; offset < length; offset += transferBytes) {
				checkAbort(signal);
				await buffer.compare(
					device.createCommandEncoder(),
					offset,
					transferBytes,
					(data, pos) => {
						checkAbort(signal);
						verifyMemory(data, (base + offset + pos) / 4, pass);
						state.writtenBytes = bufferBytes * (pass + 1);
						state.comparedBytes += chunkBytes;
						state.uniqueBytes = Math.min(bufferBytes, state.comparedBytes);
						if (state.comparedBytes === state.writtenBytes) state.completedPasses++;
						state.elapsedMs = performance.now() - start;
						report({ ...state });
					},
					chunkBytes
				);
			}
		}
	}
}

async function runCompute(
	device: GPUDevice,
	pipeline: GPUComputePipeline,
	plan: Compute,
	rounds: number,
	signal: AbortSignal,
	report: Progress
) {
	const fixed = plan.mode === 'fixed',
		adaptive = plan.mode === 'sustained';
	const depth = plan.mode === 'timed' ? 1 : fixedCompute.queueDepth;
	const initial = fixed ? fixedCompute.valuesPerBatch : quick.gpu.valuesPerBatch;
	let capacity: number = initial;
	const limits = device.limits;
	const max = Math.min(
		maxBatchValues,
		limits.maxComputeWorkgroupsPerDimension * fixedCompute.workgroupSize,
		limits.maxBufferSize / 4,
		limits.maxStorageBufferBindingSize / 4
	);
	if (initial > max) throw new WorkloadError('unavailable');
	if (adaptive) while (capacity * 2 <= max) capacity *= 2;
	const reference = new Uint32Array(capacity);
	await prepareReference(reference, rounds, signal, fixed || adaptive);
	checkAbort(signal);
	const slots = Array.from({ length: depth }, () => slot(device, pipeline, capacity * 4));
	const state: Batches = {
		kind: 'compute',
		elapsedMs: 0,
		submittedBatches: 0,
		verifiedBatches: 0,
		submittedValues: 0,
		verifiedValues: 0,
		queueDepth: depth,
		peakPending: 0,
		minBatch: initial,
		maxBatch: initial
	};
	let size: number = initial;
	let windowStart = 0,
		windowCount = 0;
	let start = 0;
	const pending = new Set<number>();
	async function pump(buffer: ReturnType<typeof slot>) {
		while (!signal.aborted) {
			if (
				fixed
					? state.submittedBatches === fixedCompute.batches
					: plan.durationMs && state.elapsedMs >= plan.durationMs
			)
				return;
			const tag = state.submittedBatches + 1;
			const count = size;
			const encoder = buffer.encode(count / fixedCompute.workgroupSize, tag, count - 1);
			const sent = performance.now();
			if (tag === 1) start = windowStart = sent;
			state.submittedBatches = tag;
			state.submittedValues += count;
			state.maxBatch = Math.max(state.maxBatch, count);
			pending.add(tag);
			state.peakPending = Math.max(state.peakPending, pending.size);
			await buffer.compare(encoder, 0, count * 4, (words) =>
				verifyBatch(words, reference, tag, count)
			);
			checkAbort(signal);
			requireMatch(pending.delete(tag));
			const now = performance.now();
			// Include gaps between comparisons, even when dispatch or reporting stalls.
			if (
				!fixed &&
				(now - sent > timeouts.progressMs || now - start - state.elapsedMs > timeouts.progressMs)
			)
				throw new WorkloadError('timeout');
			state.verifiedBatches++;
			state.verifiedValues += count;
			state.elapsedMs = now - start;
			// Only resize after two complete queue depths at the current size.
			if (adaptive && count === size && sent >= windowStart && ++windowCount === growthWindow) {
				const interval = (now - windowStart) / windowCount;
				if (interval < 6) size = Math.min(capacity, size * 2);
				if (interval > 22) size = Math.max(initial, size / 2);
				windowStart = now;
				windowCount = 0;
			}
			report({ ...state });
		}
	}
	await Promise.all(slots.map(pump));
	checkAbort(signal);
	requireMatch(
		pending.size === 0 &&
			state.verifiedBatches === state.submittedBatches &&
			state.verifiedValues === state.submittedValues
	);
}

export async function webgpu(
	plan: Compute | VideoMemory,
	controller: AbortController,
	report: Progress,
	identify: (name: string) => void
) {
	const { signal } = controller;
	let device: GPUDevice;
	try {
		if (typeof navigator.gpu?.requestAdapter !== 'function') throw new WorkloadError('unavailable');
		const adapter = await navigator.gpu.requestAdapter(
			plan.mode === 'vram' && plan.bytes !== undefined
				? { powerPreference: 'high-performance' }
				: undefined
		);
		if (!adapter) throw new WorkloadError('unavailable');
		checkAbort(signal);
		const info = adapter.info;
		if (info)
			identify(
				[
					info.vendor,
					info.architecture,
					info.description,
					info.isFallbackAdapter ? 'fallback adapter' : ''
				]
					.filter(Boolean)
					.join(' ')
			);
		device = await adapter.requestDevice();
	} catch (error) {
		if (isAccessError(error)) throw new WorkloadError('unavailable');
		throw error;
	}
	let disposed = false;
	const dispose = () => {
		if (!disposed) {
			disposed = true;
			device.destroy();
		}
	};
	signal.addEventListener('abort', dispose, { once: true });
	void device.lost.then(() => {
		if (!disposed) controller.abort('lost');
	});
	device.addEventListener('uncapturederror', () => controller.abort('execution'));
	try {
		checkAbort(signal);
		device.pushErrorScope('out-of-memory');
		device.pushErrorScope('validation');
		const rounds =
			plan.mode === 'vram'
				? 0
				: plan.mode === 'fixed'
					? fixedCompute.rounds
					: computeRounds[plan.mode];
		const module = device.createShaderModule({
			code: plan.mode === 'vram' ? memoryShader : computeShader(rounds)
		});
		const pipeline = await device.createComputePipelineAsync({
			layout: 'auto',
			compute: { module, entryPoint: 'main' }
		});
		checkAbort(signal);
		if (plan.mode === 'vram') await runMemory(device, pipeline, signal, report, plan);
		else await runCompute(device, pipeline, plan, rounds, signal, report);
		if (await device.popErrorScope()) throw new WorkloadError('execution');
		if (await device.popErrorScope()) throw new WorkloadError('allocation');
	} finally {
		signal.removeEventListener('abort', dispose);
		dispose();
	}
}
