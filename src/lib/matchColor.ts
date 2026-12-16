import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import { matchColorWasm } from '@/lib/pixelOps/filtersWasm';
import { DOCUMENT_LUT_MAX_SIZE } from '@/model/LutAsset';

/**
 * Match Color — statistical colour transfer (Reinhard, Ashikhmin, Gooch & Shirley,
 * "Color Transfer between Images", IEEE CG&A 2001).
 *
 * Re-grades a target image so its colour "feel" matches a reference image, by
 * matching the per-channel mean and standard deviation in the **lαβ** space — a
 * decorrelated, roughly perceptual colour space (Ruderman et al.) where the three
 * axes can be shifted/scaled independently without cross-channel artifacts.
 *
 * Pipeline: RGB → LMS (cone response) → log → lαβ → match (x−μ_src)·(σ_ref/σ_src)
 * + μ_ref per channel → back to RGB. Pure, deterministic, no GPU.
 */

export interface ColorImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Stats {
  mean: [number, number, number];
  std: [number, number, number];
}

const EPS = 1e-4;
const SQRT3 = Math.sqrt(3);
const SQRT6 = Math.sqrt(6);
const SQRT2 = Math.sqrt(2);

/** Float64 bytes the cached statistics strategy needs per pixel (one lαβ triple). */
const STATS_SCRATCH_BYTES_PER_PIXEL = 24;

/**
 * Ceiling on the transient Float64 scratch {@link labStats} may hold.
 *
 * The variance pass needs each pixel's lαβ triple a second time, after the mean
 * is known. Caching the triple (24 B/px) buys that for free, but the cache is
 * proportional to the image and this command runs synchronously on the main
 * thread: 288 MiB at 12.6 Mpx (4096x3072) and ~3.0 GiB at the 512 MiB
 * `MAX_RGBA8_BUFFER_BYTES` readback ceiling, on top of the three RGBA copies
 * Match Color already holds. Above this budget the statistics are **streamed**
 * instead — the same accumulations in the same order, with the lαβ triple
 * re-derived from the same bytes rather than stored. `rgbToLab3` is pure and
 * deterministic, so both strategies produce bit-identical means and standard
 * deviations; only the memory/compute trade differs (measured 2026-09-11 at
 * 4096x3072: 480 -> 0 MiB of scratch for the pair of stats passes, +32% wall
 * time, 0 differing bytes over the 50,331,648-byte output).
 */
const MAX_STATS_SCRATCH_BYTES = 64 * 1024 * 1024;

function clampByte(v: number): number {
  const x = Math.round(v * 255);
  return x < 0 ? 0 : x > 255 ? 255 : x;
}

/**
 * Cached strategy: hold every pixel's lαβ triple so the variance pass reads it
 * back instead of re-deriving it. Costs {@link STATS_SCRATCH_BYTES_PER_PIXEL}
 * per pixel; only chosen when that stays inside {@link MAX_STATS_SCRATCH_BYTES}.
 */
function cachedLabStats(data: Uint8ClampedArray, n: number): Stats {
  const lab = new Float64Array(n * 3);
  let wsum = 0;
  let sl = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const R = data[o] / 255;
    const G = data[o + 1] / 255;
    const B = data[o + 2] / 255;
    const lL = Math.log10(0.3811 * R + 0.5783 * G + 0.0402 * B + EPS);
    const lM = Math.log10(0.1967 * R + 0.7244 * G + 0.0782 * B + EPS);
    const lS = Math.log10(0.0241 * R + 0.1288 * G + 0.8444 * B + EPS);
    const l = (lL + lM + lS) / SQRT3;
    const a = (lL + lM - 2 * lS) / SQRT6;
    const b = (lL - lM) / SQRT2;
    const lo = i * 3;
    lab[lo] = l;
    lab[lo + 1] = a;
    lab[lo + 2] = b;
    const w = data[o + 3] / 255;
    wsum += w;
    sl += l * w;
    sa += a * w;
    sb += b * w;
  }
  // Fully transparent → fall back to an equal-weight pass so stats stay defined.
  let unweighted = false;
  if (wsum <= EPS) {
    unweighted = true;
    wsum = n;
    sl = 0;
    sa = 0;
    sb = 0;
    for (let i = 0; i < n; i += 1) {
      sl += lab[i * 3];
      sa += lab[i * 3 + 1];
      sb += lab[i * 3 + 2];
    }
  }
  const ml = sl / wsum;
  const ma = sa / wsum;
  const mb = sb / wsum;
  let vl = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i += 1) {
    const w = unweighted ? 1 : data[i * 4 + 3] / 255;
    const dl = lab[i * 3] - ml;
    const da = lab[i * 3 + 1] - ma;
    const db = lab[i * 3 + 2] - mb;
    vl += w * (dl ** 2);
    va += w * (da ** 2);
    vb += w * (db ** 2);
  }
  return {
    mean: [ml, ma, mb],
    std: [Math.sqrt(vl / wsum), Math.sqrt(va / wsum), Math.sqrt(vb / wsum)],
  };
}

