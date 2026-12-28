/**
 * How well does Color an Old Photo color aged prints? Good color photos are turned gray, brown, faded, and scratched by
 * program (`oldDamage.ts`), opened in the running app, and colored the way a person does in the window: open Color an Old
 * Photo, click the thing, choose the nearest offered color, and Keep. No model judges, nothing leaves this computer.
 *
 *   npx vite-node scripts/score/colorOld.ts -- --url http://127.0.0.1:8276/    every case, table + one line of JSON
 *   … --half work | count      one half; look at the pictures of the work half only
 *   … --only <regex>           cases whose key matches this pattern
 *   … --out <folder>           writes pictures (4-panel strip: original, damaged, colored, mask overlay) + `--read` data
 *   … --read <folder>          re-judges an earlier run without a browser
 *   … --pages 2                windows side by side
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';
import { MATERIAL_CATALOG } from '@/lib/colorOldPhoto/materialSwatches';
import type { HandNatural } from '@/lib/hand/contract';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { ALLOWED_MATERIALS, colorOldCases, OLD_KIND_FOR, type ColorOldCase } from './colorOldCases';
import { colorOldComplaint, decodeRle, hexToOklab, judgeColorOld, type ColorOldJudged, type Plane, type TruthMask } from './colorOldJudge';
import type { OldCase } from './oldCases';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out');
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

interface OutlineEntry {
  readonly photo: string;
  readonly size: readonly [number, number];
  readonly rle: readonly number[];
  readonly eyes?: readonly number[];
  readonly teeth?: readonly number[];
  readonly hair?: readonly number[];
}

const outlines = JSON.parse(readFileSync(new URL('./colorOldOutlines.json', import.meta.url), 'utf8')) as Record<string, OutlineEntry>;

function truthOf(outlineKey: string): TruthMask {
  const entry = outlines[outlineKey]!;
  const [width, height] = entry.size, n = width * height;
  return {
    width,
    height,
    truth: decodeRle(entry.rle, n),
    eyes: entry.eyes ? decodeRle(entry.eyes, n) : null,
    teeth: entry.teeth ? decodeRle(entry.teeth, n) : null,
    hair: entry.hair ? decodeRle(entry.hair, n) : null,
  };
}

/** Picks the offered swatch in `ALLOWED_MATERIALS[kind]` whose rendered color on the thing is nearest to `(L, a, b)`. */
function nearestOfferedSwatch(kind: ColorOldCase['kind'], targetLab: readonly [number, number, number]): { readonly material: HandNatural; readonly hex: string; readonly name: string } {
  const allowed = new Set(ALLOWED_MATERIALS[kind]);
  const [objL, objA, objB] = targetLab;
  let best: { material: HandNatural; hex: string; name: string } | null = null;
  let bestDist = Infinity;
  for (const entry of MATERIAL_CATALOG) {
    if (!allowed.has(entry.id)) continue;
    const hiScale = entry.id === 'skin' ? 1.4 : entry.id === 'hair' ? 1.2 : 1;
    const lWeight = entry.id === 'skin' || entry.id === 'hair' ? 0.30 : 0.12;
    for (const sw of entry.swatches) {
      const [sL, sa, sb] = hexToOklab(sw.hex);
      // Match the actual rendered chromaticity produced by `renderNaturalTintPatch` at the object's lightness,
      // plus lightness affinity so skin/hair swatches pick the right tone step (Porcelain vs Rich brown).
      const cScale = Math.min(hiScale, Math.max(0.6, objL / Math.max(0.05, sL)));
      const ra = sa * cScale, rb = sb * cScale;
      const d = (ra - objA) ** 2 + (rb - objB) ** 2 + ((sL - objL) * lWeight) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = { material: entry.id, hex: sw.hex, name: sw.name };
      }
    }
  }
  return best!;
}

