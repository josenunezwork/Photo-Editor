/**
 * Measures every way the app enlarges a photo against ground truth:
 * 20 film photos (10 `work` for tuning, 10 `sealed` for final check) shrunk to 1/2, 1/3, and 1/4
 * (half also saved as JPEG 80), enlarged in the running app, and compared with the original photo:
 * difference (RMSE, PSNR, GMSD apart), edge steepness, rims beside edges, stairs on slanted lines,
 * flat-area grain, invented texture, and small-letter readability.
 *
 *   npx vite-node scripts/score/enlarge.ts -- --url http://127.0.0.1:8455/ --half work --method detail
 *   … --method smooth | hard | export | detail | ask | all
 *   … --half work | sealed
 *   … --scale 2 | 3 | 4
 *   … --only <regex>
 *   … --letters              also runs small-letter readability checks
 *   … --speed                also times 2 MP doubled to 8 MP + UI standstill for each method
 *   … --crops <px>           with --out, saves 100% PNG crops (small, method, truth) from the running app
 *   … --out <folder>         writes `cases.json` (and PNG crops when `--crops` is set)
 *   … --read <folder>        prints the table of an earlier run without a browser
 *   … --pages 2              browser tabs side by side
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import {
  enlargeCases,
  ENLARGE_METHODS,
  type EnlargeCase,
  type EnlargeHalf,
  type EnlargeMethod,
  type EnlargeScale,
} from './enlargeCases';
import type { EnlargeReading, LetterReading } from './enlargeMeasure';
import type * as InPage from './enlargePage';
import { closePhoto, idle, option } from './runInApp';

declare global {
  interface Window {
    enlargeScore: typeof InPage;
  }
}

const hasFlag = (name: string): boolean => process.argv.includes(name);

const url = option('--url') ?? 'http://127.0.0.1:5173/';
const half = option('--half') as EnlargeHalf | undefined;
const methodArg = option('--method') ?? 'detail';
const scaleArg = option('--scale') ? (Number(option('--scale')) as EnlargeScale) : undefined;
const only = option('--only');
const out = option('--out');
const readDir = option('--read');
const cropSize = option('--crops') ? Number(option('--crops')) : 0;
const pages = Math.max(1, Number(option('--pages') ?? 2));
const patience = Number(option('--patience') ?? 1);
const photosDir = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

for (const candidate of [photosDir, out, readDir]) {
  if (candidate && /(?:holdout|heldout)/iu.test(candidate)) {
    throw new Error('Refused path containing holdout/heldout.');
  }
}

function photoFile(photo: string): string {
  if (/(?:holdout|heldout)/iu.test(photo)) throw new Error(`Refused photo path: ${photo}`);
  const file = join(photosDir, `${photo}.jpg`);
  if (!existsSync(file)) throw new Error(`Missing film photo: ${file}`);
  return file;
}

/** Runs Ask's on-device LiteRT upscaler ("upscale to WxH") and keeps the draft. Returns null on success or refusal text. */
async function runAskUpscale(page: Page, width: number, height: number): Promise<string | null> {
  const words = `upscale to ${String(width)}x${String(height)}`;
  await page.locator('textarea[data-ask-composer="true"]').fill(words);
  await page.locator('[data-testid="drive-ask-send"]').click();
  const startBtn = page.getByRole('button', { name: 'Upscale on This Device', exact: true }).first();
  const keep = page.getByRole('button', { name: 'Keep', exact: true }).first();
  let clickedStart = false;
  let said = '';
  for (const start = Date.now(), quiet = { at: Date.now() }; Date.now() - start < 75_000 * patience; await page.waitForTimeout(100)) {
    if (!clickedStart && await startBtn.isVisible() && await startBtn.isEnabled()) {
      clickedStart = true;
      await startBtn.click();
      quiet.at = Date.now();
      continue;
    }
    if (await keep.isVisible() && await keep.isEnabled()) {
      const steps = await page.evaluate(() => window.__gimpshopDriver!.openDocument!()!.undo.length);
      await keep.click();
      await page.waitForFunction((had) => window.__gimpshopDriver!.openDocument!()!.undo.length > had, steps, { timeout: 60_000 * patience });
      return null;
    }
    const now = (await page.locator('[data-ask-reply="true"], [data-ask-question="true"], [role="alert"]').allInnerTexts()).join(' / ').replace(/\s+/gu, ' ').trim();
    if (now !== said) { said = now; quiet.at = Date.now(); }
    if (said && (/supports source photos up to|could not run|use dimensions|to resize, use image size/iu.test(said) || (!/upscaling on this device/iu.test(said) && Date.now() - quiet.at > 2500 * patience))) break;
  }
  return said || 'no answer';
}

