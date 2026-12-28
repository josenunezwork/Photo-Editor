/**
 * Formats scoreboard: does each file in `tests/fixtures/formats/` open through the editor's own
 * open path with the right size, orientation, pixels and layers, and survive a PNG export and
 * re-open? Starts a Vite dev server of this checkout on a free port, drives the modules in
 * headless Chromium, and prints one line per file plus `SCORE <passed>/<total>`.
 *
 *   npx vite-node scripts/formats/score.ts
 */
import { readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';

import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { FORMATS_HARNESS_MODULES, formatsHarnessRun, type FormatsHarnessResult } from './harness';
import { formatScoreLine, judgeFormat, type FormatObservation, type FormatVerdict } from './judge';
import { CORPUS } from './pattern';

const ROOT = resolve(import.meta.dirname, '../..');
const DIR = join(ROOT, 'tests/fixtures/formats');

/** What Chromium reports as `File.type` for a picked file with this extension on macOS. */
const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif',
  heic: 'image/heic', tif: 'image/tiff', psd: 'image/vnd.adobe.photoshop',
};

function freePort(): Promise<number> {
  return new Promise((done, reject) => {
    const srv = createNetServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => done(port));
    });
  });
}

function observe(result: FormatsHarnessResult): FormatObservation {
  const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));
  const rt = result.roundTrip;
  return {
    ...result,
    pixels: result.pixels ? bytes(result.pixels) : undefined,
    roundTrip: rt === undefined ? undefined : 'error' in rt ? rt : { width: rt.width, height: rt.height, pixels: bytes(rt.pixels) },
  };
}

async function main(): Promise<void> {
  const port = await freePort();
  let server = null as ViteDevServer | null;
  let browser = null as Browser | null;
  const verdicts: FormatVerdict[] = [];
  try {
    server = await createServer({
      configFile: join(ROOT, 'vite.config.ts'),
      root: ROOT,
      cacheDir: join(ROOT, '.tmp/formats/vite-cache'),
      logLevel: 'error',
      server: { host: '127.0.0.1', port, strictPort: true, watch: null },
      plugins: [{
        name: 'formats-score-page',
        configureServer(vite) {
          vite.middlewares.use((req, res, next) => {
            if (req.url !== '/formats-score.html') { next(); return; }
            res.setHeader('Content-Type', 'text/html');
            res.end('<!doctype html><title>Formats score</title>');
          });
        },
      }],
    });
    await server.listen();
    const origin = `http://127.0.0.1:${String(port)}`;
    browser = await chromium.launch(headlessLaunchOptions({ channel: 'chromium', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--force-color-profile=srgb'] }));
    const context = await browser.newContext();
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('blob:') || url.startsWith('data:') || new URL(url).origin === origin) return route.continue();
      return route.abort();
    });
    const page = await context.newPage();
    await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
    await page.goto(origin + '/formats-score.html');
    // The first imports may make Vite optimise dependencies and reload the page; retry until stable.
    const warm = async (modules: readonly string[]) => {
      for (const m of modules) await ((0, eval)(`import(${JSON.stringify(m)})`) as Promise<unknown>);
    };
    for (let attempt = 0; ; attempt += 1) {
      try {
        await page.evaluate(warm, [...FORMATS_HARNESS_MODULES]);
        await page.waitForTimeout(1500);
        await page.evaluate(warm, [...FORMATS_HARNESS_MODULES]);
        break;
      } catch (error) {
        if (attempt >= 4) throw error;
        await page.waitForLoadState('load').catch(() => undefined);
      }
    }
    for (const entry of CORPUS) {
      const ext = entry.file.split('.').pop()!.toLowerCase();
      const b64 = readFileSync(join(DIR, entry.file)).toString('base64');
      let result: FormatsHarnessResult;
      try {
        result = await page.evaluate(formatsHarnessRun, { name: entry.file, type: MIME[ext] ?? '', b64 });
      } catch (error) {
        result = { routed: 'image', error: 'harness: ' + (error instanceof Error ? error.message.split('\n')[0]! : String(error)) };
      }
      const verdict = judgeFormat(entry, observe(result));
      verdicts.push(verdict);
      console.log(`${verdict.failure === null ? 'PASS' : 'FAIL'}  ${entry.file.padEnd(24)} ${(verdict.failure ?? '').padEnd(18)} ${verdict.detail}`);
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
  console.log(formatScoreLine(verdicts));
}

await main();
