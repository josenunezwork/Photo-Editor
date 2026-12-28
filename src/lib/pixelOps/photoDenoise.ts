/**
 * Full-size photo noise reduction on the photo's own pixels, with its strength set from the noise measured in that photo:
 * - Light-grain and clean photos (`!isGrainyPhoto`) run non-local means (Buades, Coll & Morel, CVPR 2005) over integer
 *   opponent channels (`Y = R + 2G + B`, `Co = R - B`, `Cg = 2G - R - B`), with a second pass on color only.
 * - Heavy-grain photos (`isGrainyPhoto`) run 2-step collaborative 8x8 DCT + WHT BM3D on tone (preserving repeating weave,
 *   hair and fine texture while calming flat areas) fused with 2-pass chroma-only NLM.
 *
 * What it does differently from `nonLocalMeans` (nlm.ts, kept for saved recipes):
 * - `measurePhotoNoise` reads how much the flat parts of the photo vary, separately for lightness and color
 *   and per brightness. A patch match is judged in units of that noise, so a clean photo hardly changes and a
 *   dark, noisy area is cleaned more than a bright, quiet one.
 * - Lightness and color get their own weights. Color noise is averaged over looser matches than lightness,
 *   because the eye forgives lost color detail far more readily than lost texture or print.
 *
 * Every patch sum is an exact integer, so a row's result never depends on which strip or worker band it was computed in:
 * a band needs `2 * (patchRadius + searchRadius)` rows of overlap (even-aligned for BM3D's 2-px reference grid), and a
 * horizontal crop (loupe or localized ROI) needs at least 32 px margin when BM3D is active.
 */
import { photoBm3dWasm, photoDenoiseWasm } from './filters2Wasm';
import { decodeNoiseProfile, isGrainyPhoto, KNOT_STEP, measurePhotoNoise, NOISE_KNOTS, type NoiseProfile } from '@/lib/photoNoise';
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
  const useBm3d = isGrainyPhoto(profile) && halo >= 7 && width >= 8 && height >= 8;
  const clean = (rows: Uint8ClampedArray, count: number, keepFrom: number, keepRows: number, settings: Float32Array) =>
    photoDenoiseWasm(rows, width, count, keepFrom, keepRows, patch, search, settings)
      ?? denoiseStrip(rows, width, count, keepFrom, keepRows, patch, search, settings);
  const cleanBm3d = (
    rows: Uint8ClampedArray, basic: Uint8ClampedArray | null, count: number, keepFrom: number, keepRows: number, settings: Float32Array,
  ) => photoBm3dWasm(rows, basic, width, count, keepFrom, keepRows, patch, search, settings, strength)
    ?? bm3dStrip(rows, basic, width, count, keepFrom, keepRows, patch, search, settings, strength);
  const rows = Math.max(2, Math.floor(STRIP_PIXELS / width) & ~1);
  for (let top = 0; top < height; top += rows) {
    const bottom = Math.min(height, top + rows);
    // The second pass needs cleaned rows around its own, and those need the photo's rows around them.
    // Rounding `first` and `from` down to even aligns BM3D's 2-px reference grid across strips and whole-photo runs.
    const first = useBm3d ? Math.max(0, (top - halo) & ~1) : Math.max(0, top - halo);
    const last = Math.min(height, bottom + halo);
    const from = useBm3d ? Math.max(0, (first - halo) & ~1) : Math.max(0, first - halo);
    const to = Math.min(height, last + halo);
    if (useBm3d) {
      const once = cleanBm3d(data.subarray(from * width * 4, to * width * 4), null, to - from, first - from, last - first, table);
      const twice = cleanBm3d(data.subarray(first * width * 4, last * width * 4), once, last - first, top - first, bottom - top, colorTable);
      out.set(twice, top * width * 4);
    } else {
      const once = clean(data.subarray(from * width * 4, to * width * 4), to - from, first - from, last - first, table);
      const twice = clean(once, last - first, top - first, bottom - top, colorTable);
      out.set(withToneOf(once.subarray((top - first) * width * 4, (bottom - first) * width * 4), twice), top * width * 4);
    }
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
  patch: number, search: number, table: Float32Array, chromaOnly = false,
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
          if (!chromaOnly) {
            const farY = Math.max(0, (distanceY + crossY * distanceC) / (1 + crossY) - 1) * fallY;
            if (farY < 1) {
              const w = (1 - farY) ** 4;
              weightY[i] = weightY[i]! + w; sumY[i] = sumY[i]! + w * planeY[q]!;
            }
          }
          const farC = Math.max(0, (distanceC + crossC * distanceY) / (1 + crossC) - 1) * fallC;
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
    const y = !chromaOnly && weightY[i]! > 0 ? y0 + amount * (sumY[i]! / weightY[i]! - y0) : y0;
    const o = weightC[i]! > 0 ? o0 + amount * (sumO[i]! / weightC[i]! - o0) : o0;
    const c = weightC[i]! > 0 ? g0 + amount * (sumG[i]! / weightC[i]! - g0) : g0;
    out[d] = Math.floor((y - c) / 4 + o / 2 + 0.5);
    out[d + 1] = Math.floor((y + c) / 4 + 0.5);
    out[d + 2] = Math.floor((y - c) / 4 - o / 2 + 0.5);
  }
  return out;
}

