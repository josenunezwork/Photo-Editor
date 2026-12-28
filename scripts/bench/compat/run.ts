/**
 * Compatibility bench: does each corpus file open and export correctly through the editor's real
 * project folder-import path? Starts a Vite dev server of this checkout on a free port
 * (strictPort), drives the editor modules in headless Chromium, decodes the exports again with
 * independent decoders (pngjs, jpeg-js), and scores against `tests/fixtures/compat/manifest.json`.
 *
 *   npx vite-node scripts/bench/compat/run.ts [-- --baseline] [-- --only <file>]
 *
 * Prints a per-file table, ranked failure classes and `SCORE <passed>/<total> (<pct>%)` for the
 * headline surface (Chromium folder pick, `handle`) and the no-handle surface (`snapshot`).
 * Receipt: `.tmp/bench/compat/receipt-<stamp>.json`; `--baseline` also writes
 * `docs/bench/compat/baseline.json`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { createServer, type ViteDevServer } from 'vite';

import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';
import { loopbackOnlyProxy, startEgressSink, type EgressSink } from '../../cli/loopbackEgress';
import { HARNESS_MODULES, harnessRun, harnessWarm, type HarnessResult, type Surface } from './harness';
import { refuseHeldOutPath, validateManifest, type CompatManifest } from './manifest';
import { aggregate, formatReport, HARNESS_ERROR_PREFIX, judgeFile, type ExportObservation, type OpenObservation, type Pixels, type ScoredFile, type SurfaceScore } from './score';

const ROOT = resolve(import.meta.dirname, '../../..');
const CORPUS = join(ROOT, 'tests/fixtures/compat');
const OUT = join(ROOT, '.tmp/bench/compat');
const BASELINE = join(ROOT, 'docs/bench/compat/baseline.json');
const SURFACES: readonly Surface[] = ['handle', 'snapshot'];
const PER_FILE_TIMEOUT_MS = 90_000;

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function decodeExport(format: 'png' | 'jpeg', bytes: Buffer): Pixels {
  if (format === 'png') {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  // The corpus has one 96-megapixel file; raise jpeg-js's default memory cap for it.
  const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 200, maxMemoryUsageInMB: 2048 });
  return { width: img.width, height: img.height, data: img.data };
}

function toObservations(result: HarnessResult): { open: OpenObservation; exports: ExportObservation[] } {
  const open: OpenObservation = {
    ingestable: result.ingestable,
    added: result.added === true,
    ...(result.skipReason !== undefined ? { skipReason: result.skipReason } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(result.refWidth !== undefined ? { refWidth: result.refWidth, refHeight: result.refHeight } : {}),
    ...(result.layerCount !== undefined ? { layerCount: result.layerCount } : {}),
    ...(result.pixels ? {
      pixels: {
        width: result.pixels.width,
        height: result.pixels.height,
        data: new Uint8Array(Buffer.from(result.pixels.b64, 'base64')),
        ...(result.pixels.fullWidth !== undefined ? { fullWidth: result.pixels.fullWidth, fullHeight: result.pixels.fullHeight } : {}),
      },
    } : {}),
    ...(result.openError !== undefined ? { openError: result.openError } : {}),
  };
  const exports = (result.exports ?? []).map((ex): ExportObservation => {
    if (!ex.b64) return { format: ex.format, error: ex.error ?? 'no file' };
    try {
      return { format: ex.format, pixels: decodeExport(ex.format, Buffer.from(ex.b64, 'base64')) };
    } catch (error) {
      return { format: ex.format, error: 'exported file did not decode: ' + (error instanceof Error ? error.message : String(error)) };
    }
  });
  return { open, exports };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined;
  refuseHeldOutPath(CORPUS);
  const manifest = JSON.parse(readFileSync(join(CORPUS, 'manifest.json'), 'utf8')) as CompatManifest;
  const problems = validateManifest(manifest);
  if (problems.length > 0) throw new Error('manifest invalid:\n' + problems.join('\n'));
  const entries = manifest.files.filter((e) => !only || e.file === only);
  const radius = manifest.chart.sampleRadius;

  mkdirSync(OUT, { recursive: true });
  const port = await freePort();
  let server = null as ViteDevServer | null;
  let browser = null as Browser | null;
  let egressSink = null as EgressSink | null;
  const results: Record<Surface, ScoredFile[]> = { handle: [], snapshot: [] };
  const started = Date.now();
  try {
    server = await createServer({
      // The app's own config: its codec plugins (the JPEG export encoder, shared codec workers) are part of the real path.
      configFile: join(ROOT, 'vite.config.ts'),
      root: ROOT,
      cacheDir: join(OUT, 'vite-cache'),
      logLevel: 'error',
      server: { host: '127.0.0.1', port, strictPort: true, watch: null },
      plugins: [{
        name: 'compat-bench-page',
        configureServer(vite) {
          vite.middlewares.use((req, res, next) => {
            if (req.url === '/compat-bench.html') {
              res.setHeader('Content-Type', 'text/html');
              res.end('<!doctype html><title>Compat bench</title>');
              return;
            }
            next();
          });
        },
      }],
    });
    await server.listen();
    const origin = `http://127.0.0.1:${port.toString()}`;
    // Only the Vite origin is reachable (blob:/data: never touch the network); everything else goes to a proxy that
    // drops it, with no request interception pausing each module load over CDP (scripts/cli/loopbackEgress.ts).
    egressSink = await startEgressSink();
    browser = await chromium.launch({
      ...headlessLaunchOptions({
        channel: 'chromium',
        args: ['--enable-webgl', '--ignore-gpu-blocklist', '--force-color-profile=srgb', '--disable-background-networking', '--disable-component-update'],
      }),
      proxy: loopbackOnlyProxy(origin, egressSink.port),
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
    await page.goto(origin + '/compat-bench.html');
    // The first imports may make Vite optimise dependencies and reload the page; retry until stable.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await page.evaluate(harnessWarm, [...HARNESS_MODULES]);
        await page.waitForTimeout(1500);
        await page.evaluate(harnessWarm, [...HARNESS_MODULES]);
        break;
      } catch (error) {
        if (attempt >= 4) throw error;
        await page.waitForLoadState('load').catch(() => undefined);
      }
    }

    for (const surface of SURFACES) {
      for (const entry of entries) {
        refuseHeldOutPath(entry.file);
        const b64 = readFileSync(join(CORPUS, entry.file)).toString('base64');
        let result: HarnessResult;
        try {
          result = await Promise.race([
            page.evaluate(harnessRun, { name: entry.file, b64, surface }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), PER_FILE_TIMEOUT_MS)),
          ]);
        } catch (error) {
          result = { ingestable: true, added: false, error: HARNESS_ERROR_PREFIX + (error instanceof Error ? error.message.split('\n')[0]! : String(error)) };
        }
        const { open, exports } = toObservations(result);
        const verdict = judgeFile(entry, open, exports, radius);
        results[surface].push({ file: entry.file, category: entry.category, ...verdict });
        process.stderr.write(`[${surface}] ${entry.file}: ${verdict.failure ?? 'pass'}\n`);
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await egressSink?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }

  const scores = Object.fromEntries(SURFACES.map((s) => [s, aggregate(results[s])])) as Record<Surface, SurfaceScore>;
  const labels: Record<Surface, string> = {
    handle: 'handle (Chromium folder pick in Project Detail: ingest keeps a file handle; the photo is decoded when opened and when exported)',
    snapshot: 'snapshot (drop or picker without a file handle: ingest decodes and stores full pixels)',
  };
  for (const s of [...SURFACES].reverse()) console.log(formatReport(labels[s], results[s], scores[s]) + '\n');

  let commit = 'unknown';
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }
  const receipt = {
    version: 1,
    commit,
    ranAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    corpus: 'tests/fixtures/compat/manifest.json',
    files: entries.length,
    headline: 'handle',
    surfaces: Object.fromEntries(SURFACES.map((s) => [s, { label: labels[s], score: scores[s], files: results[s] }])),
  };
  const stamp = receipt.ranAt.replace(/[:.]/g, '-');
  writeFileSync(join(OUT, `receipt-${stamp}.json`), JSON.stringify(receipt, null, 1) + '\n');
  if (args.includes('--baseline')) {
    mkdirSync(join(ROOT, 'docs/bench/compat'), { recursive: true });
    writeFileSync(BASELINE, JSON.stringify(receipt, null, 1) + '\n');
  }
  const h = scores.handle;
  console.log(`receipt .tmp/bench/compat/receipt-${stamp}.json`);
  console.log(`SCORE ${h.passed.toString()}/${h.total.toString()} (${(h.total ? (100 * h.passed) / h.total : 0).toFixed(1)}%)`);
}

await main();