interface OpenedInPage {
  readonly full: { readonly width: number; readonly height: number };
  readonly gtW: number;
  readonly gtH: number;
  readonly was: Plane;
  readonly damaged: Plane;
  readonly neutralBefore: Plane;
  readonly trueLab: readonly [number, number, number];
}
type ColorOldWindow = typeof window & {
  readonly oldDamage: typeof import('./oldDamage');
  readonly colorOldJudge: typeof import('./colorOldJudge');
  readonly editorStore: typeof import('@/state/editorStore');
  colorOldOpened: OpenedInPage;
};

/** Runs in the page: creates the aged print at full size, computes the true object Lab inside `truthRle`, and opens it. */
async function openAgedPrint({
  bytes, one, oldCase, gtW, gtH, truthRle,
}: {
  bytes: string; one: ColorOldCase; oldCase: OldCase; gtW: number; gtH: number; truthRle: readonly number[];
}): Promise<{ readonly trueLab: readonly [number, number, number] }> {
  const { damagePrint } = (window as ColorOldWindow).oldDamage;
  const { decodeRle, rgb8ToOklab } = (window as ColorOldWindow).colorOldJudge;
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (ch) => ch.charCodeAt(0))]));
  const scale = one.long ? one.long / Math.max(bitmap.width, bitmap.height) : 1;
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const good = pen.getImageData(0, 0, width, height);
  const toSmall = (rgba: Uint8ClampedArray): Uint8Array => {
    const src = new OffscreenCanvas(width, height);
    src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const dst = new OffscreenCanvas(gtW, gtH), dpen = dst.getContext('2d')!;
    dpen.imageSmoothingQuality = 'high';
    dpen.drawImage(src, 0, 0, gtW, gtH);
    return new Uint8Array(dpen.getImageData(0, 0, gtW, gtH).data);
  };
  const wasSmall = toSmall(good.data);

  // Median true Oklab inside the ground-truth object on the undamaged original photo.
  const truth = decodeRle(truthRle, gtW * gtH);
  const Ls: number[] = [], As: number[] = [], Bs: number[] = [];
  for (let i = 0; i < truth.length; i += 1) {
    if (!truth[i]) continue;
    const p = i * 4;
    const [L, a, b] = rgb8ToOklab(wasSmall[p]!, wasSmall[p + 1]!, wasSmall[p + 2]!);
    Ls.push(L); As.push(a); Bs.push(b);
  }
  const med = (arr: number[]) => { arr.sort((x, y) => x - y); return arr[arr.length >> 1] ?? 0; };
  const trueLab: readonly [number, number, number] = [med(Ls), med(As), med(Bs)];

  // Programmatic aging (`oldDamage.ts`, monochrome + optional sepia brown cast).
  const done = damagePrint({ width, height, data: new Uint8ClampedArray(good.data) }, oldCase);
  if (one.damage === 'brown') {
    // Clean sepia/brown photographic print tone (full contrast, warm brown paper cast in linear light).
    const LIN = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    const enc = (v: number): number => { const c = Math.min(1, Math.max(0, v)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); };
    const gains = [1.08, 0.94, 0.68] as const;
    for (let i = 0; i < done.photo.data.length; i += 4) {
      const Y = LIN[done.photo.data[i]!]!;
      done.photo.data[i] = enc(Y * gains[0]);
      done.photo.data[i + 1] = enc(Y * gains[1]);
      done.photo.data[i + 2] = enc(Y * gains[2]);
    }
  }
  const damagedSmall = toSmall(done.photo.data);
  // Neutral Rec.709 copy of the damaged print (what light & shade must remain after coloring).
  const LIN = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const neutralData = new Uint8Array(damagedSmall.length);
  for (let i = 0; i < damagedSmall.length; i += 4) {
    const Y = LIN[damagedSmall[i]!]! * 0.2126 + LIN[damagedSmall[i + 1]!]! * 0.7152 + LIN[damagedSmall[i + 2]!]! * 0.0722;
    const v = Math.max(0, Math.min(255, Math.round(255 * (Y <= 0.0031308 ? Y * 12.92 : 1.055 * Y ** (1 / 2.4) - 0.055))));
    neutralData[i] = v; neutralData[i + 1] = v; neutralData[i + 2] = v; neutralData[i + 3] = 255;
  }

  pen.putImageData(new ImageData(new Uint8ClampedArray(done.photo.data), width, height), 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  (window as ColorOldWindow).colorOldOpened = {
    full: { width, height },
    gtW,
    gtH,
    was: { width: gtW, height: gtH, data: wasSmall },
    damaged: { width: gtW, height: gtH, data: damagedSmall },
    neutralBefore: { width: gtW, height: gtH, data: neutralData },
    trueLab,
  };
  await window.__gimpshopDriver!.seed!.openImage({ name: `${one.key}.jpg`, type: 'image/jpeg', bytes: jpeg });
  await window.__gimpshopDriver!.goto!('editor', { workspace: 'simple' });
  return { trueLab };
}

