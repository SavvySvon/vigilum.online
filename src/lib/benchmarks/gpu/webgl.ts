import { openResource } from '../availability.ts';
import { webgl as limits } from '../methods.ts';
import { WorkloadError, type Graphics, type Frames, type Progress } from '../workloads.ts';
import { vertex, fragment, probes, marker, checkFrame } from './scene.ts';
import { positionBall } from './spheres.ts';

function attach(gl: WebGL2RenderingContext, program: WebGLProgram, kind: number, source: string) {
	const shader = gl.createShader(kind);
	if (!shader) throw new WorkloadError('execution');
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	gl.attachShader(program, shader);
	gl.deleteShader(shader);
}

// Budget bands by ray count and inner loop size. This changes scheduling,
// never the requested resolution, density samples or number of spheres.
export function bandHeight(plan: Graphics) {
	const cost = plan.mode === 'volume' ? plan.steps : plan.spheres;
	const budget = limits.bandBudget[plan.mode];
	const maxRows = Math.max(1, Math.floor(budget / (plan.width * (plan.samples ?? 1) * cost)));
	// Split evenly so a short final band doesn't spend most of its time waiting.
	return Math.ceil(plan.height / Math.ceil(plan.height / maxRows));
}

// Leave time for timer jitter and a final nonblocking fence check. Short bands
// and hidden tabs can't rely on a timer waking before the GPU runs out of work.
export function fenceDelay(bandMs: number, lateMs: number, hidden: boolean) {
	const delay = Math.floor(bandMs * 0.85 - lateMs);
	return hidden || delay < 3 ? 0 : Math.min(32, delay);
}

