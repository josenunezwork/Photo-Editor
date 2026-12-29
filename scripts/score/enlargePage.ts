/**
 * Browser-side helper for `scripts/score/enlarge.ts`.
 * Shrinks a real photo in linear light (by 2, 3, or 4), optionally saves at JPEG 80, opens it in the running app,
 * reads back the enlarged pixels at full size, and computes ground-truth metrics + 100% PNG crops.
 */
import { resizeExportPixels } from '@/lib/export/resize';
import { stoodStill, watch } from './detailPage';
import type { EnlargeCase, EnlargeScale } from './enlargeCases';
import {
  compareEnlarge,
  compareLetters,
  knowEnlarge,
  LETTER_ALPHABET,
  type EnlargeReading,
  type GlyphBox,
  type KnownEnlarge,
  type LetterReading,
} from './enlargeMeasure';

export { stoodStill, watch };

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const STEPS = 16_384;
const ENCODED = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => {
  const v = i / STEPS;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});

function sheet(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  return { canvas, pen };
}

/** Exact integer box-area downsample in linear light (no gamma-darkening bias). */
function shrinkLinear(source: ImageData, scale: EnlargeScale): ImageData {
  const sw = Math.floor(source.width / scale);
  const sh = Math.floor(source.height / scale);
  const out = new ImageData(sw, sh);
  const inv = 1 / (scale * scale);
  const src = source.data;
  const dst = out.data;
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < scale; dy += 1) {
        const row = (y * scale + dy) * source.width;
        for (let dx = 0; dx < scale; dx += 1) {
          const p = (row + x * scale + dx) * 4;
          r += LINEAR[src[p]!]!;
          g += LINEAR[src[p + 1]!]!;
          b += LINEAR[src[p + 2]!]!;
        }
      }
      const q = (y * sw + x) * 4;
      dst[q] = ENCODED[Math.min(STEPS, Math.max(0, Math.round(r * inv * STEPS)))]!;
      dst[q + 1] = ENCODED[Math.min(STEPS, Math.max(0, Math.round(g * inv * STEPS)))]!;
      dst[q + 2] = ENCODED[Math.min(STEPS, Math.max(0, Math.round(b * inv * STEPS)))]!;
      dst[q + 3] = 255;
    }
  }
  return out;
}

interface KeptPhoto {
  readonly known: KnownEnlarge;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly cmpW: number;
  readonly cmpH: number;
  readonly smallWidth: number;
  readonly smallHeight: number;
  readonly truth: ImageData;
  readonly smallCanvas: OffscreenCanvas;
}

let kept: KeptPhoto | null = null;

export interface OpenedEnlarge {
  readonly width: number;
  readonly height: number;
  readonly smallWidth: number;
  readonly smallHeight: number;
}

async function bytesFromBase64(b64: string): Promise<Uint8Array<ArrayBuffer>> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Decodes a photo, center-crops to an exact multiple of 12 so 1/2, 1/3 and 1/4 are exact integers,
 * shrinks in linear light, optionally compresses at JPEG 80, and opens the small photo in the app.
 */
export async function openShrunk({
  photo,
  one,
}: {
  photo: string;
  one: EnlargeCase;
}): Promise<OpenedEnlarge> {
  const bitmap = await createImageBitmap(new Blob([await bytesFromBase64(photo)]));
  const width = bitmap.width - (bitmap.width % 12);
  const height = bitmap.height - (bitmap.height % 12);
  const full = sheet(width, height);
  const cropX = (bitmap.width - width) >> 1;
  const cropY = (bitmap.height - height) >> 1;
  full.pen.drawImage(bitmap, cropX, cropY, width, height, 0, 0, width, height);
  bitmap.close();
  const fullTruth = full.pen.getImageData(0, 0, width, height);
  const smallData = shrinkLinear(fullTruth, one.scale);
  const small = sheet(smallData.width, smallData.height);
  small.pen.putImageData(smallData, 0, 0);

  let blob: Blob;
  if (one.jpeg80) {
    blob = await small.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
    const decoded = await createImageBitmap(blob);
    small.pen.drawImage(decoded, 0, 0);
    decoded.close();
  } else {
    blob = await small.canvas.convertToBlob({ type: 'image/png' });
  }

  // Compare the center window (up to 1200x1200), keeping measurement fast while enlarging the full photo.
  const cmpW = Math.min(1200, width);
  const cmpH = Math.min(1200, height);
  const left = (width - cmpW) >> 1;
  const top = (height - cmpH) >> 1;
  const truth = full.pen.getImageData(left, top, cmpW, cmpH);
  const known = knowEnlarge(truth);

  kept = {
    known,
    width,
    height,
    left,
    top,
    cmpW,
    cmpH,
    smallWidth: smallData.width,
    smallHeight: smallData.height,
    truth,
    smallCanvas: small.canvas,
  };

  const driver = window.__gimpshopDriver!;
  const ext = one.jpeg80 ? 'jpg' : 'png';
  const mime = one.jpeg80 ? 'image/jpeg' : 'image/png';
  await driver.seed!.openImage({
    name: `${one.photo.split('/').pop()!}.${ext}`,
    type: mime,
    bytes: new Uint8Array(await blob.arrayBuffer()),
  });
  await driver.goto!('editor', { ask: 'open', workspace: 'simple' });
  return { width, height, smallWidth: smallData.width, smallHeight: smallData.height };
}

