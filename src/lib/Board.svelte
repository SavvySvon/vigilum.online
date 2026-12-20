<script lang="ts">
	import { main, card, gpuPackage, memoryPads, dimm } from './boardGeometry.ts';
	import Motherboard from './Motherboard.svelte';
	import GraphicsCard from './GraphicsCard.svelte';

	// The SVG and its interactive parts use the same local board coordinates.
	function transform(b: typeof main) {
		return `translate(${b.x},${b.y}) scale(${b.sx},${b.sy})`;
	}
	function place(b: typeof main, x: number, y: number, w: number, h: number) {
		return `left:${(100 * (b.x + x * b.sx)) / 620}%;top:${(100 * (b.y + y * b.sy)) / 310}%;width:${(100 * w * b.sx) / 620}%;height:${(100 * h * b.sy) / 310}%`;
	}
	// Each part clears its socket before moving out. Hold the exploded view for 2.6 seconds.
	function animatePart(node: HTMLButtonElement, order: number) {
		if (!node.animate) return;
		const home = 'translate3d(0,0,var(--seat, .8cqw)) rotateZ(0deg)';
		const raised = 'translate3d(0,0,6cqw) rotateZ(0deg)';
		const spread = 'translate3d(var(--dx),var(--dy),13cqw) rotateZ(var(--twist))';
		const align = 7450 + order * 1350;
		const frame = (ms: number, transform: string) => ({
			offset: ms / 16000,
			transform,
			easing: 'ease-in-out'
		});
		const animation = node.animate(
			[
				frame(0, home),
				frame(2700, home),
				frame(3860, raised),
				frame(4850, spread),
				frame(align, spread),
				frame(align + 700, raised),
				frame(align + 1250, home),
				frame(16000, home)
			],
			{ duration: 16000, iterations: Infinity }
		);
		return { destroy: () => animation.cancel() };
	}
	const keyStart = (dimm.key - dimm.top) / dimm.length;
	const keyEnd = keyStart + dimm.keyLength / dimm.length;
	const parts = {
		CPU: ['Processor', 'Renders a scene in parallel browser workers.'],
		RAM: ['System memory', 'Stores patterns that workers read back and compare.'],
		GPU: ['Graphics processor', 'The chip on the card renders scenes and runs compute shaders.'],
		VRAM: ['Graphics memory', 'These chips are soldered to the card. Some GPUs use system RAM.']
	};
	let selected = $state<keyof typeof parts | null>(null);
	let stage: HTMLDivElement;
	let pointer: number | null = null;
	let originPitch = 0,
		originYaw = 0;
	let dragging = $state(false),
		moved = false;
	let pitch = 0,
		yaw = 0,
		x = 0,
		y = 0;
	const bound = (v: number) => Math.max(-30, Math.min(30, v));
	function down(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0 || pointer !== null) return;
		pointer = e.pointerId;
		originPitch = pitch;
		originYaw = yaw;
		dragging = true;
		moved = false;
		x = e.clientX;
		y = e.clientY;
		(e.target as Element).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (e.pointerId !== pointer) return;
		if (!moved && Math.hypot(e.clientX - x, e.clientY - y) < 4) return;
		moved = true;
		const scale = 100 / stage.clientWidth;
		yaw = bound(yaw + (e.clientX - x) * scale);
		pitch = bound(pitch - (e.clientY - y) * scale);
		x = e.clientX;
		y = e.clientY;
		draw();
	}
	function keys(e: KeyboardEvent) {
		switch (e.key) {
			case 'ArrowLeft':
				yaw = bound(yaw - 6);
				break;
			case 'ArrowRight':
				yaw = bound(yaw + 6);
				break;
			case 'ArrowUp':
				pitch = bound(pitch + 6);
				break;
			case 'ArrowDown':
				pitch = bound(pitch - 6);
				break;
			case 'End':
				for (const animation of stage.getAnimations?.({ subtree: true }) ?? []) animation.pause();
				break;
			case 'Home':
				for (const animation of stage.getAnimations?.({ subtree: true }) ?? []) animation.play();
				pitch = yaw = 0;
				break;
			case 'Escape':
				selected = null;
				break;
			default:
				return;
		}
		e.preventDefault();
		draw();
	}
	function choose(e: MouseEvent, part: keyof typeof parts) {
		if (!e.detail || !moved) selected = selected === part ? null : part;
	}
	function draw() {
		stage.style.setProperty('--yaw', yaw + 'deg');
		stage.style.setProperty('--pitch', pitch + 'deg');
	}
	function release(e: PointerEvent) {
		if (pointer !== e.pointerId) return;
		if (e.type !== 'pointerup') {
			pitch = originPitch;
			yaw = originYaw;
			moved = true;
			draw();
		}
		dragging = false;
		pointer = null;
	}
