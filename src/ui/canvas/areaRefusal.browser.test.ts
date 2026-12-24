import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from '@playwright/test';

import { startModuleBrowser } from '@/test/moduleBrowser';

type Fixture = typeof import('./areaRefusal.browserFixture');
const FIXTURE = '/src/ui/canvas/areaRefusal.browserFixture.ts';

describe('an adjustment area the graphics card refuses', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  let page: Page;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    page = await host.browser.newPage();
    await page.goto(host.url);
    await page.addScriptTag({ url: FIXTURE, type: 'module' });
    await page.waitForFunction(() => '__areaRefusal' in window);
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  const run = <K extends 'screenRows' | 'unlistedReads' | 'readRows' | 'appRows'>(name: K) => page.evaluate(
    (key) => (window as unknown as { __areaRefusal: Fixture }).__areaRefusal[key]() as unknown, name) as Promise<Awaited<ReturnType<Fixture[K]>>>;

  it('leaves that frame on the screen without the adjustment, throws nothing, and draws it on the next frame', async () => {
    const rows = await run('screenRows');
    expect(rows).toHaveLength(12);
    for (const row of rows) expect(row).toEqual({ ...row, refusals: 1, plain: true, retried: true, differs: true, error: 0 });
  }, 60_000);

  it('fails every read that cannot draw it, after one more try, and never hands out the picture without it', async () => {
    expect(await run('unlistedReads')).toEqual([]);
    const rows = await run('readRows');
    for (const row of rows) expect(row).toEqual({ ...row, readable: true, once: true, refused: true, always: true, after: true });
  }, 60_000);

  it('makes Export and Flatten Image fail with a message, and both work once there is memory again', async () => {
    const failed = { toasts: ['error'], files: 0 };
    expect(await run('appRows')).toEqual({
      refused: { export: failed, exportAgain: failed, flatten: failed, unchanged: true },
      after: { export: { toasts: ['success'], files: 1 }, flatten: { toasts: ['success'], files: 0 } },
      effects: 0, whole: true,
    });
  }, 60_000);
});