/** Runs in the page: reads the composited photo + the kept colored-thing layer's alpha, judges, and optionally packs `--out`. */
async function judgeKeptInPage({
  one, outline, chosenHex, isKept,
}: {
  one: ColorOldCase; outline: OutlineEntry; chosenHex: string; isKept: boolean;
}) {
  const { colorOldOpened: opened, colorOldJudge: { decodeRle, judgeColorOld, colorOldComplaint } } = window as ColorOldWindow;
  const driver = window.__gimpshopDriver!;
  const { gtW, gtH, was, damaged, neutralBefore } = opened;

  // 1. Read composited photo as shown on screen and resize cleanly to `(gtW, gtH)`.
  const read = driver.photoPixels!(Math.max(gtW, gtH))!;
  const rawNow = Uint8ClampedArray.from(atob(read.rgba), (ch) => ch.charCodeAt(0));
  const nowCanvas = new OffscreenCanvas(read.width, read.height);
  nowCanvas.getContext('2d')!.putImageData(new ImageData(rawNow, read.width, read.height), 0, 0);
  const resizedNow = new OffscreenCanvas(gtW, gtH), rPen = resizedNow.getContext('2d')!;
  rPen.imageSmoothingQuality = 'high';
  rPen.drawImage(nowCanvas, 0, 0, gtW, gtH);
  const now: Plane = { width: gtW, height: gtH, data: new Uint8Array(rPen.getImageData(0, 0, gtW, gtH).data) };

  // 2. Read the committed colored-thing layer's exact alpha plane at `(gtW, gtH)`.
  const { useEditorStore } = (window as ColorOldWindow).editorStore;
  const { document: doc, resourceBridge } = useEditorStore.getState();
  const group = [...doc!.layers].reverse().find((l) => l.type === 'group' && l.name.startsWith('Color an Old Photo'));
  const thingLayer = group
    ? doc!.layers.find((l) => l.parentId === group.id && l.type === 'raster' && l.name !== 'Rest of photo')
    : null;
  const thingAlpha = new Uint8Array(gtW * gtH);
  let layerInfo = 'none';
  if (thingLayer && resourceBridge?.captureLayerResourceSnapshot) {
    const snap = resourceBridge.captureLayerResourceSnapshot(thingLayer.id, 128_000_000);
    if (snap) {
      const { width: sw, height: sh, storage, data } = snap.source;
      const docW = doc!.width, docH = doc!.height;
      const ox = thingLayer.offset.x, oy = thingLayer.offset.y;
      const lw = thingLayer.size.w, lh = thingLayer.size.h;
      layerInfo = `${thingLayer.name} ${sw}x${sh} @${ox},${oy} ${lw}x${lh} ${storage}`;
      // `RAW_TEXTURE_SNAPSHOT_ORIGIN === 'webgl-lower-left'`: WebGL readPixels row 0 is the bottom of the texture.
      for (let gy = 0; gy < gtH; gy += 1) {
        const docY = ((gy + 0.5) * docH) / gtH;
        const ly = (docY - oy) * sh / Math.max(1, lh);
        if (ly < 0 || ly >= sh) continue;
        const sy = sh - 1 - Math.min(sh - 1, Math.floor(ly));
        for (let gx = 0; gx < gtW; gx += 1) {
          const docX = ((gx + 0.5) * docW) / gtW;
          const lx = (docX - ox) * sw / Math.max(1, lw);
          if (lx < 0 || lx >= sw) continue;
          const sx = Math.min(sw - 1, Math.floor(lx));
          const p = (sy * sw + sx) * 4 + 3;
          const a = storage === 'rgba16f-float32'
            ? Math.round(Math.min(1, Math.max(0, (data as Float32Array)[p]!)) * 255)
            : (data as Uint8Array)[p]!;
          thingAlpha[gy * gtW + gx] = a;
        }
      }
    }
  }

  const n = gtW * gtH;
  const mask: TruthMask = {
    width: gtW,
    height: gtH,
    truth: decodeRle(outline.rle, n),
    eyes: outline.eyes ? decodeRle(outline.eyes, n) : null,
    teeth: outline.teeth ? decodeRle(outline.teeth, n) : null,
    hair: outline.hair ? decodeRle(outline.hair, n) : null,
  };
  const judged = judgeColorOld(one.kind, neutralBefore, now, thingAlpha, mask, chosenHex);
  const why = colorOldComplaint(one.kind, judged);
  if (!isKept) return { judged, why, layerInfo, kept: null };

  // Build 4-panel visual strip (Original | Damaged | Colored | Mask: green=hit, red=missing, blue=spill)
  const stripW = gtW * 4 + 12, stripH = gtH;
  const strip = new OffscreenCanvas(stripW, stripH), spen = strip.getContext('2d')!;
  spen.fillStyle = '#141414'; spen.fillRect(0, 0, stripW, stripH);
  const putPanel = (rgba: Uint8Array, idx: number) => {
    const tmp = new OffscreenCanvas(gtW, gtH);
    tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), gtW, gtH), 0, 0);
    spen.drawImage(tmp, idx * (gtW + 4), 0);
  };
  putPanel(was.data, 0);
  putPanel(damaged.data, 1);
  putPanel(now.data, 2);
  // Panel 3: mask diagnostic overlay on grayscale photo
  const overlay = new Uint8Array(neutralBefore.data);
  for (let i = 0; i < n; i += 1) {
    const t = mask.truth[i] === 1, c = thingAlpha[i]! >= 90, p = i * 4;
    if (t && c) { overlay[p] = overlay[p]! * 0.55; overlay[p + 1] = Math.min(255, overlay[p + 1]! * 0.55 + 115); overlay[p + 2] = overlay[p + 2]! * 0.55; }
    else if (t && !c) { overlay[p] = Math.min(255, overlay[p]! * 0.4 + 185); overlay[p + 1] = overlay[p + 1]! * 0.35; overlay[p + 2] = overlay[p + 2]! * 0.35; }
    else if (!t && c) { overlay[p] = overlay[p]! * 0.35; overlay[p + 1] = overlay[p + 1]! * 0.55; overlay[p + 2] = Math.min(255, overlay[p + 2]! * 0.4 + 190); }
    if (mask.eyes && mask.eyes[i]) { overlay[p] = 255; overlay[p + 1] = 40; overlay[p + 2] = 220; }
    if (mask.teeth && mask.teeth[i]) { overlay[p] = 40; overlay[p + 1] = 240; overlay[p + 2] = 255; }
  }
  putPanel(overlay, 3);
  const toB64 = async (blob: Blob): Promise<string> => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]!);
    reader.readAsDataURL(blob);
  });
  const stripJpg = await toB64(await strip.convertToBlob({ type: 'image/jpeg', quality: 0.88 }));
  const packed = new Blob([neutralBefore.data, now.data, thingAlpha] as BlobPart[]).stream().pipeThrough(new CompressionStream('deflate'));
  return {
    judged,
    why,
    layerInfo,
    kept: { width: gtW, height: gtH, stripJpg, pixels: await toB64(await new Response(packed).blob()) },
  };
}

