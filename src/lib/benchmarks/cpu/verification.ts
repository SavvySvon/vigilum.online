import { cpu, quick, renderTotals, type RenderGeometry } from '../methods.ts';
import type { Region } from './scene.ts';

export type Mode = keyof typeof cpu;

export const cpuChecks = {
	id: 'tile-counts-and-sampled-rgb/1',
	rgbTolerance: 2,
	referenceTolerance: 1,
	intervalMs: 2000
} as const;
export const referenceScene = { width: 16, height: 16, samplesPerPixel: 4, depth: 5 } as const;
export const referencePixels = [
	[1, 2, 24, 36, 48],
	[7, 8, 60, 124, 122],
	[10, 11, 197, 199, 200]
] as const;

// Expected colours come from the independent quadratic solver in the tests.
export const scenes = { ...cpu, small: quick.cpu };
export type RenderMode = keyof typeof scenes;
function targets(mode: RenderMode) {
	if (mode === 'small')
		return [
			[72, 54, 24, 37, 48],
			[170, 248, 189, 190, 197],
			[366, 194, 39, 141, 136],
			[548, 246, 167, 115, 72],
			[476, 316, 160, 161, 162]
		] as const;
	return [
		[180, 135, 24, 37, 49],
		[425, 620, 189, 190, 196],
		[915, 485, 39, 140, 135],
		mode === 'continuous' ? [1370, 615, 167, 114, 71] : [1370, 615, 168, 115, 71],
		mode === 'standard'
			? [1190, 790, 157, 158, 159]
			: mode === 'extreme'
				? [1190, 790, 159, 159, 160]
				: [1190, 790, 150, 151, 152]
	] as const;
}

const samples = {
	standard: targets('standard'),
	extreme: targets('extreme'),
	continuous: targets('continuous'),
	small: targets('small')
} as const;
export function probes(mode: RenderMode) {
	return samples[mode];
}

export function validRenderProgress(
	mode: RenderMode,
	method: RenderGeometry,
	passes: number,
	{
		tiles,
		primarySamples,
		matchedProbes
	}: { tiles: number; primarySamples: number; matchedProbes: number }
) {
	const total = renderTotals(method);
	const remaining = tiles % total.tiles;
	const perPass = probes(mode).length;
	const partial = matchedProbes - passes * perPass;
	// Each probe occupies a different tile. Only unfinished tiles can still hide a probe.
	return (
		passes === Math.floor(tiles / total.tiles) &&
		validTileSamples(method, remaining, primarySamples - passes * total.primarySamples) &&
		partial >= Math.max(0, perPass - (total.tiles - remaining)) &&
		partial <= Math.min(perPass, remaining)
	);
}

// Saved records only contain counts. With whole columns, the sample deficit
// determines how many short tiles from the last row could have finished.
export function validTileSamples(method: RenderGeometry, tiles: number, count: number) {
	const { width, height, tileSize, samplesPerPixel } = method;
	if (
		width % tileSize !== 0 ||
		!Number.isSafeInteger(tiles) ||
		tiles < 0 ||
		!Number.isSafeInteger(count) ||
		count < 0
	)
		return false;
	const columns = width / tileSize;
	const fullTiles = columns * Math.floor(height / tileSize);
	const fullCount = tiles * tileSize ** 2 * samplesPerPixel;
	const last = height % tileSize;
	if (!last) return tiles <= fullTiles && count === fullCount;
	const short = (fullCount - count) / ((tileSize - last) * tileSize * samplesPerPixel);
	return (
		Number.isInteger(short) &&
		short >= 0 &&
		short <= Math.min(tiles, columns) &&
		tiles - short <= fullTiles
	);
}

export function tileBounds(tile: number, mode: RenderMode = 'standard'): Region {
	const { width, height, tileSize } = scenes[mode];
	const columns = Math.ceil(width / tileSize);
	const x = (tile % columns) * tileSize;
	const y = Math.floor(tile / columns) * tileSize;
	return { x, y, width: Math.min(tileSize, width - x), height: Math.min(tileSize, height - y) };
}

export function checkPixels(
	pixels: Uint8ClampedArray,
	area: Region,
	targets: readonly (readonly number[])[],
	tolerance: number
) {
	if (pixels.length !== area.width * area.height * 4) throw new Error('Incomplete CPU tile');
	let matched = 0;
	for (const [x, y, r, g, b] of targets) {
		const row = y - area.y,
			col = x - area.x;
		if (col < 0 || col >= area.width || row < 0 || row >= area.height) continue;
		const offset = 4 * (row * area.width + col);
		if (
			Math.abs(pixels[offset] - r) > tolerance ||
			Math.abs(pixels[offset + 1] - g) > tolerance ||
			Math.abs(pixels[offset + 2] - b) > tolerance ||
			pixels[offset + 3] !== 255
		)
			throw new Error('Reference pixel mismatch');
		matched++;
	}
	return matched;
}

// FNV-1a covers the transferred bytes. It is a repeatability aid, not authentication.
export function checksum(pixels: Uint8ClampedArray) {
	let hash = 0x811c9dc5;
	for (let i = 0; i < pixels.length; i += 4) {
		if (pixels[i + 3] !== 255) throw new Error('Missing CPU pixel');
		for (let j = 0; j < 4; j++) hash = Math.imul(hash ^ pixels[i + j], 0x01000193);
	}
	return hash >>> 0;
}