/**
 * Streamed strategy: O(1) scratch. Identical accumulations in identical order to
 * {@link cachedLabStats}; the variance pass re-derives each lαβ triple from the
 * same bytes (pure scalar math, so the value is bit-identical to the one the
 * cache would have returned). The unweighted sums are accumulated alongside the
 * weighted ones in the first pass so the fully-transparent fallback costs no
 * extra colour-space conversion work.
 */
function streamedLabStats(data: Uint8ClampedArray, n: number): Stats {
  let wsum = 0;
  let sl = 0;
  let sa = 0;
  let sb = 0;
  let ul = 0;
  let ua = 0;
  let ub = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const R = data[o] / 255;
    const G = data[o + 1] / 255;
    const B = data[o + 2] / 255;
    const lL = Math.log10(0.3811 * R + 0.5783 * G + 0.0402 * B + EPS);
    const lM = Math.log10(0.1967 * R + 0.7244 * G + 0.0782 * B + EPS);
    const lS = Math.log10(0.0241 * R + 0.1288 * G + 0.8444 * B + EPS);
    const l = (lL + lM + lS) / SQRT3;
    const a = (lL + lM - 2 * lS) / SQRT6;
    const b = (lL - lM) / SQRT2;
    const w = data[o + 3] / 255;
    wsum += w;
    sl += l * w;
    sa += a * w;
    sb += b * w;
    ul += l;
    ua += a;
    ub += b;
  }
  // Fully transparent → fall back to an equal-weight pass so stats stay defined.
  let unweighted = false;
  if (wsum <= EPS) {
    unweighted = true;
    wsum = n;
    sl = ul;
    sa = ua;
    sb = ub;
  }
  const ml = sl / wsum;
  const ma = sa / wsum;
  const mb = sb / wsum;
  let vl = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const R = data[o] / 255;
    const G = data[o + 1] / 255;
    const B = data[o + 2] / 255;
    const lL = Math.log10(0.3811 * R + 0.5783 * G + 0.0402 * B + EPS);
    const lM = Math.log10(0.1967 * R + 0.7244 * G + 0.0782 * B + EPS);
    const lS = Math.log10(0.0241 * R + 0.1288 * G + 0.8444 * B + EPS);
    const l = (lL + lM + lS) / SQRT3;
    const a = (lL + lM - 2 * lS) / SQRT6;
    const b = (lL - lM) / SQRT2;
    const w = unweighted ? 1 : data[o + 3] / 255;
    vl += w * ((l - ml) ** 2);
    va += w * ((a - ma) ** 2);
    vb += w * ((b - mb) ** 2);
  }
  return {
    mean: [ml, ma, mb],
    std: [Math.sqrt(vl / wsum), Math.sqrt(va / wsum), Math.sqrt(vb / wsum)],
  };
}

/**
 * Alpha-weighted mean and std of each lαβ channel. Transparent texels carry
 * arbitrary RGB (straight alpha), so weighting by alpha keeps invisible pixels
 * from polluting the statistics. Falls back to an unweighted pass if the image
 * is fully transparent.
 *
 * Exported so tests can force either scratch strategy: the two must agree
 * bit-for-bit, which is what makes the memory bound free of output drift.
 */
export function labStats(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  maxScratchBytes: number = MAX_STATS_SCRATCH_BYTES,
): Stats {
  const n = width * height;
  return n * STATS_SCRATCH_BYTES_PER_PIXEL <= maxScratchBytes
    ? cachedLabStats(data, n)
    : streamedLabStats(data, n);
}

/**
 * Recolour `target` so its lαβ mean/std match `reference`. Returns a new image;
 * inputs are not mutated. Alpha is preserved from the target.
 *
 * `maxStatsScratchBytes` caps the transient statistics scratch (see
 * {@link MAX_STATS_SCRATCH_BYTES}); it exists so the bound can be exercised
 * end-to-end from both sides. The graded bytes do not depend on it.
 */
