/**
 * Full-size photo noise reduction: non-local means (Buades, Coll & Morel, CVPR 2005) on the photo's own
 * pixels, with its strength set from the noise measured in that photo.
 *
 * What it does differently from `nonLocalMeans` (nlm.ts, kept for saved recipes):
 * - `measurePhotoNoise` reads how much the flat parts of the photo vary, separately for lightness and colour
 *   and per brightness. A patch match is judged in units of that noise, so a clean photo hardly changes and a
 *   dark, noisy area is cleaned more than a bright, quiet one.
 * - Lightness and colour get their own weights. Colour noise is averaged over looser matches than lightness,
 *   because the eye forgives lost colour detail far more readily than lost texture or print.
 *
 * Opponent channels are integers, Y = R + 2G + B, Co = R - B, Cg = 2G - R - B, so every patch sum is exact and
 * a row's result never depends on which strip or worker band it was computed in. That is what makes the tiles
 * seamless: a tile needs only `2 * (patchRadius + searchRadius)` rows of overlap.
 *
 * Color is cleaned a second time, from the first result: noise that a camera has spread over neighboring pixels (its
 * sensor fills color in, its JPEG halves it) survives one pass as colored dots and blotches. Tone keeps the first pass,
 * because a second one costs weave and pores.
 */
import { photoDenoiseWasm } from './filters2Wasm';
import { decodeNoiseProfile, KNOT_STEP, measurePhotoNoise, NOISE_KNOTS, type NoiseProfile } from '@/lib/photoNoise';
import type { RgbaImage } from './rgbaImage';

/** Pixels per strip handed to one kernel call, so the scratch stays bounded on any photo. */
const STRIP_PIXELS = 2_000_000;
/**
 * Distance beyond noise, in units of it, at which a match stops counting at strength 1: lightness, then colour.
 * The weight in between is (1 - distance / reach)^4.
 */
const LUMA_REACH = 0.6;
const CHROMA_REACH = 9;
/** The same for the second pass over color, which compares cleaned patches. */
const CHROMA_AGAIN_REACH = 2;
/** Share of the other channel group's distance in each weight: an edge in colour alone still stops lightness, and the reverse. */
const LUMA_CROSS = 0.25;
const CHROMA_CROSS = 0.35;
const CHROMA_AGAIN_CROSS = 0.1;
/** Floats in a kernel table: noise units per brightness for both groups, the stand-in for a hidden pixel, then five settings. */
const TABLE_HIDDEN = 1021 * 2;
const TABLE_SETTINGS = TABLE_HIDDEN + 2;

export interface PhotoDenoiseOptions {
  /** Patch is (2r+1) pixels wide. */
  readonly patchRadius: number;
  /** Matches are looked for this many pixels away in each direction. */
  readonly searchRadius: number;
  /** 1 matches the measured noise; lower keeps more of it, higher smooths beyond it. */
  readonly strength: number;
  /** The whole photo's noise, from `encodeNoiseProfile`. A band of a photo must be given it. */
  readonly noise?: string;
}

/**
 * Everything the kernel needs besides pixels. First `1 / (2 · variance)` for every brightness 0..1020, lightness then
 * colour: what turns a squared difference into noise units. Then the squared difference a hidden pixel stands in for
 * (the average noise, so it argues neither for nor against a match), and the settings.
 */
function kernelTable(profile: NoiseProfile, strength: number, again: boolean): Float32Array {
  const table = new Float32Array(TABLE_SETTINGS + 5);
  for (let group = 0; group < 2; group += 1) {
    let total = 0;
    for (let level = 0; level <= 1020; level += 1) {
      const at = level / KNOT_STEP, low = Math.min(NOISE_KNOTS - 2, Math.floor(at)), t = at - low;
      const variance = profile[group * NOISE_KNOTS + low]! * (1 - t) + profile[group * NOISE_KNOTS + low + 1]! * t;
      total += variance;
      // The floor is far below one byte step: an exact repeat still matches, any real difference does not.
      table[group * 1021 + level] = 1 / (2 * Math.max(0.005, variance));
    }
    table[TABLE_HIDDEN + group] = Math.round((2 * total) / 1021);
  }
  const looseness = strength * strength;
  table.set([
    1 / (LUMA_REACH * looseness), 1 / ((again ? CHROMA_AGAIN_REACH : CHROMA_REACH) * looseness), LUMA_CROSS, again ? CHROMA_AGAIN_CROSS : CHROMA_CROSS,
    // How far the cleaned value replaces the original one: all the way from strength 1 up.
    Math.min(1, strength ** 0.75),
  ], TABLE_SETTINGS);
  return table;
}