/** Bayer-demosaiced + JPEG normalized 2D 8x8 DCT noise std-dev multipliers (sqrt-blended, AC unit variance). */
const BM3D_PSD_Y = Float32Array.from([
  1.564652, 1.411748, 1.332143, 1.240154, 1.136776, 1.005044, 0.919942, 0.884644,
  1.411748, 1.355849, 1.279886, 1.195326, 1.087686, 0.982147, 0.894872, 0.858541,
  1.335555, 1.294028, 1.229094, 1.144753, 1.049354, 0.949161, 0.874296, 0.820609,
  1.254745, 1.206694, 1.144753, 1.070823, 0.986769, 0.919942, 0.837079, 0.774986,
  1.128743, 1.083495, 1.036265, 0.977504, 0.904982, 0.853225, 0.732744, 0.667777,
  1.000507, 0.982147, 0.944356, 0.884644, 0.837079, 0.713870, 0.476971, 0.426612,
  0.924874, 0.894872, 0.884644, 0.837079, 0.707468, 0.426612, 0.286182, 0.238485,
  0.889773, 0.894872, 0.853225, 0.774986, 0.588052, 0.404720, 0.238485, 0.238485,
]);
const BM3D_WIN6 = Float32Array.from([
  0.0625, 0.1825, 0.2425, 0.2425, 0.1825, 0.0625,
  0.1825, 0.5329, 0.7081, 0.7081, 0.5329, 0.1825,
  0.2425, 0.7081, 0.9409, 0.9409, 0.7081, 0.2425,
  0.2425, 0.7081, 0.9409, 0.9409, 0.7081, 0.2425,
  0.1825, 0.5329, 0.7081, 0.7081, 0.5329, 0.1825,
  0.0625, 0.1825, 0.2425, 0.2425, 0.1825, 0.0625,
]);
const BM3D_C1 = 0.49039264, BM3D_S1 = 0.09754516, BM3D_C2 = 0.46193977, BM3D_S2 = 0.19134172;
const BM3D_C3 = 0.41573481, BM3D_S3 = 0.27778512, BM3D_ISQRT8 = 0.35355339;
const BM3D_MAX_G = 16, BM3D_MAX_POOL = 64, BM3D_SX = 10;

function bm3dDct1dFwd(
  x0: number, x1: number, x2: number, x3: number, x4: number, x5: number, x6: number, x7: number,
  out: Float32Array, off: number, stride: number,
): void {
  const s07 = x0 + x7, d07 = x0 - x7, s16 = x1 + x6, d16 = x1 - x6;
  const s25 = x2 + x5, d25 = x2 - x5, s34 = x3 + x4, d34 = x3 - x4;
  const e0 = s07 + s34, e1 = s16 + s25, e2 = s07 - s34, e3 = s16 - s25;
  out[off] = (e0 + e1) * BM3D_ISQRT8;
  out[off + 4 * stride] = (e0 - e1) * BM3D_ISQRT8;
  out[off + 2 * stride] = e2 * BM3D_C2 + e3 * BM3D_S2;
  out[off + 6 * stride] = e2 * BM3D_S2 - e3 * BM3D_C2;
  out[off + stride] = d07 * BM3D_C1 + d16 * BM3D_C3 + d25 * BM3D_S3 + d34 * BM3D_S1;
  out[off + 3 * stride] = d07 * BM3D_C3 - d16 * BM3D_S1 - d25 * BM3D_C1 - d34 * BM3D_S3;
  out[off + 5 * stride] = d07 * BM3D_S3 - d16 * BM3D_C1 + d25 * BM3D_S1 + d34 * BM3D_C3;
  out[off + 7 * stride] = d07 * BM3D_S1 - d16 * BM3D_S3 + d25 * BM3D_C3 - d34 * BM3D_C1;
}