/** Reads a sub-rectangle of the open document at full size from the app. */
function readOpenDocumentRect(left: number, top: number, w: number, h: number): ImageData {
  const doc = window.__gimpshopDriver!.openDocument!()!;
  const all = window.__gimpshopDriver!.photoPixels!(Math.max(doc.width, doc.height));
  if (!all || all.width !== doc.width || all.height !== doc.height) {
    throw new Error(`Read ${String(all?.width)}x${String(all?.height)} instead of ${String(doc.width)}x${String(doc.height)}.`);
  }
  const now = new ImageData(w, h);
  for (let row = 0; row < h; row += 1) {
    const at = ((top + row) * all.width + left) * 4;
    const from = at - (at % 3);
    const bytes = atob(all.rgba.slice((from / 3) * 4, Math.ceil((at + w * 4) / 3) * 4));
    for (let i = 0; i < w * 4; i += 1) now.data[row * w * 4 + i] = bytes.charCodeAt(at - from + i);
  }
  return now;
}

let lastNow: ImageData | null = null;

export function readNow(): EnlargeReading {
  if (!kept) throw new Error('No photo opened.');
  const doc = window.__gimpshopDriver!.openDocument!()!;
  if (doc.width !== kept.width || doc.height !== kept.height) {
    throw new Error(`Size mismatch: got ${String(doc.width)}x${String(doc.height)}, wanted ${String(kept.width)}x${String(kept.height)}.`);
  }
  const now = readOpenDocumentRect(kept.left, kept.top, kept.cmpW, kept.cmpH);
  lastNow = now;
  return compareEnlarge(kept.known, now);
}

/** Runs Export Width Set's linear-light resizer (`resizeExportPixels`) on the opened small photo and compares it. */
export function runExportResize(): EnlargeReading {
  if (!kept) throw new Error('No photo opened.');
  const spen = kept.smallCanvas.getContext('2d', { willReadFrequently: true })!;
  const src = spen.getImageData(0, 0, kept.smallWidth, kept.smallHeight);
  const resized = resizeExportPixels(
    { width: src.width, height: src.height, data: new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.byteLength) },
    kept.width,
    kept.height,
  );
  const now = new ImageData(kept.cmpW, kept.cmpH);
  for (let row = 0; row < kept.cmpH; row += 1) {
    const start = ((kept.top + row) * kept.width + kept.left) * 4;
    now.data.set(resized.data.subarray(start, start + kept.cmpW * 4), row * kept.cmpW * 4);
  }
  lastNow = now;
  return compareEnlarge(kept.known, now);
}

/** Runs Export Width Set's resizer on the opened small-letter photo and evaluates readability. */
export function runExportLetters(): LetterReading {
  if (!keptLetters) throw new Error('No letter case opened.');
  const resized = resizeExportPixels(
    { width: keptLetters.small.width, height: keptLetters.small.height, data: new Uint8Array(keptLetters.small.data.buffer, keptLetters.small.data.byteOffset, keptLetters.small.data.byteLength) },
    keptLetters.width,
    keptLetters.height,
  );
  return compareLetters(
    keptLetters.truth,
    { width: resized.width, height: resized.height, data: new Uint8ClampedArray(resized.data.buffer, resized.data.byteOffset, resized.data.byteLength) },
    keptLetters.boxes,
    keptLetters.templates,
    20,
  );
}