async function applyMethod(page: Page, method: EnlargeMethod, width: number, height: number): Promise<string | null> {
  if (method === 'ask') return runAskUpscale(page, width, height);
  if (method === 'export') return null;
  return page.evaluate(
    async ({ pixels, w, h }) => {
      const run = (await window.gimpshopAutomation!.runEditorCommand({
        id: 'editor.image.image-size',
        parameters: { width: w, height: h, keepShape: false, pixels },
      })) as unknown as { status?: string; reason?: string; message?: string };
      const doc = window.__gimpshopDriver!.openDocument!();
      return doc?.width === w && doc?.height === h ? null : (run.reason ?? run.message ?? run.status ?? 'not enlarged');
    },
    { pixels: method, w: width, h: height },
  );
}

interface CaseResult {
  readonly index: number;
  readonly method: EnlargeMethod;
  readonly case: EnlargeCase;
  readonly error: string | null;
  readonly reading: EnlargeReading | null;
  readonly seconds: number;
  readonly stillMs: number;
}

interface LetterCaseResult {
  readonly method: EnlargeMethod;
  readonly scale: EnlargeScale;
  readonly jpeg80: boolean;
  readonly error: string | null;
  readonly reading: LetterReading | null;
}

interface SpeedResult {
  readonly method: EnlargeMethod;
  readonly error: string | null;
  readonly seconds: number;
  readonly stillMs: number;
}

interface SavedRun {
  readonly results: CaseResult[];
  readonly letterResults: LetterCaseResult[];
  readonly speedResults?: SpeedResult[];
  readonly speedResult?: { readonly method: EnlargeMethod; readonly seconds: number; readonly stillMs: number } | null;
}

async function runOne(page: Page, one: EnlargeCase, method: EnlargeMethod, index: number): Promise<CaseResult> {
  const b64 = readFileSync(photoFile(one.photo)).toString('base64');
  const opened = await page.evaluate((arg) => window.enlargeScore.openShrunk(arg), { photo: b64, one });
  await idle(page, 120);
  await page.evaluate(() => { window.enlargeScore.watch(); });
  const started = Date.now();
  let error: string | null = null;
  let reading: EnlargeReading | null = null;
  if (method === 'export') {
    reading = await page.evaluate(() => window.enlargeScore.runExportResize());
  } else {
    error = await applyMethod(page, method, opened.width, opened.height);
    await idle(page, 100);
    reading = error === null ? await page.evaluate(() => window.enlargeScore.readNow()) : null;
  }
  const seconds = (Date.now() - started) / 1000;
  const stillMs = await page.evaluate(() => window.enlargeScore.stoodStill());
  if (out && cropSize > 0 && reading !== null) {
    const { x, y } = await page.evaluate((sz) => window.enlargeScore.livelyCropOrigin(sz), cropSize);
    const pngs = await page.evaluate((arg) => window.enlargeScore.cropPngs(arg.x, arg.y, arg.size), { x, y, size: cropSize });
    const stem = `${one.photo.replaceAll('/', '_')}-${String(one.scale)}x-${one.jpeg80 ? 'j80' : 'png'}`;
    const cropsDir = join(out, 'crops');
    mkdirSync(cropsDir, { recursive: true });
    writeFileSync(join(cropsDir, `${stem}-small.png`), Buffer.from(pngs.small, 'base64'));
    writeFileSync(join(cropsDir, `${stem}-truth.png`), Buffer.from(pngs.truth, 'base64'));
    writeFileSync(join(cropsDir, `${stem}-${method}.png`), Buffer.from(pngs.now, 'base64'));
  }
  await closePhoto(page);
  return { index, method, case: one, error, reading, seconds, stillMs };
}

