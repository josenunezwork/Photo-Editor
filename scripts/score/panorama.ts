/**
 * How well the app joins several photos into one panorama. Sharp film photos are enlarged and photographed by a
 * virtual turned camera (2..6 views, 24..50 mm, 25..45 % overlap, <= 3 deg tilt, <= 0.7 stops exposure, <= 600 K WB,
 * corner darkening, sensor noise, portrait and landscape, moving objects, two rows, plain walls/skies, and sets with
 * an unrelated photo), fed into the real Join into a Panorama window, created, and measured against the starting photo
 * seen in the same projection. No model judges, nothing leaves this computer.
 *
 *   npx vite-node scripts/score/panorama.ts -- --url http://127.0.0.1:8274/
 *   … --half work | count        one half; look at the pictures of the work half only
 *   … --only <pattern>           cases whose id, photo, or kind matches
 *   … --out <folder>             saves cases.json and (for work / --sheets) comparison JPEGs (truth, result, 4x diff)
 *   … --read <folder>            re-judges an earlier run from cases.json without a browser
 *   … --pages 3                  browser windows side by side
 *   … --bench24                  runs the dedicated 6 views x 24 MP timing & window-standstill benchmark
 *
 * Bar (set by visually ranking all 20 work-half results from bad to good before measuring count):
 *   alike >= 0.78, seamBand <= 3.7 (OKLab peak-to-peak slow band), seamJump <= 2.6, seamSharp <= 2.5,
 *   doubled <= 0.16, bendPct <= 0.25 %, tiltDeg <= 1.2 deg, tearPx <= 2.5 px, badFrac <= 0.04,
 *   emptyFrac <= 0.0005, kept >= 0.90, no moving-object doubling or slicing, stranger excluded and named,
 *   and no valid photo excluded.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { saveHandImage } from '../hand/io';
import { BENCH_6X24MP_CASE, panoramaCases, type PanoramaCase } from './panoramaCases';
import { measurePanorama, type PanoramaMetrics } from './panoramaMeasure';
import { buildPanoramaCase } from './panoramaShoot';
import { closePhoto, idle, option, reportMarks, runInApp, type Mark } from './runInApp';

const url = option('--url') ?? 'http://127.0.0.1:8274/';
const half = option('--half');
const only = option('--only');
const out = option('--out');
const readFrom = option('--read');
const bench24 = process.argv.includes('--bench24');
const EVAL_EDGE = 1120;

/**
 * Thresholds for "Right" (calibrated by visually inspecting all 20 work results from bad to good before counting `count`).
 * Any metric over its bar means a person would not leave the panorama as it is.
 */
export const BAR = {
  alikeMin: 0.78,
  seamBandMax: 3.7,
  seamJumpMax: 2.6,
  seamSharpMax: 2.5,
  doubledMax: 0.16,
  bendPctMax: 0.25,
  tiltDegMax: 1.2,
  tearPxMax: 2.5,
  badFracMax: 0.04,
  keptMin: 0.90,
} as const;

export interface CaseResult {
  readonly index: number;
  readonly case: PanoramaCase;
  readonly answer: string | null;
  readonly excludedText: string | null;
  readonly sizeText: string | null;
  readonly outWidth: number;
  readonly outHeight: number;
  readonly metrics: PanoramaMetrics | null;
  readonly analyzeSeconds: number;
  readonly createSeconds: number;
  readonly totalSeconds: number;
  readonly maxStandstillMs: number;
}

