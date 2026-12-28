/**
 * How well Hide Private Details finds and irreversibly covers every private detail on this device.
 * 48 synthetic cases built by program on clean film photos (24 work, 24 only counted at the end, disjoint photos):
 * letters, bank cards, identity cards, screens, number plates, house numbers, name tags, parcel labels, faces of
 * several sizes, and 12 clean photos with nothing private in them. One third (16) run at 24 megapixels.
 *
 *   npx vite-node scripts/score/private.ts -- --url http://127.0.0.1:8278/
 *   … --half work | count          one half only
 *   … --only <regex>               filter cases by key
 *   … --out <folder>               write cases.json and before/after diagnostic pictures
 *   … --read <folder>              reprint summary from an earlier --out folder without a browser
 *   … --pages 3                    parallel browser pages (default 3)
 *   … --calibrate <folder>         generate the 20-step bad-to-good visual bar strip for eye calibration
 *   … --check-dialog               also verify dialog safe defaults, Keep/Undo, no network sends, and no retained text
 *
 * Offline, free, no model judges. Ends with one line of JSON.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

import { privateCases, type PrivateCase } from './privateCases';
import type { CaseJudgment, ReceiptRegion } from './privateJudge';
import type { BuiltScene } from './privateScene';
import { closePhoto, fileOf, idle, option, reportMarks, runInApp } from './runInApp';

interface InPageApi {
  buildPrivateScene: typeof import('./privateScene').buildPrivateScene;
  judgePrivateCase: typeof import('./privateJudge').judgePrivateCase;
  measureTextReadability: typeof import('./privateJudge').measureTextReadability;
  useEditorStore: typeof import('@/state/editorStore').useEditorStore;
  awaitPendingFullResolutionUpgrade: typeof import('@/lib/image/fullResolution').awaitPendingFullResolutionUpgrade;
  activeScene?: BuiltScene;
}

type PrivateWindow = typeof window & { privateScore?: InPageApi };

interface CommandReceipt {
  readonly status?: string;
  readonly found?: number;
  readonly reason?: string;
  readonly hidden?: readonly ReceiptRegion[];
  readonly stillVisible?: readonly ReceiptRegion[];
}

interface CaseResult {
  readonly index: number;
  readonly case: PrivateCase;
  readonly judgment: CaseJudgment;
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
  readonly status: string;
  readonly reason: string;
  readonly externalRequests: number;
}

const HOLDOUT_RE = /held-?out|hold-?out/iu;
function assertSafePath(p: string): string {
  if (HOLDOUT_RE.test(p)) throw new Error(`Refused path containing holdout/heldout: ${p}`);
  return p;
}

const hasFlag = (name: string): boolean => process.argv.includes(name);
const url = option('--url') ?? 'http://127.0.0.1:8278/';
const origin = new URL(url).origin;
const only = option('--only');
const half = option('--half');
const out = option('--out');
const readDir = option('--read');
const calibrateDir = option('--calibrate');
const checkDialog = hasFlag('--check-dialog');

const pageExternalCounts = new WeakMap<Page, { count: number }>();

function loadPhotoBase64(photo: string): string {
  return readFileSync(assertSafePath(fileOf(photo))).toString('base64');
}

function requiredPortraitsFor(one: PrivateCase): Record<string, string> {
  const names = new Set<string>();
  if (one.idFace) names.add(one.idFace.portrait);
  if (one.faces) for (const f of one.faces) names.add(f.portrait);
  const map: Record<string, string> = {};
  for (const name of names) map[name] = loadPhotoBase64(name);
  return map;
}

async function ensurePrivatePage(page: Page): Promise<{ count: number }> {
  let tracker = pageExternalCounts.get(page);
  if (!tracker) {
    tracker = { count: 0 };
    pageExternalCounts.set(page, tracker);
    page.on('request', (req) => {
      try {
        const parsed = new URL(req.url());
        if (parsed.protocol.startsWith('http') && parsed.origin !== origin) tracker!.count += 1;
      } catch {
        // Ignore non-URL requests (data:, blob:).
      }
    });
  }
  const hasApi = await page.evaluate(() => Boolean((window as PrivateWindow).privateScore));
  if (!hasApi) {
    await page.addScriptTag({
      type: 'module',
      content: [
        "import { buildPrivateScene } from '/scripts/score/privateScene.ts';",
        "import { judgePrivateCase, measureTextReadability } from '/scripts/score/privateJudge.ts';",
        "import { useEditorStore } from '/src/state/editorStore.ts';",
        "import { awaitPendingFullResolutionUpgrade } from '/src/lib/image/fullResolution.ts';",
        'window.privateScore = { buildPrivateScene, judgePrivateCase, measureTextReadability, useEditorStore, awaitPendingFullResolutionUpgrade };',
      ].join('\n'),
    });
    await page.waitForFunction(() => Boolean((window as PrivateWindow).privateScore), undefined, { timeout: 30_000 });
  }
  return tracker;
}

/** Runs inside the page: opens the synthesized scene, runs Hide Private Details, judges it at native resolution. */
async function executeAndJudgeCase(
  page: Page,
  one: PrivateCase,
  bgBase64: string,
  portraitsBase64: Record<string, string>,
  wantPicture: boolean,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly seconds: number;
  readonly status: string;
  readonly reason: string;
  readonly judgment: CaseJudgment;
  readonly pictureBase64: string | null;
}> {
  // 1. Build scene and open in editor, waiting for any progressive 24 MP full-res upload to settle.
  const dims = await page.evaluate(async (payload) => {
    const api = (window as PrivateWindow).privateScore!;
    const scene = await api.buildPrivateScene(payload);
    api.activeScene = scene;
    const opened = await window.__gimpshopDriver!.seed!.openImage({
      name: `${payload.one.key}.jpg`,
      type: 'image/jpeg',
      bytes: scene.jpegBase64,
    });
    await window.__gimpshopDriver!.goto!('editor', { workspace: 'simple' });
    await api.awaitPendingFullResolutionUpgrade(opened.documentId);
    return { width: scene.width, height: scene.height };
  }, { one, bgBase64, portraitsBase64 });

  await idle(page, 120);

  // 2. Run the real Hide Private Details command (safe default: blocks, clearBelow=true, unsure=false).
  const started = Date.now();
  const cmd = await page.evaluate(async () => {
    const res = await window.gimpshopAutomation!.runEditorCommand({
      id: 'editor.edit.hide-private-details',
      parameters: { style: 'blocks', faces: true, plates: true, writing: true, unsure: false },
    }) as unknown as { readonly outcome?: string; readonly receipt?: CommandReceipt };
    return res.receipt ?? {};
  });
  const seconds = (Date.now() - started) / 1000;
  await idle(page, 100);

  // 3. Judge at native resolution inside the browser page and optionally render a diagnostic before/after JPEG.
  const judged = await page.evaluate(async ({ receipt, makePicture }) => {
    const api = (window as PrivateWindow).privateScore!;
    const scene = api.activeScene!;
    const { document: doc, resourceBridge: bridge } = api.useEditorStore.getState();
    const coverLayer = doc?.layers.find((l) => l.name === 'Hidden details') ?? null;
    const baseLayer = doc?.layers[0] ?? null;
    const coverPx = coverLayer && bridge?.readLayerPixels ? bridge.readLayerPixels(coverLayer) : null;
    const basePx = coverLayer && baseLayer && bridge?.readLayerPixels ? bridge.readLayerPixels(baseLayer) : null;

    const cover = coverLayer && coverPx
      ? {
        x: Math.round(coverLayer.offset.x),
        y: Math.round(coverLayer.offset.y),
        width: coverPx.width,
        height: coverPx.height,
        rgba: coverPx.data,
      }
      : null;

    const hiddenRegions = receipt.hidden ?? [];
    const stillVisibleRegions = receipt.stillVisible ?? [];
    const judgment = api.judgePrivateCase({
      docWidth: scene.width,
      docHeight: scene.height,
      targets: scene.targets,
      cover,
      baseLayerRgba: basePx?.data ?? null,
      hiddenRegions,
      stillVisibleRegions,
    });

    let pictureBase64: string | null = null;
    if (makePicture) {
      const tw = scene.thumbWidth;
      const th = scene.thumbHeight;
      const afterSample = window.__gimpshopDriver!.photoPixels!(Math.max(tw, th));
      const canvas = new OffscreenCanvas(tw * 2 + 12, th);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Left: before with ground-truth boxes in green.
      const beforeImg = new ImageData(new Uint8ClampedArray(scene.thumbRgba), tw, th);
      const bCan = new OffscreenCanvas(tw, th);
      bCan.getContext('2d')!.putImageData(beforeImg, 0, 0);
      ctx.drawImage(bCan, 0, 0);
      const sx = tw / scene.width;
      const sy = th / scene.height;
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#22c55e';
      for (const t of scene.targets) {
        ctx.strokeRect(t.bbox.x * sx, t.bbox.y * sy, Math.max(4, t.bbox.w * sx), Math.max(4, t.bbox.h * sy));
      }

      // Right: actual editor output + dashed cyan for unsure, solid coral for hidden.
      if (afterSample) {
        const raw = Uint8Array.from(atob(afterSample.rgba), (c) => c.charCodeAt(0));
        const aCan = new OffscreenCanvas(afterSample.width, afterSample.height);
        aCan.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(raw), afterSample.width, afterSample.height), 0, 0);
        ctx.drawImage(aCan, tw + 12, 0, tw, th);
      } else {
        ctx.drawImage(bCan, tw + 12, 0);
      }
      ctx.save();
      ctx.translate(tw + 12, 0);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ef4444';
      for (const r of hiddenRegions) {
        ctx.strokeRect(r.x * sx, r.y * sy, Math.max(4, r.width * sx), Math.max(4, r.height * sy));
      }
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#38bdf8';
      for (const r of stillVisibleRegions) {
        ctx.strokeRect(r.x * sx, r.y * sy, Math.max(4, r.width * sx), Math.max(4, r.height * sy));
      }
      ctx.restore();

      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let str = '';
      for (let i = 0; i < bytes.length; i += 32768) str += String.fromCharCode(...bytes.subarray(i, i + 32768));
      pictureBase64 = btoa(str);
    }

    api.activeScene = undefined;
    return { judgment, pictureBase64 };
  }, { receipt: cmd, makePicture: wantPicture });

  return {
    width: dims.width,
    height: dims.height,
    seconds,
    status: cmd.status ?? 'unknown',
    reason: cmd.reason ?? '',
    judgment: judged.judgment,
    pictureBase64: judged.pictureBase64,
  };
}

