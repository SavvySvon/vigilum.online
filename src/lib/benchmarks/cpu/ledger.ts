import { combined, cpu, renderTotals } from '../methods.ts';
import {
	cpuChecks,
	checkPixels,
	checksum,
	probes,
	tileBounds,
	scenes,
	type RenderMode
} from './verification.ts';
import type { Task, Reply } from './protocol.ts';

// Workers handle tasks in posting order. Only the head of each queue may
// start or finish, and all queues must drain before the next pass.
export class TileLedger {
	readonly run: number;
	readonly mode: RenderMode;
	readonly preview: boolean;
	readonly maxBatchTiles: number;
	readonly tilesByWorker: number[];
	private readonly queues: Task[][];
	readonly active: (number | null)[];
	private readonly hashes: Uint32Array;
	private issued = 0;
	private matched = 0;
	private accepted = 0;
	frames = 0;
	primarySamples = 0;
	lastDigest: string | null = null;

	constructor(run: number, mode: RenderMode, workers: number, preview: boolean, repeated = false) {
		this.run = run;
		this.mode = mode;
		this.hashes = new Uint32Array(renderTotals(scenes[mode]).tiles);
		this.preview = preview;
		this.maxBatchTiles =
			mode === 'small' ? (repeated ? combined.smallBatchTiles : 1) : cpu[mode].maxBatchTiles;
		this.tilesByWorker = Array<number>(workers).fill(0);
		this.queues = Array.from({ length: workers }, () => []);
		this.active = Array.from({ length: workers }, () => null);
	}

	get tiles() {
		return this.frames * this.hashes.length + this.accepted;
	}
	get matches() {
		return this.frames * probes(this.mode).length + this.matched;
	}

	pending(worker: number) {
		return this.queues[worker].length;
	}
	assignBatch(worker: number): Task[] {
		const queue = this.queues[worker];
		const remaining = this.hashes.length - this.issued;
		// Refill only after half a batch has been checked. Reduce batch size at
		// the end of a pass so one slow worker cannot reserve all remaining tiles.
		if (!remaining || queue.length > Math.floor(this.maxBatchTiles / 2)) return [];
		// Leave several rounds of work unassigned so faster workers can
		// pick up more tiles, even when the pool is large or uneven.
		const rounds = this.mode === 'small' ? 1 : cpu[this.mode].refillShares;
		const share = Math.max(1, Math.floor(remaining / (this.queues.length * rounds)));
		const count = Math.min(this.maxBatchTiles, share) - queue.length;
		if (count <= 0) return [];
		const tasks = Array.from({ length: count }, () => ({
			run: this.run,
			worker,
			pass: this.frames,
			tile: this.issued++
		}));
		queue.push(...tasks);
		return tasks;
	}

	accept(worker: number, reply: Exclude<Reply, { type: 'ready' }>) {
		const current = this.queues[worker][0];
		if (
			!current ||
			reply.run !== this.run ||
			reply.worker !== worker ||
			reply.pass !== current.pass ||
			reply.tile !== current.tile
		)
			throw new Error('Unexpected CPU tile');
		if (reply.type === 'started') {
			if (!this.preview || this.active[worker] !== null) throw new Error('Unexpected tile start');
			this.active[worker] = reply.tile;
			return;
		}
		const region = tileBounds(current.tile, this.mode);
		const targets = probes(this.mode);
		const expected = targets.filter(
			([x, y]) =>
				x >= region.x &&
				y >= region.y &&
				x < region.x + region.width &&
				y < region.y + region.height
		).length;
		if (
			reply.type !== 'rendered' ||
			reply.samples !== region.width * region.height * scenes[this.mode].samplesPerPixel ||
			reply.matched !== expected ||
			!Number.isInteger(reply.hash) ||
			reply.hash < 0 ||
			reply.hash > 0xffffffff
		)
			throw new Error('Invalid CPU evidence');
		if (this.preview) {
			if (
				this.active[worker] !== reply.tile ||
				!(reply.pixels instanceof Uint8ClampedArray) ||
				checkPixels(reply.pixels, region, targets, cpuChecks.rgbTolerance) !== expected ||
				checksum(reply.pixels) !== reply.hash
			)
				throw new Error('Invalid preview');
		} else if (reply.pixels !== undefined) throw new Error('Unexpected preview');
		if (this.frames > 0 && this.hashes[reply.tile] !== reply.hash)
			throw new Error('Repeated tile changed');
		this.hashes[reply.tile] = reply.hash;
		this.tilesByWorker[worker]++;
		this.primarySamples += reply.samples;
		this.matched += reply.matched;
		this.queues[worker].shift();
		this.active[worker] = null;
		this.accepted++;
		if (this.accepted === this.hashes.length) {
			if (
				this.matched !== targets.length ||
				this.primarySamples !== (this.frames + 1) * renderTotals(scenes[this.mode]).primarySamples
			)
				throw new Error('Incomplete CPU frame');
			const digest =
				this.hashes.reduce((value, hash) => Math.imul(value ^ hash, 0x01000193), 0x811c9dc5) >>> 0;
			const hex = digest.toString(16).padStart(8, '0');
			this.lastDigest = hex;
			this.frames++;
			this.matched = this.accepted = 0;
			if (this.mode === 'continuous' || this.mode === 'small') this.issued = 0;
		}
	}
}