export function complaint(r: CaseResult): string | null {
  const m = r.metrics;
  if (!m) return null;
  if (r.case.kind === 'stranger') {
    const named = r.excludedText !== null && /extra-shot/iu.test(r.excludedText);
    if (!named) return 'stranger not left out';
    if (/\bshot-\d+/iu.test(r.excludedText)) return `valid photo left out (${r.excludedText.slice(0, 48)})`;
  } else if (r.excludedText) {
    return `valid photo left out (${r.excludedText.slice(0, 48)})`;
  }
  if (m.alike < BAR.alikeMin) return 'torn / wrong alignment';
  if (m.emptyFrac > 0.0005) return 'empty pixels after trim';
  if (m.moverDoubled) return 'moving object doubled';
  if (m.moverSliced) return 'moving object torn';
  if (m.kept < BAR.keptMin) return `too small after trim (${(m.kept * 100).toFixed(0)}%)`;
  if (m.tearPx > BAR.tearPxMax || m.badFrac > BAR.badFracMax) return 'torn / misaligned seam';
  if (m.doubled > BAR.doubledMax) return 'doubled edge';
  if (m.tiltDeg > BAR.tiltDegMax) return `horizon leans (${m.tiltDeg.toFixed(1)}°)`;
  if (m.bendPct > BAR.bendPctMax) return `lines bend (${m.bendPct.toFixed(2)}%)`;
  if (m.seamBand > BAR.seamBandMax || m.seamJump > BAR.seamJumpMax || m.seamSharp > BAR.seamSharpMax) {
    return `visible seam (band ${m.seamBand.toFixed(1)}, jump ${m.seamJump.toFixed(1)}, sharp ${m.seamSharp.toFixed(1)})`;
  }
  return null;
}

