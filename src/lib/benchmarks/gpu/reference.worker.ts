import { fillReference } from './kernel.ts';

self.onmessage = ({ data }: MessageEvent<{ first: number; length: number; rounds: number }>) => {
	const words = new Uint32Array(data.length);
	fillReference(words, data.first, data.rounds);
	self.postMessage(words, { transfer: [words.buffer] });
};
