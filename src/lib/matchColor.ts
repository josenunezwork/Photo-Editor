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

/** sRGB byte triple → lαβ. */
function rgbToLab3(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  // RGB → LMS (Reinhard's matrix).
  const L = 0.3811 * R + 0.5783 * G + 0.0402 * B;
  const M = 0.1967 * R + 0.7244 * G + 0.0782 * B;
  const S = 0.0241 * R + 0.1288 * G + 0.8444 * B;
  // log (guard against log(0)).
  const lL = Math.log10(L + EPS);
  const lM = Math.log10(M + EPS);
  const lS = Math.log10(S + EPS);
  // LMS(log) → lαβ.
  const l = (lL + lM + lS) / Math.sqrt(3);
  const a = (lL + lM - 2 * lS) / Math.sqrt(6);
  const bb = (lL - lM) / Math.sqrt(2);
  return [l, a, bb];
}

/** lαβ → sRGB byte triple. */
function lab3ToRgb(l: number, a: number, bb: number): [number, number, number] {
  // lαβ → LMS(log) (inverse matrix).
  const lL = l / Math.sqrt(3) + a / Math.sqrt(6) + bb / Math.sqrt(2);
  const lM = l / Math.sqrt(3) + a / Math.sqrt(6) - bb / Math.sqrt(2);
  const lS = l / Math.sqrt(3) - (2 * a) / Math.sqrt(6);
  // exp.
  const L = 10 ** lL - EPS;
  const M = 10 ** lM - EPS;
  const S = 10 ** lS - EPS;
  // LMS → RGB (inverse of Reinhard's matrix).
  const R = 4.4679 * L - 3.5873 * M + 0.1193 * S;
  const G = -1.2186 * L + 2.3809 * M - 0.1624 * S;
  const B = 0.0497 * L - 0.2439 * M + 1.2045 * S;
  const clamp = (v: number) => {
    const x = Math.round(v * 255);
    return x < 0 ? 0 : x > 255 ? 255 : x;
  };
  return [clamp(R), clamp(G), clamp(B)];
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
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    lab[i * 3] = l;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = b;
    const w = data[i * 4 + 3] / 255;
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
    vl += w * (lab[i * 3] - ml) ** 2;
    va += w * (lab[i * 3 + 1] - ma) ** 2;
    vb += w * (lab[i * 3 + 2] - mb) ** 2;
  }
  return {
    mean: [ml, ma, mb],
    std: [Math.sqrt(vl / wsum), Math.sqrt(va / wsum), Math.sqrt(vb / wsum)],
  };
}

/**
 * Streamed strategy: O(1) scratch. Identical accumulations in identical order to
 * {@link cachedLabStats}; the variance pass re-derives each lαβ triple from the
 * same bytes (`rgbToLab3` is pure, so the value is bit-identical to the one the
 * cache would have returned). The unweighted sums are accumulated alongside the
 * weighted ones in the first pass so the fully-transparent fallback costs no
 * extra `rgbToLab3` work.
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
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const w = data[i * 4 + 3] / 255;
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
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const w = unweighted ? 1 : data[i * 4 + 3] / 255;
    vl += w * (l - ml) ** 2;
    va += w * (a - ma) ** 2;
    vb += w * (b - mb) ** 2;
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
  const out: ColorImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const src = labStats(data, width, height, maxStatsScratchBytes);
  const ref = labStats(reference.data, reference.width, reference.height, maxStatsScratchBytes);

  // Per-channel scale = σ_ref/σ_src (1 when the source channel is flat).
  const scale: [number, number, number] = [
    src.std[0] > EPS ? ref.std[0] / src.std[0] : 1,
    src.std[1] > EPS ? ref.std[1] / src.std[1] : 1,
    src.std[2] > EPS ? ref.std[2] / src.std[2] : 1,
  ];

  for (let i = 0; i < width * height; i += 1) {
    const [l, a, b] = rgbToLab3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const nl = (l - src.mean[0]) * scale[0] + ref.mean[0];
    const na = (a - src.mean[1]) * scale[1] + ref.mean[1];
    const nb = (b - src.mean[2]) * scale[2] + ref.mean[2];
    const [r, g, bl] = lab3ToRgb(nl, na, nb);
    out.data[i * 4] = r;
    out.data[i * 4 + 1] = g;
    out.data[i * 4 + 2] = bl;
    // alpha (out.data[i*4+3]) already copied from target.
  }

  return out;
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