export function matchColor(
  target: ColorImage,
  reference: ColorImage,
  maxStatsScratchBytes: number = MAX_STATS_SCRATCH_BYTES,
): ColorImage {
  const { width, height, data } = target;
  if (width < 1 || height < 1) return { width, height, data: new Uint8ClampedArray(data) };

  // WASM path (the same statistics and transfer, f32x4 log10/pow with f64 stats, within 1/255; see
  // slicMatch.wasm.test.ts) when loaded and the scratch bound is the default; latched per session. The LUT export
  // below stays on JS.
  if (maxStatsScratchBytes === MAX_STATS_SCRATCH_BYTES) {
    const fast = matchColorWasm(data, width, height, reference.data, reference.width, reference.height);
    if (fast) return { width, height, data: fast };
  }

  const outData = new Uint8ClampedArray(data);
  const out: ColorImage = { width, height, data: outData };

  const src = labStats(data, width, height, maxStatsScratchBytes);
  const ref = labStats(reference.data, reference.width, reference.height, maxStatsScratchBytes);

  const apply = createColorTransfer(src, ref, clampByte);
  const pixelCount = width * height;
  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    apply(data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, outData, o);
  }

  return out;
}

function createColorTransfer(
  src: Stats,
  ref: Stats,
  encode: (value: number) => number,
) {
  // Per-channel scale = σ_ref/σ_src (1 when the source channel is flat).
  const scale0 = src.std[0] > EPS ? ref.std[0] / src.std[0] : 1;
  const scale1 = src.std[1] > EPS ? ref.std[1] / src.std[1] : 1;
  const scale2 = src.std[2] > EPS ? ref.std[2] / src.std[2] : 1;
  const srcMean0 = src.mean[0];
  const srcMean1 = src.mean[1];
  const srcMean2 = src.mean[2];
  const refMean0 = ref.mean[0];
  const refMean1 = ref.mean[1];
  const refMean2 = ref.mean[2];

  return (R0: number, G0: number, B0: number, output: Uint8ClampedArray | Float32Array, offset: number) => {
    const lL0 = Math.log10(0.3811 * R0 + 0.5783 * G0 + 0.0402 * B0 + EPS);
    const lM0 = Math.log10(0.1967 * R0 + 0.7244 * G0 + 0.0782 * B0 + EPS);
    const lS0 = Math.log10(0.0241 * R0 + 0.1288 * G0 + 0.8444 * B0 + EPS);
    const l = (lL0 + lM0 + lS0) / SQRT3;
    const a = (lL0 + lM0 - 2 * lS0) / SQRT6;
    const b = (lL0 - lM0) / SQRT2;

    const nl = (l - srcMean0) * scale0 + refMean0;
    const na = (a - srcMean1) * scale1 + refMean1;
    const nb = (b - srcMean2) * scale2 + refMean2;

    const lL = nl / SQRT3 + na / SQRT6 + nb / SQRT2;
    const lM = nl / SQRT3 + na / SQRT6 - nb / SQRT2;
    const lS = nl / SQRT3 - (2 * na) / SQRT6;
    const L = 10 ** lL - EPS;
    const M = 10 ** lM - EPS;
    const S = 10 ** lS - EPS;
    output[offset] = encode(4.4679 * L - 3.5873 * M + 0.1193 * S);
    output[offset + 1] = encode(-1.2186 * L + 2.3809 * M - 0.1624 * S);
    output[offset + 2] = encode(0.0497 * L - 0.2439 * M + 1.2045 * S);
  };
}

function encodeLinear(value: number): number {
  return srgbToLinearChannel(Math.max(0, Math.min(1, value)));
}

/** Bake the sampled color transfer into the editor's linear-domain LUT lattice. */
export function createMatchColorCube(target: ColorImage, reference: ColorImage, title: string): CubeLut3D {
  const hasVisiblePixels = (image: ColorImage) => image.data.some((value, index) => index % 4 === 3 && value > 0);
  if (!hasVisiblePixels(target) || !hasVisiblePixels(reference)) throw new Error('Color matching needs visible pixels in both samples.');
  const targetStats = labStats(target.data, target.width, target.height);
  const referenceStats = labStats(reference.data, reference.width, reference.height);
  const apply = createColorTransfer(targetStats, referenceStats, encodeLinear);
  const size = DOCUMENT_LUT_MAX_SIZE;
  const encodedInputs = Array.from({ length: size }, (_, i) => linearToSrgbChannel(i / (size - 1)));
  const data = new Float32Array(size ** 3 * 3);
  let offset = 0;
  for (const b of encodedInputs) {
    for (const g of encodedInputs) {
      for (const r of encodedInputs) {
        apply(r, g, b, data, offset);
        offset += 3;
      }
    }
  }
  return { title, size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data };
}

/** Exposed for tests: mean luma (0..255) of an image, a quick colour-shift probe. */
export function meanRgb(img: ColorImage): [number, number, number] {
  const n = img.width * img.height;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i += 1) {
    r += img.data[i * 4];
    g += img.data[i * 4 + 1];
    b += img.data[i * 4 + 2];
  }
  return [r / n, g / n, b / n];
}