/** Extracts a 100% PNG crop of truth, small (nearest-zoomed to 100% so pixel blocks show honestly), and current result. */
export function cropPngs(x: number, y: number, size: number): { readonly truth: string; readonly small: string; readonly now: string } {
  if (!kept || !lastNow) throw new Error('No photo/result to crop.');
  const cx = Math.max(0, Math.min(kept.cmpW - size, x));
  const cy = Math.max(0, Math.min(kept.cmpH - size, y));
  const toPng = (img: ImageData) => {
    const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
    c.getContext('2d')!.putImageData(img, -cx, -cy);
    return c.toDataURL('image/png').split(',')[1]!;
  };
  const smallCrop = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const spen = smallCrop.getContext('2d')!;
  spen.imageSmoothingEnabled = false;
  const sx = ((kept.left + cx) / kept.width) * kept.smallWidth;
  const sy = ((kept.top + cy) / kept.height) * kept.smallHeight;
  const sw = (size / kept.width) * kept.smallWidth;
  const sh = (size / kept.height) * kept.smallHeight;
  spen.drawImage(kept.smallCanvas, sx, sy, sw, sh, 0, 0, size, size);
  return {
    truth: toPng(kept.truth),
    small: smallCrop.toDataURL('image/png').split(',')[1]!,
    now: toPng(lastNow),
  };
}

/** Picks the liveliest high-detail crop coordinate (rich in edges and texture). */
export function livelyCropOrigin(size: number): { readonly x: number; readonly y: number } {
  if (!kept) throw new Error('No photo opened.');
  const { width, height, place } = kept.known;
  let best = -1;
  let at = { x: Math.max(0, (width - size) >> 1), y: Math.max(0, (height - size) >> 1) };
  for (let y = 16; y + size <= height - 16; y += Math.max(32, size >> 1)) {
    for (let x = 16; x + size <= width - 16; x += Math.max(32, size >> 1)) {
      let edges = 0, tex = 0, flat = 0;
      for (let r = 0; r < size; r += 3) {
        const row = (y + r) * width;
        for (let c = 0; c < size; c += 3) {
          const p = place[row + x + c]!;
          if (p === 3) edges += 1;
          else if (p === 2) tex += 1;
          else if (p === 1) flat += 1;
        }
      }
      const score = 4 * Math.min(edges, 500) + Math.min(tex, 800) + 0.3 * Math.min(flat, 400);
      if (score > best) {
        best = score;
        at = { x, y };
      }
    }
  }
  return at;
}

// ── Small-letter readability benchmark (on real photo crops) ──

interface KeptLetters {
  readonly truth: ImageData;
  readonly small: ImageData;
  readonly boxes: readonly GlyphBox[];
  readonly templates: ReadonlyMap<string, Float32Array>;
  readonly width: number;
  readonly height: number;
}

let keptLetters: KeptLetters | null = null;

