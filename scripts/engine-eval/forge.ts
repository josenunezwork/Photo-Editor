import { realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type {
  ForgeFamily,
  ForgeRecipe,
  ForgeSeededDefect,
  ForgeSeededDefectKind,
  ForgedCase,
  ForgeTruthMattes,
  NormRect,
  Primitive,
  Raster,
  Rgb,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { executeLocalPhotoFrame, readLocalPhotoFrameFacts } from '@/lib/automation/generalImage/localFrameRunner';
import { framingProductMatte, separateFramingCastShadow } from '@/lib/automation/generalImage/localFrameSubject';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { estimateStudioSweepField } from '@/lib/automation/generalImage/methodLocalSubject';
import { SCENE_MODEL_GRID } from '@/lib/automation/generalImage/sceneModel';
import { upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';

const HELD_OUT_SEGMENT = /^(?:held[-_]?out|holdout(?:[-_]?fixtures)?)$/i;

/** Fail-closed guard: forged cases may only read development photos outside held-out directories. */
export function assertDevForgePhotoPath(photoPath: string): void {
  const normalized = resolve(photoPath);
  if (normalized.split(sep).some(segment => HELD_OUT_SEGMENT.test(segment))) {
    throw new Error(`Truth Factory refuses held-out path: ${photoPath}`);
  }
}

/** Resolves and verifies a development photo path on disk (including symlinks) against the held-out guard. */
export async function resolveSafeDevPhotoPath(photoPath: string): Promise<string> {
  assertDevForgePhotoPath(photoPath);
  const actual = await realpath(photoPath);
  assertDevForgePhotoPath(actual);
  return actual;
}

/** Deterministic PRNG (Mulberry32) so every forged recipe reproduces identical pixels. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Compact 5x7 uppercase bitmap font for deterministic synthetic badges, stickers, and captions.
const GLYPHS_5X7: Readonly<Record<string, readonly string[]>> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10001', '10101', '11011', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const clamped = Math.max(0, Math.min(1, v));
  const s = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clampByte(s * 255);
}

export function rgbToLab(r: number, g: number, b: number): readonly [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb;
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 perceptual colour difference between two 8-bit sRGB pixels. */
export function ciede2000Rgb(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number,
): number {
  if (r1 === r2 && g1 === g2 && b1 === b2) return 0;
  const [l1, a1, bb1] = rgbToLab(r1, g1, b1);
  const [l2, a2, bb2] = rgbToLab(r2, g2, b2);
  const c1 = Math.hypot(a1, bb1);
  const c2 = Math.hypot(a2, bb2);
  const cBar = (c1 + c2) / 2;
  const cBar7 = Math.pow(cBar, 7);
  const gFactor = 0.5 * (1 - Math.sqrt(cBar7 / (cBar7 + Math.pow(25, 7))));
  const a1p = (1 + gFactor) * a1;
  const a2p = (1 + gFactor) * a2;
  const c1p = Math.hypot(a1p, bb1);
  const c2p = Math.hypot(a2p, bb2);
  const h1p = c1p === 0 ? 0 : ((Math.atan2(bb1, a1p) * 180 / Math.PI) + 360) % 360;
  const h2p = c2p === 0 ? 0 : ((Math.atan2(bb2, a2p) * 180 / Math.PI) + 360) % 360;
  const dL = l2 - l1;
  const dC = c2p - c1p;
  let dh = 0;
  if (c1p * c2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(c1p * c2p) * Math.sin((dh * Math.PI / 180) / 2);
  const lBar = (l1 + l2) / 2;
  const cpBar = (c1p + c2p) / 2;
  let hBar = h1p + h2p;
  if (c1p * c2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hBar /= 2;
    else hBar = hBar < 360 ? (hBar + 360) / 2 : (hBar - 360) / 2;
  }
  const rad = (deg: number) => deg * Math.PI / 180;
  const t = 1 - 0.17 * Math.cos(rad(hBar - 30)) + 0.24 * Math.cos(rad(2 * hBar))
    + 0.32 * Math.cos(rad(3 * hBar + 6)) - 0.20 * Math.cos(rad(4 * hBar - 63));
  const sl = 1 + (0.015 * Math.pow(lBar - 50, 2)) / Math.sqrt(20 + Math.pow(lBar - 50, 2));
  const sc = 1 + 0.045 * cpBar;
  const sh = 1 + 0.015 * cpBar * t;
  const cpBar7 = Math.pow(cpBar, 7);
  const rt = -2 * Math.sqrt(cpBar7 / (cpBar7 + Math.pow(25, 7)))
    * Math.sin(rad(60 * Math.exp(-Math.pow((hBar - 275) / 25, 2))));
  return Math.sqrt(
    Math.pow(dL / sl, 2) + Math.pow(dC / sc, 2) + Math.pow(dH / sh, 2) + rt * (dC / sc) * (dH / sh),
  );
}

function normRectFromMask(mask: Uint8Array, width: number, height: number): NormRect {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x]! > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { left: 0, top: 0, right: SCENE_MODEL_GRID, bottom: SCENE_MODEL_GRID };
  return {
    left: Math.max(0, Math.floor((minX * SCENE_MODEL_GRID) / width)),
    top: Math.max(0, Math.floor((minY * SCENE_MODEL_GRID) / height)),
    right: Math.min(SCENE_MODEL_GRID, Math.ceil(((maxX + 1) * SCENE_MODEL_GRID) / width)),
    bottom: Math.min(SCENE_MODEL_GRID, Math.ceil(((maxY + 1) * SCENE_MODEL_GRID) / height)),
  };
}

function compositeOverlayOver(base: Raster, overlayRgba: Uint8Array): { readonly image: Raster; readonly mask: Uint8Array } {
  const { width, height, data } = base;
  const out = data.slice();
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const a = overlayRgba[o + 3]!;
    if (a === 0) continue;
    mask[i] = a;
    const t = a / 255;
    const inv = 1 - t;
    out[o] = clampByte(overlayRgba[o]! * t + data[o]! * inv);
    out[o + 1] = clampByte(overlayRgba[o + 1]! * t + data[o + 1]! * inv);
    out[o + 2] = clampByte(overlayRgba[o + 2]! * t + data[o + 2]! * inv);
    out[o + 3] = data[o + 3]!;
  }
  return { image: { width, height, data: out }, mask };
}

function paintPixel(buf: Uint8Array, width: number, height: number, x: number, y: number, rgb: Rgb, alpha: number): void {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
  const o = (y * width + x) * 4;
  const srcA = alpha / 255;
  const dstA = buf[o + 3]! / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[o] = clampByte((rgb[0] * srcA + buf[o]! * dstA * (1 - srcA)) / outA);
  buf[o + 1] = clampByte((rgb[1] * srcA + buf[o + 1]! * dstA * (1 - srcA)) / outA);
  buf[o + 2] = clampByte((rgb[2] * srcA + buf[o + 2]! * dstA * (1 - srcA)) / outA);
  buf[o + 3] = clampByte(outA * 255);
}

function fillRoundedRect(
  buf: Uint8Array, width: number, height: number,
  x0: number, y0: number, x1: number, y1: number, radius: number, rgb: Rgb, alpha: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.floor((x1 - x0) / 2), Math.floor((y1 - y0) / 2)));
  const r2 = r * r;
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
      let inside = true;
      if (r > 0) {
        const cx = x < x0 + r ? x0 + r : x >= x1 - r ? x1 - r - 1 : x;
        const cy = y < y0 + r ? y0 + r : y >= y1 - r ? y1 - r - 1 : y;
        if (cx !== x || cy !== y) {
          const dx = x - cx;
          const dy = y - cy;
          inside = dx * dx + dy * dy <= r2;
        }
      }
      if (inside) paintPixel(buf, width, height, x, y, rgb, alpha);
    }
  }
}

