// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { WispStartupOptions } from '../../src/runtime/wisp';
import { resolveWisp } from '../../src/runtime/wisp';

const state = vi.hoisted(() => ({
	options: undefined as WispStartupOptions | undefined,
	finish: undefined as (() => void) | undefined,
	standalone: vi.fn(),
	dispose: vi.fn(),
	render: vi.fn()
}));
vi.mock('../../src/App.tsx', () => ({ default: () => null }));
vi.mock('../../src/components/Loading.tsx', () => ({ Loading: () => null }));
vi.mock('react-dom/client', () => ({
	createRoot: () => ({ render: state.render })
}));
vi.mock('../../src/hooks/useLocalStorage', () => ({
	initSettings: async () => {},
	readSetting: async (_key: string, value: unknown) => value
}));
vi.mock('../../src/lib/cloak.ts', () => ({
	applyCloak: async () => {},
	launchAboutBlank: vi.fn(),
	launchBlob: vi.fn()
}));
vi.mock('../../src/runtime/ads', () => ({ injectSpaceAds: vi.fn() }));
vi.mock('../../srv/vite/font/runtime', () => ({
	installFontRuntime: async () => ({ dispose() {} })
}));
vi.mock('../../src/bridge/client', () => ({
	discoverProxyContext: async () => null
}));
vi.mock('../../src/runtime', async importOriginal => {
	const original = await importOriginal<typeof import('../../src/runtime')>();
	return { ...original, createStandaloneRuntime: state.standalone };
});

afterEach(() => {
	window.dispatchEvent(new Event('pagehide'));
	document.body.innerHTML = '';
	document.head
		.querySelectorAll('script[data-runtime-src]')
		.forEach(script => script.remove());
	delete (window as Partial<Window>).proxy;
	vi.restoreAllMocks();
	vi.resetAllMocks();
	vi.resetModules();
});

it('entrypoint exposes generating progress before window.proxy or shadow app readiness, and Retry succeeds', async () => {
	document.body.innerHTML =
		'<div id="static-shell"></div><div id="app-host"></div>';
	delete (window as Partial<Window>).proxy;
	state.standalone
		.mockImplementationOnce(
			(_prepare: unknown, options: WispStartupOptions) => {
				state.options = options;
				return new Promise((_resolve, reject) => {
					state.finish = () => reject(new Error('deadline'));
				});
			}
		)
		.mockResolvedValueOnce({
			mode: 'standalone',
			ready: Promise.resolve(),
			dispose: state.dispose
		});
	await import('../../src/main');
	await vi.waitFor(() => expect(state.standalone).toHaveBeenCalledOnce());
	state.options!.onProgress!({
		phase: 'generating',
		attempt: 3,
		elapsedMs: 18000,
		budgetMs: 120000
	});
	expect(document.body.textContent).toContain('18s / 120s');
	expect(window.proxy).toBeUndefined();
	expect(state.render).not.toHaveBeenCalled();
	expect(document.getElementById('app-host')!.shadowRoot).toBeNull();
	state.options!.onProgress!({
		phase: 'failed',
		attempt: 18,
		elapsedMs: 120000,
		budgetMs: 120000
	});
	state.finish!();
	await vi.waitFor(() =>
		expect(document.querySelector('button')).not.toBeNull()
	);
	document.querySelector('button')!.click();
	await vi.waitFor(() => expect(state.render).toHaveBeenCalledOnce());
	expect(state.options!.signal!.aborted).toBe(true);
	expect(window.proxy.mode).toBe('standalone');
	expect(state.standalone).toHaveBeenCalledTimes(2);
	expect(document.querySelector('[role=status]')).toBeNull();
	window.dispatchEvent(new Event('pagehide'));
});

it('entrypoint retains the configured endpoint diagnostic in the unavailable App without endpoint Retry', async () => {
	document.body.innerHTML =
		'<div id="static-shell"></div><div id="app-host"></div>';
	state.standalone.mockImplementation(async () => {
		await resolveWisp(
			{
				mode: 'static',
				wispUrl: 'wss://configured.test/w/',
				apiOrigin: null,
				buildId: 'test'
			},
			null,
			{
				ping: async () => false,
				generate: () => {
					throw new Error('automatic selection must not run');
				}
			}
		);
		throw new Error('unreachable');
	});
	await import('../../src/main');
	await vi.waitFor(() => expect(state.standalone).toHaveBeenCalledOnce());
	// Let selectRuntime's unavailable result reach the entrypoint.
	await new Promise(resolve => setTimeout(resolve, 0));
	expect(state.render).toHaveBeenCalledOnce();
	expect(window.proxy.mode).toBe('unavailable');
	expect(window.proxy.error).toBe(
		'The configured Wisp endpoint is unreachable; check deployment configuration'
	);
	const tree = state.render.mock.calls[0][0];
	expect(
		tree.props.children[1].props.children.props.element.props.runtime
	).toBe(window.proxy);
	expect(document.querySelector('[role=status]')).toBeNull();
	expect(document.querySelector('button')).toBeNull();
});

it('entrypoint mounts the original script-load error without advertising a nonrecovering endpoint Retry', async () => {
	document.body.innerHTML =
		'<div id="static-shell"></div><div id="app-host"></div>';
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	state.standalone.mockImplementation(
		async (prepare: () => Promise<void>) => {
			await prepare();
			throw new Error(
				'Proxy must not be constructed after a failed script'
			);
		}
	);
	await import('../../src/main');
	await vi.waitFor(() =>
		expect(
			document.head.querySelector('script[data-runtime-src]')
		).not.toBeNull()
	);
	const script = document.head.querySelector('script[data-runtime-src]')!;
	script.dispatchEvent(new Event('error'));
	await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
	await new Promise(resolve => setTimeout(resolve, 0));
	expect(state.render).toHaveBeenCalledOnce();
	expect(window.proxy.mode).toBe('unavailable');
	expect(window.proxy.error).toBe(
		'Failed to load runtime script: http://localhost:3000/space-runtime.js'
	);
	expect(document.querySelector('button')).toBeNull();
	expect(document.querySelector('[role=status]')).toBeNull();
	// A late load does not launch a second startup or reattach the closed root.
	script.dispatchEvent(new Event('load'));
	await Promise.resolve();
	expect(state.standalone).toHaveBeenCalledOnce();
	expect(state.render).toHaveBeenCalledOnce();
});

it.each([
	['server controller startup failed', undefined],
	['saved endpoint transport startup failed', undefined],
	['controller failed after automatic reachability', 'connected'],
	['No generated Wisp domains configured; configure SPACE_WISP_URL', 'failed']
])(
	'entrypoint preserves non-exhaustion diagnostic: %s',
	async (message, phase) => {
		document.body.innerHTML =
			'<div id="static-shell"></div><div id="app-host"></div>';
		state.standalone.mockImplementation(
			async (_prepare: unknown, options: WispStartupOptions) => {
				if (phase)
					options.onProgress!({
						phase: phase as 'connected' | 'failed',
						attempt: 1,
						elapsedMs: 0
					});
				throw new Error(message);
			}
		);
		await import('../../src/main');
		await vi.waitFor(() => expect(state.render).toHaveBeenCalledOnce());
		expect(window.proxy.mode).toBe('unavailable');
		expect(window.proxy.error).toBe(message);
		expect(document.querySelector('[role=status]')).toBeNull();
		expect(document.querySelector('button')).toBeNull();
		expect(state.standalone).toHaveBeenCalledOnce();
	}
);
