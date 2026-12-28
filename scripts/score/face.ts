/**
 * How cleanly the app touches up a face: Touch Up Portrait, Find Specks, Smooth Skin and the "level" stroke.
 * Draws realistic faults onto clean synthetic portraits with soft edges and the skin's own grain, runs the real app
 * tools/commands, and compares with the clean photo. Offline, free, no model judges.
 *
 *   npx vite-node scripts/score/face.ts -- --url http://127.0.0.1:8277/
 *   … --half work | count          one half (look at pictures of the work half only)
 *   … --half fresh | sealed        the 24 newer cases of the second or the third round instead of the forty
 *   … --only <regex|idx,idx>       filter by regex (id, kind, tool, photo) or 0-based indices
 *   … --pictures <folder>          save side-by-side contact sheets (damaged | result | truth) + cases.json
 *   … --read <folder>              re-score an earlier run's cases.json without running the browser
 *   … --pages 2                    parallel browser contexts (default 2)
 *   … --patience 3                 waits this many times longer, for a Mac that is busy with other work
 *   … --sheet 1100                 longest side of each picture on the contact sheets (default 520)
 *
 * Ends with one line of JSON: {"area":"touching up a face","of":...,"right":...,"wrong":...,"stopped":...}
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import jpeg from 'jpeg-js';
import { readHandPlan } from '@/lib/hand/contract';
import { playHand } from '@/lib/hand/play';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { assertAllowedPath, saveHandImage } from '../hand/io';
import { ports } from '../hand/ports';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { loadJpegWasmEncoder, jpegWasmMode } from '../marketplaceBatch/jpegWasmEncoder';
import { FACE_CASES, FACES, FRESH_FACE_CASES, ROUND4_FACE_CASES, SEALED_FACE_CASES, type FaceCase } from './faceCases';
import { complaintOf, measureFace, type FaceMetrics } from './faceMeasure';
import { faceSceneOf, type FaceScene, type PixelBox } from './faceScene';

const option = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};

const url = option('--url') ?? 'http://127.0.0.1:5173/';
const half = option('--half');
const only = option('--only');
const pictures = option('--pictures');
const earlier = option('--read');
const PAGES = Math.max(1, Number(option('--pages') ?? 2));
const READ_EDGE = 2400;
const PATIENCE = Math.max(1, Number(option('--patience') ?? 1)), SHEET = Math.max(200, Number(option('--sheet') ?? 520));

if (pictures) assertAllowedPath(pictures);
if (earlier) assertAllowedPath(earlier);

type Verdict = 'right' | 'wrong' | 'stopped';

interface FaceOutcome {
  readonly index: number;
  readonly case: FaceCase;
  readonly megapixels: number;
  readonly verdict: Verdict;
  readonly why: string | null;
  readonly note: string;
  readonly metrics: FaceMetrics | null;
  readonly seconds: number;
}

function encodeJpegFast(photo: HandPhoto, quality = 97): Uint8Array {
  const u8 = new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
  return loadJpegWasmEncoder()?.encodeRgba8(u8, photo.width, photo.height, jpegWasmMode(quality))
    ?? new Uint8Array(jpeg.encode({ width: photo.width, height: photo.height, data: Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength) }, quality).data);
}

/** Saves a side-by-side contact sheet: left damaged, middle result, right truth, zoomed around the fault/face. */
async function saveContactSheet(file: string, one: FaceCase, scene: FaceScene, result: HandPhoto): Promise<void> {
  assertAllowedPath(file);
  const { truth, damaged, faultBox, faceBox, faceWidthPx } = scene;
  const focus: PixelBox = one.kind === 'clean' || one.tool === 'smooth-skin' || one.kind === 'dark-rings'
    ? faceBox
    : {
        x0: Math.max(0, faultBox.x0 - Math.round(faceWidthPx * 0.16)),
        y0: Math.max(0, faultBox.y0 - Math.round(faceWidthPx * 0.16)),
        x1: Math.min(truth.width, faultBox.x1 + Math.round(faceWidthPx * 0.16)),
        y1: Math.min(truth.height, faultBox.y1 + Math.round(faceWidthPx * 0.16)),
      };
  const cw = Math.max(1, focus.x1 - focus.x0), ch = Math.max(1, focus.y1 - focus.y0);
  const by = Math.max(1, Math.max(cw, ch) / SHEET);
  const pw = Math.max(1, Math.floor(cw / by)), ph = Math.max(1, Math.floor(ch / by)), gap = 8;
  const outW = 3 * pw + 2 * gap, out = new Uint8ClampedArray(outW * ph * 4).fill(255);
  const photos = [damaged, result, truth];
  const n = Math.max(1, Math.round(by));
  photos.forEach((photo, k) => {
    const sxScale = photo.width / truth.width, syScale = photo.height / truth.height;
    for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) {
      const sx = Math.floor((focus.x0 + x * by) * sxScale), sy = Math.floor((focus.y0 + y * by) * syScale);
      const stepX = Math.max(1, Math.round(n * sxScale)), stepY = Math.max(1, Math.round(n * syScale));
      const to = (y * outW + k * (pw + gap) + x) * 4;
      let r = 0, g = 0, b = 0, c = 0;
      for (let v = 0; v < stepY; v += 1) for (let u = 0; u < stepX; u += 1) {
        const px = Math.min(photo.width - 1, sx + u), py = Math.min(photo.height - 1, sy + v);
        const at = (py * photo.width + px) * 4;
        r += photo.data[at]!; g += photo.data[at + 1]!; b += photo.data[at + 2]!; c += 1;
      }
      out[to] = r / c; out[to + 1] = g / c; out[to + 2] = b / c; out[to + 3] = 255;
    }
  });
  await saveHandImage(file, outW, ph, out, { quality: 90 });
}

