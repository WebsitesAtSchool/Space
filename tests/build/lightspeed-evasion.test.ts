import { expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  auditDistTree,
  formatAuditReport
} from '../../srv/vite/lightspeed-audit';

// Dist-level Lightspeed evasion gate: the BUILT output must produce zero hits
// against the Lightspeed Helper 1.5.4.1796327826 detector patterns (handoff
// §7.1/T11). Skips — never passes vacuously — when the dist has not been built.

// Vitest runs from the repo root (same precedent as tests/decoy-gate.test.ts).
const distDir = join(process.cwd(), 'dist');
const distIndex = join(distDir, 'index.html');

// Space's shell is emitted at the dist root.
const FERN_ASSET_NAMING =
  /^assets\/(main|index|setup|proxy|transport)-[^/?#]+\.(?:js|css)$/;

it('built dist carries zero Lightspeed Helper detector hits', { timeout: 300_000 }, async ctx => {
  if (!existsSync(distIndex)) {
    ctx.skip(
      `dist/index.html not found — build the project first (npm run build); dist-level Lightspeed audit skipped`
    );
  }
  const report = await auditDistTree(distDir);
  // Any baremux-pattern hit kind other than setTransport( is already enforced
  // as a violation inside auditDistTree; here we assert the full scrub. The
  // gate FAILS (never downgrades to a skip) while the on-disk dist carries
  // detector hits. Per the handoff's reading guide (§7.1 "How to read the
  // output"), any raw hit on the fresh, post-hardening dist is something to
  // explain or remove: either a genuine detector signal (a real scrub gap) or
  // an over-broad scan surface needing a controller ruling.
  const message = [
    'Lightspeed evasion gate: dist/ carries Lightspeed Helper detector hits.',
    'Any hit is something to explain or remove (handoff §7.1 reading guide):',
    'this gate verifies the fresh dist/ against the Lightspeed Helper',
    '1.5.4.1796327826 detector patterns (docs/evasion-handoff-2026-12-09.md §7.1/T11).',
    formatAuditReport(report)
  ].join('\n');
  expect(report.violations, message).toEqual([]);
  expect(Array.isArray(report.reserved)).toBe(true);
  // Post-fix reality (fix round 1): the vendored epoxy wasm-bindgen glue under
  // ep/ produces /epoxy.*transport/ baremux-code hits that the Helper cannot
  // see (dynamic module import; CODE detectors read src-less <script>
  // textContent only — see EPOXY_GLUE_ALLOWLIST in srv/vite/lightspeed-audit.ts).
  // Those are reported in report.allowed; guard the allowlist's scope so it
  // can never silently grow beyond the adjudicated surface.
  for (const entry of report.allowed) {
    expect(entry.file.startsWith('ep/'), `${entry.file} outside ep/`).toBe(
      true
    );
    expect(entry.rule).toBe('baremux-code');
    expect(entry.detail).toContain('epoxy.*transport');
  }
});

it('real dist asset names carry no Fern source naming scheme', async ctx => {
  if (!existsSync(distIndex)) {
    ctx.skip(
      `dist/index.html not found — build the project first (npm run build); dist asset-name check skipped`
    );
  }
  // Fast pin of the Space-specific fern-asset-naming rule over the real
  // dist's asset names (the full audit enforces the same rule tree-wide).
  const names = await readdir(join(distDir, 'assets'), {
    withFileTypes: true
  });
  const offenders = names
    .filter(entry => entry.isFile())
    .map(entry => `assets/${entry.name}`)
    .filter(name => FERN_ASSET_NAMING.test(name));
  expect(offenders).toEqual([]);
});
