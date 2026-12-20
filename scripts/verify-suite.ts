import { readFile } from 'node:fs/promises';
import { isRecord } from '../src/lib/benchmarks/evidence.ts';
import { readSuite } from '../src/lib/benchmarks/suite-result.ts';
import { combined, quick } from '../src/lib/benchmarks/methods.ts';
import { supported } from '../src/lib/benchmarks/measurement.ts';
try {
	if (process.argv.length !== 3) throw Error();
	const raw: unknown = JSON.parse(await readFile(process.argv[2], 'utf8'));
	if (!isRecord(raw) || !isRecord(raw.records)) throw Error();
	const records = raw.records;
	if (
		(raw.schemaVersion !== 1 && raw.schemaVersion !== 2) ||
		![combined.id, combined.unbatchedId, combined.graphicsId, combined.previousId, quick.id].some(
			(id) => id === raw.method
		) ||
		['GPU', 'RAM', 'VRAM'].some((k) => isRecord(records[k]) && !supported(records[k]))
	) {
		console.error('Unsupported suite or workload version.');
		process.exitCode = 2;
	} else {
		const result = readSuite(raw);
		if (!result) throw Error();
		console.log('Consistent suite record ·', result.method, '·', result.status);
	}
} catch {
	console.error('Expected a readable, consistent suite JSON file.');
	process.exitCode = 1;
}
