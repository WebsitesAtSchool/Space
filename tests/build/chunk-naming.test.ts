import { expect, test } from 'vitest';
import { spaceChunkName } from '../../srv/vite/chunk-names';

// Eight kinds: the four vendor groups, the `main`/`newtab` entry keys (both
// emitted under /assets/, so both are tokenized), and the shared `ads` /
// `useLocalStorage` chunks. The `rolldown-runtime` chunk name is fixed by
// rolldown internally and is not configurable via rolldownOptions; it matches
// no §7.1 detector pattern, so it is deliberately left untokenized.
const KINDS = [
	'main',
	'newtab',
	'vendor-react',
	'vendor-motion',
	'vendor-lucide',
	'vendor-utils',
	'ads',
	'useLocalStorage'
];

// §7.1 detector words; tokens must neither equal nor contain any of them.
const DETECTOR_WORDS = [
	'scramjet',
	'uv',
	'baremux',
	'bare',
	'rammerhead',
	'wisp',
	'libcurl',
	'epoxy',
	'fern'
];

test('chunk tokens match the opaque-name shape', () => {
	for (const kind of KINDS)
		expect(spaceChunkName(kind, 'space-dev')).toMatch(/^[a-z][a-z0-9]{5,7}$/);
});

test('chunk tokens are deterministic for a fixed seed', () => {
	for (const kind of KINDS) {
		const first = spaceChunkName(kind, 'space-dev');
		expect(spaceChunkName(kind, 'space-dev')).toBe(first);
		expect(spaceChunkName(kind, 'space-dev')).toBe(spaceChunkName(kind, 'space-dev'));
	}
});

test('chunk tokens differ across kinds and seeds', () => {
	const tokens = KINDS.map(kind => spaceChunkName(kind, 'space-dev'));
	expect(new Set(tokens).size).toBe(KINDS.length);
	for (const kind of KINDS)
		expect(spaceChunkName(kind, 'other-seed')).not.toBe(spaceChunkName(kind, 'space-dev'));
});

test('no chunk token equals or contains a §7.1 detector word', () => {
	for (const kind of KINDS) {
		const token = spaceChunkName(kind, 'space-dev').toLowerCase();
		for (const word of DETECTOR_WORDS) expect(token).not.toContain(word);
	}
});
