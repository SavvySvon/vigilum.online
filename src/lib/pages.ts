export const origin = 'https://www.vigilum.online';

type PageInfo = { title: string; description: string; noindex?: boolean };
export const pages: Record<string, PageInfo> = {
	'/': {
		title: 'Vigilum | Online CPU, GPU and RAM Stress Tests',
		description:
			'Run a quick hardware check or stress-test your CPU, graphics and memory in your browser. Compare results on this device. No download or sign-in required.'
	},
	'/quick': {
		title: 'Quick PC Check for CPU, GPU and RAM | Vigilum',
		description:
			'Check CPU rendering, graphics and system memory in one short run. See which checks passed, failed or were unavailable in your browser.'
	},
	'/cpu': {
		title: 'Online CPU Benchmark and Stress Test | Vigilum',
		description:
			'Render a fixed scene to compare CPU scores in Standard or Extreme mode. Use Continuous to keep your processor under load until you stop.'
	},
	'/gpu': {
		title: 'Online GPU Stress Test, WebGPU Benchmark and VRAM Check | Vigilum',
		description:
			'Run a WebGL2 graphics stress test with bouncing spheres or volumetric liquid. Benchmark WebGPU compute or check up to 1 GiB of GPU buffers.'
	},
	'/ram': {
		title: 'Online RAM Test for Browser Memory | Vigilum',
		description:
			'Choose how much memory to check. Vigilum writes patterns and compares every word in the allocated buffers, once or repeatedly under load.'
	},
	'/combined': {
		title: 'Combined CPU, GPU and RAM Stress Test | Vigilum',
		description:
			'Run CPU rendering, WebGL2 graphics and memory checks together. Set the duration and memory budget, then see how long all three checks overlapped.'
	},
	'/methods': {
		title: 'How Vigilum Measures and Verifies Benchmark Results',
		description:
			'Learn how CPU scores, GPU frame rates and memory coverage are calculated, what the tests verify and how to compare repeat runs.'
	},
	'/safety': {
		title: 'How to Run a Browser Stress Test Safely | Vigilum',
		description:
			'What to save before a stress test, how to monitor temperatures separately and when to stop a CPU, GPU or memory workload.'
	},
	'/privacy': {
		title: 'Privacy | Vigilum',
		description:
			'Find out what stays in your browser, what the hosting provider receives and what a downloaded test result can reveal.'
	},
	'/cookies': {
		title: 'Cookies and Local Storage | Vigilum',
		description:
			'See where Vigilum saves your theme and test history, how to export a result and how to clear local records.'
	},
	'/terms': {
		title: 'Terms of Use | Vigilum',
		description:
			'Read the conditions for using Vigilum, the risks of running hardware stress tests and the rights that apply to the code and artwork.'
	},
	'/history': {
		title: 'Local Test History | Vigilum',
		description:
			'Review local runs, compare Quick Checks or render FPS, export JSON and clear saved history.',
		noindex: true
	}
};
