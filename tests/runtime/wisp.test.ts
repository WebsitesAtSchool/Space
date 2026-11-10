import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWisp, probeWisp, resolveWisp } from '../../src/runtime/wisp';
import type { SpaceConfig } from '../../src/runtime/config';
import { selectRuntime } from '../../src/runtime';
import { discoverProxyContext } from '../../src/bridge/client';
vi.mock('../../src/bridge/client', () => ({
	discoverProxyContext: vi.fn(async () => ({
		assertReady: async () => {},
		dispose() {}
	}))
}));
const config = (mode: SpaceConfig['mode'] = 'static'): SpaceConfig => ({
	mode,
	wispUrl: null,
	apiOrigin: null,
	buildId: 'test'
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
describe('standalone Wisp selection', () => {
	it('startup retains an actionable Wisp configuration error for the unavailable UI', async () => {
		vi.mocked(discoverProxyContext).mockResolvedValueOnce(null);
		const win = Object.assign(new EventTarget(), {
			location: {
				origin: 'https://space.test',
				href: 'https://space.test/'
			}
		}) as unknown as Window;
		const runtime = await selectRuntime(win, async () => {
			await resolveWisp(config(), null, {
				ping: async () => false,
				generate: () => {
					throw new Error('configure SPACE_WISP_URL');
				}
			});
			throw new Error('unreachable');
		});
		expect(runtime.mode).toBe('unavailable');
		expect(runtime.error).toContain('configure SPACE_WISP_URL');
		runtime.dispose();
	});
	it('delegated selection and game navigation do zero Wisp work', async () => {
		let probes = 0,
			generations = 0,
			standaloneCalls = 0;
		const win = Object.assign(new EventTarget(), {
			location: { origin: 'https://space.test' }
		}) as unknown as Window;
		const runtime = await selectRuntime(win, async () => {
			standaloneCalls++;
			await resolveWisp(config(), null, {
				ping: async () => {
					probes++;
					return true;
				},
				generate: () => {
					generations++;
					return 'wss://candidate.test/';
				}
			});
			throw new Error('Standalone must not run');
		});
		const iframe = { src: '' } as HTMLIFrameElement;
		await runtime.navigate(iframe, 'https://game.test/');
		expect(runtime.mode).toBe('delegated');
		expect(iframe.src).toBe('');
		expect(win.location.href).toBe('https://game.test/');
		expect([standaloneCalls, probes, generations]).toEqual([0, 0, 0]);
		runtime.dispose();
	});
	it('preserves saved endpoints without probing or generating', async () => {
		const deps = { ping: vi.fn(), generate: vi.fn(), probe: vi.fn() };
		expect(
			await resolveWisp(config(), 'wss://saved.test/wisp/', deps)
		).toBe('wss://saved.test/wisp/');
		expect(deps.ping).not.toHaveBeenCalled();
		expect(deps.generate).not.toHaveBeenCalled();
		expect(deps.probe).not.toHaveBeenCalled();
	});
	it.each(['https:', 'http:'])(
		'server defaults to same-origin /w/ on %s',
		async protocol => {
			vi.stubGlobal('location', { protocol, host: 'space.test:6060' });
			const deps = { ping: vi.fn(), generate: vi.fn(), probe: vi.fn() };
			expect(await resolveWisp(config('server'), null, deps)).toBe(
				`${protocol === 'https:' ? 'wss' : 'ws'}://space.test:6060/w/`
			);
			expect(deps.probe).not.toHaveBeenCalled();
			expect(deps.generate).not.toHaveBeenCalled();
		}
	);
	it('static uses explicit external endpoint independently of API availability', async () => {
		const c = { ...config(), wispUrl: 'wss://configured.test/w/' };
		const generate = vi.fn();
		expect(
			await resolveWisp(c, null, { ping: async () => true, generate })
		).toBe(c.wispUrl);
		expect(generate).not.toHaveBeenCalled();
		await expect(
			resolveWisp(c, null, { ping: async () => false, generate })
		).rejects.toThrow('configured');
	});
	it('uses one CF, inline fixed fallback, then one Dino URL with progress', async () => {
		const urls: string[] = [];
		const phases: string[] = [];
		const generate = vi.fn(() => 'wss://cf.test/wisp/');
		const generateDino = vi.fn(() => 'wss://random.net.dino.icu/wisp/');
		expect(
			await resolveWisp(config(), null, {
				generate,
				generateDino,
				ping: async () => {
					throw new Error('automatic must use owned probe');
				},
				probe: async url => {
					urls.push(url);
					return urls.length === 3;
				},
				onProgress: p => phases.push(p.phase)
			})
		).toBe('wss://random.net.dino.icu/wisp/');
		expect(urls).toEqual([
			'wss://cf.test/wisp/',
			'wss://TmlnaHROZXR3b3JrV2lucw.net.dino.icu/wisp/',
			'wss://random.net.dino.icu/wisp/'
		]);
		expect(generate).toHaveBeenCalledOnce();
		expect(generateDino).toHaveBeenCalledOnce();
		expect(phases).toEqual([
			'cloudflare',
			'fixed-fallback',
			'generating',
			'connected'
		]);
	});
	it('bounds hanging probes to 5s and Dino to 120s without returning a failed candidate', async () => {
		vi.useFakeTimers();
		const generate = vi.fn(() => 'wss://cf.test/wisp/');
		const generateDino = vi.fn(() => 'wss://random.net.dino.icu/wisp/');
		const urls: string[] = [];
		const result = resolveWisp(config(), null, {
			generate,
			generateDino,
			ping: vi.fn(),
			probe: url => {
				urls.push(url);
				return new Promise(() => {});
			}
		}).then(
			() => null,
			error => error
		);
		await vi.advanceTimersByTimeAsync(129_999);
		expect(urls.length).toBeGreaterThan(3);
		await vi.advanceTimersByTimeAsync(1);
		expect(await result).toBeInstanceOf(Error);
		expect((await result).message).toContain('deadline');
		expect(generate).toHaveBeenCalledOnce();
		expect(generateDino).toHaveBeenCalledOnce();
		expect(new Set(urls.slice(2))).toEqual(
			new Set(['wss://random.net.dino.icu/wisp/'])
		);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('injected fallback probes never change configured endpoint semantics', async () => {
		const probe = vi.fn(async () => true);
		const generate = vi.fn();
		await expect(
			resolveWisp(
				{ ...config(), wispUrl: 'wss://explicit.test/w/' },
				null,
				{
					ping: async () => false,
					probe,
					generate
				}
			)
		).rejects.toThrow('configured');
		expect(probe).not.toHaveBeenCalled();
		expect(generate).not.toHaveBeenCalled();
	});
	it('automatic default uses the owned native socket and abort cleans up without further fallback', async () => {
		vi.useFakeTimers();
		let socket!: EventTarget & { close: ReturnType<typeof vi.fn> };
		const urls: string[] = [];
		const Socket = class extends EventTarget {
			close = vi.fn();
			constructor(url: string) {
				super();
				socket = this;
				urls.push(url);
			}
		} as unknown as typeof WebSocket;
		const controller = new AbortController();
		const phases: string[] = [];
		const result = resolveWisp(config(), null, {
			generate: () => 'wss://native.test/wisp/',
			ping: vi.fn(),
			Socket,
			signal: controller.signal,
			onProgress: p => phases.push(p.phase)
		}).then(
			() => null,
			error => error
		);
		controller.abort();
		expect((await result).name).toBe('AbortError');
		expect(socket.close).toHaveBeenCalledOnce();
		expect(urls).toEqual(['wss://native.test/wisp/']);
		expect(phases).toEqual(['cloudflare', 'cancelled']);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('generates only within explicitly supplied domain configuration', () => {
		expect(generateWisp(['example.test'])).toMatch(
			/^wss:\/\/[a-z0-9]+\.example\.test\.cdn\.cloudflare\.net\/wisp\/$/
		);
		expect(() => generateWisp([])).toThrow();
		expect(() => generateWisp(['user:secret@bad'])).toThrow();
	});
	it('closes socket and clears timeout after reachability success', async () => {
		vi.useFakeTimers();
		let socket!: EventTarget & { close: ReturnType<typeof vi.fn> };
		vi.stubGlobal(
			'WebSocket',
			class extends EventTarget {
				close = vi.fn();
				constructor() {
					super();
					socket = this;
				}
			}
		);
		const result = probeWisp('wss://candidate.test/');
		socket.dispatchEvent(new Event('open'));
		expect(await result).toBe(true);
		expect(socket.close).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
	});
});
