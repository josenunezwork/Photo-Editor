import { chromium } from 'playwright';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demand } from '../../productFeatures/contract';
import { openServer } from './source';
import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';

/** One native process, fresh disposable storage/context per target, no shared editor documents. */
export async function openEditor(checkStop: () => void) {
  const server = await openServer(checkStop);
  let profile: string | undefined;
  const args = ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-background-networking', '--disable-component-update', '--disable-default-apps'];
  let persistent: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  const close = async () => {
    try { await persistent?.close(); }
    finally { try { if (profile) await rm(profile, { recursive: true, force: true }); } finally { await server.close(); } }
  };
  try {
    profile = await mkdtemp(join(await realpath(tmpdir()), 'feature-working-set-'));
    persistent = await chromium.launchPersistentContext(profile, { ...headlessLaunchOptions({ channel: 'chromium', args }),
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      serviceWorkers: 'block', viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
    const browser = persistent.browser()!, cdp = await browser.newBrowserCDPSession();
    const gpu = await cdp.send('SystemInfo.getInfo'), version = await cdp.send('Browser.getVersion');
    const renderer = String(gpu.gpu.auxAttributes?.glRenderer ?? '');
    demand(renderer.includes('Metal') && !renderer.includes('SwiftShader'), 'actual CDP renderer is not qualified Metal');
    const environment = { ...server.identity, backend: 'metal', renderer, version: version.product, args, deviceScaleFactor: 1, node: process.version };
    let contexts = 0, closedContexts = 0, peakHeap = 0;
    const target = async () => {
      checkStop();
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
      contexts++;
      const blocked: string[] = [], errors: string[] = [];
      const closeTarget = async () => { await context.close(); closedContexts++; };
      try {
        await context.route('**/*', route => {
          if (new URL(route.request().url()).origin === server.url) return route.continue();
          blocked.push(route.request().url()); return route.abort();
        });
        const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
        await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.locator('input[type="file"][accept*=".gimpshop"]').waitFor({ state: 'attached', timeout: 60000 });
        const assert = async () => {
          const session = await context.newCDPSession(page);
          const heap = await session.send('Runtime.getHeapUsage'); peakHeap = Math.max(peakHeap, heap.usedSize);
          await session.detach(); checkStop();
          demand(!blocked.length && !errors.length, `editor transport/runtime refused: ${[...blocked, ...errors].join('; ')}`);
        };
        await assert(); return { page, assert, close: closeTarget };
      } catch (error) { await closeTarget(); throw new Error(`${String(error)}; runtime: ${[...blocked, ...errors].join('; ')}`); }
    };
    return { environment, target, close, verify: server.verify,
      counts: () => ({ nativeBrowserLaunches: 1, ownedServers: 1, targetContexts: contexts, closedContexts, peakSampledTargetJsHeapBytes: peakHeap }) };
  } catch (error) { await close(); throw error; }
}
