// Only apply this to initial resource requests. Once work starts, errors must fail the run.
export function isAccessError(error: unknown) {
	return (
		error instanceof DOMException &&
		['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(error.name)
	);
}

export function openResource<T>(open: () => T): T | null {
	try {
		return open();
	} catch (error) {
		if (isAccessError(error)) return null;
		throw error;
	}
}
