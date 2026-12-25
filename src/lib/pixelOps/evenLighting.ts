/**
 * Evens out the light on a photo: what lies in shade comes up toward the level of the lit parts.
 *
 * The light is read on a small copy as the smooth upper envelope of the brightness. A dark thing that is narrow, or has
 * lighter ground all round it (hair, a bag on a sweep), takes the light of that ground and stays dark; a wide dark
 * region that runs out of the frame counts as shade. Each pixel then moves by the shade it lies in, in the logit of its
 * value and by the same step in all three channels: gray stays gray, black and white stay where they are.
 */

import { boxBlurSeparable } from './dehaze';
import { REC709, type RgbaImage } from './rgbaImage';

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
const REACH = 0.12;
/** How much of the light of its ground a wider dark thing takes when that ground is all round it. */
const SURROUNDED = 0.7;
/** The largest step a pixel makes, in the logarithm of its odds of being white. */
const MOST = 1.3;
/** The level that counts as lit: this share of the picture has less light. */
const LIT = 0.7;
/** How much less the brighter regions come down than the darker ones go up. */
const DOWN = 0.35;
/** Tables of 256 values each: every value after a step, for this many steps from -MOST to MOST. Built once. */
const TABLES = 512;
let MOVED: Float32Array | undefined;

const [RED, GREEN, BLUE] = REC709;

const logit = (v: number): number => Math.log(v / (1 - v));

/** The largest value within `r` cells along rows, then along columns. */
function dilate(cells: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (src: Float32Array, length: number, lines: number, step: number, next: number): Float32Array => {
    const out = new Float32Array(src.length);
    const queue = new Int32Array(length);
    for (let line = 0; line < lines; line += 1) {
      const at = line * next;
      let head = 0, tail = 0;
      for (let i = 0; i < length + r; i += 1) {
        if (i < length) {
          while (tail > head && src[at + queue[tail - 1]! * step]! <= src[at + i * step]!) tail -= 1;
          queue[tail++] = i;
        }
        if (queue[head]! < i - 2 * r) head += 1;
        if (i >= r) out[at + (i - r) * step] = src[at + queue[head]! * step]!;
      }
    }
    return out;
  };
  return pass(pass(cells, w, h, 1, w), h, w, w, 1);
}