</script>

<div
	class="model"
	bind:this={stage}
	class:dragging
	role="group"
	aria-label="Explore the hardware. Drag or use arrow keys to rotate. End freezes the board. Home resets the view and resumes motion."
	onpointerdown={down}
	onpointermove={move}
	onlostpointercapture={release}
	onpointerup={release}
	onpointercancel={release}
>
	<div class="orbit">
		<div class="assembly">
			<svg class="pcb" aria-hidden="true" viewBox="0 0 620 310">
				<defs>
					<linearGradient id="substrate" x2="1" y2="1">
						<stop stop-color="#205044" /><stop offset="1" stop-color="#0c2c25" />
					</linearGradient>
					<linearGradient id="steel" x2=".8" y2="1">
						<stop stop-color="#f5fff9" /><stop offset=".45" stop-color="#899b99" /><stop
							offset=".75"
							stop-color="#465555"
						/><stop offset="1" stop-color="#cddbd6" />
					</linearGradient>
					<pattern id="pins" width="3" height="3" patternUnits="userSpaceOnUse">
						<circle cx="1" cy="1" r=".85" fill="#dab570" />
					</pattern>
					<pattern id="contacts" width="2" height="14" patternUnits="userSpaceOnUse">
						<rect width="1.52" height="14" fill="#d6b372" />
					</pattern>
					<pattern id="pads" width="2.8" height="3.8" patternUnits="userSpaceOnUse">
						<circle cx="1.4" cy="1.9" r=".78" fill="#b7bfaf" />
					</pattern>
					<g id="bypass">
						<rect width="5" height="3" rx=".5" fill="#c6cdc3" />
						<rect x="1" width="3" height="3" fill="#977f59" />
					</g>
				</defs>
				<g transform={transform(main)}><Motherboard {selected} /></g>
				<g transform={transform(card)}><GraphicsCard {selected} /></g>
			</svg>
			<button
				class="chip cpu"
				style={place(main, 78, 84, 104, 104)}
				use:animatePart={0}
				aria-label="CPU"
				aria-pressed={selected === 'CPU'}
				onkeydown={keys}
				onclick={(e) => choose(e, 'CPU')}
			>
				<span>CPU</span>
			</button>
			<button
				class="ram"
				style={place(main, dimm.centers[0] - 40, dimm.top, 72, dimm.length)}
				style:--key-start={keyStart * 100 + '%'}
				style:--key-end={keyEnd * 100 + '%'}
				use:animatePart={1}
				aria-label="RAM"
				aria-pressed={selected === 'RAM'}
				onkeydown={keys}
				onclick={(e) => choose(e, 'RAM')}
			>
				{#each dimm.centers as center (center)}<span
						style:right={((dimm.centers[1] - center) / 72) * 100 + '%'}
					>
						{#each Array(8).keys() as i (i)}<i></i>{/each}
					</span>{/each}
			</button>
			<button
				class="chip gpu"
				style={place(card, gpuPackage.x, gpuPackage.y, gpuPackage.width, gpuPackage.height)}
				use:animatePart={2}
				aria-label="GPU"
				aria-pressed={selected === 'GPU'}
				onkeydown={keys}
				onclick={(e) => choose(e, 'GPU')}
			>
				<span>GPU</span>
			</button>
			<button
				class="vram"
				style={place(card, 38, 15, 154, 109)}
				use:animatePart={3}
				aria-label="VRAM"
				aria-pressed={selected === 'VRAM'}
				onkeydown={keys}
				onclick={(e) => choose(e, 'VRAM')}
			>
				{#each memoryPads as [x, y] (x + '-' + y)}<i
						style:left={((x - 38) / 154) * 100 + '%'}
						style:top={((y - 15) / 109) * 100 + '%'}
					></i>{/each}
			</button>
		</div>
	</div>
</div>
<div class="caption">
	<span aria-live="polite">
		{#if selected}<strong>{parts[selected][0]}</strong> · {parts[selected][1]}{/if}
	</span>
</div>

<style>
	.model {
		aspect-ratio: 620/310;
		position: relative;
		perspective: clamp(600px, 92vw, 1420px);
		touch-action: pan-y pinch-zoom;
		cursor: grab;
		user-select: none;
		isolation: isolate;
		container-type: inline-size;
	}
	.model.dragging,
	.dragging button {
		cursor: grabbing;
	}
	.pcb,
	.model .chip,
	.ram span {
		pointer-events: auto;
	}
	.orbit,
	.assembly {
		pointer-events: none;
		position: absolute;
		inset: 0;
		transform-style: preserve-3d;
	}
	.orbit {
		transform: rotateX(var(--pitch, 0deg)) rotateY(var(--yaw, 0deg));
	}
	.assembly {
		inset: 0;
		animation: turn 24s cubic-bezier(0.37, 0, 0.63, 1) -3s infinite;
		transform: rotateX(22deg) rotateZ(-8deg);
	}
	.pcb :global([data-trace]) {
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-width: 1;
		opacity: 0.72;
	}
	.pcb :global(.lit) {
		stroke: #b9f6d7;
		stroke-width: 1.35;
		opacity: 1;
	}
	.pcb :global(.emphasized) {
		stroke: #91c2ac;
		stroke-width: 1.35;
	}
	.pcb {
		width: 100%;
		height: 100%;
		filter: drop-shadow(0 2px 0 #102d26) drop-shadow(0 1px 0 #957848) drop-shadow(0 2px 0 #122729)
			drop-shadow(0 10px 6px #0b262b52);
	}
	.model button {
		position: absolute;
		cursor: pointer;
		font-size: 1.44cqw;
		transform-style: preserve-3d;
		transform: translateZ(var(--seat, 0.8cqw));
	}
	.model button[aria-pressed='true'] {
		--rim: #baefd5;
	}
	@media (hover: hover) {
		.model button:hover {
			--rim: #baefd5;
		}
	}
	.model .chip:focus-visible,
	.ram:focus-visible span,
	.vram:focus-visible i {
		outline: 2px solid #fff2b0;
		outline-offset: -2px;
	}
	.chip {
		display: grid;
		place-items: center;
		background: #25463c;
		box-shadow:
			0 2px 0 #172625,
			0 6px 8px #0116,
			inset 0 0 0 1px var(--rim, #8ba095);
		border-radius: 7%;
	}
	.chip span {
		display: grid;
		place-items: center;
		width: 83%;
		height: 83%;
		background:
			repeating-linear-gradient(100deg, #ffffff08 0 1px, #0001 1px 2px),
			linear-gradient(135deg, #edf4ed, #a6b3b2 30%, #dbe4db 57%, #75898a);
		border: 1px solid #f4fff4;
		color: #30473e;
		font-weight: 700;
		font-size: 1.05cqw;
		place-items: end;
		padding: 8%;
		letter-spacing: 0.09em;
		clip-path: polygon(7% 0, 93% 0, 100% 7%, 100% 93%, 93% 100%, 7% 100%, 0 93%, 0 7%);
		box-shadow: 0 2px 3px #0008;
	}
	.cpu::after {
		content: '';
		position: absolute;
		top: 2%;
		left: 2%;
		border: 0.62cqw solid transparent;
		border-top-color: #d2b572;
		border-left-color: #d2b572;
	}
	.cpu {
		--dx: -6cqw;
		--dy: -2cqw;
		--twist: -6deg;
	}
	.ram {
		pointer-events: none;
		--seat: 0px;
		--dx: 3.5cqw;
		--dy: 1.8cqw;
		--twist: 0deg;
	}
	.model .ram:focus-visible,
	.model .vram:focus-visible {
		outline: none;
	}
	.ram span {
		position: absolute;
		inset: 0 0 0 auto;
		width: 52%;
		display: flex;
		flex-direction: column;
		gap: 3%;
		padding: 6% 14% 6% 6%;
		transform-style: preserve-3d;
		transform: rotateY(90deg);
		transform-origin: right;
	}
	.ram span::after {
		content: '';
		position: absolute;
		inset: 0;
		background:
			repeating-linear-gradient(#dbb86f 0 1px, #725e39 1px 2px) right / 20% 100% no-repeat,
			linear-gradient(90deg, #244436, #406453, #1a352b);
		box-shadow: inset 0 0 0 1px var(--rim, #689078);
		clip-path: polygon(
			0 0,
			100% 0,
			100% var(--key-start),
			78% var(--key-start),
			78% var(--key-end),
			100% var(--key-end),
			100% 100%,
			0 100%
		);
	}
	i {
		display: block;
		background: linear-gradient(145deg, #414d50, #0c171a);
		border: 1px solid #52605e;
		box-shadow: 0 2px 2px #080e0d99;
		border-radius: 2px;
	}
	.ram span::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		width: 0.65cqw;
		transform: rotateY(-90deg);
		transform-origin: left;
		background: linear-gradient(90deg, var(--rim, #98c3ac), #29624f);
		border: 1px solid #294737;
	}
	.ram i {
		position: relative;
		z-index: 1;
		flex: 1;
	}
	.gpu {
		border-radius: 5%;
		background: linear-gradient(145deg, #3b5d4a, #203a31);
		--dx: 1cqw;
		--dy: 13cqw;
		--twist: 5deg;
	}
	.gpu span {
		clip-path: none;
		width: 68%;
		padding: 4%;
		height: 61%;
		color: #e9ffff;
		background: linear-gradient(130deg, #182627, #6e9897, #183945);
		border-radius: 3%;
	}
	.vram {
		pointer-events: none;
		--dx: -2cqw;
		--dy: -10cqw;
		--twist: -3deg;
	}
	.vram i::before {
		content: '';
		position: absolute;
		top: 9%;
		left: 10%;
		width: 10%;
		aspect-ratio: 1;
		background: #b7b9ac;
		border-radius: 50%;
	}
	.vram i {
		position: absolute;
		border-color: var(--rim, #8ba095);
		border-radius: 8%;
		width: 18.1818%;
		height: 26.6055%;
		pointer-events: auto;
	}
	@media (pointer: coarse) {
		.vram i::after {
			content: '';
			position: absolute;
			inset: -3px;
		}
	}
	.caption {
		text-align: center;
		font-size: 14px;
		color: var(--muted);
		min-height: 3.2em;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-wrap: balance;
		position: relative;
		pointer-events: none;
		margin-top: max(36px, 11%);
		line-height: 1.55;
	}
	.caption strong {
		color: var(--brand);
	}
	@keyframes turn {
		0%,
		100% {
			transform: rotateX(26deg) rotateY(-22deg) rotateZ(-3deg) scale(0.96);
		}
		50% {
			transform: rotateX(26deg) rotateY(22deg) rotateZ(3deg) scale(0.96);
		}
	}
</style>
