import { confirmationBytes } from './benchmarks/plans.ts';
import { mib } from './benchmarks/summary.ts';

export function ramSize(bytes: number) {
	return bytes >= 1024 ** 3 ? bytes / 1024 ** 3 + ' GiB' : mib(bytes);
}

export function confirmRam(bytes: number, target: number) {
	if (!target) return false;
	if (bytes < confirmationBytes) return true;
	const question =
		target < bytes
			? `Test up to ${ramSize(target)} of ${ramSize(bytes)} requested?`
			: `Test ${ramSize(bytes)} of RAM?`;
	return window.confirm(
		question +
			'\n\nCheck available RAM again before starting. Large tests can freeze your device. Save your work first.'
	);
}
