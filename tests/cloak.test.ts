import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const settings = vi.hoisted(() => new Map<string, string>());
vi.mock('../src/hooks/useLocalStorage', () => ({
	readSetting: async (key: string, fallback: string) => settings.get(key) ?? fallback
}));
import { applyCloak, resolveCloak } from '../src/lib/cloak';

let dom: JSDOM;
beforeEach(() => {
	settings.clear();
	dom = new JSDOM('<!doctype html><title>Dashboard</title>', { url: 'http://localhost/' });
	vi.stubGlobal('window', dom.window);
	vi.stubGlobal('document', dom.window.document);
	vi.stubGlobal('Image', dom.window.Image);
});
afterEach(() => {
	dom.window.close();
	vi.unstubAllGlobals();
});

describe('document title restoration', () => {
	it('keeps the shell entry title through default runtime initialization', async () => {
		const entry = new JSDOM(readFileSync('index.html', 'utf8'));
		expect(entry.window.document.title).toBe('Dashboard');
		entry.window.close();
		await applyCloak('None');
		expect(document.title).toBe('Dashboard');
	});

	it('restores each document original title after a preset is switched off', async () => {
		await applyCloak('Desmos');
		expect(document.title).toBe('Desmos | Graphing Calculator');
		await applyCloak('None');
		expect(document.title).toBe('Dashboard');
		const newtab = document.implementation.createHTMLDocument('New Tab');
		vi.stubGlobal('document', newtab);
		await applyCloak('Desmos');
		await applyCloak('None');
		expect(newtab.title).toBe('New Tab');
		expect(dom.window.document.title).toBe('Dashboard');
	});

	it('preserves custom titles and restores the original when disabled', async () => {
		settings.set('customCloakTitle', 'My workspace');
		await applyCloak('Custom');
		expect(document.title).toBe('My workspace');
		await applyCloak('None');
		expect(document.title).toBe('Dashboard');
	});

	it('uses Dashboard when a custom title is empty', async () => {
		expect((await resolveCloak('Custom'))?.title).toBe('Dashboard');
	});

	it('restores a delegated parent own title rather than the child title', async () => {
		const frame = document.createElement('iframe');
		document.body.appendChild(frame);
		frame.contentDocument!.title = 'New Tab';
		vi.stubGlobal('window', frame.contentWindow);
		vi.stubGlobal('document', frame.contentDocument);
		await applyCloak('Desmos');
		expect(dom.window.document.title).toBe('Desmos | Graphing Calculator');
		await applyCloak('None');
		expect(dom.window.document.title).toBe('Dashboard');
		expect(frame.contentDocument!.title).toBe('New Tab');
	});
});