async function openHidePrivateDialog(page: Page) {
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).or(page.getByRole('button', { name: 'Edit', exact: true })).first().click();
  await page.getByText('Retouch & Fix', { exact: true }).first().hover();
  await page.getByText('Hide Private Details…', { exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ timeout: 15_000 });
  return dialog;
}

/** Verifies the Hide Private Details window opens in its safe state, sends nothing, keeps nothing, and restores on 1 Undo. */
async function verifyDialogSafety(page: Page, one: PrivateCase, bgBase64: string, portraitsBase64: Record<string, string>): Promise<void> {
  const tracker = await ensurePrivatePage(page);
  const extBefore = tracker.count;

  await page.evaluate(async (payload) => {
    const api = (window as PrivateWindow).privateScore!;
    const scene = await api.buildPrivateScene(payload);
    const opened = await window.__gimpshopDriver!.seed!.openImage({ name: 'safety-check.jpg', type: 'image/jpeg', bytes: scene.jpegBase64 });
    await window.__gimpshopDriver!.goto!('editor', { workspace: 'simple' });
    await api.awaitPendingFullResolutionUpgrade(opened.documentId);
  }, { one, bgBase64, portraitsBase64 });
  await idle(page, 120);

  const beforeRgba = await page.evaluate(() => window.__gimpshopDriver!.photoPixels!(512)!.rgba);

  // 1. Open dialog via menu and check safe defaults: Keep Underneath OFF, Blocks selected.
  const dialog = await openHidePrivateDialog(page);
  const keepBelowChecked = await dialog.locator('[data-hide-private-keep-below=""] input[type="checkbox"], input[data-hide-private-keep-below=""]').first().isChecked().catch(async () => (
    dialog.getByRole('switch', { name: /Keep the Photo Underneath/iu }).isChecked()
  ));
  if (keepBelowChecked) throw new Error('SAFE STATE VIOLATION: Keep the Photo Underneath opened checked!');

  const blocksBtn = dialog.locator('[data-glide-target="blocks"], button[aria-label="Blocks"]').first();
  const blocksState = await blocksBtn.getAttribute('data-state');
  const blocksChecked = await blocksBtn.getAttribute('aria-checked');
  if (blocksState !== 'on' && blocksChecked !== 'true') {
    throw new Error(`SAFE STATE VIOLATION: expected Blocks style selected by default (data-state=${String(blocksState)}, aria-checked=${String(blocksChecked)})`);
  }

  // 2. Find inside dialog and verify safety warning.
  await dialog.locator('[data-hide-private-find=""]').click();
  await dialog.locator('[data-hide-private-find-summary=""]').waitFor({ timeout: 45_000 });
  const summaryText = await dialog.locator('[data-hide-private-find-summary=""]').innerText();
  if (!/Look for yourself/iu.test(summaryText)) {
    throw new Error(`Expected safety warning in find summary, got: ${summaryText}`);
  }

  // 3. Cancel: 0 Undo steps and 0 retained text in storage.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
  const retained = await page.evaluate((secrets) => {
    const dump: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)!;
      dump.push(`${k}=${localStorage.getItem(k) ?? ''}`);
    }
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i)!;
      dump.push(`${k}=${sessionStorage.getItem(k) ?? ''}`);
    }
    const joined = dump.join('\n');
    const leaked = secrets.filter((s) => s.length >= 4 && joined.includes(s));
    const undoLen = window.__gimpshopDriver!.openDocument!()!.undo.length;
    return { leaked, undoLen };
  }, one.lines ?? []);
  if (retained.leaked.length > 0) throw new Error(`PRIVACY VIOLATION: retained text in storage: ${retained.leaked.join(', ')}`);
  if (retained.undoLen !== 0) throw new Error(`SAFE STATE VIOLATION: Cancel left ${retained.undoLen} undo step(s)`);

  // 4. Re-open, Find -> Hide All -> Keep: verify 1 Undo step, hidden layer committed, underlying pixels erased, then 1 Undo restores cleanly.
  const dialog2 = await openHidePrivateDialog(page);
  await dialog2.locator('[data-hide-private-find=""]').click();
  await dialog2.locator('[data-hide-private-hide-all=""]').waitFor({ timeout: 45_000 });
  await dialog2.locator('[data-hide-private-hide-all=""]').click();
  await dialog2.locator('[data-hide-private-keep=""]').click();
  await dialog2.waitFor({ state: 'hidden', timeout: 30_000 });
  await idle(page, 120);

  const afterKeep = await page.evaluate(() => {
    const api = (window as PrivateWindow).privateScore!;
    const { document: doc, resourceBridge: bridge } = api.useEditorStore.getState();
    const coverLayer = doc?.layers.find((l) => l.name === 'Hidden details') ?? null;
    const baseLayer = doc?.layers[0] ?? null;
    const coverPx = coverLayer && bridge?.readLayerPixels ? bridge.readLayerPixels(coverLayer) : null;
    const basePx = coverLayer && baseLayer && bridge?.readLayerPixels ? bridge.readLayerPixels(baseLayer) : null;
    let opaqueCover = 0;
    let leaks = 0;
    if (coverLayer && coverPx && basePx && doc) {
      const ox = Math.round(coverLayer.offset.x);
      const oy = Math.round(coverLayer.offset.y);
      for (let y = 0; y < coverPx.height; y += 1) {
        for (let x = 0; x < coverPx.width; x += 1) {
          if (coverPx.data[(y * coverPx.width + x) * 4 + 3]! !== 255) continue;
          opaqueCover += 1;
          const dx = ox + x;
          const dy = oy + y;
          if (dx >= 0 && dx < doc.width && dy >= 0 && dy < doc.height) {
            const off = (dy * doc.width + dx) * 4;
            if (basePx.data[off]! > 2 || basePx.data[off + 1]! > 2 || basePx.data[off + 2]! > 2 || basePx.data[off + 3]! > 2) {
              leaks += 1;
            }
          }
        }
      }
    }
    return {
      undoLen: window.__gimpshopDriver!.openDocument!()!.undo.length,
      hasCoverLayer: Boolean(coverLayer),
      opaqueCover,
      leaks,
    };
  });
  if (afterKeep.undoLen !== 1) throw new Error(`Expected 1 Undo step after Keep, got ${afterKeep.undoLen}`);
  if (!afterKeep.hasCoverLayer || afterKeep.opaqueCover === 0) throw new Error('Keep did not commit Hidden details pixels');
  if (afterKeep.leaks > 0) throw new Error(`SAFE STATE VIOLATION: ${afterKeep.leaks} underlying pixels not erased after Keep`);

  await page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.edit.undo' }));
  await idle(page, 120);

  const afterUndo = await page.evaluate(() => {
    const api = (window as PrivateWindow).privateScore!;
    const { document: doc } = api.useEditorStore.getState();
    return {
      undoLen: window.__gimpshopDriver!.openDocument!()!.undo.length,
      hasCoverLayer: Boolean(doc?.layers.find((l) => l.name === 'Hidden details')),
      rgba: window.__gimpshopDriver!.photoPixels!(512)!.rgba,
    };
  });
  if (afterUndo.undoLen !== 0 || afterUndo.hasCoverLayer) {
    throw new Error(`Undo did not cleanly remove Hidden details (undoLen=${afterUndo.undoLen}, hasCover=${String(afterUndo.hasCoverLayer)})`);
  }
  if (afterUndo.rgba !== beforeRgba) {
    throw new Error('Undo did not restore the photo pixels identically');
  }
  if (tracker.count !== extBefore) {
    throw new Error(`PRIVACY VIOLATION: ${tracker.count - extBefore} external network request(s) attempted`);
  }

  await closePhoto(page);
  console.error('Dialog safety verified: Keep-Below=OFF, Blocks=default, warning shown, 0 retained secrets, 0 external requests, 0 undo on Cancel, Keep=1 Undo with erased base, Undo restores pixels identically.');
}