function bm3dDct1dInv(
  y0: number, y1: number, y2: number, y3: number, y4: number, y5: number, y6: number, y7: number,
  out: Float32Array, off: number, stride: number,
): void {
  const e0 = (y0 + y4) * BM3D_ISQRT8, e1 = (y0 - y4) * BM3D_ISQRT8;
  const e2 = y2 * BM3D_C2 + y6 * BM3D_S2, e3 = y2 * BM3D_S2 - y6 * BM3D_C2;
  const s07 = e0 + e2, s34 = e0 - e2, s16 = e1 + e3, s25 = e1 - e3;
  const d07 = y1 * BM3D_C1 + y3 * BM3D_C3 + y5 * BM3D_S3 + y7 * BM3D_S1;
  const d16 = y1 * BM3D_C3 - y3 * BM3D_S1 - y5 * BM3D_C1 - y7 * BM3D_S3;
  const d25 = y1 * BM3D_S3 - y3 * BM3D_C1 + y5 * BM3D_S1 + y7 * BM3D_C3;
  const d34 = y1 * BM3D_S1 - y3 * BM3D_S3 + y5 * BM3D_C3 - y7 * BM3D_C1;
  out[off] = s07 + d07; out[off + 7 * stride] = s07 - d07;
  out[off + stride] = s16 + d16; out[off + 6 * stride] = s16 - d16;
  out[off + 2 * stride] = s25 + d25; out[off + 5 * stride] = s25 - d25;
  out[off + 3 * stride] = s34 + d34; out[off + 4 * stride] = s34 - d34;
}

function bm3dDct2dFwd(plane: Int16Array, pw: number, px: number, py: number, dst: Float32Array, dstOff: number, tmp: Float32Array): void {
  for (let r = 0; r < 8; r += 1) {
    const o = (py + r) * pw + px;
    bm3dDct1dFwd(plane[o]!, plane[o + 1]!, plane[o + 2]!, plane[o + 3]!, plane[o + 4]!, plane[o + 5]!, plane[o + 6]!, plane[o + 7]!, tmp, r * 8, 1);
  }
  for (let c = 0; c < 8; c += 1) {
    bm3dDct1dFwd(tmp[c]!, tmp[c + 8]!, tmp[c + 16]!, tmp[c + 24]!, tmp[c + 32]!, tmp[c + 40]!, tmp[c + 48]!, tmp[c + 56]!, dst, dstOff + c, 8);
  }
}

function bm3dDct2dInv(src: Float32Array, dst: Float32Array, tmp: Float32Array): void {
  for (let c = 0; c < 8; c += 1) {
    bm3dDct1dInv(src[c]!, src[c + 8]!, src[c + 16]!, src[c + 24]!, src[c + 32]!, src[c + 40]!, src[c + 48]!, src[c + 56]!, tmp, c, 8);
  }
  for (let r = 0; r < 8; r += 1) {
    const o = r * 8;
    bm3dDct1dInv(tmp[o]!, tmp[o + 1]!, tmp[o + 2]!, tmp[o + 3]!, tmp[o + 4]!, tmp[o + 5]!, tmp[o + 6]!, tmp[o + 7]!, dst, o, 1);
  }
}

function bm3dWht1d(buf: Float32Array, kLen: number): void {
  if (kLen <= 1) return;
  for (let h = 1; h < kLen; h <<= 1) {
    for (let i = 0; i < kLen; i += h << 1) {
      for (let j = i; j < i + h; j += 1) {
        const aOff = j * 64, bOff = (j + h) * 64;
        for (let c = 0; c < 64; c += 1) {
          const a = buf[aOff + c]!, b = buf[bOff + c]!;
          buf[aOff + c] = a + b; buf[bOff + c] = a - b;
        }
      }
    }
  }
  const scale = 1 / Math.sqrt(kLen);
  for (let i = 0; i < kLen * 64; i += 1) buf[i]! *= scale;
}