/** Raises every dark cell to the lightest level it can be left at without a way to the frame that is as dark. */
function fillSurrounded(level: Float32Array, w: number, h: number): Float32Array {
  const filled = new Float32Array(level.length).fill(Infinity);
  for (let x = 0; x < w; x += 1) { filled[x] = level[x]!; filled[x + (h - 1) * w] = level[x + (h - 1) * w]!; }
  for (let y = 0; y < h; y += 1) { filled[y * w] = level[y * w]!; filled[y * w + w - 1] = level[y * w + w - 1]!; }
  // Sweeps there and back until nothing sinks; a dozen is far more than a photo takes.
  for (let sweep = 0, sank = true; sank && sweep < 12; sweep += 1) {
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
function readLight(level: Float32Array, w: number, h: number, reach: number): Float32Array {
  // A margin as wide as the reach, unseen: a dark strip along the frame may go on outside it, so it stays dark.
  const mw = w + 2 * reach, mh = h + 2 * reach;
  const wide = new Float32Array(mw * mh).fill(-Infinity);
  for (let y = 0; y < h; y += 1) wide.set(level.subarray(y * w, (y + 1) * w), (y + reach) * mw + reach);
  // Largest within reach, then smallest of those within reach: dark things narrower than twice the reach are gone.
  const back = dilate(dilate(wide, mw, mh, reach).map((v) => -v), mw, mh, reach);
  const light = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) light[y * w + x] = -back[(y + reach) * mw + x + reach]!;
  const filled = fillSurrounded(light, w, h);
  return light.map((v, c) => (Number.isFinite(v) ? v + (filled[c]! - v) * SURROUNDED : v));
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
  const reach = Math.max(1, Math.round(Math.max(w, h) * REACH));
  const light = readLight(level, w, h, reach);
  const sorted = light.filter((_, c) => seen[c]! > 0).sort();
  if (sorted.length === 0) return out;
  const lit = sorted[Math.floor((sorted.length - 1) * LIT)]!;

  // The step each cell asks for, and the guided filter's line through (brightness, step) that takes it to the pixels.
  let step: Float32Array = light.map((v) => {
    const gap = Number.isFinite(v) ? lit - v : 0;
    return MOST * Math.tanh((gap * strength * (gap > 0 ? 1 : DOWN)) / MOST);
  });
  // Three box means are close to a Gaussian.
  for (let i = 0; i < 3; i += 1) step = boxBlurSeparable(step, w, h, Math.max(1, Math.round(reach / 6)));
  for (let c = 0; c < cells; c += 1) luma[c] = seen[c]! > 0 ? luma[c]! / seen[c]! / 255 : 0.5;
  const near = Math.max(2, Math.round(reach / 3));
  const mean = (values: Float32Array): Float32Array => boxBlurSeparable(values, w, h, near);
  const meanY = mean(luma), meanS = mean(step);
  const meanYS = mean(luma.map((v, c) => v * step[c]!)), meanYY = mean(luma.map((v) => v * v));
  const slope = meanY.map((m, c) => (meanYS[c]! - m * meanS[c]!) / (meanYY[c]! - m * m + 0.01));
  const slopes = mean(slope), bases = mean(meanS.map((s, c) => s - slope[c]! * meanY[c]!));

  // One row of pixels: its cells' lines blended between rows, then a step per pixel blended between columns.
  const left = new Int32Array(width), across = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const at = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5));
    left[x] = Math.min(w - 2, Math.floor(at));
    across[x] = at - left[x]!;
  }
  const rowSlope = new Float32Array(w), rowBase = new Float32Array(w);
  const loadRow = (y: number): void => {
    const at = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5));
    const row = Math.min(h - 2, Math.floor(at)), f = at - row, top = row * w;
    for (let c = 0; c < w; c += 1) {
      rowSlope[c] = (slopes[top + c]! * (1 - f) + slopes[top + w + c]! * f) / 255;
      rowBase[c] = bases[top + c]! * (1 - f) + bases[top + w + c]! * f;
    }
  };
  /** Which of the tables below the pixel at `x` with brightness `v` reads. */
  const tableAt = (x: number, v: number): number => {
    const c = left[x]!, f = across[x]!;
    const s = (rowSlope[c]! * (1 - f) + rowSlope[c + 1]! * f) * v + rowBase[c]! * (1 - f) + rowBase[c + 1]! * f;
    return Math.min(TABLES - 1, Math.max(0, Math.round((s / MOST + 1) * ((TABLES - 1) / 2))));
  };
  const moved = MOVED ??= new Float32Array(TABLES * 256).map((_, i) => {
    const odds = Math.exp(((i >> 8) / ((TABLES - 1) / 2) - 1) * MOST), v = i & 255;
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
  const gain = 1 + Math.min(1, Math.max(0, (high - low) / Math.max(8, newHigh - newLow) - 1)) * contrast;
  const lift = ((high + low - newHigh - newLow) * contrast) / 2 + ((newHigh + newLow) * (1 - gain)) / 2;

  const own = gain * saturation, gray = gain - own;
  for (let y = 0, i = 0; y < height; y += 1) {
    loadRow(y);
    for (let x = 0; x < width; x += 1, i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const table = tableAt(x, r * RED + g * GREEN + b * BLUE) * 256;
      const r1 = moved[table + r]!, g1 = moved[table + g]!, b1 = moved[table + b]!;
      const add = (r1 * RED + g1 * GREEN + b1 * BLUE) * gray + lift;
      out.data[i] = r1 * own + add;
      out.data[i + 1] = g1 * own + add;
      out.data[i + 2] = b1 * own + add;
    }
  }
  return out;
}