/** Runs the "level" stroke directly via the app's own `playHand` (identical to Ask / hand CLI). */
async function runLevelCase(one: FaceCase, index: number): Promise<FaceOutcome> {
  const started = Date.now();
  const scene = faceSceneOf(one, index + 1);
  const { width, height } = scene.damaged;
  const megapixels = (width * height) / 1e6;
  const path = one.outline!.map(([fx, fy]) => [Math.round(fx * width), Math.round(fy * height)]);
  const soft = Math.max(12, Math.round(scene.faceWidthPx * 0.032));
  const grain = Math.max(5, Math.round(scene.faceWidthPx * 0.008));
  const read = readHandPlan({
    strokes: [{ tool: 'level', area: true, soft, size: grain, amount: 0.85, path }],
  }, scene.damaged);
  if ('wrong' in read) {
    return { index, case: one, megapixels, verdict: 'stopped', why: read.wrong, note: read.wrong, metrics: null, seconds: (Date.now() - started) / 1000 };
  }
  const { works, photo: result } = await playHand(scene.damaged, read.plan, ports);
  const rep = works[0]!.report;
  const note = rep.say;
  if (!rep.done) {
    if (pictures) await saveContactSheet(join(pictures, `${String(index).padStart(2, '0')}-${one.id}.jpg`), one, scene, scene.damaged);
    const verdict: Verdict = one.kind === 'clean' ? 'right' : 'stopped';
    return { index, case: one, megapixels, verdict, why: verdict === 'stopped' ? note : null, note, metrics: null, seconds: (Date.now() - started) / 1000 };
  }
  const metrics = measureFace(one, scene, result);
  const why = complaintOf(one, metrics);
  if (pictures) await saveContactSheet(join(pictures, `${String(index).padStart(2, '0')}-${one.id}.jpg`), one, scene, result);
  return { index, case: one, megapixels, verdict: why ? 'wrong' : 'right', why, note, metrics, seconds: (Date.now() - started) / 1000 };
}