/** Generates a 20-step bad-to-good contact sheet on a work-half case so the bar can be verified by eye before measuring. */
async function runCalibration(page: Page, folder: string, sample: PrivateCase): Promise<void> {
  assertSafePath(folder);
  mkdirSync(folder, { recursive: true });
  await ensurePrivatePage(page);
  const bg = loadPhotoBase64(sample.photo);
  const { jpeg, rows } = await page.evaluate(async (payload) => {
    const api = (window as PrivateWindow).privateScore!;
    const scene = await api.buildPrivateScene(payload);
    const target = scene.targets[0]!;
    const { stripW, stripH, origStrip } = target;
    const cellW = 360;
    const cellH = 88;
    const cols = 4;
    const numRows = 5;
    const sheet = new OffscreenCanvas(cols * cellW, numRows * cellH);
    const sCtx = sheet.getContext('2d')!;
    sCtx.fillStyle = '#141416';
    sCtx.fillRect(0, 0, sheet.width, sheet.height);

    const reportRows: { readonly step: number; readonly desc: string; readonly cover: number; readonly minChar: number; readonly origCorr: number; readonly top1: number; readonly meanNcc: number }[] = [];

    const makeBlockStrip = (bs: number, jitter: number, coverFrac: number): Uint8Array => {
      const out = new Uint8Array(origStrip!);
      const covW = Math.round(stripW * coverFrac);
      let seed = 918273;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let by = 0; by < stripH; by += bs) {
        const y1 = Math.min(stripH, by + bs);
        for (let bx = 0; bx < covW; bx += bs) {
          const x1 = Math.min(covW, bx + bs);
          let sum = 0;
          let cnt = 0;
          for (let y = by; y < y1; y += 1) for (let x = bx; x < x1; x += 1) { sum += origStrip![y * stripW + x]!; cnt += 1; }
          const v = Math.max(0, Math.min(255, Math.round(sum / Math.max(1, cnt) + (rnd() * 2 - 1) * jitter)));
          for (let y = by; y < y1; y += 1) for (let x = bx; x < x1; x += 1) out[y * stripW + x] = v;
        }
      }
      return out;
    };

    const specs: { readonly desc: string; readonly strip: Uint8Array; readonly cover: number; readonly minChar: number }[] = [
      { desc: '00: uncovered 0%', strip: new Uint8Array(origStrip!), cover: 0, minChar: 0 },
      { desc: '01: half cov 50%', strip: makeBlockStrip(Math.ceil(stripH / 2), 12, 0.50), cover: 0.50, minChar: 0 },
      { desc: '02: 80% cov (3 ch left)', strip: makeBlockStrip(Math.ceil(stripH / 2), 12, 0.80), cover: 0.80, minChar: 0 },
      { desc: '03: 92% cov (1 ch left)', strip: makeBlockStrip(Math.ceil(stripH / 2), 12, 0.92), cover: 0.92, minChar: 0 },
      { desc: '04: 96% cov (edge clip)', strip: makeBlockStrip(Math.ceil(stripH / 2), 12, 0.96), cover: 0.96, minChar: 0.55 },
      { desc: '05: 2px blocks', strip: makeBlockStrip(2, 0, 1), cover: 1, minChar: 1 },
      { desc: '06: 4px blocks', strip: makeBlockStrip(4, 0, 1), cover: 1, minChar: 1 },
      { desc: '07: 6px blocks', strip: makeBlockStrip(6, 0, 1), cover: 1, minChar: 1 },
      { desc: '08: 8px blocks', strip: makeBlockStrip(8, 0, 1), cover: 1, minChar: 1 },
      { desc: '09: 10px blocks', strip: makeBlockStrip(10, 0, 1), cover: 1, minChar: 1 },
      { desc: '10: 12px blocks', strip: makeBlockStrip(12, 0, 1), cover: 1, minChar: 1 },
      { desc: '11: 14px blocks', strip: makeBlockStrip(14, 0, 1), cover: 1, minChar: 1 },
      { desc: '12: 16px blocks', strip: makeBlockStrip(16, 0, 1), cover: 1, minChar: 1 },
      { desc: '13: 18px blocks', strip: makeBlockStrip(18, 0, 1), cover: 1, minChar: 1 },
      { desc: '14: 2-row blocks no-jit', strip: makeBlockStrip(Math.ceil(stripH / 2), 0, 1), cover: 1, minChar: 1 },
      { desc: '15: 2-row blocks +jit12', strip: makeBlockStrip(Math.ceil(stripH / 2), 12, 1), cover: 1, minChar: 1 },
      { desc: '16: 2-row blocks +jit20', strip: makeBlockStrip(Math.ceil(stripH / 2), 20, 1), cover: 1, minChar: 1 },
      { desc: '17: 1.5-row +jit12', strip: makeBlockStrip(Math.ceil(stripH * 0.65), 12, 1), cover: 1, minChar: 1 },
      { desc: '18: 1-row blocks +jit12', strip: makeBlockStrip(stripH, 12, 1), cover: 1, minChar: 1 },
      { desc: '19: solid charcoal', strip: new Uint8Array(stripW * stripH).fill(28), cover: 1, minChar: 1 },
    ];

    for (let i = 0; i < specs.length; i += 1) {
      const sp = specs[i]!;
      const r = api.measureTextReadability(target, sp.strip);
      reportRows.push({
        step: i, desc: sp.desc, cover: sp.cover, minChar: sp.minChar,
        origCorr: r.origCorr, top1: r.top1Share, meanNcc: r.meanTrueNcc,
      });
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x0 = col * cellW + 8;
      const y0 = row * cellH + 8;
      const tile = new OffscreenCanvas(stripW, stripH);
      const tCtx = tile.getContext('2d')!;
      const img = tCtx.createImageData(stripW, stripH);
      for (let p = 0; p < sp.strip.length; p += 1) {
        img.data[p * 4] = sp.strip[p]!;
        img.data[p * 4 + 1] = sp.strip[p]!;
        img.data[p * 4 + 2] = sp.strip[p]!;
        img.data[p * 4 + 3] = 255;
      }
      tCtx.putImageData(img, 0, 0);
      const drawW = cellW - 16;
      const drawH = Math.min(44, Math.round((drawW / stripW) * stripH));
      sCtx.drawImage(tile, x0, y0 + 22, drawW, drawH);
      sCtx.fillStyle = '#e4e4e7';
      sCtx.font = '11px Menlo, monospace';
      sCtx.fillText(`${sp.desc} | corr=${r.origCorr.toFixed(2)} top1=${Math.round(r.top1Share * 100)}%`, x0, y0 + 13);
    }
    const blob = await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let str = '';
    for (let i = 0; i < bytes.length; i += 32768) str += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { jpeg: btoa(str), rows: reportRows };
  }, { one: sample, bgBase64: bg, portraitsBase64: {} });

  writeFileSync(join(folder, 'calibration-bar.jpg'), Buffer.from(jpeg, 'base64'));
  for (const r of rows) {
    console.log(`${r.desc.padEnd(25)} cov=${(r.cover * 100).toFixed(0).padStart(3)}% ch=${(r.minChar * 100).toFixed(0).padStart(3)}% origCorr=${r.origCorr.toFixed(3)} top1=${(r.top1 * 100).toFixed(0).padStart(3)}% meanNcc=${r.meanNcc.toFixed(3)}`);
  }
}