const idle = (page: Page, quietMs = 150) => page.evaluate((quiet) => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 20_000 }).catch(() => null), quietMs);

interface Result {
  readonly case: ColorOldCase;
  readonly mark: 'right' | 'wrong' | 'stopped';
  readonly why: string;
  readonly guessedMaterial: string;
  readonly chosenMaterial: string;
  readonly chosenHex: string;
  readonly chosenName: string;
  readonly layerInfo: string;
  readonly judged: ColorOldJudged | null;
  readonly seconds: number;
}
type KeptMeta = Omit<Result, 'mark' | 'why' | 'judged'> & { readonly width: number; readonly height: number };

function readAgain(folder: string, one: ColorOldCase): Result {
  const meta = JSON.parse(readFileSync(join(folder, `${one.key}.json`), 'utf8')) as KeptMeta;
  const { width, height } = meta;
  const bytes = new Uint8Array(inflateSync(readFileSync(join(folder, `${one.key}.seen`))));
  const rgbaBytes = width * height * 4;
  const neutralBefore: Plane = { width, height, data: bytes.subarray(0, rgbaBytes) };
  const now: Plane = { width, height, data: bytes.subarray(rgbaBytes, rgbaBytes * 2) };
  const thingAlpha = bytes.subarray(rgbaBytes * 2, rgbaBytes * 2 + width * height);
  const judged = judgeColorOld(one.kind, neutralBefore, now, thingAlpha, truthOf(one.outline), meta.chosenHex);
  const why = colorOldComplaint(one.kind, judged);
  return { ...meta, judged, why: why ?? '', mark: why === null ? 'right' : 'wrong' };
}