function bm3dBuildYPlane(
  data: Uint8ClampedArray, w: number, h: number, keepFrom: number, keepRows: number, padY: number, hasHidden: boolean,
): { readonly plane: Int16Array; readonly pw: number; readonly ph: number } {
  const padX = 1, pw = w + 2 * padX + 8, ph = keepRows + 2 * padY;
  const plane = new Int16Array(pw * ph);
  for (let y = 0; y < ph; y += 1) {
    const sy = Math.min(h - 1, Math.max(0, y - padY + keepFrom)), rowOff = y * pw;
    if (!hasHidden) {
      for (let x = 0; x < w; x += 1) {
        const s = (sy * w + x) * 4;
        plane[rowOff + padX + x] = data[s]! + 2 * data[s + 1]! + data[s + 2]!;
      }
    } else {
      let lastY = -1;
      for (let x = 0; x < w; x += 1) {
        const s = (sy * w + x) * 4;
        if (data[s + 3] !== 0) lastY = data[s]! + 2 * data[s + 1]! + data[s + 2]!;
        plane[rowOff + padX + x] = lastY;
      }
      if (lastY < 0) {
        plane.fill(512, rowOff + padX, rowOff + padX + w);
      } else {
        let nextY = lastY;
        for (let x = w - 1; x >= 0; x -= 1) {
          const v = plane[rowOff + padX + x]!;
          if (v < 0) plane[rowOff + padX + x] = nextY; else nextY = v;
        }
      }
    }
    plane[rowOff] = plane[rowOff + padX]!;
    plane.fill(plane[rowOff + padX + w - 1]!, rowOff + padX + w, rowOff + pw);
  }
  return { plane, pw, ph };
}

/**
 * Reference form of `photo_bm3d_rgba` in native/filters2-wasm: fuses NLM chroma with one step of 8x8 collaborative
 * BM3D luma (`basic === null` for Step 1 hard/garrote shrinkage, non-null for Step 2 collaborative Wiener).
 */
