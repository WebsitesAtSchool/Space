import type { EndpointProgress } from './endpoint-fallback';

export function createServerConnectionStatus(
	doc: Document,
	retry?: () => void
) {
	const namespace = 'http://www.w3.org/1999/xhtml';
	// Also works in the SVG foreignObject shell, before the closed shadow app exists.
	const mount =
		doc.getElementsByTagNameNS(namespace, 'body')[0] ?? doc.documentElement;
	let disposed = false;
	let region: HTMLElement | undefined;
	let button: HTMLButtonElement | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	const clear = () => {
		clearInterval(timer);
		timer = undefined;
		button?.removeEventListener('click', onRetry);
		button = undefined;
	};
	const onRetry = () => {
		update({ phase: 'cloudflare', attempt: 0, elapsedMs: 0 });
		retry?.();
	};
	function update(progress: EndpointProgress) {
		if (disposed) return;
		clear();
		if (progress.phase === 'connected' || progress.phase === 'cancelled') {
			region?.remove();
			region = undefined;
			return;
		}
		if (!region) {
			region = doc.createElementNS(namespace, 'div') as HTMLElement;
			region.setAttribute('role', 'status');
			region.setAttribute('aria-live', 'polite');
			region.style.cssText =
				'position:fixed;bottom:16px;left:16px;z-index:2147483647;padding:12px;background:#18181b;color:white;border-radius:8px;font:14px sans-serif;max-width:90vw';
			mount.appendChild(region);
		}
		if (progress.phase === 'failed') {
			region.textContent = 'Could not connect to a server. ';
			button = doc.createElementNS(
				namespace,
				'button'
			) as HTMLButtonElement;
			button.textContent = 'Retry';
			button.addEventListener('click', onRetry);
			region.appendChild(button);
		} else if (progress.phase === 'generating') {
			const started = performance.now();
			const budget = progress.budgetMs ?? 120000;
			const render = () => {
				if (region)
					region.textContent = `Generating server and waiting for connection… ${Math.floor(Math.min(budget, progress.elapsedMs + performance.now() - started) / 1000)}s / ${Math.floor(budget / 1000)}s`;
			};
			render();
			timer = setInterval(render, 1000);
		} else region.textContent = 'Connecting to server…';
	}
	return {
		update,
		dispose() {
			disposed = true;
			clear();
			region?.remove();
			region = undefined;
		}
	};
}

/** One startup owner: duplicate starts share a run; only explicit Retry replaces it. */
export function createServerConnectionStartup<T>(
	doc: Document,
	resolve: (options: {
		signal: AbortSignal;
		onProgress(progress: EndpointProgress): void;
	}) => Promise<T>,
	install: (value: T) => void | Promise<void>,
	discard?: (value: T) => void
) {
	let generation = 0;
	let controller: AbortController | undefined;
	let flight: Promise<void> | undefined;
	let disposed = false;
	const status = createServerConnectionStatus(doc, () => {
		void retry();
	});
	function start(): Promise<void> {
		if (disposed) return Promise.resolve();
		if (flight) return flight;
		const run = ++generation;
		const abort = (controller = new AbortController());
		const current = () =>
			!disposed && generation === run && !abort.signal.aborted;
		status.update({ phase: 'cloudflare', attempt: 0, elapsedMs: 0 });
		flight = (async () => {
			try {
				const value = await resolve({
					signal: abort.signal,
					onProgress: progress => {
						if (current()) status.update(progress);
					}
				});
				if (!current()) {
					discard?.(value);
					return;
				}
				await install(value);
				if (current())
					status.update({
						phase: 'connected',
						attempt: 0,
						elapsedMs: 0
					});
			} catch {
				if (current())
					status.update({
						phase: 'failed',
						attempt: 0,
						elapsedMs: 0
					});
			}
		})();
		return flight;
	}
	function retry() {
		// Advance the fence before abort can synchronously deliver old callbacks.
		generation++;
		controller?.abort();
		flight = undefined;
		return start();
	}
	return {
		start,
		retry,
		dispose() {
			disposed = true;
			generation++;
			controller?.abort();
			status.dispose();
		}
	};
}
