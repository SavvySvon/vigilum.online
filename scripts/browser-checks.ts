import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

assert.equal(process.argv.length, 2, 'The bounded browser checks take no arguments');
const required = ['site', 'suites', 'cpu', 'workloads'];
const results = required.map((name) => {
	const result = spawnSync(process.execPath, [`tests/browser/${name}.ts`], {
		encoding: 'utf8',
		timeout: 300000
	});
	process.stdout.write(result.stdout ?? '');
	process.stderr.write(result.stderr ?? '');
	if (result.error) console.error(result.error.message);
	const unsupported = result.status === 2;
	const passed = result.status === 0 && result.stdout.includes(`Verified suite: ${name}\n`);
	return {
		name,
		requested: 1,
		attempted: Number(!!result.pid),
		passed: Number(passed),
		failed: Number(!unsupported && !passed),
		skipped: 0,
		unsupported: Number(unsupported)
	};
});
console.table(results);
if (results.some((r) => !r.passed)) process.exitCode = 1;
