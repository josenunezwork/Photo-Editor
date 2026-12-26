/**
 * Pixel sorting — the glitch-art technique popularised by Kim Asendorf.
 *
 * Each row (or column) is scanned for contiguous spans of pixels whose luminance
 * falls inside a threshold band; the pixels in each span are then sorted by
 * luminance. Pixels outside the band act as anchors, so bright/dark structure is
 * preserved while mid-tones "melt" into smooth luminance streaks — the signature
 * pixel-sort look. Whole pixels (RGBA together) move, so colour and alpha travel
 * with their luminance. Pure, deterministic, no GPU.
 */

import type { RgbaImage } from './rgbaImage';

export interface PixelSortOptions {
  /** Sort within rows ('horizontal') or columns ('vertical'). Default 'horizontal'. */
  direction?: 'horizontal' | 'vertical';
  /** Lower luma bound (0..255) of the sortable band. Default 60. */
  low?: number;
  /** Upper luma bound (0..255) of the sortable band. Default 200. */
  high?: number;
  /** Sort ascending (dark→bright) or descending. Default true. */
  ascending?: boolean;
  /** Lock Transparent Pixels: keep alpha-0 pixels in place and preserve each pixel's alpha byte. */
  preserveAlpha?: boolean;
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const INSERTION_MAX = 32;
const KEY_SCALE = 4096; // luma (0..255) * 4096 < 2^20, so two 11-bit passes cover it
const KEY_MAX = 255 * KEY_SCALE + KEY_SCALE; // > any key; used to flip descending order
const RADIX_BITS = 11;
const RADIX_SIZE = 1 << RADIX_BITS;
const RADIX_MASK = RADIX_SIZE - 1;

interface Scratch {
  tmpPx: Uint32Array;
  tmpLum: Float64Array;
  keys: Int32Array;
  idxA: Int32Array;
  idxB: Int32Array;
  hist: Int32Array;
}

function makeScratch(n: number): Scratch {
  return {
    tmpPx: new Uint32Array(n),
    tmpLum: new Float64Array(n),
    keys: new Int32Array(n),
    idxA: new Int32Array(n),
    idxB: new Int32Array(n),
    hist: new Int32Array(RADIX_SIZE),
  };
}

/** Stable insertion sort of px/lum over [s, e) by exact luma. */
function insertionSort(
  px: Uint32Array,
  lum: Float64Array,
  s: number,
  e: number,
  ascending: boolean,
): void {
  for (let i = s + 1; i < e; i += 1) {
    const p = px[i];
    const l = lum[i];
    let j = i - 1;
    if (ascending) {
      while (j >= s && lum[j] > l) {
        px[j + 1] = px[j];
        lum[j + 1] = lum[j];
        j -= 1;
      }
    } else {
      while (j >= s && lum[j] < l) {
        px[j + 1] = px[j];
        lum[j + 1] = lum[j];
        j -= 1;
      }
    }
    px[j + 1] = p;
    lum[j + 1] = l;
  }
}

/**
 * Stable sort of px/lum over [s, s + n) by exact f64 luma. Long spans use a
 * 2-pass LSD radix on a monotone integer key, then an insertion pass that
 * repairs order inside equal-key runs using the exact luma.
 */
function sortSpan(
  px: Uint32Array,
  lum: Float64Array,
  s: number,
  n: number,
  ascending: boolean,
  sc: Scratch,
): void {
  if (n <= INSERTION_MAX) {
    insertionSort(px, lum, s, s + n, ascending);
    return;
  }
  const { keys, idxA, idxB, hist, tmpPx, tmpLum } = sc;
  for (let i = 0; i < n; i += 1) {
    const k = Math.floor(lum[s + i] * KEY_SCALE);
    keys[i] = ascending ? k : KEY_MAX - k;
  }
  hist.fill(0);
  for (let i = 0; i < n; i += 1) hist[keys[i] & RADIX_MASK] += 1;
  let sum = 0;
  for (let b = 0; b < RADIX_SIZE; b += 1) {
    const c = hist[b];
    hist[b] = sum;
    sum += c;
  }
  for (let i = 0; i < n; i += 1) idxA[hist[keys[i] & RADIX_MASK]++] = i;
  hist.fill(0);
  for (let i = 0; i < n; i += 1) hist[(keys[i] >>> RADIX_BITS) & RADIX_MASK] += 1;
  sum = 0;
  for (let b = 0; b < RADIX_SIZE; b += 1) {
    const c = hist[b];
    hist[b] = sum;
    sum += c;
  }
  for (let i = 0; i < n; i += 1) {
    const src = idxA[i];
    idxB[hist[(keys[src] >>> RADIX_BITS) & RADIX_MASK]++] = src;
  }
  for (let i = 0; i < n; i += 1) {
    const src = s + idxB[i];
    tmpPx[i] = px[src];
    tmpLum[i] = lum[src];
  }
  for (let i = 0; i < n; i += 1) {
    px[s + i] = tmpPx[i];
    lum[s + i] = tmpLum[i];
  }
  insertionSort(px, lum, s, s + n, ascending);
}

/** Sort the sortable spans of one line (px packed RGBA, lum exact f64) in place. */
function sortLine(
  px: Uint32Array,
  lum: Float64Array,
  len: number,
  low: number,
  high: number,
  ascending: boolean,
  sc: Scratch,
): void {
  let i = 0;
  while (i < len) {
    while (i < len && !(lum[i] >= low && lum[i] <= high)) i += 1;
    const start = i;
    while (i < len && lum[i] >= low && lum[i] <= high) i += 1;
    const spanLen = i - start;
    if (spanLen > 1) sortSpan(px, lum, start, spanLen, ascending, sc);
  }
}

const STRIP = 32;

/**
 * Apply pixel sorting. Returns a new image; the input is not mutated.
 */
export function pixelSort(img: RgbaImage, options: PixelSortOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const direction = options.direction ?? 'horizontal';
  let low = options.low ?? 60;
  let high = options.high ?? 200;
  if (low > high) [low, high] = [high, low];
  const ascending = options.ascending ?? true;
  const preserveAlpha = options.preserveAlpha === true;

  const bytes = out.data;
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height);

