/**
 * Evens out the light on a photo: what lies in shade comes up toward the level of the lit parts.
 *
 * The light is read on a small copy as the smooth upper envelope of the brightness after removing narrow bright
 * highlights (shoe soles, specular glints) so they never cast a dark rim around themselves. Linear-extrapolated borders
 * keep vignetted edges and plain grounds accurate right to the frame. A dark thing surrounded by lighter ground (a bag
 * or jar on a sweep) takes 100% of that ground's light and stays dark; wide shade running to the frame lifts smoothly
 * toward the lit level with no darkening of already-lit regions.
 */

import { REC709, type RgbaImage } from './rgbaImage';
import {
  boxBlurExtrapolated,
  buildHorizontalTaps,
  fitGuidedField,
  loadBilinearRowPair,
  maxFilterSeparable,
  minFilterSeparable,
} from './scalarFieldFilter';

export interface EvenLightingOptions {
  /** 0 leaves the light as it is, 1 makes every region as light as the lit ones. */
  readonly strength: number;
  /** Factor on the distance from gray; 1 keeps it. */
  readonly saturation: number;
  /** How much of the photo's own range of tones comes back after the light is even: 0 none, 1 all of it. */
  readonly contrast: number;
}

/** Long edge of the copy the light is read from. */
const COPY_EDGE = 256;
/** Half the width of the widest dark thing that is never taken for shade, as a share of the long edge. */
const REACH = 0.15;
/** Half the width of narrow bright highlights (soles, glints) removed before closing so they never halo. */
const SPECULAR_REACH = 0.025;
/** The largest lift a pixel makes, in the logarithm of its odds of being white. */
const MOST = 1.2;
/** The level that counts as lit: this share of the picture has less light (below bright sky outliers). */
const LIT = 0.72;
/** Tables of 256 values each: every value after a step from 0 to MOST. Built once. */
const TABLES = 512;
let MOVED: Float32Array | undefined;

const [RED, GREEN, BLUE] = REC709;

const logit = (v: number): number => Math.log(v / (1 - v));

/** Fills transparent (-Infinity) cells from their nearest visible neighbours so holes do not pull the light down. */
function fillUnseen(level: Float32Array, w: number, h: number): Float32Array {
  const out = level.slice();
  let hasHole = false;
  for (let i = 0; i < out.length; i += 1) {
    if (!Number.isFinite(out[i])) { hasHole = true; break; }
  }
  if (!hasHole) return out;
  for (let pass = 0; pass < 8; pass += 1) {
    let remaining = false;
    const forward = pass % 2 === 0;
    const dy = forward ? 1 : -1;
    const dx = forward ? 1 : -1;
    for (let y = forward ? 0 : h - 1; y >= 0 && y < h; y += dy) {
      for (let x = forward ? 0 : w - 1; x >= 0 && x < w; x += dx) {
        const c = y * w + x;
        if (Number.isFinite(out[c])) continue;
        let sum = 0, n = 0;
        if (x > 0 && Number.isFinite(out[c - 1])) { sum += out[c - 1]!; n += 1; }
        if (x + 1 < w && Number.isFinite(out[c + 1])) { sum += out[c + 1]!; n += 1; }
        if (y > 0 && Number.isFinite(out[c - w])) { sum += out[c - w]!; n += 1; }
        if (y + 1 < h && Number.isFinite(out[c + w])) { sum += out[c + w]!; n += 1; }
        if (n > 0) out[c] = sum / n;
        else remaining = true;
      }
    }
    if (!remaining) break;
  }
  return out;
}

/** Pads `src` by `pad` cells on each side using linear extrapolation, preserving slopes and flat grounds at edges. */
function padLinear(src: Float32Array, w: number, h: number, pad: number): Float32Array {
  const mw = w + 2 * pad, mh = h + 2 * pad;
  const out = new Float32Array(mw * mh);
  const clampV = (v: number): number => Math.min(4.5, Math.max(-4.5, v));
  for (let my = 0; my < mh; my += 1) {
    const sy = my - pad;
    for (let mx = 0; mx < mw; mx += 1) {
      const sx = mx - pad;
      let val: number;
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
        val = src[sy * w + sx]!;
      } else {
        const cx = Math.min(w - 1, Math.max(0, sx));
        const cy = Math.min(h - 1, Math.max(0, sy));
        const rx = sx < 0 ? Math.min(w - 1, -sx) : sx >= w ? Math.max(0, 2 * (w - 1) - sx) : cx;
        const ry = sy < 0 ? Math.min(h - 1, -sy) : sy >= h ? Math.max(0, 2 * (h - 1) - sy) : cy;
        // Continue falling vignetted edges linearly, but never reflect an interior dark object above the border level
        // (which would dilate back into the edge and cast a shade beside near-edge objects).
        const edge = src[cy * w + cx]!;
        val = clampV(Math.min(edge, 2 * edge - src[ry * w + rx]!));
      }
      out[my * mw + mx] = val;
    }
  }
  return out;
}