/** Runs one case through the real Join into a Panorama window, measuring time, standstill, and result pixels. */
async function runCaseInWindow(page: Page, one: PanoramaCase, index: number, makeSheet: boolean): Promise<CaseResult> {
  const world = buildPanoramaCase(one);

  // Install a main-thread standstill watcher (same principle as detailPage.ts).
  await page.evaluate(() => {
    const w = window as unknown as { __panoTimer?: number; __panoStill?: number };
    if (w.__panoTimer) clearInterval(w.__panoTimer);
    w.__panoStill = 0;
    let last = performance.now();
    w.__panoTimer = window.setInterval(() => {
      const now = performance.now();
      w.__panoStill = Math.max(w.__panoStill ?? 0, now - last - 16);
      last = now;
    }, 16);
  });

  // Open the real Panorama dialog (the exact listener used by File > Join into a Panorama and Project actions).
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('gimpshop:open-panorama', { detail: [] }));
  });
  const dialog = page.getByRole('dialog').filter({ hasText: 'Panorama' });
  await dialog.waitFor({ timeout: 30_000 });

  // Feed all view JPEG files into the file picker input.
  const timeoutMs = one.large ? 180_000 : 90_000;
  await dialog.locator('input[type="file"]').setInputFiles(world.files.map((f) => f.path), { timeout: timeoutMs });
  const joinBtn = dialog.locator('[data-panorama-join]');
  await joinBtn.waitFor({ state: 'visible', timeout: 45_000 });
  await page.waitForFunction(() => {
    const btn = document.querySelector('[data-panorama-join]') as HTMLButtonElement | null;
    return Boolean(btn && !btn.disabled);
  }, undefined, { timeout: 45_000 });

  const t0 = Date.now();
  await joinBtn.click({ timeout: timeoutMs });

  // Wait for either preview (Create Panorama enabled) or an error alert in the dialog.
  const createBtn = dialog.locator('[data-panorama-create]');
  const alertEl = dialog.locator('[role="alert"]');
  let answer: string | null = null;
  let excludedText: string | null = null;
  let sizeText: string | null = null;

  const outcome = await Promise.race([
    createBtn.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => 'preview' as const),
    alertEl.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => 'alert' as const),
  ]);
  const tPreview = Date.now();

  if (outcome === 'alert') {
    answer = (await alertEl.innerText()).trim();
    const cancelBtn = dialog.getByRole('button', { name: 'Cancel', exact: true });
    if (await cancelBtn.isVisible()) await cancelBtn.click();
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    const maxStandstillMs = await page.evaluate(() => {
      const w = window as unknown as { __panoTimer?: number; __panoStill?: number };
      if (w.__panoTimer) clearInterval(w.__panoTimer);
      return Math.round(w.__panoStill ?? 0);
    });
    return {
      index, case: one, answer, excludedText: null, sizeText: null,
      outWidth: 0, outHeight: 0, metrics: null,
      analyzeSeconds: (tPreview - t0) / 1000, createSeconds: 0, totalSeconds: (tPreview - t0) / 1000, maxStandstillMs,
    };
  }

  const exclEl = dialog.locator('[data-panorama-excluded]');
  if (await exclEl.isVisible()) excludedText = (await exclEl.innerText()).trim();
  const szEl = dialog.locator('[data-panorama-size]');
  if (await szEl.isVisible()) sizeText = (await szEl.innerText()).trim();

  // Wait until Create button is enabled, then click it.
  await page.waitForFunction(() => {
    const btn = document.querySelector('[data-panorama-create]') as HTMLButtonElement | null;
    return Boolean(btn && !btn.disabled);
  }, undefined, { timeout: 30_000 });
  const tCreateStart = Date.now();
  await createBtn.click({ timeout: timeoutMs });

  // Wait for dialog to close (document created) or an error alert during build.
  const buildOutcome = await Promise.race([
    dialog.waitFor({ state: 'hidden', timeout: timeoutMs }).then(() => 'built' as const),
    alertEl.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => 'alert' as const),
  ]);
  const tEnd = Date.now();
  const maxStandstillMs = await page.evaluate(() => {
    const w = window as unknown as { __panoTimer?: number; __panoStill?: number };
    if (w.__panoTimer) clearInterval(w.__panoTimer);
    return Math.round(w.__panoStill ?? 0);
  });

  if (buildOutcome === 'alert') {
    answer = (await alertEl.innerText()).trim();
    const cancelBtn = dialog.getByRole('button', { name: 'Cancel', exact: true });
    if (await cancelBtn.isVisible()) await cancelBtn.click();
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    return {
      index, case: one, answer, excludedText, sizeText,
      outWidth: 0, outHeight: 0, metrics: null,
      analyzeSeconds: (tPreview - t0) / 1000, createSeconds: (tEnd - tCreateStart) / 1000, totalSeconds: (tEnd - t0) / 1000, maxStandstillMs,
    };
  }

  await idle(page, 200);
  const docInfo = await page.evaluate((edge) => {
    const driver = window.__gimpshopDriver!;
    const doc = driver.openDocument!();
    const px = driver.photoPixels!(edge);
    return doc && px ? { outWidth: doc.width, outHeight: doc.height, px } : null;
  }, EVAL_EDGE);

  await closePhoto(page).catch(() => undefined);

  if (!docInfo) {
    return {
      index, case: one, answer: 'no document opened after create', excludedText, sizeText,
      outWidth: 0, outHeight: 0, metrics: null,
      analyzeSeconds: (tPreview - t0) / 1000, createSeconds: (tEnd - tCreateStart) / 1000, totalSeconds: (tEnd - t0) / 1000, maxStandstillMs,
    };
  }

  const outImg = {
    width: docInfo.px.width,
    height: docInfo.px.height,
    data: new Uint8Array(Buffer.from(docInfo.px.rgba, 'base64')),
  };
  const { metrics, sheet } = measurePanorama(outImg, world, { moverPhoto: one.moverPhoto, makeSheet });
  if (out && sheet) {
    await saveHandImage(join(out, `${String(index).padStart(2, '0')}-${one.id}.jpg`), sheet.width, sheet.height, sheet.data, { quality: 90 });
  }

  return {
    index,
    case: one,
    answer: null,
    excludedText,
    sizeText,
    outWidth: docInfo.outWidth,
    outHeight: docInfo.outHeight,
    metrics,
    analyzeSeconds: (tPreview - t0) / 1000,
    createSeconds: (tEnd - tCreateStart) / 1000,
    totalSeconds: (tEnd - t0) / 1000,
    maxStandstillMs,
  };
}