function buildGlyphTemplates(fontPx: number, size = 20): Map<string, Float32Array> {
  const map = new Map<string, Float32Array>();
  const c = new OffscreenCanvas(fontPx * 2, fontPx * 2);
  const pen = c.getContext('2d', { willReadFrequently: true })!;
  for (const ch of LETTER_ALPHABET) {
    pen.fillStyle = '#f2f2f2';
    pen.fillRect(0, 0, c.width, c.height);
    pen.fillStyle = '#181818';
    pen.font = `600 ${String(fontPx)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(ch, c.width / 2, c.height / 2);
    const img = pen.getImageData(0, 0, c.width, c.height);
    const w = Math.round(fontPx * 0.85), h = Math.round(fontPx * 1.05);
    const x0 = Math.round((c.width - w) / 2), y0 = Math.round((c.height - h) / 2);
    const vec = new Float32Array(size * size);
    let mean = 0;
    for (let py = 0; py < size; py += 1) {
      const sy = Math.min(c.height - 1, Math.floor(y0 + ((py + 0.5) / size) * h));
      for (let px = 0; px < size; px += 1) {
        const sx = Math.min(c.width - 1, Math.floor(x0 + ((px + 0.5) / size) * w));
        const v = img.data[(sy * c.width + sx) * 4]!;
        vec[py * size + px] = v;
        mean += v;
      }
    }
    mean /= vec.length;
    let sq = 0;
    for (let i = 0; i < vec.length; i += 1) { vec[i] = vec[i]! - mean; sq += vec[i]! * vec[i]!; }
    const norm = Math.sqrt(sq);
    if (norm > 1e-5) for (let i = 0; i < vec.length; i += 1) vec[i] = vec[i]! / norm;
    map.set(ch, vec);
  }
  return map;
}

/**
 * Renders crisp small product-label letters (14 px and 18 px at full size) over a real photo background,
 * shrinks by `scale` in linear light (+ optional JPEG 80), and opens in the app.
 */
export async function openLetterCase({
  photo,
  scale,
  jpeg80,
}: {
  photo: string;
  scale: EnlargeScale;
  jpeg80: boolean;
}): Promise<{ readonly width: number; readonly height: number }> {
  const bitmap = await createImageBitmap(new Blob([await bytesFromBase64(photo)]));
  const width = 600;
  const height = 360;
  const full = sheet(width, height);
  // Real photo background cropped from center, softened slightly for a natural label surface
  const sx = Math.max(0, (bitmap.width - width) >> 1);
  const sy = Math.max(0, (bitmap.height - height) >> 1);
  full.pen.drawImage(bitmap, sx, sy, Math.min(width, bitmap.width), Math.min(height, bitmap.height), 0, 0, width, height);
  bitmap.close();

  // Natural semi-opaque label strip (warm paper card + dark slate tag, as on product packaging)
  full.pen.fillStyle = 'rgba(244, 241, 235, 0.92)';
  full.pen.fillRect(36, 48, 528, 120);
  full.pen.fillStyle = 'rgba(30, 32, 36, 0.92)';
  full.pen.fillRect(36, 192, 528, 120);

  const lines = [
    { text: 'H3K8R N5E2A B7M4W', y: 86, px: 16, inverted: false },
    { text: 'C9D6P F2G7T V4X8Y', y: 134, px: 13, inverted: false },
    { text: 'Q6S9Z L3J5U R8K2M', y: 230, px: 16, inverted: true },
    { text: 'W4B7E P9A3H T5C6N', y: 278, px: 13, inverted: true },
  ];
  const boxes: GlyphBox[] = [];
  for (const line of lines) {
    full.pen.font = `600 ${String(line.px)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    full.pen.fillStyle = line.inverted ? '#eceae4' : '#1b1d20';
    full.pen.textAlign = 'center';
    full.pen.textBaseline = 'middle';
    const chars = line.text.replaceAll(' ', '');
    const step = 480 / chars.length;
    const startX = 60 + step / 2;
    const bw = Math.round(line.px * 0.85);
    const bh = Math.round(line.px * 1.05);
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i]!;
      const cx = startX + i * step;
      full.pen.fillText(ch, cx, line.y);
      boxes.push({ char: ch, x: cx - bw / 2, y: line.y - bh / 2, w: bw, h: bh, inverted: line.inverted });
    }
  }
  const truth = full.pen.getImageData(0, 0, width, height);
  const smallData = shrinkLinear(truth, scale);
  const small = sheet(smallData.width, smallData.height);
  small.pen.putImageData(smallData, 0, 0);
  const blob = jpeg80
    ? await small.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
    : await small.canvas.convertToBlob({ type: 'image/png' });
  if (jpeg80) {
    const decoded = await createImageBitmap(blob);
    small.pen.drawImage(decoded, 0, 0);
    decoded.close();
  }
  const smallFinal = small.pen.getImageData(0, 0, smallData.width, smallData.height);

  keptLetters = {
    truth,
    small: smallFinal,
    boxes,
    templates: buildGlyphTemplates(16, 20),
    width,
    height,
  };
  const driver = window.__gimpshopDriver!;
  await driver.seed!.openImage({
    name: `letters.${jpeg80 ? 'jpg' : 'png'}`,
    type: jpeg80 ? 'image/jpeg' : 'image/png',
    bytes: new Uint8Array(await blob.arrayBuffer()),
  });
  await driver.goto!('editor', { ask: 'open', workspace: 'simple' });
  return { width, height };
}

export function readLettersNow(): LetterReading {
  if (!keptLetters) throw new Error('No letter case opened.');
  const now = readOpenDocumentRect(0, 0, keptLetters.width, keptLetters.height);
  return compareLetters(keptLetters.truth, now, keptLetters.boxes, keptLetters.templates, 20);
}

// ── Speed benchmark: 2 MP (1600x1250 = 2.00 MP) doubled to 3200x2500 (8.00 MP) ──

let twoMpSmall: ImageData | null = null;

export async function openTwoMpPhoto(photo: string): Promise<{ readonly targetWidth: number; readonly targetHeight: number }> {
  const bitmap = await createImageBitmap(new Blob([await bytesFromBase64(photo)]));
  const width = 1600;
  const height = 1250;
  const canvas = sheet(width, height);
  canvas.pen.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  twoMpSmall = canvas.pen.getImageData(0, 0, width, height);
  const blob = await canvas.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  const driver = window.__gimpshopDriver!;
  await driver.seed!.openImage({ name: 'two-mp.jpg', type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) });
  await driver.goto!('editor', { ask: 'open', workspace: 'simple' });
  return { targetWidth: width * 2, targetHeight: height * 2 };
}

export function timeExportTwoMp(targetWidth: number, targetHeight: number): void {
  if (!twoMpSmall) throw new Error('No 2 MP photo opened.');
  resizeExportPixels(
    { width: twoMpSmall.width, height: twoMpSmall.height, data: new Uint8Array(twoMpSmall.data.buffer, twoMpSmall.data.byteOffset, twoMpSmall.data.byteLength) },
    targetWidth,
    targetHeight,
  );
}
