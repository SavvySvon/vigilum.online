// Coordinates are in camera space, with a horizontal floor at y = 0.
// Each surface has a diffuse colour and a fraction of energy reflected as a mirror.
export const spheres = [
	{ x: -0.22, y: 1.12, z: -0.48, radius: 1.12, r: 0.025, g: 0.53, b: 0.47, mirror: 0.42 },
	{ x: 1.68, y: 0.79, z: 0.12, radius: 0.79, r: 1, g: 0.32, b: 0.09, mirror: 0.35 },
	{ x: -2.18, y: 0.68, z: 0.5, radius: 0.68, r: 0.21, g: 0.22, b: 0.6, mirror: 0.55 },
	{ x: 0.51, y: 0.39, z: 1.34, radius: 0.39, r: 0.92, g: 0.95, b: 1, mirror: 0.85 },
	{ x: -1.13, y: 0.24, z: 1.07, radius: 0.24, r: 1, g: 0.64, b: 0.08, mirror: 0.32 },
	{ x: 0.96, y: 2.12, z: -1, radius: 0.31, r: 0.38, g: 0.82, b: 1, mirror: 0.55 }
] as const;

export type Scene = {
	width: number;
	height: number;
	samplesPerPixel: number;
	depth: number;
};

export type Region = { x: number; y: number; width: number; height: number };

export function mix(n: number) {
	n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
	n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
	return (n ^ (n >>> 16)) >>> 0;
}

// The ray is normalized. All new rays leave the outside of an opaque surface.
function shadowed(x: number, y: number, z: number, dx: number, dy: number, dz: number) {
	for (const sphere of spheres) {
		const a = sphere.x - x,
			b = sphere.y - y,
			c = sphere.z - z;
		const projection = a * dx + b * dy + c * dz;
		if (projection > 0 && a * a + b * b + c * c - projection * projection < sphere.radius ** 2)
			return true;
	}
	return false;
}

function channel(sum: number, samples: number) {
	if (!Number.isFinite(sum) || sum < 0) throw new Error('Invalid radiance');
	return Math.round(255 * Math.sqrt(sum / (samples + sum)));
}

export function render(scene: Scene, region: Region) {
	const pixels = new Uint8ClampedArray(region.width * region.height * 4);
	let offset = 0;
	let primarySamples = 0;
	for (let row = region.y; row < region.y + region.height; row++) {
		for (let col = region.x; col < region.x + region.width; col++) {
			const seed = mix(row * scene.width + col);
			let red = 0,
				green = 0,
				blue = 0;
			for (let sample = 0; sample < scene.samplesPerPixel; sample++) {
				// Pixel-local seeds keep sampling independent of scheduling and worker count.
				const jitter = mix(seed + sample);
				const light = mix(jitter ^ 0x56317ac9);
				let ox = 0,
					oy = 1.65,
					oz = 5.6;
				let dx = ((col + (jitter & 65535) / 65536 - scene.width / 2) * 0.78) / scene.height;
				let dy = ((scene.height / 2 - row - (jitter >>> 16) / 65536) * 0.78) / scene.height - 0.12;
				let dz = -1;
				const invLength = 1 / Math.sqrt(1 + dx * dx + dy * dy);
				dx *= invLength;
				dy *= invLength;
				dz *= invLength;
				let weight = 1;

				for (let bounce = 0; bounce < scene.depth; bounce++) {
					let distance = dy < 0 ? -oy / dy : Infinity;
					let hit: (typeof spheres)[number] | undefined;
					for (const sphere of spheres) {
						const a = sphere.x - ox,
							b = sphere.y - oy,
							c = sphere.z - oz;
						const projection = a * dx + b * dy + c * dz;
						if (projection <= 0) continue;
						const discriminant =
							projection * projection + sphere.radius ** 2 - (a * a + b * b + c * c);
						if (discriminant <= 0) continue;
						const t = projection - Math.sqrt(discriminant);
						if (t > 0.00001 && t < distance) {
							hit = sphere;
							distance = t;
						}
					}
					if (distance === Infinity) {
						const sky = 0.025 + dy * dy;
						const panel =
							dy > 0.28 && dy < 0.72 && Math.abs(dx + 0.36) < 0.2
								? 6
								: dy > 0.08 && dy < 0.65 && dx > 0.78
									? 2
									: 0;
						red += weight * (0.19 * sky + panel);
						green += weight * (0.45 * sky + panel);
						blue += weight * (0.8 * sky + panel);
						break;
					}
					ox += dx * distance;
					oy += dy * distance;
					oz += dz * distance;
					let nx = 0,
						ny = 1,
						nz = 0;
					let r: number, g: number, b: number, mirror: number;
					if (hit) {
						nx = (ox - hit.x) / hit.radius;
						ny = (oy - hit.y) / hit.radius;
						nz = (oz - hit.z) / hit.radius;
						({ r, g, b, mirror } = hit);
					} else {
						const tile = (Math.floor(ox) + Math.floor(oz)) & 1 ? 0.19 : 0.085;
						r = tile * 0.57;
						g = tile * 0.83;
						b = tile;
						mirror = 0.24;
					}
					ox += nx * 0.0001;
					oy += ny * 0.0001;
					oz += nz * 0.0001;
					const lx = -4 + (light & 65535) / 32768 - ox,
						ly = 6 - oy;
					const lz = 2 + (light >>> 16) / 32768 - oz;
					const inv = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz);
					const cosine = (nx * lx + ny * ly + nz * lz) * inv;
					const direct =
						cosine > 0 && !shadowed(ox, oy, oz, lx * inv, ly * inv, lz * inv)
							? 100 * cosine * inv * inv
							: 0;
					const dot = dx * nx + dy * ny + dz * nz;
					const reflectance = mirror + (1 - mirror) * (1 + dot) ** 5;
					const diffuse = weight * (1 - reflectance) * (direct + 0.14);
					red += diffuse * r;
					green += diffuse * g;
					blue += diffuse * b;
					weight *= reflectance;
					dx -= 2 * dot * nx;
					dy -= 2 * dot * ny;
					dz -= 2 * dot * nz;
				}
				primarySamples++;
			}
			pixels[offset++] = channel(red, scene.samplesPerPixel);
			pixels[offset++] = channel(green, scene.samplesPerPixel);
			pixels[offset++] = channel(blue, scene.samplesPerPixel);
			pixels[offset++] = 255;
		}
	}
	return { pixels, primarySamples };
}