function report(results: readonly CaseResult[], asked: number): void {
  const marked = results.map((r) => {
    const why = complaint(r);
    const mark: Mark = r.metrics === null ? 'stopped' : why ? 'wrong' : 'right';
    return { ...r, why, mark };
  });
  const n = (v: number, d = 1) => v.toFixed(d).padStart(6);
  for (const r of marked) {
    const m = r.metrics;
    const tag = `${r.case.id}${r.case.large ? ' L' : ''}`;
    if (m) {
      const mv = m.moverPresenceA !== null ? ` mv(${m.moverPresenceA.toFixed(2)}/${m.moverPresenceB!.toFixed(2)})` : '';
      console.log(
        `${String(r.index).padStart(2)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(9)} ${tag.padEnd(26)} `
        + `${m.projection.slice(0, 3)} alike${n(m.alike, 2)} band${n(m.seamBand)} jmp${n(m.seamJump)} shp${n(m.seamSharp)} `
        + `dbl${n(m.doubled, 2)} bnd${n(m.bendPct, 2)}% tlt${n(m.tiltDeg)}° tear${n(m.tearPx)} kept${n(m.kept * 100, 0)}%`
        + `${mv} (${r.totalSeconds.toFixed(1)}s, stall ${String(r.maxStandstillMs)}ms) | ${r.why ?? ''}`,
      );
    } else {
      console.log(
        `${String(r.index).padStart(2)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(9)} ${tag.padEnd(26)} `
        + `STOPPED (${r.totalSeconds.toFixed(1)}s, stall ${String(r.maxStandstillMs)}ms) | ${r.answer ?? ''}`,
      );
    }
  }
  reportMarks('panorama', marked.map((r) => ({ mark: r.mark, kind: r.case.kind, half: r.case.half })), asked);
}

async function runCases(cases: readonly { readonly one: PanoramaCase; readonly index: number }[], makeSheets: boolean): Promise<CaseResult[]> {
  const results = await runInApp(
    cases,
    ({ one }) => one.id,
    (page, { one, index }) => runCaseInWindow(page, one, index, makeSheets && (one.half === 'work' || process.argv.includes('--all-sheets'))),
    {
      defaultUrl: url,
      isolateContext: true,
      onResult: (soFar) => {
        if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify([...soFar].sort((a, b) => a.index - b.index), null, 1));
      },
      onError: ({ one, index }, msg) => ({
        index, case: one, answer: `crash: ${msg}`, excludedText: null, sizeText: null,
        outWidth: 0, outHeight: 0, metrics: null, analyzeSeconds: 0, createSeconds: 0, totalSeconds: 0, maxStandstillMs: 0,
      }),
    },
  );
  return results.sort((a, b) => a.index - b.index);
}

async function main(): Promise<void> {
  if (readFrom) {
    const earlier = JSON.parse(readFileSync(join(readFrom, 'cases.json'), 'utf8')) as CaseResult[];
    report(earlier, earlier.length);
    return;
  }
  if (out) mkdirSync(out, { recursive: true });

  if (bench24) {
    console.error('Generating 6 views x 24 MP benchmark set...');
    const tGen = Date.now();
    buildPanoramaCase(BENCH_6X24MP_CASE);
    console.error(`Generated/cached in ${((Date.now() - tGen) / 1000).toFixed(1)} s. Running in 1 window...`);
    const [res] = await runCases([{ one: BENCH_6X24MP_CASE, index: 0 }], Boolean(out));
    if (res) {
      console.log(JSON.stringify({
        bench: '6x24mp',
        outSize: `${res.outWidth}x${res.outHeight}`,
        sizeNote: res.sizeText,
        analyzeSeconds: Number(res.analyzeSeconds.toFixed(2)),
        createSeconds: Number(res.createSeconds.toFixed(2)),
        totalSeconds: Number(res.totalSeconds.toFixed(2)),
        maxStandstillMs: res.maxStandstillMs,
        complaint: complaint(res),
        metrics: res.metrics,
      }, null, 2));
    }
    return;
  }

  const allCases = panoramaCases()
    .map((one, index) => ({ one, index }))
    .filter(({ one }) => {
      if (half === 'old' && one.half !== 'work' && one.half !== 'count') return false;
      if (half && half !== 'old' && one.half !== half) return false;
      return !only || new RegExp(only, 'iu').test(`${one.id} ${one.photo} ${one.kind}`);
    });

  const t0 = Date.now();
  // Pre-build/cache all view JPEGs sequentially first (each large case writes to tmpdir once).
  for (const { one } of allCases) buildPanoramaCase(one);
  console.error(`Prepared ${allCases.length} sets in ${((Date.now() - t0) / 1000).toFixed(1)} s.`);

  const results = await runCases(allCases, Boolean(out));
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
  report(results, allCases.length);
  console.error(`Total wall time: ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
}

await main();
process.exit(0);