/** Cleans a photo. Alpha, and every byte of a fully transparent pixel, come back unchanged; the input is not written. */
export function photoDenoise(image: RgbaImage, options: PhotoDenoiseOptions): RgbaImage {
  const { width, height, data } = image;
  const out = new Uint8ClampedArray(data);
  const result: RgbaImage = { width, height, data: out };
  const patch = Math.max(1, Math.floor(options.patchRadius)), search = Math.max(1, Math.floor(options.searchRadius));
  const strength = options.strength;
  const profile = (options.noise === undefined ? null : decodeNoiseProfile(options.noise)) ?? measurePhotoNoise(image);
  if (!(strength > 0) || !Number.isFinite(strength) || profile.every(value => value === 0)) return result;
  const table = kernelTable(profile, strength, false), colorTable = kernelTable(profile, strength, true);
  const halo = patch + search;
  const clean = (rows: Uint8ClampedArray, count: number, keepFrom: number, keepRows: number, settings: Float32Array) =>
    photoDenoiseWasm(rows, width, count, keepFrom, keepRows, patch, search, settings)
      ?? denoiseStrip(rows, width, count, keepFrom, keepRows, patch, search, settings);
  const rows = Math.max(1, Math.floor(STRIP_PIXELS / width));
  for (let top = 0; top < height; top += rows) {
    const bottom = Math.min(height, top + rows);
    // The second pass needs cleaned rows around its own, and those need the photo's rows around them.
    const first = Math.max(0, top - halo), last = Math.min(height, bottom + halo);
    const from = Math.max(0, first - halo), to = Math.min(height, last + halo);
    const once = clean(data.subarray(from * width * 4, to * width * 4), to - from, first - from, last - first, table);
    const twice = clean(once, last - first, top - first, bottom - top, colorTable);
    out.set(withToneOf(once.subarray((top - first) * width * 4, (bottom - first) * width * 4), twice), top * width * 4);
  }
  return result;
}

/** The color of `picture` in the tones of `tone`, written into `picture`. */
function withToneOf(tone: Uint8ClampedArray, picture: Uint8ClampedArray): Uint8ClampedArray {
  for (let i = 0; i < picture.length; i += 4) {
    if (picture[i + 3] === 0) continue;
    const r = picture[i]!, g = picture[i + 1]!, b = picture[i + 2]!;
    const lift = (tone[i]! + 2 * tone[i + 1]! + tone[i + 2]! - r - 2 * g - b) / 4;
    picture[i] = r + lift; picture[i + 1] = g + lift; picture[i + 2] = b + lift;
  }
  return picture;
}

/**
 * The kernel's reference form; `photo_denoise_rgba` in native/filters2-wasm is the same arithmetic in SIMD, within
 * one byte step. Cleans rows `keepFrom .. keepFrom + keepRows` of a strip and returns only those.
 */
