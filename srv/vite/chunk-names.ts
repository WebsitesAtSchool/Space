// Project-owned build helper; deliberately no sibling-checkout imports.
// Opaque, seed-derived chunk-group tokens: a detector scanning built output
// sees no library/vendor naming. Same derive style as production-obfuscation's
// token allocation, but kinds are few and fixed, so no collision loop is
// needed — uniqueness across kinds is pinned by tests/build/chunk-naming.test.ts.
import { createHmac } from 'node:crypto';

export function spaceChunkName(kind: string, seed: string): string {
	const digest = createHmac('sha256', seed).update(`chunk:${kind}`).digest('hex');
	const lead = 'abcdefghijklmnopqrstuvwxyz'[parseInt(digest.slice(0, 2), 16) % 26];
	const tail = BigInt(`0x${digest.slice(2, 10)}`).toString(36).padStart(7, '0');
	return lead + tail;
}
