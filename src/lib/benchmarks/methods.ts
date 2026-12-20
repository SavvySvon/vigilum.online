export const MiB = 1024 ** 2;

const render = { width: 1920, height: 1080, tileSize: 16, depth: 5 } as const;

export const cpuV1 = {
	standard: { ...render, id: 'cpu-standard/1', samplesPerPixel: 192 },
	extreme: { ...render, id: 'cpu-extreme/1', samplesPerPixel: 1920 },
	continuous: { ...render, id: 'cpu-continuous/1', samplesPerPixel: 192 }
} as const;

// Keep the scene and sample counts fixed. Dispatch policy affects measured time.
export const cpuV2 = {
	standard: { ...cpuV1.standard, id: 'cpu-standard/2', maxBatchTiles: 8 },
	extreme: { ...cpuV1.extreme, id: 'cpu-extreme/2', maxBatchTiles: 2 },
	continuous: { ...cpuV1.continuous, id: 'cpu-continuous/2', maxBatchTiles: 8 }
} as const;

export const cpuV3 = {
	standard: { ...cpuV2.standard, id: 'cpu-standard/3', maxBatchTiles: 24, previewIntervalMs: 32 },
	// Extreme tiles have ten times the samples. Keep fewer assigned to limit time waiting on the last worker.
	extreme: { ...cpuV2.extreme, id: 'cpu-extreme/3', maxBatchTiles: 4, previewIntervalMs: 32 },
	continuous: {
		...cpuV2.continuous,
		id: 'cpu-continuous/3',
		maxBatchTiles: 24,
		previewIntervalMs: 32
	}
} as const;

// Standalone CPU runs can continue while hidden. Give the heavier Standard
// scene fewer queued tiles per worker to limit imbalance near the last row.
export const cpuV4 = {
	standard: { ...cpuV3.standard, id: 'cpu-standard/4', samplesPerPixel: 768, maxBatchTiles: 8 },
	extreme: { ...cpuV3.extreme, id: 'cpu-extreme/4' },
	continuous: { ...cpuV3.continuous, id: 'cpu-continuous/4' }
} as const;

// Reserve work for later refills, especially when many workers start together.
// Keep the scene, samples and scoring clock unchanged across the policy change.
const refillShares = 4;
export const cpu = {
	standard: { ...cpuV4.standard, id: 'cpu-standard/5', refillShares },
	extreme: { ...cpuV4.extreme, id: 'cpu-extreme/5', refillShares },
	continuous: { ...cpuV4.continuous, id: 'cpu-continuous/5', refillShares }
} as const;
export const cpuMethods = [cpu, cpuV4, cpuV3, cpuV2, cpuV1] as const;
export type CpuMethods = (typeof cpuMethods)[number];

export const computeRounds = { timed: 256, sustained: 2048 } as const;

export const fixedComputeV1 = {
	id: 'gpu-fixed/1',
	batches: 64,
	valuesPerBatch: 65536,
	rounds: 256,
	workgroupSize: 64,
	queueDepth: 4
} as const;

export const fixedComputeV2 = { ...fixedComputeV1, id: 'gpu-fixed/2', rounds: 4096 } as const;
export const fixedCompute = {
	...fixedComputeV2,
	id: 'gpu-fixed/3',
	batches: 256,
	valuesPerBatch: 262144
} as const;
export type FixedMethod = typeof fixedCompute | typeof fixedComputeV2 | typeof fixedComputeV1;

export const ramChunkBytes = 128 * MiB;
const maxRamWorkers = 32;
export const videoMemory = {
	bestEffortId: 'gpu-buffer-best-effort/1',
	id: 'gpu-buffer/3',
	previousId: 'gpu-buffer/2',
	transferBytes: 4 * MiB,
	stepBytes: 4 * MiB,
	segmentBytes: 32 * MiB,
	maxBytes: 1024 * MiB,
	confirmBytes: 256 * MiB
} as const;
export const maxDurationSeconds = 3600;

// WebGL2 versions 1 and 2 share the same input and sampling contract.
// Keep these bounds for their readers when introducing a new method.
export const oldWebgl = {
	heights: [180, 360, 540, 720, 1080],
	steps: { min: 16, max: 128 },
	spheres: { min: 1, max: 64 },
	probeOffsets: [-1, 0, 1],
	rgbTolerance: 3,
	sampleIntervalMs: 1000,
	maxFrameGapMs: 5000
} as const;

export const webgl = {
	heights: [180, 360, 540, 720, 1080, 1440, 2160],
	steps: { min: 16, max: 512 },
	spheres: { min: 1, max: 8192 },
	samples: [1, 4, 9],
	textureWidth: 128,
	bandBudget: { volume: 96 * 1024 ** 2, spheres: 128 * 1024 ** 2 },
	probeOffsets: [-1, 0, 1],
	rgbTolerance: 3,
	sampleIntervalMs: 1000,
	maxFrameGapMs: 5000
} as const;
export const scenePixels = webgl.probeOffsets.length + 1;

export function sceneWidth(height: number) {
	return (height * 16) / 9;
}

export const combined = {
	id: 'combined/5',
	unbatchedId: 'combined/4',
	graphicsId: 'combined/3',
	previousId: 'combined/2',
	reservedProcessors: 2,
	smallBatchTiles: 8,
	ramWorkers: 1
} as const;

export const timeouts = {
	cpuSetupMs: 30000,
	setupMs: 120000,
	progressMs: 15000,
	ramChunkMs: 4000
} as const;

export function isRamBudget(bytes: number): boolean {
	return Number.isSafeInteger(bytes) && bytes > 0 && bytes % ramChunkBytes === 0;
}

export function ramWorkerLimit(bytes: number) {
	return isRamBudget(bytes) ? Math.min(bytes / ramChunkBytes, maxRamWorkers) : 0;
}

export const quick = {
	id: 'quick-check/2',
	cpu: { ...render, width: 768, height: 432, samplesPerPixel: 32, maxWorkers: 2 },
	gpu: {
		durationMs: 8000,
		valuesPerBatch: 16384,
		webgl2: { width: 320, height: 180, spheres: 8, steps: 16 }
	},
	vram: { bufferBytes: 32 * MiB, chunkBytes: MiB, passes: 2 },
	ram: { bufferBytes: ramChunkBytes, durationMs: 15000, workers: 1 }
} as const;

export type RenderGeometry = {
	width: number;
	height: number;
	tileSize: number;
	samplesPerPixel: number;
};
export function renderTotals(settings: RenderGeometry) {
	const { width, height, tileSize, samplesPerPixel } = settings;
	return {
		tiles: Math.ceil(width / tileSize) * Math.ceil(height / tileSize),
		primarySamples: width * height * samplesPerPixel
	};
}