/** Raises every dark cell to the lightest level it can be left at without a way to the frame that is as dark. */
function fillSurrounded(level: Float32Array, w: number, h: number): Float32Array {
  const filled = new Float32Array(level.length).fill(Infinity);
  for (let x = 0; x < w; x += 1) { filled[x] = level[x]!; filled[x + (h - 1) * w] = level[x + (h - 1) * w]!; }
  for (let y = 0; y < h; y += 1) { filled[y * w] = level[y * w]!; filled[y * w + w - 1] = level[y * w + w - 1]!; }
  // Sweeps there and back until nothing sinks; a dozen is far more than a photo takes.
  for (let sweep = 0, sank = true; sank && sweep < 16; sweep += 1) {
    sank = false;
    const down = sweep % 2 === 0, by = down ? 1 : -1;
    for (let y = down ? 1 : h - 2; y > 0 && y < h - 1; y += by) {
      for (let x = down ? 1 : w - 2; x > 0 && x < w - 1; x += by) {
        const c = y * w + x;
        const way = Math.max(level[c]!, Math.min(filled[c - by]!, filled[c - by * w]!, filled[c + by]!, filled[c + by * w]!));
        if (way < filled[c]!) { filled[c] = way; sank = true; }
      }
    }
  }
  return filled;
}

/** The light on each cell, from its brightness; `level` holds -Infinity where nothing is seen. */
function readLight(level: Float32Array, w: number, h: number, reach: number, specReach: number): Float32Array {
  const filled = fillUnseen(level, w, h);
  // First remove narrow bright spikes (white shoe soles, specular glints) via morphological opening, so closing never
  // inflates them into a bright mound that casts a faint shade around the object.
  const base = specReach > 0
    ? maxFilterSeparable(minFilterSeparable(filled, w, h, specReach), w, h, specReach)
    : filled;
  // Linear-extrapolated padding keeps flat sweeps and falling walls accurate right up to the frame edge.
  const mw = w + 2 * reach, mh = h + 2 * reach;
  const wide = padLinear(base, w, h, reach);
  const closed = minFilterSeparable(maxFilterSeparable(wide, mw, mh, reach), mw, mh, reach);
  const light = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      light[y * w + x] = closed[(y + reach) * mw + x + reach]!;
    }
  }
  // A dark thing surrounded by lighter ground takes 100% of that ground's light and stays dark.
  return fillSurrounded(light, w, h);
}

