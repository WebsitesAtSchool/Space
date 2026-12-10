import { test, expect } from '@playwright/test';
import { acceptanceFixture } from '../fixtures/serve.mjs';

// Production keeps its closed shadow root. The older UI suite uses CSS locators
// through that root and cannot observe it; never open the root to pass a test.
for (const entry of ['html', 'svg']) {
  test(`production ${entry}: real app controller, Wisp, cookies, storage and reload`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    const fixture = await acceptanceFixture({ entry, ...(process.env.SPACE_E2E_DIST ? { outputDir: process.env.SPACE_E2E_DIST } : {}) });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(config => { (window as any).__SPACE_RUNTIME_CONFIG__ = config; }, { ...fixture.spaceConfig, wispUrl: fixture.wispUrl, apiOrigin: null });
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.routeWebSocket(/wss?:\/\/(?!127\.0\.0\.1)/, socket => socket.close());
    try {
      await page.goto(fixture.url);
      await expect.poll(async () => {
        for (const frame of page.frames())
          if (await frame.evaluate(() => (window as any).proxy?.mode === 'standalone')) return true;
        return false;
      }, { timeout: 30000 }).toBe(true);
      const app = (await Promise.all(page.frames().map(async frame => await frame.evaluate(() => (window as any).proxy?.mode === 'standalone') ? frame : null))).find(Boolean)!;
      await app.evaluate(async url => {
        const iframe = document.createElement('iframe');
        (window as any).productionFixtureFrame = iframe;
        document.body.appendChild(iframe);
        await (window as any).proxy.navigate(iframe, url);
      }, fixture.gameUrl);
      await expect.poll(async () => {
        for (const frame of app.childFrames())
          if ((await frame.locator('#asset').textContent({ timeout: 300 }).catch(() => ''))?.trim() === 'controlled binary-independent asset') return true;
        return false;
      }, { timeout: 30000 }).toBe(true);
      const game = (await Promise.all(app.childFrames().map(async frame => await frame.locator('#asset').count() ? frame : null))).find(Boolean)!;
      expect(fixture.requests.some(request => request.kind === 'wisp')).toBe(true);
      expect(fixture.requests.some(request => request.path === '/game/asset.txt')).toBe(true);
      await game.evaluate(() => { document.cookie = 'production_smoke=yes;path=/'; localStorage.setItem('production_smoke', 'yes'); });
      await Promise.all([game.waitForNavigation({ waitUntil: 'domcontentloaded' }), game.evaluate(() => location.reload())]);
      await expect(game.locator('#asset')).toHaveText('controlled binary-independent asset');
      expect(await game.evaluate(() => document.cookie)).toContain('production_smoke=yes');
      expect(await game.evaluate(() => localStorage.getItem('production_smoke'))).toBe('yes');
      await app.evaluate(async url => { await (window as any).proxy.navigate((window as any).productionFixtureFrame, url); }, fixture.gameUrl.replace('/index.html', '/second'));
      await expect(game.locator('#level')).toHaveText('second');
      expect(errors).toEqual([]);
    } finally {
      const frames = await Promise.all(page.frames().map(async frame => ({ url: frame.url(), body: await frame.locator('body').textContent({ timeout: 500 }).catch(() => null) })));
      await testInfo.attach('production-navigation-evidence', { body: JSON.stringify({ errors, requests: fixture.requests, frames }, null, 2), contentType: 'application/json' });
      await fixture.close();
    }
  });
}

// Exercise public host contracts using the installed host controllers/adapters,
// without reaching through (or opening) production's private shadow root.
for (const host of ['Nebula', 'Daydream']) {
  for (const entry of ['html', 'svg']) {
    test(`production ${host} ${entry}: delegated navigation and fail-closed adapter loss`, async ({ page }, testInfo) => {
      test.setTimeout(90000);
      const fixture = await acceptanceFixture({ host, entry, ...(process.env.SPACE_E2E_DIST ? { outputDir: process.env.SPACE_E2E_DIST } : {}) });
      const errors: string[] = [];
      const workers: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('worker', worker => workers.push(worker.url()));
      await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await page.routeWebSocket(/wss?:\/\/(?!127\.0\.0\.1)/, socket => socket.close());
      try {
        await page.goto(fixture.url);
        await expect.poll(async () => {
          for (const frame of page.frames())
            if (await frame.evaluate(() => (window as any).proxy?.mode === 'delegated')) return true;
          return false;
        }, { timeout: 30000 }).toBe(true);
        const app = (await Promise.all(page.frames().map(async frame => await frame.evaluate(() => (window as any).proxy?.mode === 'delegated') ? frame : null))).find(Boolean)!;
        expect(await app.evaluate(() => !!(window as any).proxy.local)).toBe(false);
        await app.evaluate(async url => {
          const iframe = document.createElement('iframe');
          (window as any).productionFixtureFrame = iframe;
          document.body.appendChild(iframe);
          await (window as any).proxy.navigate(iframe, url);
        }, fixture.gameUrl);
        // Delegated navigate intentionally navigates the calling document via
        // its host controller, rather than starting a second local controller.
        const game = app;
        await expect(game.locator('#asset')).toHaveText('controlled binary-independent asset', { timeout: 30000 });
        await game.evaluate(() => { document.cookie = 'production_host=yes;path=/'; localStorage.setItem('production_host', 'yes'); });
        await Promise.all([game.waitForNavigation({ waitUntil: 'domcontentloaded' }), game.evaluate(() => location.reload())]);
        await expect(game.locator('#asset')).toHaveText('controlled binary-independent asset');
        expect(await game.evaluate(() => document.cookie)).toContain('production_host=yes');
        expect(await game.evaluate(() => localStorage.getItem('production_host'))).toBe('yes');
        expect(fixture.requests.some(request => request.kind === 'host-transport' && request.url.includes('/game/asset.txt'))).toBe(true);
        expect(fixture.requests.some(request => request.kind === 'wisp')).toBe(false);
        expect(workers).toEqual([]);
        // Restore a fresh Space document through the real host frame API before
        // checking adapter loss; the game document does not expose Space APIs.
        await page.evaluate(url => (window as any).frame.go(url), `${fixture.sourceOrigin}/index.${entry}?view=games`);
        await expect.poll(() => app.evaluate(() => (window as any).proxy?.mode), { timeout: 30000 }).toBe('delegated');
        await page.evaluate(() => (window as any).disposeAdapter());
        expect(await app.evaluate(async url => {
          try {
            await (window as any).proxy.navigate(document.createElement('iframe'), url);
            return false;
          } catch { return true; }
        }, fixture.gameUrl + '/lost')).toBe(true);
        expect(errors).toEqual([]);
      } finally {
        await testInfo.attach('production-host-evidence', { body: JSON.stringify({ host, entry, errors, workers, requests: fixture.requests }, null, 2), contentType: 'application/json' });
        await fixture.close();
      }
    });
  }
}