  if (direction === 'horizontal') {
    const lum = new Float64Array(width);
    const sc = makeScratch(width);
    for (let y = 0; y < height; y += 1) {
      const base = y * width;
      for (let x = 0; x < width; x += 1) {
        const o = (base + x) * 4;
        lum[x] = preserveAlpha && bytes[o + 3] === 0 ? -1 : luma(bytes[o], bytes[o + 1], bytes[o + 2]);
      }
      sortLine(words.subarray(base, base + width), lum, width, low, high, ascending, sc);
      if (preserveAlpha) {
        for (let x = 0; x < width; x += 1) {
          const o = (base + x) * 4;
          bytes[o + 3] = data[o + 3]!;
        }
      }
    }
  } else {
    const stripPx = new Uint32Array(STRIP * height);
    const stripLum = new Float64Array(STRIP * height);
    const sc = makeScratch(height);
    for (let c0 = 0; c0 < width; c0 += STRIP) {
      const w = Math.min(STRIP, width - c0);
      for (let y = 0; y < height; y += 1) {
        const row = y * width + c0;
        for (let k = 0; k < w; k += 1) {
          const o = (row + k) * 4;
          stripPx[k * height + y] = words[row + k];
          stripLum[k * height + y] = preserveAlpha && bytes[o + 3] === 0 ? -1 : luma(bytes[o], bytes[o + 1], bytes[o + 2]);
        }
      }
      for (let k = 0; k < w; k += 1) {
        const off = k * height;
        sortLine(
          stripPx.subarray(off, off + height),
          stripLum.subarray(off, off + height),
          height,
          low,
          high,
          ascending,
          sc,
        );
      }
      for (let y = 0; y < height; y += 1) {
        const row = y * width + c0;
        for (let k = 0; k < w; k += 1) {
          words[row + k] = stripPx[k * height + y];
          if (preserveAlpha) {
            const o = (row + k) * 4;
            bytes[o + 3] = data[o + 3]!;
          }
        }
      }
    }
  }

  return out;
}