export function evenLighting(img: RgbaImage, { strength, saturation, contrast }: EvenLightingOptions): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const scale = Math.min(1, COPY_EDGE / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  const cells = w * h;
  // Brightness per cell, from at most 8 x 8 of its pixels.
  const luma = new Float32Array(cells), seen = new Float32Array(cells);
  const sx = Math.max(1, Math.floor(width / w / 8)), sy = Math.max(1, Math.floor(height / h / 8));
  for (let y = sy >> 1; y < height; y += sy) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    for (let x = sx >> 1; x < width; x += sx) {
      const i = (y * width + x) * 4, alpha = data[i + 3]!;
      const cell = row + Math.min(w - 1, Math.floor((x * w) / width));
      luma[cell]! += (data[i]! * RED + data[i + 1]! * GREEN + data[i + 2]! * BLUE) * alpha;
      seen[cell]! += alpha;
    }
  }
  const level = luma.map((v, c) => (seen[c]! > 0 ? logit(Math.min(0.985, Math.max(0.03, v / seen[c]! / 255))) : -Infinity));
  const longEdge = Math.max(w, h);
  const reach = Math.max(1, Math.round(longEdge * REACH));
  const specReach = Math.max(1, Math.round(longEdge * SPECULAR_REACH));
  const light = readLight(level, w, h, reach, specReach);
  const sorted = light.filter((_, c) => seen[c]! > 0).sort();
  if (sorted.length === 0) return out;
  const lit = sorted[Math.floor((sorted.length - 1) * LIT)]!;

  // Lift only regions genuinely dimmer than the lit level; never darken already-lit ground or faces.
  let step: Float32Array = light.map((v, c) => {
    if (seen[c]! <= 0 || !Number.isFinite(v)) return 0;
    const gap = Math.max(0, lit - v);
    return MOST * Math.tanh((gap * strength) / MOST);
  });
  // Gentle edge-preserving smooth with linear-extrapolated borders so vignetted edges keep their full lift.
  const blurR = Math.max(1, Math.round(reach / 8));
  step = boxBlurExtrapolated(boxBlurExtrapolated(step, w, h, blurR), w, h, blurR);

  for (let c = 0; c < cells; c += 1) luma[c] = seen[c]! > 0 ? luma[c]! / seen[c]! / 255 : 0.5;
  const near = Math.max(2, Math.round(reach / 5));
  const { slopes, bases } = fitGuidedField(luma, step, 0.003, (values) => boxBlurExtrapolated(values, w, h, near));

  // One row of pixels: its cells' lines blended between rows, then a non-negative step per pixel.
  const { left, frac: across } = buildHorizontalTaps(width, w);
  const rowSlope = new Float32Array(w), rowBase = new Float32Array(w);
  const loadRow = (y: number): void => {
    loadBilinearRowPair(slopes, bases, w, h, height, y, rowSlope, rowBase, 255);
  };
  /** Which of the tables below the pixel at `x` with brightness `v` reads. Clamped >= 0 so edges never darken. */
  const tableAt = (x: number, v: number): number => {
    const c = left[x]!, f = across[x]!;
    const s = (rowSlope[c]! * (1 - f) + rowSlope[c + 1]! * f) * v + rowBase[c]! * (1 - f) + rowBase[c + 1]! * f;
    return Math.min(TABLES - 1, Math.max(0, Math.round((s / MOST) * (TABLES - 1))));
  };
  const moved = MOVED ??= new Float32Array(TABLES * 256).map((_, i) => {
    const odds = Math.exp(((i >> 8) / (TABLES - 1)) * MOST), v = i & 255;
    return (v * odds * 255) / (255 + (odds - 1) * v);
  });

  // The range of tones the photo had, and has now, from about 40,000 pixels.
  const before = new Uint32Array(256), after = new Uint32Array(256);
  const stride = Math.max(1, Math.round(Math.sqrt((width * height) / 40000)));
  let count = 0;
  for (let y = stride >> 1; y < height; y += stride) {
    loadRow(y);
    for (let x = stride >> 1; x < width; x += stride) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const v = Math.round(data[i]! * RED + data[i + 1]! * GREEN + data[i + 2]! * BLUE);
      before[v]! += 1;
      after[Math.round(moved[tableAt(x, v) * 256 + v]!)]! += 1;
      count += 1;
    }
  }
  const range = (tones: Uint32Array): readonly [number, number] => {
    const rare = count * 0.01;
    let low = 0, high = 255;
    for (let sum = tones[0]!; sum <= rare && low < 255; sum += tones[low]!) low += 1;
    for (let sum = tones[255]!; sum <= rare && high > 0; sum += tones[high]!) high -= 1;
    return [low, high];
  };
  const [low, high] = range(before), [newLow, newHigh] = range(after);
  // Restore contrast smoothly in the darker half only, leaving lit plain grounds and highlights completely un-darkened.
  const extraContrast = Math.min(0.45, Math.max(0, (high - low) / Math.max(8, newHigh - newLow) - 1)) * contrast;
  const midTone = (newLow + newHigh) * 0.5;
  const halfSpan = Math.max(8, midTone - newLow);

  const own = saturation, gray = 1 - own;
  for (let y = 0, i = 0; y < height; y += 1) {
    loadRow(y);
    for (let x = 0; x < width; x += 1, i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const table = tableAt(x, r * RED + g * GREEN + b * BLUE) * 256;
      const r1 = moved[table + r]!, g1 = moved[table + g]!, b1 = moved[table + b]!;
      const y1 = r1 * RED + g1 * GREEN + b1 * BLUE;
      let scaleC = 1;
      if (extraContrast > 0 && y1 < midTone && y1 > 1e-3) {
        const below = Math.min(halfSpan, midTone - y1);
        const drop = (extraContrast * below * below) / (2 * halfSpan);
        scaleC = Math.max(0, (y1 - drop) / y1);
      }
      const add = y1 * gray;
      out.data[i] = (r1 * own + add) * scaleC;
      out.data[i + 1] = (g1 * own + add) * scaleC;
      out.data[i + 2] = (b1 * own + add) * scaleC;
    }
  }
  return out;
}
