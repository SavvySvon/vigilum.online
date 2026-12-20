import { spheres, type Scene } from '../src/lib/benchmarks/cpu/scene.ts';

// A deliberately small, allocation-heavy oracle. Solve the full quadratic and trace
// reflections recursively, independent of the worker's normalized iterative traversal.
type V = [number, number, number];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: V, b: V) => add(a, scale(b, -1));
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V) => scale(a, 1 / Math.hypot(...a));

function hash(value: number) {
	let x = BigInt(value >>> 0);
	x = BigInt.asUintN(32, (x ^ (x >> 16n)) * 0x7feb352dn);
	x = BigInt.asUintN(32, (x ^ (x >> 15n)) * 0x846ca68bn);
	return Number(x ^ (x >> 16n));
}

function intersect(origin: V, ray: V) {
	const a = dot(ray, ray);
	let t = ray[1] < 0 ? -origin[1] / ray[1] : Infinity;
	let body: (typeof spheres)[number] | undefined;
	for (const sphere of spheres) {
		const diff = sub(origin, [sphere.x, sphere.y, sphere.z]);
		const b = 2 * dot(diff, ray);
		const c = dot(diff, diff) - sphere.radius ** 2;
		const d = b * b - 4 * a * c;
		if (d <= 0) continue;
		const root = (-b - Math.sqrt(d)) / (2 * a);
		if (root > 0.00001 && root < t) {
			t = root;
			body = sphere;
		}
	}
	return { t, body };
}

function trace(origin: V, ray: V, light: V, remaining: number): V {
	if (!remaining) return [0, 0, 0];
	const { t, body } = intersect(origin, ray);
	if (!Number.isFinite(t)) {
		const [x, y] = ray;
		const glow =
			y > 0.28 && y < 0.72 && x > -0.56 && x < -0.16 ? 6 : y > 0.08 && y < 0.65 && x > 0.78 ? 2 : 0;
		return add([glow, glow, glow], scale([0.19, 0.45, 0.8], 0.025 + y * y));
	}
	const p = add(origin, scale(ray, t));
	const n: V = body ? unit(sub(p, [body.x, body.y, body.z])) : [0, 1, 0];
	const start = add(p, scale(n, 0.0001));
	const toLight = sub(light, start);
	const shadow = intersect(start, unit(toLight));
	const direct =
		shadow.t < Math.hypot(...toLight)
			? 0
			: (100 * Math.max(0, dot(n, unit(toLight)))) / dot(toLight, toLight);
	const tile = (Math.floor(p[0]) + Math.floor(p[2])) % 2 ? 0.19 : 0.085;
	const base: V = body ? [body.r, body.g, body.b] : scale([0.57, 0.83, 1], tile);
	const incidence = dot(ray, n);
	const diffuse = (1 - (body?.mirror ?? 0.24)) * (1 - (1 + incidence) ** 5);
	const reflection = trace(start, sub(ray, scale(n, 2 * incidence)), light, remaining - 1);
	return add(scale(base, diffuse * (direct + 0.14)), scale(reflection, 1 - diffuse));
}

export function referencePixel(scene: Scene, x: number, y: number) {
	const seed = hash(x + y * scene.width);
	let sum: V = [0, 0, 0];
	for (let i = 0; i < scene.samplesPerPixel; i++) {
		const j = hash(seed + i),
			k = hash(j ^ 0x56317ac9);
		const ray = unit([
			((x + (j % 65536) / 65536 - scene.width / 2) * 0.78) / scene.height,
			(0.5 - (y + Math.floor(j / 65536) / 65536) / scene.height) * 0.78 - 0.12,
			-1
		]);
		const light: V = [-4 + (k % 65536) / 32768, 6, 2 + Math.floor(k / 65536) / 32768];
		sum = add(sum, trace([0, 1.65, 5.6], ray, light, scene.depth));
	}
	return [
		...scale(sum, 1 / scene.samplesPerPixel).map((v) => Math.round(255 * Math.sqrt(v / (1 + v)))),
		255
	];
}
