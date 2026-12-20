import { readFile } from 'node:fs/promises';
import { cpuMethods } from '../src/lib/benchmarks/methods.ts';
import { isRecord } from '../src/lib/benchmarks/evidence.ts';
import { readCpuResult } from '../src/lib/benchmarks/cpu/result.ts';

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
	console.error('Usage: pnpm verify:cpu <path-to-json>');
	process.exitCode = 1;
} else {
	try {
		const data: unknown = JSON.parse(await readFile(file, 'utf8'));
		if (!isRecord(data)) throw new Error();
		const id = isRecord(data.settings) ? data.settings.id : null;
		if (
			data.kind !== 'cpu' ||
			(data.schemaVersion !== 1 && data.schemaVersion !== 2 && data.schemaVersion !== 3) ||
			data.indexVersion !== 'render-seconds/1' ||
			!cpuMethods.some((version) =>
				[version.standard, version.extreme, version.continuous].some((method) => method.id === id)
			)
		) {
			console.error('Unsupported record format or CPU method.');
			process.exitCode = 2;
		} else {
			const result = readCpuResult(data);
			if (!result) throw new Error();
			console.log('Consistent CPU record ·', result.status, '·', result.settings.id);
		}
	} catch {
		console.error('Unreadable or inconsistent CPU record.');
		process.exitCode = 1;
	}
}