function printReport(saved: SavedRun): void {
  const { results, letterResults } = saved;
  const speedResults: SpeedResult[] = saved.speedResults
    ?? (saved.speedResult ? [{ ...saved.speedResult, error: null }] : []);
  const methods = [...new Set(results.map((r) => r.method))];

  console.log('method  half   scale jpg  photo                   rmse  psnr apart steep edges  rims stairs grain  inv   sec still');
  for (const r of results) {
    const tag = `${r.method.padEnd(7)} ${r.case.half.padEnd(6)} ${String(r.case.scale)}x    ${r.case.jpeg80 ? 'j80' : 'png'}  ${r.case.photo.replace('skin/', '').padEnd(22)}`;
    if (!r.reading) {
      console.log(`${tag} FAILED: ${r.error ?? 'unknown'}`);
      continue;
    }
    const m = r.reading;
    console.log(
      `${tag} ${m.rmse.toFixed(2).padStart(5)} ${m.psnr.toFixed(2).padStart(5)} ${m.apart.toFixed(2).padStart(5)} ${m.steep.toFixed(2).padStart(5)} ${(m.edges * 100).toFixed(0).padStart(5)} ${m.rims.toFixed(2).padStart(5)} ${m.stairs.toFixed(2).padStart(6)} ${m.grain.toFixed(2).padStart(5)} ${m.invented.toFixed(2).padStart(4)} ${r.seconds.toFixed(2).padStart(5)} ${Math.round(r.stillMs).toString().padStart(5)}`,
    );
  }

  const avg = (arr: readonly number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const summary: Record<string, unknown> = {};
  console.log('\nSUMMARY (means over completed cases):');
  console.log('method  half   scale  n/of   rmse  psnr apart steep edges  rims stairs grain  inv   sec');
  for (const method of methods) {
    for (const h of [...new Set(results.map((r) => r.case.half))]) {
      for (const s of [...new Set(results.map((r) => r.case.scale))].sort()) {
        const subset = results.filter((r) => r.method === method && r.case.half === h && r.case.scale === s);
        const ok = subset.filter((r) => r.reading !== null);
        const key = `${method}:${h}:${String(s)}x`;
        const stats = {
          n: ok.length,
          of: subset.length,
          rmse: Number(avg(ok.map((r) => r.reading!.rmse)).toFixed(3)),
          psnr: Number(avg(ok.map((r) => r.reading!.psnr)).toFixed(3)),
          apart: Number(avg(ok.map((r) => r.reading!.apart)).toFixed(3)),
          steep: Number(avg(ok.map((r) => r.reading!.steep)).toFixed(3)),
          edges: Number(avg(ok.map((r) => r.reading!.edges)).toFixed(3)),
          rims: Number(avg(ok.map((r) => r.reading!.rims)).toFixed(3)),
          stairs: Number(avg(ok.map((r) => r.reading!.stairs)).toFixed(3)),
          grain: Number(avg(ok.map((r) => r.reading!.grain)).toFixed(3)),
          invented: Number(avg(ok.map((r) => r.reading!.invented)).toFixed(3)),
          seconds: Number(avg(ok.map((r) => r.seconds)).toFixed(3)),
        };
        summary[key] = stats;
        console.log(
          `${method.padEnd(7)} ${h.padEnd(6)} ${String(s)}x    ${`${String(ok.length)}/${String(subset.length)}`.padStart(4)}  ${stats.rmse.toFixed(2).padStart(5)} ${stats.psnr.toFixed(2).padStart(5)} ${stats.apart.toFixed(2).padStart(5)} ${stats.steep.toFixed(2).padStart(5)} ${(stats.edges * 100).toFixed(0).padStart(5)} ${stats.rims.toFixed(2).padStart(5)} ${stats.stairs.toFixed(2).padStart(6)} ${stats.grain.toFixed(2).padStart(5)} ${stats.invented.toFixed(2).padStart(4)} ${stats.seconds.toFixed(2).padStart(5)}`,
        );
      }
    }
  }

  if (letterResults.length > 0) {
    console.log('\nLETTERS:');
    for (const lr of letterResults) {
      console.log(
        `${lr.method.padEnd(7)} ${String(lr.scale)}x ${lr.jpeg80 ? 'j80' : 'png'}  ${lr.reading ? `acc=${(lr.reading.letterAcc * 100).toFixed(1)}% corr=${lr.reading.letterCorr.toFixed(3)} (n=${String(lr.reading.count)})` : `FAILED: ${lr.error}`}`,
      );
    }
  }
  if (speedResults.length > 0) {
    console.log('\nSPEED 2MP->8MP:');
    for (const sr of speedResults) {
      console.log(
        sr.error
          ? `${sr.method.padEnd(7)} FAILED: ${sr.error}`
          : `${sr.method.padEnd(7)} ${sr.seconds.toFixed(2)} s, longest UI standstill ${Math.round(sr.stillMs)} ms`,
      );
    }
  }
  console.log(JSON.stringify({ area: 'enlarge', summary, letters: letterResults, speed: speedResults }));
}

async function main(): Promise<void> {
  if (readDir) {
    printReport(JSON.parse(readFileSync(join(readDir, 'cases.json'), 'utf8')) as SavedRun);
    return;
  }

  const methods: readonly EnlargeMethod[] = methodArg === 'all' ? ENLARGE_METHODS : [methodArg as EnlargeMethod];
  const baseCases = enlargeCases().filter((one) => (
    (!half || one.half === half)
    && (!scaleArg || one.scale === scaleArg)
    && (!only || new RegExp(only, 'u').test(`${one.photo} ${String(one.scale)}x ${one.jpeg80 ? 'jpg80' : 'clean'}`))
  ));
  const queue = methods.flatMap((method) => baseCases.map((one, idx) => ({ method, one, index: idx })));
  if (out) mkdirSync(out, { recursive: true });

  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  const results: CaseResult[] = [];
  const letterResults: LetterCaseResult[] = [];
  const speedResults: SpeedResult[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    context.setDefaultTimeout(45_000 * patience);
    const origin = new URL(url).origin;
    await context.route((addr) => addr.protocol.startsWith('http') && addr.origin !== origin, (route) => route.abort());
    const openPage = async () => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit', timeout: 300_000 });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 300_000 });
      await page.evaluate((limit) => window.__gimpshopDriver!.ready!({ timeoutMs: limit }), 120_000 * patience);
      await page.evaluate(`import('/scripts/score/enlargePage.ts').then((mod) => { window.enlargeScore = mod; })`);
      return page;
    };

    const workers = Math.min(Math.max(1, queue.length), pages);
    const firstPage = await openPage();
    console.error('first window ready');
    await Promise.all(Array.from({ length: workers }, async (_, slot) => {
      let page = slot === 0 ? firstPage : await openPage();
      for (let item = queue.shift(); item; item = queue.shift()) {
        try {
          const res = await runOne(page, item.one, item.method, item.index);
          results.push(res);
          console.error(`done ${String(results.length)}/${String(results.length + queue.length)} ${item.method} ${item.one.photo} ${String(item.one.scale)}x (${res.seconds.toFixed(1)}s)`);
        } catch (err) {
          const msg = err instanceof Error ? err.message.split('\n')[0]! : String(err);
          console.error(`${item.method} ${item.one.photo} ${String(item.one.scale)}x: ${msg}`);
          results.push({ index: item.index, method: item.method, case: item.one, error: msg, reading: null, seconds: 0, stillMs: 0 });
          await page.close();
          page = await openPage();
        }
      }
      await page.close();
    }));

    if (hasFlag('--letters') || hasFlag('--speed')) {
      const page = await openPage();
      if (hasFlag('--letters')) {
        const bgPhoto = half === 'sealed' ? 'watch-desk' : 'bath-bottle';
        const b64 = readFileSync(photoFile(bgPhoto)).toString('base64');
        for (const method of methods) {
          for (const scale of [2, 3] as const) {
            for (const jpeg80 of [false, true]) {
              try {
                const { width, height } = await page.evaluate((arg) => window.enlargeScore.openLetterCase(arg), { photo: b64, scale, jpeg80 });
                await idle(page, 120);
                let error: string | null = null;
                let reading: LetterReading | null = null;
                if (method === 'export') {
                  reading = await page.evaluate(() => window.enlargeScore.runExportLetters());
                } else {
                  error = await applyMethod(page, method, width, height);
                  await idle(page, 100);
                  reading = error === null ? await page.evaluate(() => window.enlargeScore.readLettersNow()) : null;
                }
                await closePhoto(page);
                letterResults.push({ method, scale, jpeg80, error, reading });
              } catch (err) {
                letterResults.push({ method, scale, jpeg80, error: String(err), reading: null });
              }
            }
          }
        }
      }
      if (hasFlag('--speed')) {
        const b64 = readFileSync(photoFile('alpine-lake')).toString('base64');
        for (const method of methods) {
          const { targetWidth, targetHeight } = await page.evaluate((p) => window.enlargeScore.openTwoMpPhoto(p), b64);
          await idle(page, 120);
          await page.evaluate(() => { window.enlargeScore.watch(); });
          const t0 = Date.now();
          let err: string | null = null;
          if (method === 'export') {
            await page.evaluate(({ w, h }) => { window.enlargeScore.timeExportTwoMp(w, h); }, { w: targetWidth, h: targetHeight });
          } else {
            err = await applyMethod(page, method, targetWidth, targetHeight);
            await idle(page, 100);
          }
          const seconds = (Date.now() - t0) / 1000;
          const stillMs = await page.evaluate(() => window.enlargeScore.stoodStill());
          await closePhoto(page);
          speedResults.push({ method, error: err, seconds, stillMs });
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }

  results.sort((a, b) => a.method.localeCompare(b.method) || a.index - b.index);
  const saved: SavedRun = { results, letterResults, speedResults };
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(saved, null, 2));
  printReport(saved);
}

await main();
process.exit(0);
