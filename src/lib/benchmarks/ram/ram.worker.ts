import { ramChunkBytes } from '../methods.ts';
import { word, blockBytes, compareBlock, type Reply, type Request } from './pattern.ts';

let first = 0,
	stride = 1;
let workMs = 0;
const buffers: Uint32Array[] = [];
function send(reply: Reply) {
	self.postMessage(reply);
}
let expiry: number | undefined;
let expired = false;
function release(type: 'timeout' | 'protection') {
	expired = true;
	clearTimeout(expiry);
	buffers.length = 0;
	send({ type });
}
const now = () => performance.timeOrigin + performance.now();
self.onmessage = ({ data }: MessageEvent<Request>) => {
	if (expired) return;
	clearTimeout(expiry);
	if (data.type === 'prepare') {
		const stopIfLate = () => {
			const time = now();
			if (time >= data.deadline) release('timeout');
			else if (time >= data.chunkDeadline) release('protection');
			return expired;
		};
		if (stopIfLate()) return;
		first = data.first;
		stride = data.stride ?? 1;

		// Keep each view fixed for the whole run. Never retry a refusal
		// with the other allocator or count bytes before initialization.
		let storage: ArrayBuffer;
		try {
			storage = data.resizable
				? new ArrayBuffer(ramChunkBytes, { maxByteLength: ramChunkBytes })
				: new ArrayBuffer(ramChunkBytes);
		} catch (error) {
			if (stopIfLate()) return;
			if (error instanceof RangeError) return send({ type: 'allocation' });
			throw error;
		}
		if (
			storage.byteLength !== ramChunkBytes ||
			(data.resizable && (!storage.resizable || storage.maxByteLength !== ramChunkBytes))
		)
			throw new Error('Unexpected RAM buffer layout');
		const buffer = new Uint32Array(storage, 0, ramChunkBytes / 4);
		const chunk = first + buffers.length * stride;

		for (let offset = 0; offset < buffer.length; offset += blockBytes / 4) {
			if (stopIfLate()) return;
			for (let j = offset; j < offset + blockBytes / 4; j++) buffer[j] = word(chunk, j, 0);
		}
		if (stopIfLate()) return;
		buffers.push(buffer);
		// Discard retained chunks even if the page stops scheduling work during setup.
		expiry = self.setTimeout(() => release('timeout'), Math.max(0, data.deadline - now()));
		send({ type: 'ready', chunks: buffers.length });
		return;
	}
	// Exclude time spent waiting for the next pass, especially in a hidden tab.
	const passStart = performance.now();
	let bytes = 0;
	for (const [index, buffer] of buffers.entries()) {
		const chunk = first + index * stride;
		for (let offset = 0; offset < buffer.length; offset += blockBytes / 4) {
			if (!compareBlock(buffer, chunk, data.pass, offset, blockBytes / 4))
				return send({ type: 'mismatch' });
			bytes += blockBytes;
			send({
				type: 'progress',
				chunk,
				pass: data.pass,
				bytes,
				elapsedMs: workMs + (performance.now() - passStart)
			});
		}
	}
	workMs += performance.now() - passStart;
};