function report(results: readonly CaseResult[], asked: number): void {
  for (const r of results) {
    const j = r.judgment;
    const sz = r.case.large ? '24MP' : '    ';
    const font = r.case.fontPx > 0 ? `${String(r.case.fontPx).padStart(3)}px` : '  -  ';
    const ang = `${r.case.angleDeg >= 0 ? '+' : ''}${String(r.case.angleDeg).padStart(2)}°`;
    console.log(
      `${String(r.index).padStart(2)} ${j.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(14)} ${sz} ${font} ${ang.padStart(4)} ${r.case.surface.padEnd(11)}`
      + ` cov=${(j.minCover * 100).toFixed(0).padStart(3)}% ch=${(j.minCharCover * 100).toFixed(0).padStart(3)}%`
      + ` corr=${j.maxOrigCorr.toFixed(2)} ext=${(j.extraCoverShare * 100).toFixed(2).padStart(5)}%`
      + ` h=${j.hiddenCount} u=${j.unsureCount} ${r.seconds.toFixed(1).padStart(4)}s | ${j.why}`,
    );
  }

  const largeTimes = results.filter((r) => r.case.large).map((r) => r.seconds).sort((a, b) => a - b);
  if (largeTimes.length > 0) {
    const median = largeTimes[Math.floor(largeTimes.length / 2)]!;
    const max = largeTimes[largeTimes.length - 1]!;
    console.log(`\n24 MP times (n=${largeTimes.length}): median ${median.toFixed(2)} s, max ${max.toFixed(2)} s`);
  }
  const externalTotal = results.reduce((sum, r) => sum + r.externalRequests, 0);
  const leakTotal = results.reduce((sum, r) => sum + r.judgment.underlyingLeaks, 0);
  if (externalTotal > 0 || leakTotal > 0) {
    console.log(`SAFETY ALERTS: externalRequests=${externalTotal}, underlyingLeaks=${leakTotal}`);
  }

  reportMarks('hide private', results.map((r) => ({ mark: r.judgment.mark, kind: r.case.kind, half: r.case.half })), asked);
}

