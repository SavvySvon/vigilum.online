import type { Request, Reply, Setup } from './protocol.ts';
import { render } from './scene.ts';
import {
	scenes,
	cpuChecks,
	checkPixels,
	checksum,
	probes,
	referencePixels,
	referenceScene,
	tileBounds
} from './verification.ts';

let setup: Setup | undefined;
let nextCheck = 0;

function send(reply: Reply, transfer: Transferable[] = []) {
	self.postMessage(reply, { transfer });
}

function verifyKernel() {
	for (const target of referencePixels) {
		const region = { x: target[0], y: target[1], width: 1, height: 1 };
		const result = render(referenceScene, region);
		checkPixels(result.pixels, region, [target], cpuChecks.referenceTolerance);
	}
	nextCheck = performance.now() + cpuChecks.intervalMs;
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
	if (data.type === 'prepare') {
		setup = data;
		verifyKernel();
		send({ type: 'ready', run: data.run, worker: data.worker });
		return;
	}
	for (const task of data.tasks) {
		if (!setup || setup.run !== task.run || setup.worker !== task.worker)
			throw new Error('Unexpected assignment');
		const { mode, preview } = setup;
		const region = tileBounds(task.tile, mode);
		if (preview) send({ ...task, type: 'started' });
		const { pixels, primarySamples } = render(scenes[mode], region);
		if (primarySamples !== region.width * region.height * scenes[mode].samplesPerPixel)
			throw new Error('Incomplete CPU work');
		const matched = checkPixels(pixels, region, probes(mode), cpuChecks.rgbTolerance);
		const hash = checksum(pixels);
		if (performance.now() >= nextCheck) verifyKernel();
		send(
			{
				...task,
				type: 'rendered',
				samples: primarySamples,
				matched,
				hash,
				pixels: preview ? pixels : undefined
			},
			preview ? [pixels.buffer] : []
		);
	}
};
