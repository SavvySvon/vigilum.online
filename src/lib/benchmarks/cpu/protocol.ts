import type { RenderMode } from './verification.ts';

export type Setup = {
	type: 'prepare';
	run: number;
	worker: number;
	mode: RenderMode;
	preview: boolean;
};
export type Task = { run: number; worker: number; pass: number; tile: number };
export type Request = Setup | { type: 'render'; tasks: Task[] };
export type Reply =
	| { type: 'ready'; run: number; worker: number }
	| (Task & { type: 'started' })
	| (Task & {
			type: 'rendered';
			samples: number;
			matched: number;
			hash: number;
			pixels?: Uint8ClampedArray<ArrayBuffer>;
	  });
