import { scenePixels, webgl } from '../methods.ts';
import { requireMatch, type Graphics } from '../workloads.ts';
import { frontIndex, positionBall, spherePixel, skyPixel, sphereShader } from './spheres.ts';
import { liquidPixel, liquidShader } from './liquid.ts';

export const vertex = `#version 300 es
void main(){
  vec2 p=vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.);
  gl_Position=vec4(p,0.,1.);
}`;

export function fragment(plan: Graphics) {
	return `#version 300 es
precision highp float;
precision highp int;
uniform vec3 marker;
uniform float seconds;
uniform int steps;
out vec4 color;
const int side=${Math.sqrt(plan.samples ?? 1)};
${plan.mode === 'spheres' ? sphereShader : liquidShader}
void main(){
  if(gl_FragCoord.x<1. && gl_FragCoord.y<1.){color=vec4(marker,1.);return;}
  vec3 sum=vec3(0.);
  for(int y=0;y<side;y++)for(int x=0;x<side;x++){
    vec2 sub=floor(gl_FragCoord.xy)+(vec2(x,y)+.5)/float(side);
    sum+=trace((2.*sub-vec2(${plan.width}.,${plan.height}.))/${plan.height}.);
  }
  color=vec4(sum/float(side*side),1.);
}`;
}

export function probes(plan: Graphics, t: number) {
	const { width, height, spheres } = plan;
	const side = Math.sqrt(plan.samples ?? 1);
	function pixel(a: number, b: number, reference: (x: number, y: number) => number[]) {
		const x = Math.floor((a * height + width) / 2),
			y = Math.floor(((b + 1) * height) / 2);
		const sum = [0, 0, 0];
		for (let j = 0; j < side; j++)
			for (let i = 0; i < side; i++) {
				const rgb = reference(
					(2 * x + (2 * i + 1) / side - width) / height,
					(2 * y + (2 * j + 1) / side - height) / height
				);
				for (let k = 0; k < 3; k++) sum[k] += rgb[k];
			}
		return { x, y, rgb: sum.map((v) => Math.round(255 * Math.min(1, v / (side * side)))) };
	}
	if (plan.mode === 'volume') {
		return [0, 2, 3, 5].map((k) => {
			const angle = k * 2.4 + t * (0.6 + 0.1 * k);
			return pixel(
				(k - 2.5) * 0.51 + 0.21 * Math.sin(angle),
				0.4 * Math.cos(angle) + 0.15 * Math.sin(2 * angle),
				(x, y) => liquidPixel(x, y, t, plan.steps)
			);
		});
	}
	const targets = webgl.probeOffsets.map((u, j) => {
		const i = frontIndex(j % Math.min(3, spheres), spheres);
		const ball = positionBall(i, spheres, t, height);
		return pixel(ball[0] + u * ball[3] * 0.26, ball[1] + ball[3] * 0.2, (x, y) =>
			spherePixel(x, y, i, ball)
		);
	});
	targets.push(pixel(0.73, 1 - 1 / height, (x, y) => skyPixel(x, y, t)));
	return targets;
}

export function marker(frame: number) {
	return [frame & 255, (frame >>> 8) & 255, (frame >>> 16) & 255];
}

export function checkFrame(
	frame: number,
	samples: ReturnType<typeof probes>,
	read: (x: number, y: number) => Uint8Array
) {
	const id = read(0, 0);
	requireMatch(id[3] === 255 && marker(frame).every((v, i) => v === id[i]));
	requireMatch(samples.length === scenePixels);
	for (const { x, y, rgb } of samples) {
		const pixel = read(x, y);
		requireMatch(
			pixel[3] === 255 && rgb.every((v, i) => Math.abs(v - pixel[i]) <= webgl.rgbTolerance)
		);
	}
}