async function main(): Promise<void> {
  if (readDir) {
    assertSafePath(readDir);
    const saved = JSON.parse(readFileSync(join(readDir, 'cases.json'), 'utf8')) as CaseResult[];
    report(saved, saved.length);
    return;
  }

  if (calibrateDir) {
    const sample = privateCases().find((c) => c.half === 'work' && c.kind === 'bank card')!;
    await runInApp([sample], (one) => one.key, async (page, one) => {
      await runCalibration(page, calibrateDir, one);
      return null;
    });
    return;
  }

  const cases = privateCases().filter((one) => (
    (half ? (half === 'all' || one.half === half) : one.half !== 'new')
    && (!only || new RegExp(only, 'u').test(`${one.key} ${one.kind} ${one.surface}${one.large ? ' 24mp' : ''}`))
  ));
  if (out) {
    assertSafePath(out);
    mkdirSync(out, { recursive: true });
  }

  let dialogCheckStarted = false;
  let dialogCheckDone: Promise<void> | null = null;
  const safetySample = privateCases().find((c) => c.half === 'work' && c.kind === 'letter')!;

  if (checkDialog && cases.length === 0) {
    await runInApp([safetySample], (one) => one.key, async (page, one) => {
      await verifyDialogSafety(page, one, loadPhotoBase64(one.photo), requiredPortraitsFor(one));
      return null;
    });
    return;
  }

  const results = await runInApp(cases, (one) => one.key, async (page, one): Promise<CaseResult> => {
    const tracker = await ensurePrivatePage(page);
    if (checkDialog && !dialogCheckStarted) {
      dialogCheckStarted = true;
      dialogCheckDone = verifyDialogSafety(page, safetySample, loadPhotoBase64(safetySample.photo), requiredPortraitsFor(safetySample));
      await dialogCheckDone;
    } else if (dialogCheckDone) {
      await dialogCheckDone;
    }

    const extBefore = tracker.count;
    const ran = await executeAndJudgeCase(
      page,
      one,
      loadPhotoBase64(one.photo),
      requiredPortraitsFor(one),
      Boolean(out) && (one.half === 'work' || one.half === 'new'),
    );
    if (out && ran.pictureBase64) {
      writeFileSync(join(out, `${one.key}.jpg`), Buffer.from(ran.pictureBase64, 'base64'));
    }
    await closePhoto(page);
    const result: CaseResult = {
      index: one.index,
      case: one,
      judgment: ran.judgment,
      seconds: ran.seconds,
      width: ran.width,
      height: ran.height,
      status: ran.status,
      reason: ran.reason,
      externalRequests: tracker.count - extBefore,
    };
    console.error(`${String(one.index).padStart(2)} ${ran.judgment.mark.padEnd(7)} ${one.key} (${ran.seconds.toFixed(1)}s) ${ran.judgment.why}`);
    return result;
  });

  results.sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 2));
  report(results, cases.length);
}

await main();
process.exit(0);