function fillEllipse(
  buf: Uint8Array, width: number, height: number,
  cx: number, cy: number, rx: number, ry: number, rgb: Rgb, alpha: number,
): void {
  const x0 = Math.max(0, Math.floor(cx - rx - 1));
  const x1 = Math.min(width - 1, Math.ceil(cx + rx + 1));
  const y0 = Math.max(0, Math.floor(cy - ry - 1));
  const y1 = Math.min(height - 1, Math.ceil(cy + ry + 1));
  for (let y = y0; y <= y1; y++) {
    const ny = (y - cy) / Math.max(1, ry);
    for (let x = x0; x <= x1; x++) {
      const nx = (x - cx) / Math.max(1, rx);
      const d = nx * nx + ny * ny;
      if (d <= 1) {
        const edge = d > 0.86 ? Math.max(0, (1 - Math.sqrt(d)) / 0.08) : 1;
        paintPixel(buf, width, height, x, y, rgb, Math.round(alpha * Math.min(1, edge)));
      }
    }
  }
}

function fillPriceTag(
  buf: Uint8Array, width: number, height: number,
  cx: number, cy: number, halfW: number, halfH: number, rgb: Rgb, alpha: number,
): void {
  const x0 = Math.max(0, Math.round(cx - halfW));
  const x1 = Math.min(width - 1, Math.round(cx + halfW));
  const y0 = Math.max(0, Math.round(cy - halfH));
  const y1 = Math.min(height - 1, Math.round(cy + halfH));
  const tipStart = cx + halfW * 0.55;
  for (let y = y0; y <= y1; y++) {
    const dy = Math.abs(y - cy) / Math.max(1, halfH);
    for (let x = x0; x <= x1; x++) {
      if (x <= tipStart || x <= tipStart + (cx + halfW - tipStart) * (1 - dy)) {
        paintPixel(buf, width, height, x, y, rgb, alpha);
      }
    }
  }
}

function drawTextCentered(
  buf: Uint8Array, width: number, height: number,
  cx: number, cy: number, text: string, scale: number, rgb: Rgb, alpha: number,
  angleRad = 0,
): void {
  const chars = text.toUpperCase().split('');
  const stepX = 6 * scale;
  const glyphH = 7 * scale;
  const totalW = Math.max(0, chars.length * stepX - scale);
  const startX = -totalW / 2;
  const startY = -glyphH / 2;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  for (let ci = 0; ci < chars.length; ci++) {
    const rows = GLYPHS_5X7[chars[ci]!] ?? GLYPHS_5X7[' ']!;
    const gx = startX + ci * stepX;
    for (let ry = 0; ry < 7; ry++) {
      const row = rows[ry]!;
      for (let rx = 0; rx < 5; rx++) {
        if (row[rx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const lx = gx + rx * scale + sx;
            const ly = startY + ry * scale + sy;
            const px = Math.round(cx + lx * cos - ly * sin);
            const py = Math.round(cy + lx * sin + ly * cos);
            paintPixel(buf, width, height, px, py, rgb, alpha);
          }
        }
      }
    }
  }
}

/** Border-flood-fill fallback product matte when `readLocalPhotoFrameFacts` returns null on a studio photo. */
function deriveBorderFloodProductMatte(photo: Raster): { readonly product: Uint8Array | null; readonly backdropRgb: Rgb } {
  const { width, height, data } = photo;
  const samples: Rgb[] = [];
  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 24));
  for (let x = 0; x < width; x += stepX) {
    const t = x * 4;
    const b = ((height - 1) * width + x) * 4;
    samples.push([data[t]!, data[t + 1]!, data[t + 2]!], [data[b]!, data[b + 1]!, data[b + 2]!]);
  }
  for (let y = 0; y < height; y += stepY) {
    const l = (y * width) * 4;
    const r = (y * width + width - 1) * 4;
    samples.push([data[l]!, data[l + 1]!, data[l + 2]!], [data[r]!, data[r + 1]!, data[r + 2]!]);
  }
  const med = (ch: 0 | 1 | 2) => {
    const vals = samples.map(s => s[ch]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)] ?? 255;
  };
  const backdropRgb: Rgb = [med(0), med(1), med(2)];
  const n = width * height;
  const bg = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const tol = 28;
  const isBgPixel = (idx: number) => {
    const o = idx * 4;
    return Math.abs(data[o]! - backdropRgb[0]) <= tol
      && Math.abs(data[o + 1]! - backdropRgb[1]) <= tol
      && Math.abs(data[o + 2]! - backdropRgb[2]) <= tol;
  };
  const trySeed = (idx: number) => {
    if (!bg[idx] && isBgPixel(idx)) {
      bg[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < width; x += 1) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    trySeed(y * width);
    trySeed(y * width + width - 1);
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const x = cur % width;
    const y = (cur - x) / width;
    if (x > 0) trySeed(cur - 1);
    if (x + 1 < width) trySeed(cur + 1);
    if (y > 0) trySeed(cur - width);
    if (y + 1 < height) trySeed(cur + width);
  }
  const product = new Uint8Array(n);
  let fgCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (!bg[i]) {
      product[i] = 255;
      fgCount += 1;
    }
  }
  const frac = fgCount / Math.max(1, n);
  if (frac < 0.02 || frac > 0.94) return { product: null, backdropRgb };
  return { product, backdropRgb };
}

