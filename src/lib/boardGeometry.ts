export const main = { x: 7, y: 14, sx: 0.86, sy: 0.8 };
export const card = { x: 312, y: 67, sx: 1.25, sy: 0.9 };
export const gpuPackage = { x: 81, y: 56, width: 60, height: 82 };
export const memoryPads = [
	[38, 46],
	[38, 95],
	[84, 15],
	[128, 15],
	[164, 46],
	[164, 95]
] as const;
export const dimm = {
	centers: [241, 273],
	top: 52,
	length: 164,
	key: 124,
	keyLength: 8,
	opening: 6
} as const;

// Use one contact pitch in the assembled view, despite the two PCB drawing scales.
const slotScale = 1.2;
export const pcie = { slotScale, edgeScale: (slotScale * main.sx) / card.sx };