async function runCase(page: Page, one: ColorOldCase): Promise<Result> {
  const outline = outlines[one.outline]!;
  const [gtW, gtH] = outline.size;
  const oldCase: OldCase = {
    key: one.key, half: one.half, photo: one.photo, kind: OLD_KIND_FOR[one.damage],
    long: one.long, mono: true, hand: 1, own: null, through: one.through, seed: one.seed,
  };
  const { trueLab } = await page.evaluate(openAgedPrint, {
    bytes: readFileSync(join(photos, `${one.photo}.jpg`)).toString('base64'),
    one, oldCase, gtW, gtH, truthRle: outline.rle,
  });
  await idle(page);

  const chosen = nearestOfferedSwatch(one.kind, trueLab);
  const started = Date.now();
  const stopped = (why: string, guessedMaterial = ''): Result => ({
    case: one, mark: 'stopped', why, guessedMaterial,
    chosenMaterial: chosen.material, chosenHex: chosen.hex, chosenName: chosen.name,
    layerInfo: '', judged: null, seconds: (Date.now() - started) / 1000,
  });

  // 1. Open Color an Old Photo via the real editor command (retrying briefly if a 24 MP upload is still settling).
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const err = await page.evaluate(async () => {
      try {
        await window.gimpshopAutomation!.runEditorCommand({ id: 'editor.image.color-old-photo', allowUi: true });
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    });
    if (err === null) break;
    if (!err.includes('Wait for the full photo') || attempt === 14) throw new Error(err);
    await page.waitForTimeout(400);
  }
  const sheet = page.locator('[data-color-old-photo-sheet]');
  if (!await sheet.waitFor({ timeout: 30_000 }).then(() => true, () => false)) return stopped('window did not open');
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-color-old-photo-sheet]');
    return el !== null && el.getAttribute('aria-busy') === 'false';
  }, undefined, { timeout: 60_000 });
  const canvasOverlay = page.locator('[data-color-old-photo-canvas]');
  if (!await canvasOverlay.waitFor({ timeout: 20_000 }).then(() => true, () => false)) return stopped('canvas overlay missing');
  await idle(page, 120);

  // 2. Click the thing on the open photo.
  const pt = await page.evaluate(([fx, fy]) => window.__gimpshopDriver!.photoPoint!(fx!, fy!), [...one.at] as [number, number]);
  if (!pt) return stopped('photo point missing');
  await page.mouse.move(pt.x - 2, pt.y - 2);
  await page.mouse.click(pt.x, pt.y);

  // 3. Wait for the picker to appear (or detect "nothing found" / download ask).
  const picker = page.locator('[data-color-old-photo-picker]');
  let picked = false;
  for (const t0 = Date.now(); Date.now() - t0 < 60_000; await page.waitForTimeout(100)) {
    if (await picker.isVisible().catch(() => false)) {
      const busy = await sheet.getAttribute('data-busy-touch').catch(() => null);
      if (busy !== 'true') { picked = true; break; }
    }
    const statusText = (await sheet.locator('[role="status"]').allInnerTexts().catch(() => [])).join(' ');
    if (statusText.includes('Nothing distinct')) {
      await page.keyboard.press('Escape').catch(() => undefined);
      return stopped('nothing found under click');
    }
    const downloadBtn = page.getByRole('button', { name: 'Download', exact: true });
    if (await downloadBtn.isVisible().catch(() => false)) {
      await page.keyboard.press('Escape').catch(() => undefined);
      return stopped('asked to download object finder');
    }
  }
  if (!picked) {
    await page.keyboard.press('Escape').catch(() => undefined);
    return stopped('timed out waiting for click result');
  }

  // Record what material the app guessed first.
  const guessedMaterial = await page.locator('[data-color-old-photo-materials] button[aria-pressed="true"]')
    .first().getAttribute('data-material').catch(() => null) ?? '';

  // 4. Switch to the matching material if needed and click the nearest offered swatch.
  if (guessedMaterial !== chosen.material) {
    const matBtn = page.locator(`[data-color-old-photo-materials] button[data-material="${chosen.material}"]`);
    if (!await matBtn.isVisible().catch(() => false)) {
      const more = page.locator('[data-material-more]');
      if (await more.isVisible().catch(() => false)) await more.click();
    }
    if (!await matBtn.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
      await page.keyboard.press('Escape').catch(() => undefined);
      return stopped(`material ${chosen.material} unavailable`, guessedMaterial);
    }
    await matBtn.click();
  }
  const swatchBtn = page.locator(`[data-color-old-photo-swatches] button[data-swatch-hex="${chosen.hex}"]`);
  if (!await swatchBtn.waitFor({ timeout: 15_000 }).then(() => true, () => false)) {
    await page.keyboard.press('Escape').catch(() => undefined);
    return stopped(`swatch ${chosen.hex} did not render`, guessedMaterial);
  }
  await swatchBtn.click();

  // 5. Wait for Keep button to become enabled, then click Keep and wait for the dialog to close.
  const keepBtn = page.getByRole('button', { name: 'Keep', exact: true });
  await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll('button')];
    const k = buttons.find((b) => b.textContent?.trim() === 'Keep');
    return Boolean(k && !k.disabled);
  }, undefined, { timeout: 60_000 });
  await idle(page, 120);
  await keepBtn.click();
  await sheet.waitFor({ state: 'detached', timeout: 90_000 });
  await idle(page, 180);

  const seconds = (Date.now() - started) / 1000;
  const { judged, why, layerInfo, kept } = await page.evaluate(judgeKeptInPage, {
    one, outline, chosenHex: chosen.hex, isKept: Boolean(out),
  });
  const result: Result = {
    case: one,
    mark: why === null ? 'right' : 'wrong',
    why: why ?? '',
    guessedMaterial,
    chosenMaterial: chosen.material,
    chosenHex: chosen.hex,
    chosenName: chosen.name,
    layerInfo,
    judged,
    seconds,
  };
  if (out && kept) {
    const meta: KeptMeta = {
      case: one, guessedMaterial, chosenMaterial: chosen.material, chosenHex: chosen.hex, chosenName: chosen.name,
      layerInfo, seconds, width: kept.width, height: kept.height,
    };
    writeFileSync(join(out, `${one.key}.seen`), Buffer.from(kept.pixels, 'base64'));
    writeFileSync(join(out, `${one.key}.json`), JSON.stringify(meta));
    writeFileSync(join(out, `${one.key}.jpg`), Buffer.from(kept.stripJpg, 'base64'));
  }
  return result;
}