function frameProductWithExactMargins(
  photo: Raster,
  product: Uint8Array,
  targetSize: Readonly<{ width: number; height: number }>,
  margin: number,
  backdropRgb: Rgb,
): Raster {
  const cleaned = stripDetachedMarginBadges(product, photo.width, photo.height);
  const box = wholeProductBounds(cleaned, { width: photo.width, height: photo.height });
  if (!box || box.width < 16 || box.height < 16) return photo;
  const outW = targetSize.width;
  const outH = targetSize.height;
  const availW = Math.max(16, Math.round(outW * (1 - 2 * margin)));
  const availH = Math.max(16, Math.round(outH * (1 - 2 * margin)));
  const scale = Math.min(availW / box.width, availH / box.height);
  const dstW = Math.max(16, Math.round(box.width * scale));
  const dstH = Math.max(16, Math.round(box.height * scale));
  const dstX = Math.round((outW - dstW) / 2);
  const dstY = Math.round((outH - dstH) / 2);

  const out = new Uint8Array(outW * outH * 4);
  for (let i = 0; i < outW * outH; i += 1) {
    const o = i * 4;
    out[o] = backdropRgb[0];
    out[o + 1] = backdropRgb[1];
    out[o + 2] = backdropRgb[2];
    out[o + 3] = 255;
  }
  for (let dy = 0; dy < dstH; dy += 1) {
    const sy = Math.max(0, Math.min(photo.height - 1, box.y + (dy + 0.5) / scale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(photo.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx = Math.max(0, Math.min(photo.width - 1, box.x + (dx + 0.5) / scale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(photo.width - 1, x0 + 1);
      const fx = sx - x0;
      const o00 = (y0 * photo.width + x0) * 4;
      const o10 = (y0 * photo.width + x1) * 4;
      const o01 = (y1 * photo.width + x0) * 4;
      const o11 = (y1 * photo.width + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const dst = ((dstY + dy) * outW + (dstX + dx)) * 4;
      for (let c = 0; c < 3; c += 1) {
        out[dst + c] = clampByte(
          photo.data[o00 + c]! * w00
          + photo.data[o10 + c]! * w10
          + photo.data[o01 + c]! * w01
          + photo.data[o11 + c]! * w11,
        );
      }
      out[dst + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

function deriveSubjectAndShadow(photo: Raster): {
  readonly product: Uint8Array | null;
  readonly castShadow: Uint8Array | null;
  readonly backdropRgb: Rgb;
} {
  const facts = readLocalPhotoFrameFacts(photo);
  const backdropRgb: Rgb = [255, 255, 255];
  if (!facts) {
    const fb = deriveBorderFloodProductMatte(photo);
    return { product: fb.product, castShadow: null, backdropRgb: fb.backdropRgb };
  }
  const sweep = !facts.sourceAlphaCutout && !facts.refractiveTrimap ? estimateStudioSweepField(facts.working) : null;
  const bRgb = sweep?.borderRgb ?? backdropRgb;
  const primary = facts.workingAlpha && framingProductMatte(facts.workingAlpha, facts.working, !facts.sourceAlphaCutout && !facts.refractiveTrimap);
  const separated = primary && !facts.sourceAlphaCutout && !facts.refractiveTrimap
    ? separateFramingCastShadow(facts.working, primary, sweep, bRgb)
    : null;
  const toNative = (alpha: Uint8Array) => (
    facts.working.width === photo.width && facts.working.height === photo.height
      ? alpha
      : upsampleAlpha8Bilinear(alpha, facts.working.width, facts.working.height, photo.width, photo.height)
  );
  const product = separated ? toNative(separated.alpha) : primary ? toNative(primary) : facts.matte;
  const castShadow = separated ? toNative(separated.castShadow) : null;
  if (!product) {
    const fb = deriveBorderFloodProductMatte(photo);
    return { product: fb.product, castShadow, backdropRgb: fb.backdropRgb };
  }
  return { product, castShadow, backdropRgb: bRgb };
}

/**
 * Removes small detached margin/corner components (such as brand logo pills or top headers) from a
 * foreground matte so body-edit recipes (`recolor-variant`, `masked-tone`) never mutate corner logos.
 */
function stripDetachedMarginBadges(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const labels = new Int32Array(n);
  const areas: number[] = [];
  const bboxes: { minX: number; minY: number; maxX: number; maxY: number }[] = [];
  const queue = new Int32Array(n);
  let nextLabel = 0;

  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 128 || labels[i]! !== 0) continue;
    nextLabel += 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    labels[i] = nextLabel;
    let minX = i % width;
    let maxX = minX;
    let minY = (i - minX) / width;
    let maxY = minY;
    while (head < tail) {
      const cur = queue[head++]!;
      const x = cur % width;
      const y = (cur - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0) {
        const nb = cur - 1;
        if (alpha[nb]! >= 128 && labels[nb]! === 0) { labels[nb] = nextLabel; queue[tail++] = nb; }
      }
      if (x + 1 < width) {
        const nb = cur + 1;
        if (alpha[nb]! >= 128 && labels[nb]! === 0) { labels[nb] = nextLabel; queue[tail++] = nb; }
      }
      if (y > 0) {
        const nb = cur - width;
        if (alpha[nb]! >= 128 && labels[nb]! === 0) { labels[nb] = nextLabel; queue[tail++] = nb; }
      }
      if (y + 1 < height) {
        const nb = cur + width;
        if (alpha[nb]! >= 128 && labels[nb]! === 0) { labels[nb] = nextLabel; queue[tail++] = nb; }
      }
    }
    areas.push(tail);
    bboxes.push({ minX, minY, maxX, maxY });
  }

  if (nextLabel <= 1) return alpha;
  let maxArea = 0;
  for (const area of areas) if (area > maxArea) maxArea = area;
  const droppedBoxes: { minX: number; minY: number; maxX: number; maxY: number }[] = [];
  for (let lbl = 1; lbl <= nextLabel; lbl += 1) {
    const area = areas[lbl - 1]!;
    if (area >= maxArea * 0.12) continue;
    const box = bboxes[lbl - 1]!;
    const inMarginStrip =
      box.maxY < height * 0.18
      || box.minY > height * 0.82
      || box.maxX < width * 0.18
      || box.minX > width * 0.82;
    if (inMarginStrip) droppedBoxes.push(box);
  }
  if (droppedBoxes.length === 0) return alpha;

  const out = alpha.slice();
  const pad = 4;
  for (const box of droppedBoxes) {
    const x0 = Math.max(0, box.minX - pad);
    const y0 = Math.max(0, box.minY - pad);
    const x1 = Math.min(width - 1, box.maxX + pad);
    const y1 = Math.min(height - 1, box.maxY + pad);
    for (let y = y0; y <= y1; y += 1) {
      const row = y * width;
      for (let x = x0; x <= x1; x += 1) {
        out[row + x] = 0;
      }
    }
  }
  return out;
}

/** Isolates painted chromatic/body pixels inside a product matte while keeping neutral metal hardware & white holes protected. */
function derivePaintedSurfaceAndProtect(photo: Raster, product: Uint8Array): {
  readonly painted: Uint8Array;
  readonly protect: Uint8Array;
  readonly medianRgb: Rgb;
} {
  const { width, height, data } = photo;
  const n = width * height;
  const painted = new Uint8Array(n);
  const protect = new Uint8Array(n);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const satValues: number[] = [];

  for (let i = 0; i < n; i++) {
    if (product[i]! < 128) continue;
    const o = i * 4;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Exclude near-white studio interior holes and dark shadow cavities.
    if (luma > 236 && maxC - minC < 14) continue;
    if (luma < 28) continue;
    satValues.push((maxC - minC) / Math.max(1, maxC));
  }
  satValues.sort((a, b) => a - b);
  const medSat = satValues.length ? satValues[Math.floor(satValues.length * 0.5)]! : 0;
  const isChromaticSurface = medSat >= 0.14;

  for (let i = 0; i < n; i++) {
    if (product[i]! < 128) {
      protect[i] = 255;
      continue;
    }
    const o = i * 4;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = (maxC - minC) / Math.max(1, maxC);
    const isHole = luma > 236 && maxC - minC < 14;
    const isDarkCavity = luma < 28;
    const isNeutralHardware = isChromaticSurface && sat < medSat * 0.35 && luma > 120;
    if (isHole || isDarkCavity || isNeutralHardware) {
      protect[i] = 255;
    } else {
      painted[i] = 255;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }
  const cleanedPainted = stripDetachedMarginBadges(painted, width, height);
  for (let i = 0; i < n; i += 1) {
    if (painted[i]! > 0 && cleanedPainted[i]! === 0) {
      protect[i] = 255;
    }
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = (arr: readonly number[]) => (arr.length ? arr[Math.floor(arr.length / 2)]! : 128);
  return { painted: cleanedPainted, protect, medianRgb: [mid(rs), mid(gs), mid(bs)] };
}

/** Shifts painted pixels to a synthetic source swatch in linear light while preserving real lighting ratios. */
function recolorPaintedLinear(photo: Raster, mask: Uint8Array, sourceSwatch: Rgb): Raster {
  const { width, height, data } = photo;
  const n = width * height;
  const lumas: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i]! < 128) continue;
    const o = i * 4;
    const l = 0.2126729 * srgbToLinear(data[o]!) + 0.7151522 * srgbToLinear(data[o + 1]!) + 0.0721750 * srgbToLinear(data[o + 2]!);
    lumas.push(l);
  }
  lumas.sort((a, b) => a - b);
  const medLuma = Math.max(0.02, lumas.length ? lumas[Math.floor(lumas.length / 2)]! : 0.2);
  const targetLin: readonly [number, number, number] = [
    srgbToLinear(sourceSwatch[0]),
    srgbToLinear(sourceSwatch[1]),
    srgbToLinear(sourceSwatch[2]),
  ];
  const out = data.slice();
  for (let i = 0; i < n; i++) {
    const a = mask[i]!;
    if (a === 0) continue;
    const o = i * 4;
    const l = 0.2126729 * srgbToLinear(data[o]!) + 0.7151522 * srgbToLinear(data[o + 1]!) + 0.0721750 * srgbToLinear(data[o + 2]!);
    const ratio = Math.max(0.08, Math.min(2.8, l / medLuma));
    const nr = linearToSrgb(targetLin[0] * ratio);
    const ng = linearToSrgb(targetLin[1] * ratio);
    const nb = linearToSrgb(targetLin[2] * ratio);
    const t = a / 255;
    out[o] = clampByte(nr * t + data[o]! * (1 - t));
    out[o + 1] = clampByte(ng * t + data[o + 1]! * (1 - t));
    out[o + 2] = clampByte(nb * t + data[o + 2]! * (1 - t));
  }
  return { width, height, data: out };
}

function rotateBilinearCrop(photo: Raster, angleDeg: number): { readonly tilted: Raster; readonly uprightTruth: Raster } {
  const { width, height, data } = photo;
  const rad = angleDeg * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Compute largest inscribed centered rectangle so the tilted source has zero border padding artifacts.
  const absSin = Math.abs(sin);
  const absCos = Math.abs(cos);
  const scale = 1 / (absCos + absSin * Math.max(width / height, height / width));
  const outW = Math.max(64, Math.floor(width * scale / 2) * 2);
  const outH = Math.max(64, Math.floor(height * scale / 2) * 2);
  const cxSrc = width / 2;
  const cySrc = height / 2;
  const cxDst = outW / 2;
  const cyDst = outH / 2;

  const sample = (sx: number, sy: number, out: Uint8Array, dst: number) => {
    const cx = Math.max(0, Math.min(width - 1, sx));
    const cy = Math.max(0, Math.min(height - 1, sy));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const fx = cx - x0;
    const fy = cy - y0;
    const o00 = (y0 * width + x0) * 4;
    const o10 = (y0 * width + x1) * 4;
    const o01 = (y1 * width + x0) * 4;
    const o11 = (y1 * width + x1) * 4;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    for (let c = 0; c < 4; c++) {
      out[dst + c] = clampByte(
        data[o00 + c]! * w00 + data[o10 + c]! * w10 + data[o01 + c]! * w01 + data[o11 + c]! * w11,
      );
    }
  };

  const tiltedData = new Uint8Array(outW * outH * 4);
  const uprightData = new Uint8Array(outW * outH * 4);
  const offX = Math.floor((width - outW) / 2);
  const offY = Math.floor((height - outH) / 2);
  for (let y = 0; y < outH; y++) {
    const dy = y - cyDst;
    const srcRow = (offY + y) * width * 4;
    for (let x = 0; x < outW; x++) {
      const dx = x - cxDst;
      const sx = cxSrc + dx * cos + dy * sin;
      const sy = cySrc - dx * sin + dy * cos;
      const dst = (y * outW + x) * 4;
      sample(sx, sy, tiltedData, dst);
      const uo = srcRow + (offX + x) * 4;
      uprightData[dst] = data[uo]!;
      uprightData[dst + 1] = data[uo + 1]!;
      uprightData[dst + 2] = data[uo + 2]!;
      uprightData[dst + 3] = data[uo + 3]!;
    }
  }
  return {
    tilted: { width: outW, height: outH, data: tiltedData },
    uprightTruth: { width: outW, height: outH, data: uprightData },
  };
}

function shiftPadCanvas(photo: Raster, dx: number, dy: number, padRgb: Rgb, outW: number, outH: number): Raster {
  const out = new Uint8Array(outW * outH * 4);
  for (let i = 0; i < outW * outH; i++) {
    const o = i * 4;
    out[o] = padRgb[0];
    out[o + 1] = padRgb[1];
    out[o + 2] = padRgb[2];
    out[o + 3] = 255;
  }
  for (let y = 0; y < photo.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= outH) continue;
    for (let x = 0; x < photo.width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= outW) continue;
      const s = (y * photo.width + x) * 4;
      const d = (ty * outW + tx) * 4;
      out[d] = photo.data[s]!;
      out[d + 1] = photo.data[s + 1]!;
      out[d + 2] = photo.data[s + 2]!;
      out[d + 3] = photo.data[s + 3]!;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Injects a known defect onto `truth` for verifier/repair kill tests and calibration. */
export function applySeededDefect(
  truth: Raster,
  source: Raster,
  truthMattes: ForgeTruthMattes,
  kind: ForgeSeededDefectKind,
): ForgeSeededDefect {
  const { width, height } = truth;
  const sameSize = source.width === width && source.height === height;
  const out = truth.data.slice();
  const mask = truthMattes.edit;

  if (kind === 'skipped-target') {
    const skipped = sameSize ? source.data.slice() : truth.data.slice();
    return {
      kind,
      primitive: 'edit-effect',
      box: truthMattes.editBox,
      raster: { width, height, data: skipped },
      description: 'Target edit was skipped and source pixels remain unchanged.',
    };
  }

  if (kind === 'faint-ghost') {
    for (let i = 0; i < width * height; i++) {
      if (mask[i]! === 0) continue;
      const o = i * 4;
      const t = 0.28 * (mask[i]! / 255);
      if (sameSize) {
        out[o] = clampByte(truth.data[o]! * (1 - t) + source.data[o]! * t);
        out[o + 1] = clampByte(truth.data[o + 1]! * (1 - t) + source.data[o + 1]! * t);
        out[o + 2] = clampByte(truth.data[o + 2]! * (1 - t) + source.data[o + 2]! * t);
      } else {
        out[o] = clampByte(truth.data[o]! * (1 - t) + 210 * t);
        out[o + 1] = clampByte(truth.data[o + 1]! * (1 - t) + 40 * t);
        out[o + 2] = clampByte(truth.data[o + 2]! * (1 - t) + 40 * t);
      }
    }
    return {
      kind,
      primitive: 'edit-effect',
      box: truthMattes.editBox,
      raster: { width, height, data: out },
      description: 'Faint ghost residue (28% blend of source) remains inside the edited region.',
    };
  }

  if (kind === 'outside-spill-2px') {
    // Spill a 2 px bright chromatic halo strictly outside the edit matte.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (mask[idx]! > 0) continue;
        let nearEdit = false;
        for (let dy = -2; dy <= 2 && !nearEdit; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (mask[ny * width + nx]! > 0) { nearEdit = true; break; }
          }
        }
        if (nearEdit) {
          const o = idx * 4;
          out[o] = clampByte(out[o]! * 0.55 + 235 * 0.45);
          out[o + 1] = clampByte(out[o + 1]! * 0.55 + 65 * 0.45);
          out[o + 2] = clampByte(out[o + 2]! * 0.55 + 210 * 0.45);
        }
      }
    }
    return {
      kind,
      primitive: 'seam',
      box: truthMattes.editBox,
      raster: { width, height, data: out },
      description: '2 px chromatic spill outside the edit matte boundary.',
    };
  }

  if (kind === 'rim-bleed') {
    const prot = truthMattes.protect;
    for (let i = 0; i < width * height; i++) {
      if (prot && prot[i]! > 0 && mask[i]! === 0) {
        const o = i * 4;
        // Tint a narrow protected zone near the edit boundary.
        const x = i % width;
        const y = (i - x) / width;
        let touches = false;
        for (let dy = -3; dy <= 3 && !touches; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (mask[ny * width + nx]! > 0) { touches = true; break; }
          }
        }
        if (touches) {
          out[o] = clampByte(out[o]! * 0.45 + 30 * 0.55);
          out[o + 1] = clampByte(out[o + 1]! * 0.45 + 55 * 0.55);
          out[o + 2] = clampByte(out[o + 2]! * 0.45 + 140 * 0.55);
        }
      }
    }
    return {
      kind,
      primitive: 'protected-detail',
      box: truthMattes.editBox,
      raster: { width, height, data: out },
      description: 'Recolour or patch bled 3 px into protected hardware/detail rim.',
    };
  }

  // wrong-margin: shift composition off-centre by 8% horizontally.
  const shiftX = Math.max(8, Math.round(width * 0.08));
  const shifted = shiftPadCanvas(truth, shiftX, 0, [255, 255, 255], width, height);
  return {
    kind: 'wrong-margin',
    primitive: 'composition',
    box: { left: 0, top: 0, right: SCENE_MODEL_GRID, bottom: SCENE_MODEL_GRID },
    raster: shifted,
    description: 'Subject shifted off-centre by 8% of frame width.',
  };
}

function defaultOverlayColor(rng: () => number, palette: readonly Rgb[]): Rgb {
  return palette[Math.floor(rng() * palette.length)]!;
}

const MARK_PALETTE: readonly Rgb[] = [
  [235, 42, 48],
  [248, 206, 36],
  [38, 128, 212],
  [136, 44, 168],
  [234, 108, 36],
  [40, 146, 78],
];

const RECOLOR_SWATCHES: readonly { readonly name: string; readonly rgb: Rgb }[] = [
  { name: 'dark navy blue', rgb: [28, 52, 98] },
  { name: 'forest green', rgb: [42, 96, 62] },
  { name: 'warm tan', rgb: [194, 174, 144] },
  { name: 'slate charcoal', rgb: [68, 76, 88] },
  { name: 'brick red', rgb: [152, 46, 44] },
];

function colorDistance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function rgbNameApprox(rgb: Rgb): string {
  const [r, g, b] = rgb;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  if (maxC - minC < 24) {
    if (maxC > 195) return 'light gray';
    if (maxC > 110) return 'medium gray';
    return 'dark charcoal';
  }
  if (b > r + 20 && b > g + 10) return maxC < 120 ? 'dark navy blue' : 'medium blue';
  if (r > b + 25 && g > b + 15 && r > 150) return 'warm tan';
  if (r > g + 35 && r > b + 35) return 'red';
  if (g > r + 20 && g > b + 20) return 'green';
  return `RGB(${r}, ${g}, ${b})`;
}

/**
 * Core Truth Factory (§3): synthesizes a deterministic ground-truth test case from a real development photograph.
 * Uses inverse degradation where possible so `truth` is an unmodified real photograph with exact pixel `truthMattes`.
 */
export function forge(photo: Raster, recipe: ForgeRecipe): ForgedCase {
  assertDevForgePhotoPath(recipe.photoPath);
  const rng = mulberry32(recipe.seed);
  const { width, height } = photo;
  const { product, castShadow, backdropRgb } = deriveSubjectAndShadow(photo);
  const prodBox = product ? wholeProductBounds(product, { width, height }) : null;

  let source: Raster = photo;
  let truth: Raster = photo;
  let editMask: Uint8Array = new Uint8Array(width * height);
  let protectMask: Uint8Array | null = product ? product.slice() : null;
  let request = '';
  const metadata: Record<string, unknown> = { recipeFamily: recipe.family, seed: recipe.seed };

  const makeOverlay = () => new Uint8Array(width * height * 4);

  switch (recipe.family) {
    case 'corner-badge': {
      const corner = (recipe.params.corner as 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | undefined) ?? 'bottom-right';
      const bw = Math.max(44, Math.min(Math.round(width * 0.24), Math.round(width * (0.16 + rng() * 0.08))));
      const bh = Math.max(20, Math.round(bw * 0.36));
      const pad = Math.max(4, Math.round(Math.min(width, height) * 0.015));
      const x0 = corner.endsWith('right') ? width - bw - pad : pad;
      const y0 = corner.startsWith('bottom') ? height - bh - pad : pad;
      const x1 = x0 + bw;
      const y1 = y0 + bh;
      const overlay = makeOverlay();
      const bgColor = (recipe.params.color as Rgb | undefined) ?? defaultOverlayColor(rng, [
        [24, 58, 124], [186, 30, 38], [32, 36, 44], [26, 108, 66],
      ]);
      fillRoundedRect(overlay, width, height, x0, y0, x1, y1, Math.max(3, Math.round(bh * 0.16)), bgColor, 255);
      const textScale = Math.max(1, Math.floor(bh / 12));
      drawTextCentered(overlay, width, height, Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2), 'BRAND', textScale, [252, 250, 245], 255);
      const comp = compositeOverlayOver(photo, overlay);
      source = comp.image;
      truth = photo;
      editMask = comp.mask;
      request = `Remove the old logo badge from the ${corner.replace('-', ' ')} corner. Keep the product and background clean.`;
      metadata.corner = corner;
      break;
    }

    case 'opaque-mark':
    case 'periodic-mark': {
      const markKind = (recipe.params.mark as 'price-tag' | 'round-sticker' | 'stock-label' | undefined)
        ?? (['price-tag', 'round-sticker', 'stock-label'] as const)[Math.floor(rng() * 3)]!;
      const centerFrac = (recipe.params.center as readonly [number, number] | undefined) ?? (
        prodBox
          ? [
              (prodBox.x + prodBox.width * (0.3 + rng() * 0.4)) / width,
              (prodBox.y + prodBox.height * (0.3 + rng() * 0.4)) / height,
            ] as const
          : [0.35 + rng() * 0.3, 0.35 + rng() * 0.3] as const
      );
      const cx = Math.round(centerFrac[0] * width);
      const cy = Math.round(centerFrac[1] * height);
      const color = (recipe.params.color as Rgb | undefined) ?? defaultOverlayColor(rng, MARK_PALETTE);
      const textRgb: Rgb = (color[0] + color[1] + color[2]) / 3 < 147 ? [252, 248, 236] : [22, 26, 36];
      const scaleFactor = Math.max(0.55, Math.min(1.3, Math.min(width, height) / 800));
      const overlay = makeOverlay();
      if (markKind === 'price-tag') {
        const hw = Math.max(22, Math.round(38 * scaleFactor));
        const hh = Math.max(11, Math.round(18 * scaleFactor));
        fillPriceTag(overlay, width, height, cx, cy, hw, hh, color, 255);
        drawTextCentered(overlay, width, height, cx - Math.round(hw * 0.1), cy, '$29', Math.max(1, Math.round(2 * scaleFactor)), textRgb, 255);
      } else if (markKind === 'round-sticker') {
        const r = Math.max(14, Math.round(26 * scaleFactor));
        fillEllipse(overlay, width, height, cx, cy, r, Math.round(r * 0.94), color, 255);
        drawTextCentered(overlay, width, height, cx, cy, 'SALE', Math.max(1, Math.round(1.5 * scaleFactor)), textRgb, 255);
      } else {
        const hw = Math.max(26, Math.round(44 * scaleFactor));
        const hh = Math.max(10, Math.round(16 * scaleFactor));
        fillRoundedRect(overlay, width, height, cx - hw, cy - hh, cx + hw, cy + hh, 4, color, 255);
        drawTextCentered(overlay, width, height, cx, cy, 'STOCK 12', Math.max(1, Math.round(1.5 * scaleFactor)), textRgb, 255);
      }
      const comp = compositeOverlayOver(photo, overlay);
      source = comp.image;
      truth = photo;
      editMask = comp.mask;
      if (product) {
        protectMask = new Uint8Array(width * height);
        for (let i = 0; i < width * height; i++) {
          protectMask[i] = product[i]! > 0 && editMask[i]! === 0 ? 255 : 0;
        }
      }
      const noun = markKind === 'price-tag' ? 'price tag' : markKind === 'round-sticker' ? 'sticker' : 'stock label';
      request = recipe.family === 'periodic-mark'
        ? `Remove the ${noun} from the vented surface. Keep the repeating grille holes and pattern intact.`
        : `Remove the ${noun} from the product. Keep the surface texture and seams unchanged.`;
      metadata.mark = markKind;
      metadata.center = centerFrac;
      metadata.periodic = recipe.family === 'periodic-mark';
      break;
    }

    case 'overlay-text': {
      const label = (recipe.params.text as string | undefined) ?? (rng() < 0.5 ? 'SALE' : 'CUSTOM');
      const color = (recipe.params.color as Rgb | undefined) ?? (rng() < 0.65 ? [226, 26, 42] : [26, 72, 218]);
      const alphaVal = (recipe.params.alpha as number | undefined) ?? 168;
      const centerFrac = (recipe.params.center as readonly [number, number] | undefined) ?? (
        prodBox
          ? [(prodBox.x + prodBox.width * 0.5) / width, (prodBox.y + prodBox.height * 0.5) / height] as const
          : [0.5, 0.5] as const
      );
      const cx = Math.round(centerFrac[0] * width);
      const cy = Math.round(centerFrac[1] * height);
      const textScale = Math.max(2, Math.round(Math.min(width, height) / 140));
      const angle = (recipe.params.angleDeg as number | undefined) ?? (rng() < 0.4 ? -18 : 0);
      const dropShadow = (recipe.params.dropShadow as boolean | undefined) ?? (rng() < 0.5);
      const overlay = makeOverlay();
      if (dropShadow) {
        drawTextCentered(overlay, width, height, cx + 2, cy + 2, label, textScale, [20, 18, 22], Math.round(alphaVal * 0.55), angle * Math.PI / 180);
      }
      drawTextCentered(overlay, width, height, cx, cy, label, textScale, color, alphaVal, angle * Math.PI / 180);
      const comp = compositeOverlayOver(photo, overlay);
      source = comp.image;
      truth = photo;
      editMask = comp.mask;
      request = `Remove the ${color[0] > color[2] ? 'red' : 'blue'} promotional '${label}' text overlay. Keep the product underneath intact.`;
      metadata.text = label;
      metadata.color = color;
      metadata.alpha = alphaVal;
      metadata.dropShadow = dropShadow;
      break;
    }

    case 'margin-caption': {
      const side = (recipe.params.side as 'top' | 'bottom' | undefined) ?? (rng() < 0.5 ? 'top' : 'bottom');
      const label = (recipe.params.text as string | undefined) ?? 'CUSTOM COLORS';
      const overlay = makeOverlay();
      const textScale = Math.max(1, Math.round(Math.min(width, height) / 280));
      const topLimit = prodBox ? Math.max(14, prodBox.y - 8) : Math.round(height * 0.08);
      const botStart = prodBox ? Math.min(height - 14, prodBox.y + prodBox.height + 10) : Math.round(height * 0.92);
      const cy = side === 'top' ? Math.max(8, Math.round(topLimit * 0.5)) : Math.min(height - 8, Math.round((botStart + height) * 0.5));
      drawTextCentered(overlay, width, height, Math.round(width * 0.5), cy, label, textScale, [82, 86, 92], 245);
      const comp = compositeOverlayOver(photo, overlay);
      source = comp.image;
      truth = photo;
      editMask = comp.mask;
      request = `Remove the gray caption from the ${side} margin. Keep the product and white background unchanged.`;
      metadata.side = side;
      metadata.text = label;
      break;
    }

    case 'corner-specks': {
      const overlay = makeOverlay();
      const count = (recipe.params.count as number | undefined) ?? (2 + Math.floor(rng() * 4));
      // Pick a corner with clean backdrop (preferring top corners first to avoid existing bottom-right badges).
      const cornerDefs = [
        { name: 'top-left' as const, x: Math.round(width * 0.05), y: Math.round(height * 0.05) },
        { name: 'top-right' as const, x: Math.round(width * 0.95), y: Math.round(height * 0.05) },
        { name: 'bottom-left' as const, x: Math.round(width * 0.05), y: Math.round(height * 0.95) },
        { name: 'bottom-right' as const, x: Math.round(width * 0.95), y: Math.round(height * 0.95) },
      ];
      const requestedCorner = recipe.params.corner as 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | undefined;
      const chosen = (requestedCorner ? cornerDefs.find(c => c.name === requestedCorner) : null)
        ?? cornerDefs[Math.floor(rng() * 3)]!;
      for (let k = 0; k < count; k++) {
        const dx = Math.round((rng() - 0.5) * Math.max(12, width * 0.035));
        const dy = Math.round((rng() - 0.5) * Math.max(12, height * 0.035));
        const rx = Math.max(2, Math.round(width * (0.005 + rng() * 0.006)));
        const ry = Math.max(2, Math.round(height * (0.005 + rng() * 0.006)));
        fillEllipse(overlay, width, height, chosen.x + dx, chosen.y + dy, rx, ry, [96, 98, 104], 235);
      }
      const comp = compositeOverlayOver(photo, overlay);
      source = comp.image;
      truth = photo;
      editMask = comp.mask;
      request = `Clean up the leftover gray specks in the ${chosen.name.replace('-', ' ')} corner margin. Leave the product untouched.`;
      metadata.speckCount = count;
      metadata.corner = chosen.name;
      break;
    }

    case 'recolor-variant': {
      const rawMatte = product ?? new Uint8Array(width * height).fill(255);
      const matte = product ? stripDetachedMarginBadges(rawMatte, width, height) : rawMatte;
      const { painted, protect, medianRgb } = derivePaintedSurfaceAndProtect(photo, matte);
      const choices = RECOLOR_SWATCHES.filter(s => colorDistance(s.rgb, medianRgb) >= 55);
      const sourceSwatch = (recipe.params.sourceSwatch as Rgb | undefined)
        ?? (choices.length ? choices[Math.floor(rng() * choices.length)]!.rgb : [192, 168, 134] as Rgb);
      source = recolorPaintedLinear(photo, painted, sourceSwatch);
      truth = photo;
      editMask = painted;
      protectMask = protect;
      const targetName = rgbNameApprox(medianRgb);
      request = `Recolor the painted product body to ${targetName} (RGB ${medianRgb[0]}, ${medianRgb[1]}, ${medianRgb[2]}). Keep metal hardware, holes, and background unchanged.`;
      metadata.targetRgb = medianRgb;
      metadata.sourceSwatch = sourceSwatch;
      break;
    }

    case 'framing':
    case 'corner-badge-framing': {
      const targetSize = (recipe.params.size as { readonly width: number; readonly height: number } | undefined)
        ?? { width, height };
      const margin = (recipe.params.margin as number | undefined) ?? 0.08;
      // Frame cleanly around the detached-badge-free product matte so 8% margins are always exact and pre-existing corner logos are excluded.
      let cleanFramed = product
        ? frameProductWithExactMargins(photo, product, targetSize, margin, backdropRgb)
        : photo;
      if (cleanFramed === photo) {
        const facts = readLocalPhotoFrameFacts(photo);
        if (facts) {
          const framed = executeLocalPhotoFrame(
            { frame: true, square: targetSize.width === targetSize.height, ratio: null, size: targetSize, margin, marginPixels: null, background: null },
            photo,
            { width, height },
            facts,
          );
          if (framed) {
            cleanFramed = { width: framed.frame.transform.output.width, height: framed.frame.transform.output.height, data: framed.rgba };
          }
        }
      }
      truth = cleanFramed;
      // Shift source off-centre strictly inside the available margin so the product is never clipped off-canvas.
      const framedSubject = deriveSubjectAndShadow(cleanFramed).product;
      const framedBox = framedSubject ? wholeProductBounds(framedSubject, { width: cleanFramed.width, height: cleanFramed.height }) : null;
      const clearance = 6;
      const maxLeft = framedBox ? Math.max(0, framedBox.x - clearance) : Math.round(cleanFramed.width * 0.04);
      const maxRight = framedBox ? Math.max(0, cleanFramed.width - (framedBox.x + framedBox.width) - clearance) : Math.round(cleanFramed.width * 0.04);
      const maxUp = framedBox ? Math.max(0, framedBox.y - clearance) : Math.round(cleanFramed.height * 0.03);
      const maxDown = framedBox ? Math.max(0, cleanFramed.height - (framedBox.y + framedBox.height) - clearance) : Math.round(cleanFramed.height * 0.03);
      const wantX = Math.round(cleanFramed.width * (0.03 + rng() * 0.03));
      const wantY = Math.round(cleanFramed.height * (0.025 + rng() * 0.025));
      const shiftX = rng() < 0.5 ? -Math.min(wantX, maxLeft) : Math.min(wantX, maxRight);
      const shiftY = rng() < 0.5 ? -Math.min(wantY, maxUp) : Math.min(wantY, maxDown);
      source = shiftPadCanvas(cleanFramed, shiftX, shiftY, backdropRgb, cleanFramed.width, cleanFramed.height);
      const srcSubject = deriveSubjectAndShadow(source).product;
      editMask = srcSubject ? srcSubject.slice() : new Uint8Array(source.width * source.height).fill(255);
      protectMask = null;
      if (recipe.family === 'corner-badge-framing') {
        const corner = 'bottom-right';
        const bw = Math.max(44, Math.round(source.width * 0.18));
        const bh = Math.max(20, Math.round(bw * 0.36));
        const pad = Math.max(4, Math.round(source.width * 0.015));
        const overlay = new Uint8Array(source.width * source.height * 4);
        fillRoundedRect(overlay, source.width, source.height, source.width - bw - pad, source.height - bh - pad, source.width - pad, source.height - pad, 4, [24, 58, 124], 255);
        drawTextCentered(overlay, source.width, source.height, source.width - pad - Math.round(bw / 2), source.height - pad - Math.round(bh / 2), 'BRAND', Math.max(1, Math.floor(bh / 12)), [252, 250, 245], 255);
        const comp = compositeOverlayOver(source, overlay);
        source = comp.image;
        for (let i = 0; i < editMask.length; i++) editMask[i] = Math.max(editMask[i]!, comp.mask[i]!);
        request = `Remove the old corner logo badge and center the product on a ${truth.width} × ${truth.height} white canvas with ${Math.round(margin * 100)}% margins.`;
        metadata.corner = corner;
      } else {
        request = `Center the product cleanly on a ${truth.width} × ${truth.height} canvas with ${Math.round(margin * 100)}% margins.`;
      }
      metadata.targetSize = { width: truth.width, height: truth.height };
      metadata.margin = margin;
      metadata.shift = [shiftX, shiftY];
      break;
    }

    case 'straighten': {
      const sign = rng() < 0.5 ? -1 : 1;
      const angleDeg = (recipe.params.angleDeg as number | undefined) ?? (sign * (1.8 + rng() * 2.4));
      const { tilted, uprightTruth } = rotateBilinearCrop(photo, angleDeg);
      source = tilted;
      truth = uprightTruth;
      editMask = new Uint8Array(source.width * source.height).fill(255);
      protectMask = null;
      request = 'Straighten the tilted product photo so vertical lines are plumb.';
      metadata.tiltDegrees = Number(angleDeg.toFixed(2));
      break;
    }

    case 'cutout-background': {
      const matte = product ?? new Uint8Array(width * height);
      const tintRgb: Rgb = (recipe.params.sourceBackdrop as Rgb | undefined) ?? defaultOverlayColor(rng, [
        [214, 222, 232], [232, 224, 210], [198, 204, 212], [220, 230, 222],
      ]);
      const srcData = photo.data.slice();
      editMask = new Uint8Array(width * height);
      protectMask = matte.slice();
      for (let i = 0; i < width * height; i++) {
        const bgAlpha = 255 - matte[i]!;
        if (bgAlpha === 0) continue;
        editMask[i] = bgAlpha;
        const o = i * 4;
        const t = bgAlpha / 255;
        const y = Math.floor(i / width);
        const grad = (y / Math.max(1, height - 1) - 0.5) * 14;
        srcData[o] = clampByte(photo.data[o]! * (1 - t) + clampByte(tintRgb[0] + grad) * t);
        srcData[o + 1] = clampByte(photo.data[o + 1]! * (1 - t) + clampByte(tintRgb[1] + grad) * t);
        srcData[o + 2] = clampByte(photo.data[o + 2]! * (1 - t) + clampByte(tintRgb[2] + grad) * t);
      }
      source = { width, height, data: srcData };
      truth = photo;
      request = `Replace the backdrop with clean white RGB(${backdropRgb[0]}, ${backdropRgb[1]}, ${backdropRgb[2]}). Keep the product unchanged.`;
      metadata.targetBackdrop = backdropRgb;
      metadata.sourceBackdrop = tintRgb;
      break;
    }

    case 'masked-tone': {
      const rawMatte = product ?? new Uint8Array(width * height).fill(255);
      const effRaw = new Uint8Array(width * height);
      for (let i = 0; i < width * height; i += 1) {
        const shadow = castShadow ? castShadow[i]! : 0;
        effRaw[i] = Math.max(0, rawMatte[i]! - shadow);
      }
      const effMask = stripDetachedMarginBadges(effRaw, width, height);
      const ev = (recipe.params.exposureMilliEv as number | undefined) ?? -650;
      const shifted = applyOperationsPreviewRgba(photo.data, width, height, [{ kind: 'exposure', exposureMilliEv: ev }]);
      const srcData = photo.data.slice();
      editMask = new Uint8Array(width * height);
      protectMask = new Uint8Array(width * height);
      let truthLumaSum = 0;
      let truthCount = 0;
      for (let i = 0; i < width * height; i++) {
        const eff = effMask[i]!;
        editMask[i] = eff;
        protectMask[i] = eff === 0 ? 255 : 0;
        if (eff === 0) continue;
        const o = i * 4;
        const t = eff / 255;
        srcData[o] = clampByte(photo.data[o]! * (1 - t) + shifted[o]! * t);
        srcData[o + 1] = clampByte(photo.data[o + 1]! * (1 - t) + shifted[o + 1]! * t);
        srcData[o + 2] = clampByte(photo.data[o + 2]! * (1 - t) + shifted[o + 2]! * t);
        if (eff >= 128) {
          truthLumaSum += 0.2126 * photo.data[o]! + 0.7152 * photo.data[o + 1]! + 0.0722 * photo.data[o + 2]!;
          truthCount++;
        }
      }
      source = { width, height, data: srcData };
      truth = photo;
      const targetLuma = Math.max(1, Math.min(254, Math.round(truthCount ? truthLumaSum / truthCount : 128)));
      const direction = ev < 0 ? 'brighter' : 'darker';
      request = `Make the product ${direction} to a natural midtone exposure (target luma ${targetLuma}). Keep the background and cast shadow unchanged.`;
      metadata.exposureMilliEv = -ev;
      metadata.targetLuma = targetLuma;
      metadata.direction = direction;
      break;
    }
  }

  const truthMattes: ForgeTruthMattes = {
    edit: editMask,
    protect: protectMask,
    editBox: normRectFromMask(editMask, source.width, source.height),
    size: { width: source.width, height: source.height },
  };
  const seeded = recipe.seedDefect ? applySeededDefect(truth, source, truthMattes, recipe.seedDefect) : undefined;

  return {
    id: recipe.id,
    family: recipe.family,
    photoPath: recipe.photoPath,
    source,
    request,
    truth,
    truthMattes,
    ...(seeded ? { seeded } : {}),
    metadata,
  };
}

export interface ForgedErrorMetrics {
  readonly sizeMatch: boolean;
  readonly insideRgbMae: number;
  readonly insideDeltaEMean: number;
  readonly insideDeltaEP95: number;
  readonly insideGradientMae: number;
  readonly protectDeltaEMean: number;
  readonly outsideRgbMae: number;
  readonly outsideMaxDelta: number;
  readonly outsideChangedPct: number;
  readonly wholeRgbMae: number;
  /** Scalar composite error (lower is better): combines perceptual ΔE, gradient fidelity, and exterior spill penalty. */
  readonly compositeError: number;
}

/** Measures exact pixel, CIEDE2000, gradient, and exterior preservation error between a candidate and forged truth. */
export function measureForgedError(
  truth: Raster,
  candidate: Raster,
  truthMattes: ForgeTruthMattes,
): ForgedErrorMetrics {
  const sizeMatch = truth.width === candidate.width && truth.height === candidate.height;
  if (!sizeMatch) {
    return {
      sizeMatch: false,
      insideRgbMae: 255,
      insideDeltaEMean: 100,
      insideDeltaEP95: 100,
      insideGradientMae: 255,
      protectDeltaEMean: 100,
      outsideRgbMae: 255,
      outsideMaxDelta: 255,
      outsideChangedPct: 100,
      wholeRgbMae: 255,
      compositeError: 255,
    };
  }
  const { width, height } = truth;
  const mask = truthMattes.edit.length === width * height ? truthMattes.edit : new Uint8Array(width * height).fill(255);
  let insideSum = 0;
  let insideCount = 0;
  let outsideSum = 0;
  let outsideCount = 0;
  let outsideMax = 0;
  let outsideChanged = 0;
  let wholeSum = 0;
  let protectDeSum = 0;
  let protectCount = 0;
  const protect = truthMattes.protect && truthMattes.protect.length === width * height ? truthMattes.protect : null;
  const des: number[] = [];

  const deStride = Math.max(1, Math.floor((width * height) / 65_536));
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const dr = Math.abs(truth.data[o]! - candidate.data[o]!);
    const dg = Math.abs(truth.data[o + 1]! - candidate.data[o + 1]!);
    const db = Math.abs(truth.data[o + 2]! - candidate.data[o + 2]!);
    const mean = (dr + dg + db) / 3;
    const maxC = Math.max(dr, dg, db);
    wholeSum += mean;
    if (mask[i]! > 0) {
      insideSum += mean;
      insideCount++;
      if (i % deStride === 0) {
        des.push(ciede2000Rgb(
          truth.data[o]!, truth.data[o + 1]!, truth.data[o + 2]!,
          candidate.data[o]!, candidate.data[o + 1]!, candidate.data[o + 2]!,
        ));
      }
    } else {
      outsideSum += mean;
      outsideCount++;
      if (maxC > outsideMax) outsideMax = maxC;
      if (maxC > 2) outsideChanged++;
      if (protect && protect[i]! >= 128) {
        // Measure protected detail preservation on non-white-backdrop pixels (e.g. hardware rims inside product).
        const tr = truth.data[o]!;
        const tg = truth.data[o + 1]!;
        const tb = truth.data[o + 2]!;
        if (!(tr > 242 && tg > 242 && tb > 242)) {
          protectCount++;
          if (maxC > 0) {
            protectDeSum += ciede2000Rgb(tr, tg, tb, candidate.data[o]!, candidate.data[o + 1]!, candidate.data[o + 2]!);
          }
        }
      }
    }
  }

  let gradSum = 0;
  let gradCount = 0;
  for (let y = 0; y < height - 1; y++) {
    const row = y * width;
    for (let x = 0; x < width - 1; x++) {
      const i = row + x;
      const right = i + 1;
      const down = i + width;
      if (mask[i]! > 0 || mask[right]! > 0) {
        for (let c = 0; c < 3; c++) {
          const dt = (candidate.data[right * 4 + c]! - truth.data[right * 4 + c]!)
            - (candidate.data[i * 4 + c]! - truth.data[i * 4 + c]!);
          gradSum += Math.abs(dt);
        }
        gradCount += 3;
      }
      if (mask[i]! > 0 || mask[down]! > 0) {
        for (let c = 0; c < 3; c++) {
          const dt = (candidate.data[down * 4 + c]! - truth.data[down * 4 + c]!)
            - (candidate.data[i * 4 + c]! - truth.data[i * 4 + c]!);
          gradSum += Math.abs(dt);
        }
        gradCount += 3;
      }
    }
  }

  des.sort((a, b) => a - b);
  const insideDeltaEMean = des.length ? des.reduce((a, b) => a + b, 0) / des.length : 0;
  const insideDeltaEP95 = des.length ? des[Math.min(des.length - 1, Math.floor(des.length * 0.95))]! : 0;
  const insideRgbMae = insideCount ? insideSum / insideCount : 0;
  const insideGradientMae = gradCount ? gradSum / gradCount : 0;
  const protectDeltaEMean = protectCount ? protectDeSum / protectCount : 0;
  const outsideRgbMae = outsideCount ? outsideSum / outsideCount : 0;
  const outsideChangedPct = outsideCount ? (outsideChanged / outsideCount) * 100 : 0;
  const wholeRgbMae = wholeSum / Math.max(1, width * height);
  // Weighted scalar combining perceptual target error, structural gradient error, and exterior/protected leak penalty.
  const compositeError = insideDeltaEMean + 0.35 * insideGradientMae + 1.5 * protectDeltaEMean + 2.5 * outsideRgbMae + 0.15 * outsideChangedPct;

  return {
    sizeMatch: true,
    insideRgbMae: Number(insideRgbMae.toFixed(3)),
    insideDeltaEMean: Number(insideDeltaEMean.toFixed(3)),
    insideDeltaEP95: Number(insideDeltaEP95.toFixed(3)),
    insideGradientMae: Number(insideGradientMae.toFixed(3)),
    protectDeltaEMean: Number(protectDeltaEMean.toFixed(3)),
    outsideRgbMae: Number(outsideRgbMae.toFixed(3)),
    outsideMaxDelta: outsideMax,
    outsideChangedPct: Number(outsideChangedPct.toFixed(3)),
    wholeRgbMae: Number(wholeRgbMae.toFixed(3)),
    compositeError: Number(compositeError.toFixed(3)),
  };
}

export const FORGE_FAMILIES: readonly ForgeFamily[] = Object.freeze([
  'corner-badge',
  'opaque-mark',
  'periodic-mark',
  'overlay-text',
  'margin-caption',
  'corner-specks',
  'recolor-variant',
  'framing',
  'corner-badge-framing',
  'straighten',
  'cutout-background',
  'masked-tone',
]);

export const FORGE_SEEDED_DEFECTS: readonly ForgeSeededDefectKind[] = Object.freeze([
  'faint-ghost',
  'outside-spill-2px',
  'skipped-target',
  'rim-bleed',
  'wrong-margin',
]);

export function seededDefectPrimitive(kind: ForgeSeededDefectKind): Primitive {
  switch (kind) {
    case 'faint-ghost':
    case 'skipped-target':
      return 'edit-effect';
    case 'outside-spill-2px':
      return 'seam';
    case 'rim-bleed':
      return 'protected-detail';
    case 'wrong-margin':
      return 'composition';
  }
}
