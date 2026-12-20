import pkg from '../../../package.json' with { type: 'json' };
export const appVersion = pkg.version;

// A missing field identifies a record from before build tracking.
export function validVersion(raw: Record<string, unknown>) {
	return (
		!Object.hasOwn(raw, 'appVersion') ||
		(typeof raw.appVersion === 'string' &&
			raw.appVersion.length <= 64 &&
			/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.[1-9]\d*)?$/.test(
				raw.appVersion
			))
	);
}
export function versionFields(version: unknown): { appVersion?: string } {
	return typeof version === 'string' ? { appVersion: version } : {};
}