function denoiseStrip(
  data: Uint8ClampedArray, width: number, height: number, keepFrom: number, keepRows: number,
  patch: number, search: number, table: Float32Array,
): Uint8ClampedArray {
  const pad = patch + search;
  const pw = width + 2 * pad, ph = keepRows + 2 * pad;
  const planeY = new Int16Array(pw * ph), planeO = new Int16Array(pw * ph), planeG = new Int16Array(pw * ph);
  const solid = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, y - pad + keepFrom));
    for (let x = 0; x < pw; x += 1) {
      const s = (sy * width + Math.min(width - 1, Math.max(0, x - pad))) * 4, p = y * pw + x;
      if (data[s + 3] === 0) continue;
      const r = data[s]!, g = data[s + 1]!, b = data[s + 2]!;
      solid[p] = 1; planeY[p] = r + 2 * g + b; planeO[p] = r - b; planeG[p] = 2 * g - r - b;
    }
  }
  const side = 2 * patch + 1, area = side * side;
  // Per-pixel noise units, read at the patch's mean brightness so that noise in one pixel cannot pick its own threshold.
  const unitY = new Float32Array(width * keepRows), unitC = new Float32Array(width * keepRows);
  for (let y = 0; y < keepRows; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0, count = 0;
      for (let dy = -patch; dy <= patch; dy += 1) {
        for (let dx = -patch; dx <= patch; dx += 1) {
          const p = (y + pad + dy) * pw + x + pad + dx;
          sum += planeY[p]!; count += solid[p]!;
        }
      }
      const level = count > 0 ? Math.floor(sum / count) : 0;
      unitY[y * width + x] = table[level]! / area;
      unitC[y * width + x] = table[1021 + level]! / area;
    }
  }
  const n = width * keepRows;
  const sumY = new Float32Array(n), sumO = new Float32Array(n), sumG = new Float32Array(n);
  const weightY = new Float32Array(n), weightC = new Float32Array(n);
  const hiddenY = table[TABLE_HIDDEN]!, hiddenC = table[TABLE_HIDDEN + 1]!;
  const [fallY, fallC, crossY, crossC, amount] = table.subarray(TABLE_SETTINGS) as unknown as [number, number, number, number, number];
  const columnsY = new Int32Array(pw), columnsC = new Int32Array(pw);
  const addRow = (row: number, shift: number, sign: number) => {
    for (let x = search; x < pw - search; x += 1) {
      const p = row * pw + x, q = p + shift;
      if (solid[p] === 0 || solid[q] === 0) {
        columnsY[x] = columnsY[x]! + sign * hiddenY;
        columnsC[x] = columnsC[x]! + sign * hiddenC;
        continue;
      }
      const dY = planeY[p]! - planeY[q]!, dO = planeO[p]! - planeO[q]!, dG = planeG[p]! - planeG[q]!;
      columnsY[x] = columnsY[x]! + sign * dY * dY;
      columnsC[x] = columnsC[x]! + sign * (3 * dO * dO + dG * dG);
    }
  };
  for (let dy = -search; dy <= search; dy += 1) {
    for (let dx = -search; dx <= search; dx += 1) {
      const shift = dy * pw + dx;
      columnsY.fill(0); columnsC.fill(0);
      // At self-shift (p === q), a patch matches itself with zero difference even next to transparency.
      if (shift !== 0) {
        for (let row = pad - patch; row < pad + patch; row += 1) addRow(row, shift, 1);
      }
      for (let y = 0; y < keepRows; y += 1) {
        if (shift !== 0) {
          addRow(y + pad + patch, shift, 1);
          if (y > 0) addRow(y + pad - patch - 1, shift, -1);
        }
        for (let x = 0; x < width; x += 1) {
          const q = (y + pad) * pw + x + pad + shift;
          if (solid[q] === 0) continue;
          let boxY = 0, boxC = 0;
          for (let k = x + pad - patch; k <= x + pad + patch; k += 1) { boxY += columnsY[k]!; boxC += columnsC[k]!; }
          const i = y * width + x;
          const distanceY = boxY * unitY[i]!, distanceC = boxC * unitC[i]!;
          // Noise alone makes two equal patches differ by 1 unit; only what exceeds it counts against a match.
          const farY = Math.max(0, (distanceY + crossY * distanceC) / (1 + crossY) - 1) * fallY;
          const farC = Math.max(0, (distanceC + crossC * distanceY) / (1 + crossC) - 1) * fallC;
          if (farY < 1) {
            const w = (1 - farY) ** 4;
            weightY[i] = weightY[i]! + w; sumY[i] = sumY[i]! + w * planeY[q]!;
          }
          if (farC < 1) {
            const w = (1 - farC) ** 4;
            weightC[i] = weightC[i]! + w; sumO[i] = sumO[i]! + w * planeO[q]!; sumG[i] = sumG[i]! + w * planeG[q]!;
          }
        }
      }
    }
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i += 1) {
    const s = i * 4 + keepFrom * width * 4, d = i * 4;
    out[d + 3] = data[s + 3]!;
    if (data[s + 3] === 0) { out[d] = data[s]!; out[d + 1] = data[s + 1]!; out[d + 2] = data[s + 2]!; continue; }
    const r = data[s]!, g = data[s + 1]!, b = data[s + 2]!;
    const y0 = r + 2 * g + b, o0 = r - b, g0 = 2 * g - r - b;
    const y = weightY[i]! > 0 ? y0 + amount * (sumY[i]! / weightY[i]! - y0) : y0;
    const o = weightC[i]! > 0 ? o0 + amount * (sumO[i]! / weightC[i]! - o0) : o0;
    const c = weightC[i]! > 0 ? g0 + amount * (sumG[i]! / weightC[i]! - g0) : g0;
    out[d] = Math.floor((y - c) / 4 + o / 2 + 0.5);
    out[d + 1] = Math.floor((y + c) / 4 + 0.5);
    out[d + 2] = Math.floor((y - c) / 4 - o / 2 + 0.5);
  }
  return out;
}