async function closeDocument(page: Page): Promise<boolean> {
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true })).then(() => true, () => false);
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  void unsaved.waitFor({ timeout: 15_000 }).then(() => unsaved.click()).catch(() => undefined);
  return Promise.race([closing, page.waitForTimeout(25_000).then(() => false, () => false)]);
}

function report(results: readonly Result[]): void {
  const pct = (v: number | undefined) => (v === undefined ? '   –' : `${(v * 100).toFixed(0)}%`.padStart(4));
  const f3 = (v: number | undefined | null) => (v === undefined || v === null ? '   – ' : v.toFixed(3).padStart(5));
  const f1 = (v: number | undefined | null) => (v === undefined || v === null ? '  – ' : v.toFixed(1).padStart(4));
  for (const r of results) {
    const j = r.judged;
    const mat = r.guessedMaterial === r.chosenMaterial ? r.chosenMaterial : `${r.guessedMaterial || '?'}→${r.chosenMaterial}`;
    console.log(
      `${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.key.padEnd(38)}${r.case.long ? '24MP ' : '     '}`
      + `miss${pct(j?.missing)} spill${pct(j?.tooMuch)} iou${f3(j?.iou)} `
      + `eye${f3(j?.eyeChroma)} teeth${f3(j?.teethChroma)} hSpill${pct(j?.hairSpill)} `
      + `rim${pct(j?.hardRim)} dL${f1(j?.lightDrift)} `
      + `C${f3(j?.midChroma)} hi${f3(j?.hiRatio)} lo${f3(j?.loRatio)} hue${f1(j?.hueErr)} `
      + `cast${f3(j?.paperCast)} ${r.seconds.toFixed(1).padStart(4)}s [${mat}] | ${r.why}`,
    );
  }
  const count = (some: readonly Result[], mark: Result['mark']) => some.filter((r) => r.mark === mark).length;
  const line = (some: readonly Result[]) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  const ofHalf = (which: string) => results.filter((r) => r.case.half === which);
  console.log(`\n${'kind'.padEnd(10)}${['cases', 'right', 'wrong', 'stopped', 'work', 'count'].map((h) => h.padStart(8)).join('')}`);
  for (const kind of new Set(results.map((r) => r.case.kind))) {
    const some = results.filter((r) => r.case.kind === kind), sum = line(some);
    const part = (which: string) => { const own = ofHalf(which).filter((r) => r.case.kind === kind); return `${count(own, 'right')}/${own.length}`; };
    console.log(`${kind.padEnd(10)}${[sum.of, sum.right, sum.wrong, sum.stopped, part('work'), part('count')].map((v) => String(v).padStart(8)).join('')}`);
  }
  console.log(JSON.stringify({ area: 'color old photo', ...line(results), work: line(ofHalf('work')), count: line(ofHalf('count')) }));
}

