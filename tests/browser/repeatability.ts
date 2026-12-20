import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { readFile } from 'node:fs/promises';
import { setTimeout as rest } from 'node:timers/promises';
import { chromium, type CDPSession, type Page } from 'playwright-core';
import { preview } from 'vite';
import { readCpuResult } from '../../src/lib/benchmarks/cpu/result.ts';
import { readMeasurement } from '../../src/lib/benchmarks/measurement.ts';
import { fixedCompute } from '../../src/lib/benchmarks/methods.ts';

const mode = process.argv[2];
assert.ok(
	process.argv.length === 3 && ['standard', 'extreme', 'continuous', 'fixed'].includes(mode),
	'Choose standard, extreme, continuous or fixed'
);
const gpu = mode === 'fixed';
const continuous = mode === 'continuous';
const interval = gpu ? 2000 : 10000;
const port = 43922;
const median = (five: number[]) => [...five].sort((a, b) => a - b)[2];

// Local diagnostics only. The browser and host counters span Start to the
// result UI. They never change the render clock, index, or pass criteria.
async function snapshot(session: CDPSession) {
	const { processInfo } = await session.send('SystemInfo.getProcessInfo');
	const processors = cpus();
	const host = processors.reduce(
		({ busy, idle }, { times }) => ({
			busy: busy + times.user + times.nice + times.sys,
			idle: idle + times.idle
		}),
		{ busy: 0, idle: 0 }
	);
	return {
		time: performance.now(),
		cores: processors.length,
		host,
		processes: new Map(processInfo.map((p) => [p.id, p.cpuTime]))
	};
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
function systemUsage(start: Snapshot, end: Snapshot) {
	const busy = end.host.busy - start.host.busy;
	const total = busy + end.host.idle - start.host.idle;
	if (start.cores !== end.cores || total <= 0 || busy < 0 || busy > total) return null;
	return (busy * 100) / total;
}

// Avoid starting a CPU session during a short burst of unrelated work.
// Only wait before warm-up. Never retry, omit or adjust a measured trial.
async function checkBaseline(session: CDPSession) {
	let start = await snapshot(session);
	for (let attempt = 0; attempt < 12; attempt++) {
		await rest(5000);
		const end = await snapshot(session);
		const usage = systemUsage(start, end);
		if (usage === null) {
			console.warn('System CPU baseline unavailable');
			return;
		}
		console.log('System CPU before warm-up', usage.toFixed(1) + '%');
		if (usage <= 5) return;
		start = end;
	}
	console.warn('Busy baseline after 60 seconds. Running all trials under load.');
}

function browserTime(start: Snapshot, end: Snapshot) {
	const system = systemUsage(start, end);
	const available = ((end.time - start.time) * start.cores) / 1000;
	let seconds = 0;
	for (const [id, time] of end.processes) {
		const initial = start.processes.get(id);
		if (initial === undefined || time < initial || start.processes.size !== end.processes.size) {
			console.log('Browser CPU unavailable, process list changed');
			return null;
		}
		seconds += time - initial;
	}
	if (available > 0 && system !== null) {
		const share = (seconds * 100) / available;
		console.log(
			'Estimated CPU · browser',
			share.toFixed(1) + '% · system',
			system.toFixed(1) + '% · browser CPU seconds',
			seconds.toFixed(2)
		);
		return { seconds, share };
	}
	return null;
}

async function trial(page: Page, session: CDPSession | null) {
	await page.goto(`http://127.0.0.1:${port}/${gpu ? 'gpu' : 'cpu'}`);
	await page.waitForLoadState('networkidle');
	assert.equal(await page.evaluate(() => document.visibilityState), 'visible');
	if (gpu) await page.getByLabel('Workload').selectOption('fixed');
	if (mode === 'extreme') await page.getByRole('radio', { name: /Extreme/ }).check();
	if (continuous) {
		await page.getByRole('radio', { name: /Continuous/ }).check();
		await page.getByRole('checkbox').check();
		// Stop can land partway through a new pass. Capture the first complete
		// canvas before the preview resets, then hash it outside the run.
		await page
			.locator('canvas')
			.first()
			.evaluate((canvas: HTMLCanvasElement) => {
				const context = canvas.getContext('2d')!;
				const clear = context.clearRect.bind(context);
				let started = false;
				context.clearRect = (x, y, width, height) => {
					if (started) {
						const start = performance.now();
						const frame = context.getImageData(0, 0, canvas.width, canvas.height);
						Reflect.set(canvas, 'captureMs', performance.now() - start);
						Reflect.set(canvas, 'completedPass', frame);
						context.clearRect = clear;
					}
					started = true;
					clear(x, y, width, height);
				};
			});
	}
	const before = session ? await snapshot(session) : null;
	await page
		.getByRole('button', {
			name: gpu ? /^(Start GPU test|Run again)$/ : /^(Start render|Run again)$/
		})
		.click();
	const panel = page.getByRole('region', { name: gpu ? 'Test monitor' : 'Render monitor' });
	if (continuous) {
		// Check on each animation frame. Locator retries can add hundreds of
		// milliseconds of the next pass, whose first tiles are cheaper to render.
		await page.waitForFunction(
			() =>
				/\b(?:[3-9]|\d{2,}) full passes/.test(
					document.querySelector('[aria-label="Render monitor"]')?.textContent ?? ''
				),
			undefined,
			{ timeout: 300000, polling: 'raf' }
		);
		await page
			.getByRole('button', { name: 'Stop', exact: true })
			.evaluate((button) => (button as HTMLButtonElement).click());
	}
	const button = panel.getByRole('button', { name: 'Export JSON' });
	await button.waitFor({ timeout: gpu ? 60000 : 300000 });
	const usage = before && session ? browserTime(before, await snapshot(session)) : null;
	const pending = page.waitForEvent('download');
	await button.click();
	const download = await pending;
	const data: unknown = JSON.parse(await readFile(await download.path(), 'utf8'));
	await download.delete();
	if (gpu) {
		const result = readMeasurement(data);
		assert.ok(
			result &&
				result.method === fixedCompute.id &&
				result.backgrounded === false &&
				result.status === 'completed' &&
				result.measured?.kind === 'compute',
			'Expected verified fixed compute'
		);
		const { elapsedMs, submittedBatches, verifiedBatches, submittedValues, verifiedValues } =
			result.measured;
		const expected = fixedCompute.batches * fixedCompute.valuesPerBatch;
		assert.equal(submittedBatches, fixedCompute.batches);
		assert.equal(verifiedBatches, fixedCompute.batches);
		assert.equal(submittedValues, expected);
		assert.equal(verifiedValues, expected);
		const throughput = (expected * 1000) / elapsedMs;
		assert.equal(result.calculated.rate, throughput);
		const display = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
		for (const label of [
			display.format(elapsedMs) + ' ms',
			display.format(throughput) + ' values/s'
		])
			assert.equal(await panel.getByText(label, { exact: true }).count(), 1, label);
		console.log('Verified values', verifiedValues, 'values/s', throughput);
		return { ms: elapsedMs, profile: [result.method, result.reportedAdapter] };
	}
	const result = readCpuResult(data);
	assert.ok(
		result &&
			result.status === (continuous ? 'stopped' : 'completed') &&
			result.observation.mode === mode &&
			result.observation.preview &&
			result.observation.backgrounded === false &&
			result.observation.elapsedMs,
		'Expected verified ' + mode + ' render'
	);
	const { elapsedMs, readyWorkers, lastFrameDigest, primarySamples, frames, tiles, matchedProbes } =
		result.observation;
	const throughput = (primarySamples * 1000) / elapsedMs;
	assert.equal(result.calculated.primarySamplesPerSecond, throughput);
	if (continuous) {
		// Workers can keep computing during readback. Subtracting its duration
		// from elapsed time would credit work outside the measurement window.
		const captureMs: unknown = await panel
			.locator('canvas')
			.first()
			.evaluate((canvas): unknown => Reflect.get(canvas, 'captureMs'));
		assert.ok(typeof captureMs === 'number' && Number.isFinite(captureMs) && captureMs >= 0);
		console.log('Preview capture within elapsed time (ms)', captureMs);
		assert.equal(result.calculated.index, null);
		assert.ok(frames >= 3 && lastFrameDigest);
		assert.equal(Math.floor(tiles / 8160), frames);
		assert.ok(
			primarySamples >= frames * 398_131_200 && primarySamples < (frames + 1) * 398_131_200
		);
		assert.ok(matchedProbes >= 5 * frames);
		console.log(
			'Stopped after',
			frames,
			'passes,',
			tiles,
			'tiles,',
			primarySamples,
			'primary samples in',
			elapsedMs,
			'ms'
		);
	} else {
		assert.equal(result.calculated.index, 1_000_000 / elapsedMs);
		await panel
			.getByText((1_000_000 / elapsedMs).toFixed(3) + ' points', { exact: true })
			.waitFor();
		assert.equal(primarySamples, mode === 'standard' ? 1_592_524_800 : 3_981_312_000);
		assert.equal(tiles, 8160);
		assert.equal(matchedProbes, 5);
	}
	assert.ok(result.observation.tilesByWorker?.every((n) => n > 0));
	const digest = await panel
		.locator('canvas')
		.first()
		.evaluate(async (canvas: HTMLCanvasElement, continuous: boolean) => {
			const { width, height } = canvas;
			const frame: unknown = continuous
				? Reflect.get(canvas, 'completedPass')
				: canvas.getContext('2d')!.getImageData(0, 0, width, height);
			if (!(frame instanceof ImageData)) throw Error('Missing full preview pass');
			const pixels = frame.data;
			for (let i = 3; i < pixels.length; i += 4)
				if (pixels[i] !== 255) throw Error('Preview has missing pixels');
			const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
			return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
		}, continuous);
	return {
		ms: elapsedMs,
		throughput,
		usage,
		profile: [result.settings.id, readyWorkers, lastFrameDigest, digest]
	};
}

let profile: Awaited<ReturnType<typeof trial>>['profile'] | undefined;
async function session(n: number) {
	const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		const diagnostic = gpu ? null : await browser.newBrowserCDPSession();
		const values: number[] = [];
		const unit = continuous ? 'samples/s' : 'ms';
		const processorTimes: number[] = [];
		const shares: number[] = [];
		console.log('Session', n, browser.version(), 'recovery ms', interval);
		if (diagnostic) await checkBaseline(diagnostic);
		for (let i = 0; i <= 5; i++) {
			const result = await trial(page, diagnostic);
			profile ??= result.profile;
			assert.deepEqual(
				result.profile,
				profile,
				'Method, adapter, worker count or render digest changed'
			);
			const value = continuous ? result.throughput : result.ms;
			assert.ok(value && Number.isFinite(value));
			console.log(i || 'Warm-up', value, unit, ...result.profile);
			if (i) values.push(value);
			if (i && result.usage) {
				processorTimes.push(result.usage.seconds);
				shares.push(result.usage.share);
			}
			// Sample existing recovery periods without polling or delaying the render.
			const recovery = diagnostic && i < 5 ? await snapshot(diagnostic) : null;
			await rest(interval);
			if (diagnostic && recovery) {
				const usage = systemUsage(recovery, await snapshot(diagnostic));
				if (usage !== null) console.log('System CPU between renders', usage.toFixed(1) + '%');
			}
		}
		const middle = median(values);
		const relativeMad = (100 * median(values.map((t) => Math.abs(t - middle)))) / middle;
		console.log({
			unit,
			median: middle,
			min: Math.min(...values),
			max: Math.max(...values),
			relativeMadPercent: relativeMad
		});
		if (!gpu) {
			if (processorTimes.length === values.length) {
				console.log('Median browser CPU seconds', median(processorTimes));
				console.log('Median browser CPU share', median(shares).toFixed(1) + '%');
			} else console.log('Browser CPU medians unavailable, incomplete process counters');
		}
		return { middle, relativeMad };
	} finally {
		await browser.close();
	}
}

const server = await preview({
	preview: { host: '127.0.0.1', port, strictPort: true, open: false }
});
try {
	const a = await session(1);
	const b = await session(2);
	const difference = (200 * Math.abs(a.middle - b.middle)) / (a.middle + b.middle);
	console.log('Relative difference between medians (%)', difference);
	assert.ok(
		Math.max(a.relativeMad, b.relativeMad, difference) <= 5,
		'High variability. Withhold comparisons for this configuration.'
	);
} finally {
	await server.close();
}
