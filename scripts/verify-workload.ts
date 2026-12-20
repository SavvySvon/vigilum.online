import { readFile } from 'node:fs/promises';
import { isRecord } from '../src/lib/benchmarks/evidence.ts';
import { readMeasurement, supported } from '../src/lib/benchmarks/measurement.ts';

try {
	if (process.argv.length !== 3) throw new Error();
	const data: unknown = JSON.parse(await readFile(process.argv[2], 'utf8'));
	if (!isRecord(data)) throw new Error();
	if (!supported(data)) {
		console.error('Unsupported workload method or format.');
		process.exitCode = 2;
	} else {
		const result = readMeasurement(data);
		if (!result) throw new Error();
		console.log('Consistent workload record ·', result.status, '·', result.method);
	}
} catch {
	console.error('Expected a readable, consistent workload JSON file.');
	process.exitCode = 1;
}
