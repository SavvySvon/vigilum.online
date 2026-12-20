// Integrate a deformed 3D density field. The gradient lights the surface,
// while a second density sample attenuates light through overlapping folds.
export const liquidShader = `
vec4 field(vec3 p) {
  vec4 f=vec4(0.);
  for(int i=0;i<6;i++){
    float k=float(i);
    float a=k*2.4+seconds*(.6+.1*k);
    vec3 center=vec3((k-2.5)*.51+.21*sin(a),.40*cos(a)+.15*sin(2.*a),.39*sin(a+k));
    vec3 d=p-center;
    float h=exp(-4.6*dot(d,d));
    f+=vec4(d,1.)*h;
  }
  return f;
}
vec3 trace(vec2 uv){
  vec3 rgb=vec3(0.);
  float trans=1.;
  for(int i=0;i<steps;i++){
    float z=1.25-2.5*(float(i)+.5)/float(steps);
    vec3 p=vec3(uv,z);
    p+=.104*sin(4.7*p.yzx+seconds+1.6*sin(3.*p.zxy-seconds));
    vec4 f=field(p);
    vec3 n=f.xyz*inversesqrt(.00015+dot(f.xyz,f.xyz));
    vec3 light=vec3(-.48,.64,.60);
    float shade=exp(-1.9*field(p+.38*light).w);
    float diffuse=.22+.9*max(dot(n,light),0.)*shade;
    float spec=pow(max(dot(n,vec3(-.3,.4,.866)),0.),36.);
    float edge=exp(-160.*(f.w-.48)*(f.w-.48));
    float vein=sin(18.*p.y+9.*p.z+3.*sin(7.*p.x+seconds)-seconds);
    float warm=pow(.5+.5*sin(2.8*p.x-2.*p.z+seconds+vein*.32),4.);
    vec3 dye=mix(vec3(.04,.68,.78),vec3(.26,.17,.74),.5+.5*vein);
    dye=mix(dye,vec3(1.,.39,.09),warm);
    float opacity=1.-exp(-36.*smoothstep(.32,.72,f.w)/float(steps));
    float rim=pow(1.-abs(n.z),3.);
    vec3 shine=dye*diffuse+vec3(.72,.94,1.)*(spec*1.8+rim*.44);
    rgb+=trans*(shine*opacity+edge*(.18+dye)*(.35+rim)*7./float(steps));
    trans*=1.-opacity;
  }
  return rgb+trans*vec3(.034,.061,.13)*(.65+exp(-2.*dot(uv,uv)));
}`;

// Scalar reference for selected subpixel rays, evaluated only on checked frames.
export function liquidPixel(x: number, y: number, time: number, steps: number) {
	const centers = Array.from({ length: 6 }, (_, k) => {
		const a = k * 2.4 + time * (0.6 + 0.1 * k);
		return [
			(k - 2.5) * 0.51 + 0.21 * Math.sin(a),
			0.4 * Math.cos(a) + 0.15 * Math.sin(2 * a),
			0.39 * Math.sin(a + k)
		];
	});
	const rgb = [0, 0, 0];
	let transmission = 1;
	for (let i = 0; i < steps; i++) {
		const z = 1.25 - (2.5 * (i + 0.5)) / steps;
		const warp = (a: number, b: number) =>
			0.104 * Math.sin(4.7 * a + time + 1.6 * Math.sin(3 * b - time));
		const px = x + warp(y, z),
			py = y + warp(z, x),
			pz = z + warp(x, y);
		let density = 0,
			gx = 0,
			gy = 0,
			gz = 0,
			shadow = 0;
		for (const center of centers) {
			const dx = px - center[0],
				dy = py - center[1],
				dz = pz - center[2];
			const h = Math.exp(-4.6 * (dx * dx + dy * dy + dz * dz));
			density += h;
			gx += dx * h;
			gy += dy * h;
			gz += dz * h;
			shadow += Math.exp(
				-4.6 * ((dx - 0.38 * 0.48) ** 2 + (dy + 0.38 * 0.64) ** 2 + (dz + 0.38 * 0.6) ** 2)
			);
		}
		const length = Math.sqrt(0.00015 + gx * gx + gy * gy + gz * gz);
		const lit =
			0.22 +
			0.9 * Math.max(0, (-0.48 * gx + 0.64 * gy + 0.6 * gz) / length) * Math.exp(-1.9 * shadow);
		const spec = Math.max(0, (-0.3 * gx + 0.4 * gy + 0.866 * gz) / length) ** 36;
		const edge = Math.exp(-160 * (density - 0.48) ** 2);
		const v = Math.sin(18 * py + 9 * pz + 3 * Math.sin(7 * px + time) - time);
		const gold = (0.5 + 0.5 * Math.sin(2.8 * px - 2 * pz + time + v * 0.32)) ** 4;
		const u = Math.min(1, Math.max(0, (density - 0.32) / 0.4));
		const alpha = 1 - Math.exp((-36 * u * u * (3 - 2 * u)) / steps);
		const rim = (1 - Math.abs(gz / length)) ** 3;
		const dye = [0.15 + 0.11 * v, 0.425 - 0.255 * v, 0.76 - 0.02 * v];
		for (let k = 0; k < 3; k++) {
			const color = dye[k] * (1 - gold) + [1, 0.39, 0.09][k] * gold;
			const shine = color * lit + [0.72, 0.94, 1][k] * (spec * 1.8 + rim * 0.44);
			rgb[k] += transmission * (shine * alpha + (edge * (0.18 + color) * (0.35 + rim) * 7) / steps);
		}
		transmission *= 1 - alpha;
	}
	return rgb.map(
		(v, k) => v + transmission * [0.034, 0.061, 0.13][k] * (0.65 + Math.exp(-2 * (x * x + y * y)))
	);
}