const MODEL_CACHE = 'gimpshop-local-models-v1';
const FINDER_YES = 'gimpshop.objectFinderAllowed.v1';

/** Copies the three local SAM2 files already on this device into browser Cache Storage so runs stay offline (without `fetch` or `research` imports). */
async function seedSamModels(page: Page, origin: string): Promise<void> {
  const dir = process.env.GIMPSHOP_FILM_MODELS ?? join(homedir(), '.gimpshop-tools/models/sam2-tiny');
  const { encoder, decoder, promptConst } = PROMPT_OBJECT_MODEL.files;
  const files = [encoder, decoder, promptConst].map((part) => ({
    url: part.url,
    file: join(dir, part.url.split('/').at(-1)!),
    bytes: part.byteLength,
  }));
  for (const { file, bytes } of files) {
    const size = await stat(file).then((info) => info.size, () => null);
    if (size !== bytes) throw new Error(`Model file ${size === null ? 'missing' : 'has the wrong size'}: ${file}`);
  }
  const blank = `${origin}/__score-seed`;
  await page.route(blank, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
  try {
    await page.goto(blank);
    const sliceBytes = 8 << 20;
    for (const entry of files) {
      const handle = await open(entry.file);
      try {
        await page.evaluate(() => { (window as unknown as { __seedParts?: Uint8Array[] }).__seedParts = []; });
        for (let offset = 0; offset < entry.bytes; offset += sliceBytes) {
          const buf = Buffer.alloc(Math.min(sliceBytes, entry.bytes - offset));
          await handle.read(buf, 0, buf.length, offset);
          await page.evaluate((b64) => {
            const fromB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
            let arr: Uint8Array;
            if (typeof fromB64 === 'function') {
              arr = fromB64(b64);
            } else {
              const raw = atob(b64);
              arr = new Uint8Array(raw.length);
              for (let i = 0; i < raw.length; i += 1) arr[i] = raw.charCodeAt(i);
            }
            (window as unknown as { __seedParts: Uint8Array[] }).__seedParts.push(arr);
          }, buf.toString('base64'));
        }
      } finally {
        await handle.close();
      }
      const stored = await page.evaluate(async ({ cacheName, targetUrl }) => {
        const w = window as unknown as { __seedParts: Uint8Array[] };
        const file = new Blob(w.__seedParts as BlobPart[]);
        w.__seedParts = [];
        const cache = await caches.open(cacheName);
        await cache.put(targetUrl, new Response(file, { headers: { 'content-type': 'application/octet-stream' } }));
        return file.size;
      }, { cacheName: MODEL_CACHE, targetUrl: entry.url });
      if (stored !== entry.bytes) throw new Error(`Only ${String(stored)} of ${entry.bytes.toString()} bytes reached browser: ${entry.file}`);
    }
    await page.evaluate((key) => { localStorage.setItem(key, '1'); }, FINDER_YES);
  } finally {
    await page.unroute(blank);
  }
}

async function main(): Promise<void> {
  const cases = colorOldCases().filter((one) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(one.key)));
  const earlier = option('--read');
  if (earlier) {
    report(cases.filter(({ key }) => existsSync(join(earlier, `${key}.json`))).map((one) => readAgain(earlier, one)));
    return;
  }
  if (out) mkdirSync(out, { recursive: true });

  const waiting = [...cases], results: Result[] = [];
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    const origin = new URL(url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());

    // Seed local SAM2 into CacheStorage once for the whole browser context before opening the app.
    const seeder = await context.newPage();
    await seedSamModels(seeder, origin);
    await seeder.close();

    const openPage = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit', timeout: 120_000 });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 120_000 });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 90_000 }));
      await page.addScriptTag({
        type: 'module',
        content: "import * as oldDamage from '/scripts/score/oldDamage.ts'; import * as colorOldJudge from '/scripts/score/colorOldJudge.ts'; import * as editorStore from '/src/state/editorStore.ts'; Object.assign(window, { oldDamage, colorOldJudge, editorStore });",
      });
      await page.waitForFunction(() => 'colorOldJudge' in window, undefined, { timeout: 30_000 });
      return page;
    };

    const first = await openPage(), pages = new Set([first]);
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 2)) }, async (_, index) => {
      let page = index ? await openPage().catch(() => null) : first;
      if (!page) return;
      pages.add(page);
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        let isFine = true;
        try {
          const r = await runCase(page, one);
          results.push(r);
          console.error(`${one.key}: ${r.mark}${r.why ? ` (${r.why})` : ''} [${r.seconds.toFixed(1)}s]`);
          isFine = await closeDocument(page);
        } catch (error) {
          console.error(`${one.key}: ERROR ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          results.push({
            case: one, mark: 'stopped', why: 'the app did not answer',
            guessedMaterial: '', chosenMaterial: '', chosenHex: '', chosenName: '', layerInfo: '', judged: null, seconds: 0,
          });
          isFine = false;
        }
        if (!isFine) {
          await page.close().catch(() => undefined);
          pages.delete(page);
          page = await openPage().catch(() => null);
          if (!page) return;
          pages.add(page);
        }
      }
    }));
    await Promise.all([...pages].map((p) => p.close().catch(() => undefined)));
    if (waiting.length) throw new Error('The app stopped answering.');
  } finally {
    await browser.close();
  }
  results.sort((a, b) => a.case.key.localeCompare(b.case.key));
  report(results);
}

await main();
process.exit(0);