const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  ms *= PATIENCE;
  return Promise.race([
    promise.finally(() => { if (timer !== undefined) clearTimeout(timer); }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out after ${Math.round(ms / 1000)}s: ${label}`)), ms);
    }),
  ]);
};

const idle = (page: Page, quietMs = 200) =>
  withTimeout(
    page.evaluate((q) => window.__gimpshopDriver!.idle!({ quietMs: q, timeoutMs: 20_000 }).catch(() => null), quietMs),
    25_000,
    'idle',
  );

const undoCount = (page: Page) => withTimeout(page.evaluate(() => window.__gimpshopDriver!.openDocument!()?.undo.length ?? 0), 10_000, 'undoCount');

/** Closes the open document cleanly without saving, with a hard deadline so a modal never deadlocks a worker. */
async function closeDoc(page: Page): Promise<void> {
  // Dismiss any tool sheet still open before closing the document.
  if (await page.locator('[data-touch-up-canvas]').isVisible().catch(() => false)) {
    await page.keyboard.press('Escape').catch(() => undefined);
    await page.waitForTimeout(150);
  }
  const hasDoc = await withTimeout(page.evaluate(() => Boolean(window.__gimpshopDriver?.openDocument?.())), 5_000, 'hasDoc').catch(() => false);
  if (!hasDoc) return;
  let done = false;
  const closing = page.evaluate(() =>
    window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true }).catch(() => null),
  ).finally(() => { done = true; });
  const deadline = Date.now() + 18_000;
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  while (!done && Date.now() < deadline) {
    if (await unsaved.isVisible().catch(() => false)) {
      await unsaved.click({ force: true, timeout: 1_500 }).catch(() => undefined);
    }
    await Promise.race([closing, page.waitForTimeout(180)]);
  }
  if (!done) throw new Error('Timed out closing document');
  await idle(page, 100).catch(() => undefined);
}

/** Sets a PhotoSheet slider (by accessible label) to 0% if it is currently enabled. */
async function zeroSlider(page: Page, label: string): Promise<void> {
  const slider = page.getByRole('slider', { name: label, exact: true });
  if (!(await slider.isVisible().catch(() => false))) return;
  if ((await slider.getAttribute('aria-disabled')) === 'true') return;
  if ((await slider.getAttribute('aria-valuenow')) === '0') return;
  await slider.focus();
  await page.keyboard.press('Home');
  await page.waitForFunction((name) => {
    const el = document.querySelector(`[role="slider"][aria-label="${name}"]`);
    return !el || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-valuenow') === '0';
  }, label, { timeout: 5_000 }).catch(() => undefined);
}

/** Runs Touch Up Portrait, Touch Up Portrait (dialog + under-eye drag), Find Specks, or Smooth Skin in the real running app. */
async function runBrowserCase(page: Page, one: FaceCase, index: number): Promise<FaceOutcome> {
  const started = Date.now();
  const scene = faceSceneOf(one, index + 1);
  const { width, height } = scene.damaged;
  const megapixels = (width * height) / 1e6;
  const bytes = encodeJpegFast(scene.damaged, 97);
  await page.evaluate(async ({ b64, name }) => {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await window.__gimpshopDriver!.seed!.openImage({ name, type: 'image/jpeg', bytes: raw });
    await window.__gimpshopDriver!.goto!('editor', { ask: 'closed', workspace: 'simple' });
  }, { b64: Buffer.from(bytes).toString('base64'), name: `${one.id}.jpg` });
  await idle(page, 200);
  await page.evaluate(() => window.__gimpshopDriver?.clearToasts?.());
  const readEdge = Math.min(READ_EDGE, Math.max(width, height));
  const rawBefore = await page.evaluate((maxEdge) => window.__gimpshopDriver!.photoPixels!(maxEdge), readEdge);
  const beforeRead: HandPhoto | undefined = rawBefore
    ? { width: rawBefore.width, height: rawBefore.height, data: new Uint8ClampedArray(Buffer.from(rawBefore.rgba, 'base64')) }
    : undefined;

  const beforeUndo = await undoCount(page);
  let note = '';
  let applied = false;

  try {
    if (one.tool === 'touch-up-portrait') {
      const res = await page.evaluate(() =>
        window.gimpshopAutomation!.runEditorCommand({ id: 'editor.filter.touch-up-portrait', parameters: { spots: 100, shine: 50 } })
          .then((r) => ({ ok: true, res: r }))
          .catch((e: unknown) => ({ ok: false, err: e instanceof Error ? e.message : String(e) })),
      );
      await idle(page, 250);
      applied = (await undoCount(page)) > beforeUndo;
      note = 'err' in res ? res.err : applied ? 'applied' : 'nothing found';
    } else if (one.tool === 'touch-up-eyes') {
      await page.getByRole('menuitem', { name: 'Filter', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Clean Up' }).hover();
      await page.getByRole('menuitem', { name: /Touch Up Portrait/i }).click();
      const overlay = page.locator('[data-touch-up-canvas]');
      const ready = await overlay.waitFor({ timeout: 25_000 * PATIENCE }).then(() => true).catch(() => false);
      if (!ready) {
        note = 'dialog did not find skin';
        await page.keyboard.press('Escape').catch(() => undefined);
      } else {
        // Turn off Spots and Shine so touch-up-eyes measures only Under the Eyes (and Keep stays disabled until eyes finish laying).
        await page.waitForFunction(() => !document.querySelector('[role="dialog"] [aria-busy="true"]'), undefined, { timeout: 20_000 * PATIENCE }).catch(() => undefined);
        await zeroSlider(page, 'Spots');
        await zeroSlider(page, 'Shine');
        const arcs = FACES[one.photo].underEyes;
        for (const arc of arcs) {
          const pts = await page.evaluate((ps) => ps.map(([x, y]) => window.__gimpshopDriver!.photoPoint!(x, y)), arc);
          if (pts.some((p) => !p)) continue;
          await page.mouse.move(pts[0]!.x, pts[0]!.y);
          await page.mouse.down();
          for (const p of pts.slice(1)) await page.mouse.move(p!.x, p!.y, { steps: 8 });
          await page.mouse.up();
          await page.waitForTimeout(250);
        }
        const expectedLines = `${arcs.length} lines drawn.`;
        const canKeep = await page.waitForFunction((wantText) => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog || !dialog.textContent?.includes(wantText)) return false;
          const btn = [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Keep');
          return btn !== undefined && btn.getAttribute('aria-disabled') !== 'true' && !(btn as HTMLButtonElement).disabled;
        }, expectedLines, { timeout: 25_000 * PATIENCE }).then(() => true).catch(() => false);
        if (canKeep) {
          await page.getByRole('button', { name: 'Keep', exact: true }).click();
          await overlay.waitFor({ state: 'detached', timeout: 10_000 * PATIENCE });
          await idle(page, 250);
          applied = (await undoCount(page)) > beforeUndo;
          note = applied ? 'eyes kept' : 'keep made no step';
        } else {
          note = 'Keep stayed disabled';
          await page.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => page.keyboard.press('Escape'));
        }
      }
    } else if (one.tool === 'find-specks') {
      const res = await page.evaluate(() =>
        window.gimpshopAutomation!.runEditorCommand({ id: 'editor.edit.find-specks', parameters: { amount: 50 } })
          .then((r) => ({ ok: true, res: r }))
          .catch((e: unknown) => ({ ok: false, err: e instanceof Error ? e.message : String(e) })),
      );
      await idle(page, 250);
      applied = (await undoCount(page)) > beforeUndo;
      note = 'err' in res ? res.err : applied ? 'cleaned' : 'nothing found';
    } else if (one.tool === 'smooth-skin') {
      await page.evaluate(() =>
        window.gimpshopAutomation!.runEditorCommand({ id: 'editor.filter.smooth-skin' }).catch(() => null),
      );
      // Smooth Skin runs skin detection asynchronously in a worker; wait for undo step or refusal toast.
      const done = await page.waitForFunction((prev) => {
        const doc = window.__gimpshopDriver?.openDocument?.();
        if (doc && doc.undo.length > prev) return 'applied';
        const text = document.body.innerText;
        if (/No skin found|could not/iu.test(text)) return 'refused';
        return null;
      }, beforeUndo, { timeout: 35_000 * PATIENCE }).then((h) => h.jsonValue() as Promise<string>).catch(() => 'timeout');
      await idle(page, 250);
      applied = (await undoCount(page)) > beforeUndo;
      note = applied ? 'smooth-skin added' : done;
    }

    if (!applied) {
      if (pictures) await saveContactSheet(join(pictures, `${String(index).padStart(2, '0')}-${one.id}.jpg`), one, scene, scene.damaged);
      const verdict: Verdict = one.kind === 'clean' ? 'right' : 'stopped';
      return { index, case: one, megapixels, verdict, why: verdict === 'stopped' ? note : null, note, metrics: null, seconds: (Date.now() - started) / 1000 };
    }

    // Read composited pixels back from the running app at the exact same readEdge as beforeRead.
    const read = await page.evaluate((maxEdge) => window.__gimpshopDriver!.photoPixels!(maxEdge), readEdge);
    if (!read) throw new Error('photoPixels returned null');
    const rgba = new Uint8ClampedArray(Buffer.from(read.rgba, 'base64'));
    const result: HandPhoto = { width: read.width, height: read.height, data: rgba };
    const metrics = measureFace(one, scene, result, beforeRead);
    const why = complaintOf(one, metrics);
    if (pictures) await saveContactSheet(join(pictures, `${String(index).padStart(2, '0')}-${one.id}.jpg`), one, scene, result);
    return { index, case: one, megapixels, verdict: why ? 'wrong' : 'right', why, note, metrics, seconds: (Date.now() - started) / 1000 };
  } finally {
    if (!page.isClosed()) await closeDoc(page).catch(() => undefined);
  }
}

function report(outcomes: readonly FaceOutcome[]): void {
  const reScored = outcomes.map((o) => {
    if (!o.metrics) return o;
    const why = complaintOf(o.case, o.metrics);
    return { ...o, why, verdict: (why ? 'wrong' : 'right') as Verdict };
  });
  for (const o of reScored) {
    const m = o.metrics;
    const stats = m
      ? o.case.kind === 'clean'
        ? `broad ${m.cleanBroad.toFixed(1)} spot ${m.cleanSpot.toFixed(1)} feat ${m.features.toFixed(1)}(${m.worstFeature}) pore ${m.poresLost.toFixed(2)} gray ${m.gray.toFixed(1)}`
        : `left ${Math.round(m.leftShare * 100)}%(${m.faultBefore.toFixed(1)}→${m.faultAfter.toFixed(1)} pk ${m.faultPeak.toFixed(1)}) halo ${m.halo.toFixed(1)} feat ${m.features.toFixed(1)}(${m.worstFeature}) pore ${m.poresLost.toFixed(2)}/${m.poresWorst.toFixed(2)} gray ${m.gray.toFixed(1)}${o.case.kind === 'dark-rings' ? ` green ${m.greener.toFixed(1)} yellow ${m.yellower.toFixed(1)}` : ''}`
      : o.note;
    console.log(
      `${String(o.index).padStart(2)} ${o.verdict.padEnd(7)} ${o.case.half.padEnd(5)} ${o.case.kind.padEnd(14)} ${o.case.tool.padEnd(17)} ${String(o.case.longEdge).padStart(4)}px | ${stats} | ${o.why ?? ''} (${o.seconds.toFixed(1)}s)`,
    );
  }
  const count = (list: readonly FaceOutcome[], v: Verdict) => list.filter((o) => o.verdict === v).length;
  const printGroup = (title: string, width: number, keyOf: (o: FaceOutcome) => string) => {
    console.log(`\n${title.padEnd(width)}${['cases', 'right', 'wrong', 'stopped'].map((h) => h.padStart(8)).join('')}   work  count`);
    for (const key of [...new Set(reScored.map(keyOf))]) {
      const some = reScored.filter((o) => keyOf(o) === key);
      const part = (h: 'work' | 'count') => {
        const of = some.filter((o) => o.case.half === h);
        return `${count(of, 'right')}/${of.length}`.padStart(7);
      };
      console.log(`${key.padEnd(width)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map((n) => String(n).padStart(8)).join('')}${part('work')}${part('count')}`);
    }
  };
  printGroup('fault', 16, (o) => o.case.kind);
  printGroup('tool', 18, (o) => o.case.tool);
  const line = (list: readonly FaceOutcome[]) => ({
    of: list.length,
    right: count(list, 'right'),
    wrong: count(list, 'wrong'),
    stopped: count(list, 'stopped'),
  });
  const halves = Object.fromEntries((['work', 'count', 'fresh', 'sealed', 'round4'] as const).filter((h) => reScored.some((o) => o.case.half === h)).map((h) => [h, line(reScored.filter((o) => o.case.half === h))]));
  console.log(JSON.stringify({ area: 'touching up a face', ...line(reScored), ...halves }));
}

async function main(): Promise<void> {
  if (earlier) {
    report(JSON.parse(readFileSync(join(earlier, 'cases.json'), 'utf8')) as FaceOutcome[]);
    return;
  }
  const onlyIndices = only && /^\d+(?:,\d+)*$/u.test(only) ? new Set(only.split(',').map(Number)) : null;
  const onlyRegex = only && !onlyIndices ? new RegExp(only, 'u') : null;
  const chosen = [...FACE_CASES, ...FRESH_FACE_CASES, ...SEALED_FACE_CASES, ...ROUND4_FACE_CASES].map((one, index) => ({ one, index }))
    .filter(({ one, index }) => (half ? one.half === half : one.half !== 'fresh' && one.half !== 'sealed' && one.half !== 'round4')
      && (!onlyIndices || onlyIndices.has(index))
      && (!onlyRegex || onlyRegex.test(`${one.id} ${one.kind} ${one.tool} ${one.photo}`)));
  if (pictures) mkdirSync(pictures, { recursive: true });

  const outcomes: FaceOutcome[] = [];
  const levelCases = chosen.filter(({ one }) => one.tool === 'level');
  const browserCases = chosen.filter(({ one }) => one.tool !== 'level');

  // Run CPU "level" cases directly via playHand first.
  for (const { one, index } of levelCases) {
    const out = await runLevelCase(one, index);
    outcomes.push(out);
    process.stderr.write(`[${out.index}] ${out.case.id}: ${out.verdict} (${out.seconds.toFixed(1)}s) ${out.why ?? ''}\n`);
  }

  if (browserCases.length) {
    process.stderr.write(`launching chromium for ${browserCases.length} cases...\n`);
    const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
    try {
      const origin = new URL(url).origin;
      // Each worker gets its own BrowserContext so navigator.locks (web-locks) and IndexedDB never contend across tabs.
      const openWorker = async (n: number) => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
          try {
            await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
            const page = await context.newPage();
            process.stderr.write(`opening tab ${n} -> ${url}\n`);
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 * PATIENCE });
            await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 90_000 * PATIENCE });
            await withTimeout(page.evaluate((ms) => window.__gimpshopDriver!.ready!({ timeoutMs: ms }), 60_000 * PATIENCE), 65_000, `tab ${n} ready`);
            process.stderr.write(`tab ${n} ready\n`);
            return { context, page };
          } catch (error) {
            await context.close().catch(() => undefined);
            if (attempt === 1) throw error;
            process.stderr.write(`tab ${n} boot retry after error: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}\n`);
          }
        }
        throw new Error(`tab ${n} failed to open`);
      };
      const tabCount = Math.min(browserCases.length, PAGES);
      const workers = await Promise.all(Array.from({ length: tabCount }, (_, i) => openWorker(i + 1)));
      // Serialize 24+ MP cases so two 27 MP WebGL/worker runs never contend for GPU/RAM, while small cases run in parallel.
      const largeQueue = browserCases.filter(({ one }) => one.longEdge >= 4000)
        .sort((a, b) => a.one.photo.localeCompare(b.one.photo));
      const smallQueue = browserCases.filter(({ one }) => one.longEdge < 4000)
        .sort((a, b) => a.one.photo.localeCompare(b.one.photo) || a.one.longEdge - b.one.longEdge);
      let largeBusy = false;
      const takeNext = () => {
        if (!largeBusy && largeQueue.length) { largeBusy = true; return { item: largeQueue.shift()!, isLarge: true }; }
        if (smallQueue.length) return { item: smallQueue.shift()!, isLarge: false };
        return null;
      };
      await Promise.all(workers.map(async (initialWorker, idx) => {
        let worker = initialWorker;
        while (largeQueue.length || smallQueue.length) {
          const picked = takeNext();
          if (!picked) { await new Promise((r) => setTimeout(r, 150)); continue; }
          const { item: next, isLarge } = picked;
          const limitMs = isLarge ? 75_000 : 45_000;
          try {
            let out: FaceOutcome | null = null;
            for (let attempt = 0; attempt < 2 && !out; attempt += 1) {
              const run = runBrowserCase(worker.page, next.one, next.index);
              run.catch(() => undefined);
              try {
                out = await withTimeout(run, limitMs, `${next.one.id}`);
              } catch (error) {
                const msg = error instanceof Error ? error.message.split('\n')[0]! : String(error);
                process.stderr.write(`[${next.index}] ${next.one.id}: ${attempt === 0 ? 'retrying after ' : 'ERROR '}${msg}\n`);
                await worker.context.close().catch(() => undefined);
                worker = await openWorker(idx + 1);
                if (attempt === 1) {
                  out = {
                    index: next.index, case: next.one, megapixels: 0, verdict: 'stopped', why: msg, note: msg, metrics: null, seconds: 0,
                  };
                }
              }
            }
            if (out) {
              outcomes.push(out);
              process.stderr.write(`[${out.index}] ${out.case.id}: ${out.verdict} (${out.seconds.toFixed(1)}s) ${out.why ?? ''}\n`);
            }
          } finally {
            if (isLarge) largeBusy = false;
          }
        }
        await worker.context.close().catch(() => undefined);
      }));
    } finally {
      await browser.close();
    }
  }

  outcomes.sort((a, b) => a.index - b.index);
  if (pictures) writeFileSync(join(pictures, 'cases.json'), JSON.stringify(outcomes, null, 1));
  report(outcomes);
}

await main();
process.exit(0);
