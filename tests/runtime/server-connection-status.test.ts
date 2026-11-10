// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
	createServerConnectionStatus,
	createServerConnectionStartup
} from '../../src/runtime/serverConnectionStatus';
import type { EndpointProgress } from '../../src/runtime/endpoint-fallback';

afterEach(() => {
	document.body.innerHTML = '';
	vi.useRealTimers();
});

it('shows accessible generating elapsed status in the outer DOM before app readiness', () => {
	vi.useFakeTimers();
	const status = createServerConnectionStatus(document);
	status.update({
		phase: 'generating',
		attempt: 3,
		elapsedMs: 18000,
		budgetMs: 120000
	});
	expect(
		document.querySelector('[role=status]')?.getAttribute('aria-live')
	).toBe('polite');
	expect(document.body.textContent).toContain('18s / 120s');
	vi.advanceTimersByTime(1000);
	expect(document.body.textContent).toContain('19s / 120s');
	status.dispose();
	status.update({ phase: 'failed', attempt: 1, elapsedMs: 0 });
	expect(document.querySelector('[role=status]')).toBeNull();
	expect(vi.getTimerCount()).toBe(0);
});

it('mounts in the XHTML body of an SVG independently of shadow-scoped queries', () => {
	const doc = new DOMParser().parseFromString(
		'<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><div id="app-host"/></body></foreignObject></svg>',
		'image/svg+xml'
	);
	doc.querySelector = () => null;
	const status = createServerConnectionStatus(doc);
	status.update({ phase: 'cloudflare', attempt: 1, elapsedMs: 0 });
	const body = doc.getElementsByTagNameNS(
		'http://www.w3.org/1999/xhtml',
		'body'
	)[0];
	expect(body.textContent).toContain('Connecting');
	expect(body.firstElementChild?.nextElementSibling?.namespaceURI).toBe(
		'http://www.w3.org/1999/xhtml'
	);
	status.dispose();
});

it('shares duplicate startup, aborts Retry and fences stale progress/results', async () => {
	const runs: {
		signal: AbortSignal;
		progress(p: EndpointProgress): void;
		finish(value: string): void;
	}[] = [];
	const installed: string[] = [];
	const discarded: string[] = [];
	const startup = createServerConnectionStartup(
		document,
		({ signal, onProgress }) =>
			new Promise<string>(finish => {
				runs.push({ signal, progress: onProgress, finish });
			}),
		value => {
			installed.push(value);
		},
		value => {
			discarded.push(value);
		}
	);
	const first = startup.start();
	expect(startup.start()).toBe(first);
	expect(runs).toHaveLength(1);
	expect(document.body.textContent).toContain('Connecting');
	const second = startup.retry();
	expect(runs[0].signal.aborted).toBe(true);
	runs[0].progress({ phase: 'failed', attempt: 1, elapsedMs: 0 });
	runs[0].finish('stale');
	await first;
	expect(document.body.textContent).toContain('Connecting');
	expect(installed).toEqual([]);
	expect(discarded).toEqual(['stale']);
	runs[1].finish('fresh');
	await second;
	expect(installed).toEqual(['fresh']);
	expect(document.querySelector('[role=status]')).toBeNull();
	startup.dispose();
});

it('terminal failure exposes explicit Retry without an automatic second run or failed save', async () => {
	let attempts = 0;
	const saved: string[] = [];
	const startup = createServerConnectionStartup(
		document,
		async () => {
			if (++attempts === 1) throw new Error('deadline');
			return 'reachable';
		},
		value => {
			saved.push(value);
		}
	);
	await startup.start();
	expect(attempts).toBe(1);
	expect(saved).toEqual([]);
	expect(document.body.textContent).toContain('Could not connect');
	const button = document.querySelector('button')!;
	button.click();
	button.click();
	await startup.start();
	expect(attempts).toBe(2);
	expect(saved).toEqual(['reachable']);
	startup.dispose();
});