export async function webgl(
	plan: Graphics,
	canvas: HTMLCanvasElement,
	controller: AbortController,
	report: Progress,
	identify: (name: string) => void,
	finishAt?: (time: number) => number
) {
	const { width, height, spheres, durationMs } = plan;
	if (!plan.samples) throw new WorkloadError('execution');
	canvas.width = width;
	canvas.height = height;
	// The preview must survive compositing while subsequent bands render offscreen.
	const context = openResource(() =>
		canvas.getContext('webgl2', {
			preserveDrawingBuffer: true,
			alpha: false,
			antialias: false,
			depth: false
		})
	);
	if (!context) throw new WorkloadError('unavailable');
	const gl = context;
	const lost = () => controller.abort('lost');
	canvas.addEventListener('webglcontextlost', lost);
	const program = gl.createProgram();
	const output = gl.createFramebuffer();
	const color = gl.createRenderbuffer();
	const texture = spheres ? gl.createTexture() : null;
	const channel = new MessageChannel();
	const pending: { fence: WebGLSync; index: number }[] = [];
	let animation = 0;
	let pollTimer: number | undefined;
	let present = true;
	const visible = () => {
		present = true;
		animation = 0;
	};
	const { signal } = controller;
	try {
		const ext = gl.getExtension('WEBGL_debug_renderer_info');
		if (ext) {
			const name: unknown = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
			if (typeof name === 'string') identify(name);
		}
		if (
			!program ||
			!output ||
			!color ||
			gl.drawingBufferWidth !== width ||
			gl.drawingBufferHeight !== height ||
			Math.max(width, height) > gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
		)
			throw new WorkloadError('allocation');
		gl.disable(gl.DITHER);
		attach(gl, program, gl.VERTEX_SHADER, vertex);
		attach(gl, program, gl.FRAGMENT_SHADER, fragment(plan));
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new WorkloadError('execution');
		gl.useProgram(program);
		gl.bindFramebuffer(gl.FRAMEBUFFER, output);
		gl.bindRenderbuffer(gl.RENDERBUFFER, color);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
		if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
			throw new WorkloadError('allocation');
		const tag = gl.getUniformLocation(program, 'marker'),
			clock = gl.getUniformLocation(program, 'seconds');
		gl.uniform1i(gl.getUniformLocation(program, 'steps'), plan.steps);
		const stride = limits.textureWidth,
			rows = Math.ceil(spheres / stride);
		const objects = new Float32Array(stride * rows * 4);
		if (spheres) {
			if (!texture || Math.max(stride, rows) > gl.getParameter(gl.MAX_TEXTURE_SIZE))
				throw new WorkloadError('allocation');
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, stride, rows);
			gl.uniform1i(gl.getUniformLocation(program, 'objects'), 0);
			gl.uniform1i(gl.getUniformLocation(program, 'count'), spheres);
		}
		gl.viewport(0, 0, width, height);
		if (gl.getError() !== gl.NO_ERROR) throw new WorkloadError('allocation');
		const state: Frames = {
			kind: 'graphics',
			elapsedMs: 0,
			frames: 0,
			matchedFrames: 0,
			matchedPixels: 0,
			longestGapMs: 0,
			submittedFrames: 0,
			lastMatchedFrame: 0
		};
		const band = bandHeight(plan);
		function read(x: number, y: number) {
			const pixel = new Uint8Array(4);
			gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return pixel;
		}
		let start = 0,
			last = 0,
			target = 0,
			y = 0,
			t = 0;
		const origin = performance.now();
		function draw() {
			const frame = state.frames + 1;
			if (y === 0) {
				const time = (performance.now() - origin) / 1000;
				t = frame === 1 ? 0 : Math.fround(spheres ? time : time % (20 * Math.PI));
				if (spheres) {
					for (let i = 0; i < spheres; i++) objects.set(positionBall(i, spheres, t, height), i * 4);
					gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, stride, rows, gl.RGBA, gl.FLOAT, objects);
				}
				gl.uniform1f(clock, t);
				gl.uniform3fv(
					tag,
					marker(frame).map((x) => x / 255)
				);
			}
			const lines = Math.min(height - y, band);
			gl.enable(gl.SCISSOR_TEST);
			gl.scissor(0, y, width, lines);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			y += lines;
			if (y === height) {
				state.submittedFrames = frame;
				if (state.matchedFrames) report({ ...state });
			}
			const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
			if (!fence) throw new WorkloadError('execution');
			gl.flush();
			return fence;
		}

		function finishFrame() {
			const now = performance.now();
			state.frames++;
			if (present && !document.hidden) {
				gl.disable(gl.SCISSOR_TEST);
				gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
				gl.blitFramebuffer(
					0,
					0,
					width,
					height,
					0,
					0,
					width,
					height,
					gl.COLOR_BUFFER_BIT,
					gl.NEAREST
				);
				gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, output);
				present = false;
				animation = requestAnimationFrame(visible);
			}
			if (
				state.frames === 1 ||
				now - last >= limits.sampleIntervalMs ||
				(durationMs && now - start >= durationMs && now >= target)
			) {
				const samples = probes(plan, t);
				checkFrame(state.frames, samples, read);
				if (gl.isContextLost()) throw new WorkloadError('lost');
				if (gl.getError() !== gl.NO_ERROR) throw new WorkloadError('execution');
				const end = performance.now();
				if (state.frames === 1) start = end;
				else state.longestGapMs = Math.max(state.longestGapMs, end - last);
				if (state.longestGapMs > limits.maxFrameGapMs) throw new WorkloadError('timeout');
				last = end;
				state.elapsedMs = end - start;
				state.lastMatchedFrame = state.frames;
				state.matchedFrames++;
				state.matchedPixels += samples.length;
				target = finishAt?.(end) ?? 0;
				report({ ...state });
				if (durationMs && state.elapsedMs >= durationMs && end >= target) return true;
			}
			return false;
		}

		// Keep one band ready behind the active one. Never cross a frame boundary:
		// the marker and probe pixels must still belong to the frame being checked.
		await new Promise<void>((resolve, reject) => {
			const cancel = () => reject(new WorkloadError('execution'));
			signal.addEventListener('abort', cancel, { once: true });

			// Bands with many reflections can cost more than empty sky.
			const bandTimes = new Float32Array(Math.ceil(height / band));
			let headSince = 0,
				delay = 0,
				lateMs = 0,
				sawBusy = false;

			function wake() {
				channel.port2.postMessage(null);
			}
			function advance() {
				if (signal.aborted) {
					cancel();
					return;
				}
				try {
					if (gl.isContextLost()) throw new WorkloadError('lost');
					if (performance.now() - (last || origin) > limits.maxFrameGapMs)
						throw new WorkloadError('timeout');
					if (pending.length) {
						const { fence, index } = pending[0];
						const status = gl.clientWaitSync(fence, gl.SYNC_FLUSH_COMMANDS_BIT, 0);
						if (status === gl.TIMEOUT_EXPIRED) {
							sawBusy = true;
							wake();
							return;
						}
						if (status === gl.WAIT_FAILED) throw new WorkloadError('execution');
						// A signalled first poll only bounds completion from above. Back off
						// instead of training the next delay on our own timer overshoot.
						bandTimes[index] = sawBusy ? performance.now() - headSince : delay;
						gl.deleteSync(fence);
						pending.shift();
						if (gl.getError() !== gl.NO_ERROR) throw new WorkloadError('execution');
						if (y === height && !pending.length) {
							y = 0;
							if (finishFrame()) {
								signal.removeEventListener('abort', cancel);
								resolve();
								return;
							}
						}
					}
					if (signal.aborted) return;
					while (y < height && pending.length < 2) {
						const index = y / band;
						const fence = draw();
						pending.push({ fence, index });
					}
					// Measure only time at the front of the queue. The next band may
					// already have started while we were finishing the previous one.
					headSince = performance.now();
					sawBusy = false;
					delay = fenceDelay(bandTimes[pending[0].index], lateMs, document.hidden);
					lateMs *= 0.9;
					if (delay) {
						pollTimer = window.setTimeout(() => {
							lateMs = Math.max(lateMs, performance.now() - headSince - delay);
							wake();
						}, delay);
					} else wake();
				} catch (error) {
					signal.removeEventListener('abort', cancel);
					reject(error instanceof Error ? error : new WorkloadError('execution'));
				}
			}
			channel.port1.onmessage = advance;
			advance();
		});
	} finally {
		clearTimeout(pollTimer);
		channel.port1.close();
		channel.port2.close();
		cancelAnimationFrame(animation);
		canvas.removeEventListener('webglcontextlost', lost);
		for (const { fence } of pending) gl.deleteSync(fence);
		gl.deleteTexture(texture);
		gl.deleteFramebuffer(output);
		gl.deleteRenderbuffer(color);
		gl.useProgram(null);
		gl.deleteProgram(program);
		gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