function bm3dStrip(
  data: Uint8ClampedArray, basic: Uint8ClampedArray | null, width: number, height: number, keepFrom: number, keepRows: number,
  patch: number, search: number, table: Float32Array, strength: number,
): Uint8ClampedArray {
  const out = denoiseStrip(basic ?? data, width, height, keepFrom, keepRows, Math.min(patch, 2), Math.min(search, 5), table, true);
  let hasHidden = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] === 0) { hasHidden = true; break; }
  const sy = Math.min(5, patch + search - 6), padY = sy + 6;
  const { plane: padNoisy, pw, ph } = bm3dBuildYPlane(data, width, height, keepFrom, keepRows, padY, hasHidden);
  const padBasic = basic ? bm3dBuildYPlane(basic, width, height, keepFrom, keepRows, padY, hasHidden).plane : padNoisy;

  const xs: number[] = [];
  const maxOx = Math.max(0, width - 6);
  for (let x = 0; x < maxOx; x += 2) xs.push(x);
  if (xs.length === 0 || xs[xs.length - 1] !== maxOx) xs.push(maxOx);

  const ys: number[] = [];
  const oyStart = Math.floor(Math.max(0, keepFrom - 5) / 2) * 2, maxOy = Math.max(0, height - 6);
  for (let gy = oyStart; gy <= keepFrom + keepRows - 1 && gy <= maxOy; gy += 2) ys.push(gy - keepFrom);
  if (maxOy >= Math.max(0, keepFrom - 5) && maxOy <= keepFrom + keepRows - 1) {
    const last = maxOy - keepFrom;
    if (ys.length === 0 || ys[ys.length - 1] !== last) ys.push(last);
  }

  const num = new Float32Array(width * keepRows), den = new Float32Array(width * keepRows);
  const groupSpec = new Float32Array(BM3D_MAX_G * 64), groupBasic = new Float32Array(BM3D_MAX_G * 64);
  const patchOut = new Float32Array(64), tmp8 = new Float32Array(64);
  const matchX = new Int32Array(BM3D_MAX_G), matchY = new Int32Array(BM3D_MAX_G);
  const poolX = new Int32Array(BM3D_MAX_POOL), poolY = new Int32Array(BM3D_MAX_POOL), poolD = new Int32Array(BM3D_MAX_POOL);
  const s2Mul = strength * strength, isStep2 = basic !== null;

  const findMatches = (plane: Int16Array, rx: number, ry: number, tauSsd: number): number => {
    let pCount = 0, worstIdx = 0, worstD = 0;
    // `pw = w + 2 * padX + 8` includes 8 trailing SIMD-overrun columns; exclude them so right-edge search matches left edge.
    const maxX = pw - 16, maxY = ph - 8;
    for (let dy = -sy; dy <= sy; dy += 1) {
      const cy = ry + dy;
      if (cy < 0 || cy > maxY) continue;
      const ady = dy < 0 ? -dy : dy;
      for (let dx = -BM3D_SX; dx <= BM3D_SX; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const adx = dx < 0 ? -dx : dx;
        if (adx < 2 && ady < 2) continue;
        const cx = rx + dx;
        if (cx < 0 || cx > maxX) continue;
        const limit = pCount === BM3D_MAX_POOL ? worstD : tauSsd;
        let ssd = 0;
        for (let r = 0; r < 8; r += 1) {
          const a = (ry + r) * pw + rx, b = (cy + r) * pw + cx;
          for (let c = 0; c < 8; c += 1) { const d = plane[a + c]! - plane[b + c]!; ssd += d * d; }
          if (r === 3 && ssd >= limit) break;
        }
        if (ssd >= limit) continue;
        if (pCount < BM3D_MAX_POOL) {
          poolX[pCount] = cx; poolY[pCount] = cy; poolD[pCount] = ssd;
          if (ssd > worstD) { worstD = ssd; worstIdx = pCount; }
          pCount += 1;
        } else {
          poolX[worstIdx] = cx; poolY[worstIdx] = cy; poolD[worstIdx] = ssd;
          worstD = -1;
          for (let k = 0; k < BM3D_MAX_POOL; k += 1) if (poolD[k]! > worstD) { worstD = poolD[k]!; worstIdx = k; }
        }
      }
    }
    for (let i = 1; i < pCount; i += 1) {
      const dx = poolX[i]!, dy = poolY[i]!, dd = poolD[i]!;
      let j = i;
      while (j > 0 && poolD[j - 1]! > dd) { poolX[j] = poolX[j - 1]!; poolY[j] = poolY[j - 1]!; poolD[j] = poolD[j - 1]!; j -= 1; }
      poolX[j] = dx; poolY[j] = dy; poolD[j] = dd;
    }
    matchX[0] = rx; matchY[0] = ry;
    let count = 1;
    for (let i = 0; i < pCount && count < BM3D_MAX_G; i += 1) {
      const cx = poolX[i]!, cy = poolY[i]!;
      let close = false;
      for (let k = 1; k < count; k += 1) if (Math.abs(cx - matchX[k]!) < 2 && Math.abs(cy - matchY[k]!) < 2) { close = true; break; }
      if (!close) { matchX[count] = cx; matchY[count] = cy; count += 1; }
    }
    let pow2 = 1;
    while (pow2 * 2 <= count) pow2 *= 2;
    return pow2;
  };

  for (const oy0 of ys) {
    const ry = padY + oy0 - 1;
    for (const ox0 of xs) {
      const rx = ox0;
      let ySum = 0;
      for (let r = 0; r < 8; r += 1) {
        const row = (ry + r) * pw + rx;
        for (let c = 0; c < 8; c += 1) ySum += padNoisy[row + c]!;
      }
      const level = Math.min(1020, Math.max(0, Math.trunc((ySum + 32) / 64)));
      const varY = Math.fround(Math.fround(0.5 / table[level]!) * Math.fround(s2Mul)), sigY = Math.fround(Math.sqrt(varY));
      let weight: number;
      if (!isStep2) {
        const kLen = findMatches(padNoisy, rx, ry, Math.trunc(Math.fround((2.75 * varY + 64) * 64)));
        for (let k = 0; k < kLen; k += 1) bm3dDct2dFwd(padNoisy, pw, matchX[k]!, matchY[k]!, groupSpec, k * 64, tmp8);
        bm3dWht1d(groupSpec, kLen);
        let acE = 0;
        for (let c = 1; c < 64; c += 1) acE += groupSpec[c]! * groupSpec[c]!;
        const lam0 = kLen <= 2 ? 0.90
          : kLen === BM3D_MAX_G ? 1.30 + Math.max(0, Math.min(1, (125 - acE / varY) / 30)) * 1.10
            : 1.50;
        let effNz = 0;
        for (let c = 0; c < 64; c += 1) {
          const psd = BM3D_PSD_Y[c]!, thr0 = lam0 * sigY * psd, thrP = 3.0 * sigY * psd;
          if (c === 0) effNz += 1;
          else {
            const v = groupSpec[c]!, ratio = thr0 / Math.max(1e-6, Math.abs(v)), g = Math.max(0, 1 - ratio * ratio);
            groupSpec[c] = v * g; effNz += g * g;
          }
          for (let k = 1; k < kLen; k += 1) {
            const idx = k * 64 + c;
            if (Math.abs(groupSpec[idx]!) < thrP) groupSpec[idx] = 0; else effNz += 1;
          }
        }
        if (kLen > 1) {
          const invSqrtK = 1 / Math.sqrt(kLen);
          for (let c = 0; c < 64; c += 1) { let s = 0; for (let k = 0; k < kLen; k += 1) s += groupSpec[k * 64 + c]!; groupSpec[c] = s * invSqrtK; }
        }
        bm3dDct2dInv(groupSpec, patchOut, tmp8);
        weight = kLen / Math.max(1, effNz);
      } else {
        const kLen = findMatches(padBasic, rx, ry, Math.trunc(Math.fround(Math.max(32, 0.21 * varY) * 64)));
        for (let k = 0; k < kLen; k += 1) {
          bm3dDct2dFwd(padNoisy, pw, matchX[k]!, matchY[k]!, groupSpec, k * 64, tmp8);
          bm3dDct2dFwd(padBasic, pw, matchX[k]!, matchY[k]!, groupBasic, k * 64, tmp8);
        }
        bm3dWht1d(groupSpec, kLen);
        bm3dWht1d(groupBasic, kLen);
        let acE = 0;
        for (let c = 1; c < 64; c += 1) acE += groupBasic[c]! * groupBasic[c]!;
        const w0 = kLen <= 2 ? 0.36
          : kLen === BM3D_MAX_G ? 0.58 + Math.max(0, Math.min(1, (65 - acE / varY) / 20)) * 0.92
            : 0.74;
        let sumW2 = 0;
        for (let c = 0; c < 64; c += 1) {
          const psd = BM3D_PSD_Y[c]!, s0 = (sigY * w0 * psd) ** 2, sp = (sigY * 2.2 * psd) ** 2;
          if (c === 0) sumW2 += 1;
          else { const b2 = groupBasic[c]! * groupBasic[c]!, wt = b2 / (b2 + s0); groupSpec[c]! *= wt; sumW2 += wt * wt; }
          for (let k = 1; k < kLen; k += 1) {
            const idx = k * 64 + c, b2 = groupBasic[idx]! * groupBasic[idx]!, wt = b2 / (b2 + sp);
            groupSpec[idx]! *= wt; sumW2 += wt * wt;
          }
        }
        if (kLen > 1) {
          const invSqrtK = 1 / Math.sqrt(kLen);
          for (let c = 0; c < 64; c += 1) { let s = 0; for (let k = 0; k < kLen; k += 1) s += groupSpec[k * 64 + c]!; groupSpec[c] = s * invSqrtK; }
        }
        bm3dDct2dInv(groupSpec, patchOut, tmp8);
        weight = kLen / Math.max(1, sumW2);
      }
      for (let r = 0; r < 6; r += 1) {
        const oy = oy0 + r;
        if (oy < 0 || oy >= keepRows) continue;
        const rowOut = oy * width, pr = (r + 1) * 8 + 1, wr = r * 6;
        for (let c = 0; c < 6; c += 1) {
          const ox = ox0 + c;
          if (ox >= width) continue;
          const kw = weight * BM3D_WIN6[wr + c]!;
          num[rowOut + ox]! += kw * patchOut[pr + c]!;
          den[rowOut + ox]! += kw;
        }
      }
    }
  }

  const amount = table[TABLE_SETTINGS + 4]!;
  for (let y = 0; y < keepRows; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x, d = idx * 4;
      if (hasHidden && out[d + 3] === 0) continue;
      const s = ((y + keepFrom) * width + x) * 4;
      const y0 = data[s]! + 2 * data[s + 1]! + data[s + 2]!;
      const yEst = den[idx]! > 0 ? num[idx]! / den[idx]! : y0;
      const ny = isStep2 ? y0 + amount * (yEst - y0) : Math.min(1020, Math.max(0, yEst));
      const r = out[d]!, g = out[d + 1]!, b = out[d + 2]!;
      const lift = (ny - (r + 2 * g + b)) * 0.25;
      out[d] = Math.floor(r + lift + 0.5);
      out[d + 1] = Math.floor(g + lift + 0.5);
      out[d + 2] = Math.floor(b + lift + 0.5);
    }
  }
  return out;
}
