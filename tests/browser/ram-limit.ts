// Exercise allocation failures and stalls with small, bounded test buffers.
export function limitRam() {
	const params = new URLSearchParams(location.search);
	const fault = params.get('fault') ?? location.search.slice(1);
	if (!['partial', 'setup-stall', 'slow-setup', 'expired-chunk'].includes(fault)) return;
	let chunks = 0;
	window.Worker = class extends Worker {
		override postMessage(message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
			if (message && typeof message === 'object' && 'chunkDeadline' in message) {
				if (fault === 'slow-setup') {
					setTimeout(() => super.postMessage(message), 1050);
					return;
				}
				if (fault === 'expired-chunk') message.chunkDeadline = 0;
				if (++chunks === 2) {
					if (fault === 'setup-stall') return;
					if (fault === 'partial') {
						queueMicrotask(() =>
							this.dispatchEvent(new MessageEvent('message', { data: { type: 'allocation' } }))
						);
						return;
					}
				}
			}
			if (Array.isArray(options)) super.postMessage(message, options);
			else super.postMessage(message, options);
		}
	};
}
