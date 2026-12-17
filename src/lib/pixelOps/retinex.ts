/**
 * Multi-Scale Retinex with Color Restoration (MSRCR).
 *
 * Jobson, Rahman & Woodell, "A Multiscale Retinex for Bridging the Gap Between
 * Color Images and the Human Observation of Scenes" (IEEE TIP 1997) — the NASA
 * Retinex. Land's Retinex theory models perceived colour as reflectance with the
 * illumination divided out. A Single-Scale Retinex estimates the illumination as a
 * Gaussian surround and subtracts it in the log domain:
 *
 *     SSR_c = log(I_c) − log(G_σ ⋆ I_c)
 *
 * Multi-Scale Retinex averages several surround scales (fine + coarse) to balance
 * dynamic-range compression against tonal rendition, and the Color Restoration
 * factor re-injects the original chromatic proportions (MSR alone tends to grey
 * out colour):
 *
 *     MSR_c   = (1/N) Σ_n [ log(I_c) − log(G_{σn} ⋆ I_c) ]
 *     CRF_c   = β · [ log(α·I_c) − log(Σ_{c'} I_{c'}) ]
 *     MSRCR_c = MSR_c · CRF_c
 *
 * followed by a per-channel "simplest colour balance" (Limare et al., IPOL 2011):
 * clip a small percentage of each histogram tail and stretch to [0,255]. The big
 * surround (σ≈250) makes a direct Gaussian infeasible, so the surround is computed
 * with the standard 3×-box-blur fast-Gaussian approximation (Kovesi / Wells), which
 * is O(N) per scale regardless of σ. The result lifts shadow detail and neutralises
 * colour casts. Pure, deterministic, no GPU.
 */

import type { RgbaImage } from './rgbaImage';
import { multiScaleRetinexWasm } from './filtersWasm';

export interface RetinexOptions {
  /** Gaussian surround sigmas (px). Default [15, 80, 250] (fine / medium / coarse). */
  scales?: number[];
  /** Colour-restoration gain α. Default 125. */
  alpha?: number;
  /** Colour-restoration strength β. Default 46. */
  beta?: number;
  /** Histogram tail clip percent for the final stretch (each side). Default 1. */
  clip?: number;
}

/** Kovesi's box sizes that approximate a Gaussian of the given sigma with n boxes. */
function boxesForGauss(sigma: number, n: number): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes: number[] = [];
  for (let i = 0; i < n; i += 1) sizes.push(i < m ? wl : wu);
  return sizes;
}

/** Horizontal running-sum box blur with clamp-to-edge borders. */
function boxBlurH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y += 1) {
    const off = y * w;
    let sum = 0;
    for (let t = -r; t <= r; t += 1) {
      let xx = t;
      if (xx < 0) xx = 0;
      else if (xx >= w) xx = w - 1;
      sum += src[off + xx];
    }
    dst[off] = sum * norm;
    for (let x = 1; x < w; x += 1) {
      let add = x + r;
      if (add >= w) add = w - 1;
      let sub = x - r - 1;
      if (sub < 0) sub = 0;
      sum += src[off + add] - src[off + sub];
      dst[off + x] = sum * norm;
    }
  }
}

/**
 * Vertical running-sum box blur with clamp-to-edge borders, streaming in
 * row-major order over a per-column Float64 accumulator so large 24 MP images
 * avoid column-strided cache misses while preserving exact Float64 sums.
 */
function boxBlurV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, colSums: Float64Array): void {
  const norm = 1 / (2 * r + 1);
  colSums.fill(0);
  for (let t = -r; t <= r; t += 1) {
    let yy = t;
    if (yy < 0) yy = 0;
    else if (yy >= h) yy = h - 1;
    const row = yy * w;
    for (let x = 0; x < w; x += 1) {
      colSums[x] += src[row + x];
    }
  }
  for (let x = 0; x < w; x += 1) {
    dst[x] = colSums[x] * norm;
  }
  for (let y = 1; y < h; y += 1) {
    let add = y + r;
    if (add >= h) add = h - 1;
    let sub = y - r - 1;
    if (sub < 0) sub = 0;
    const addRow = add * w;
    const subRow = sub * w;
    const dstRow = y * w;
    if (addRow === subRow) {
      for (let x = 0; x < w; x += 1) {
        dst[dstRow + x] = colSums[x] * norm;
      }
    } else {
      for (let x = 0; x < w; x += 1) {
        const s = colSums[x] + src[addRow + x] - src[subRow + x];
        colSums[x] = s;
        dst[dstRow + x] = s * norm;
      }
    }
  }
}

/** Fast Gaussian blur via 3 successive box blurs into caller-supplied `scratchA` (output) using `scratchB`. */
function approxGaussianBlurInto(
  src: Float32Array,
  scratchA: Float32Array,
  scratchB: Float32Array,
  colSums: Float64Array,
  w: number,
  h: number,
  sigma: number,
): Float32Array {
  const boxes = boxesForGauss(sigma, 3);
  scratchA.set(src);
  for (const size of boxes) {
    const r = (size - 1) / 2;
    if (r < 1) continue;
    boxBlurH(scratchA, scratchB, w, h, r);
    boxBlurV(scratchB, scratchA, w, h, r, colSums);
  }
  return scratchA;
}

/** Fast Gaussian blur via 3 successive box blurs. Returns a new array. */
function approxGaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const colSums = new Float64Array(w);
  return approxGaussianBlurInto(src, a, b, colSums, w, h, sigma);
}

/**
 * Alpha-weighted ("normalised convolution") surround: blur the premultiplied
 * channel and the weight plane with the same kernel, then divide.
 *
 * A plain blur of raw RGB lets the arbitrary colour stored under `alpha === 0`
 * pixels bleed into the illumination estimate of nearby *opaque* ones, and with
 * the coarse default scale (σ = 250) that contamination reaches far inside the
 * visible region. Dividing by the blurred weight rebuilds each surround from
 * visible neighbours only.
 *
 * Where the whole neighbourhood is transparent the surround is undefined; the
 * division would blow up, and those pixels' results are discarded downstream
 * anyway (`simplestColorBalance` passes their original bytes through). Clamping
 * the divisor keeps the arithmetic finite without inventing a value that any
 * visible pixel can see.
 */
const MIN_SURROUND_WEIGHT = 1e-4;

/**
 * `blurredWeight` is the alpha plane blurred at this scale. It does not depend
 * on the channel, so callers blur it once per sigma and reuse it across R, G,
 * and B rather than paying for it three times.
 */
function alphaWeightedSurround(
  premultiplied: Float32Array,
  blurredWeight: Float32Array,
  scratchA: Float32Array,
  scratchB: Float32Array,
  colSums: Float64Array,
  w: number,
  h: number,
  sigma: number,
): Float32Array {
  const blurred = approxGaussianBlurInto(premultiplied, scratchA, scratchB, colSums, w, h, sigma);
  for (let p = 0; p < blurred.length; p += 1) {
    blurred[p] /= Math.max(blurredWeight[p], MIN_SURROUND_WEIGHT);
  }
  return blurred;
}

/**
 * Per-channel "simplest colour balance": clip `clipPct`% of each tail (over the
 * opaque pixels) and stretch to [0,255]. Degenerate (flat) channels fall back to
 * the original bytes so a textureless image is left unchanged. Writes into `out`.
 */
function simplestColorBalance(
  values: Float32Array,
  n: number,
  alphaBytes: Uint8ClampedArray,
  original: Uint8ClampedArray,
  channel: number,
  out: Uint8ClampedArray,
  clipPct: number,
): void {
  // Range over opaque pixels.
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let countOpaque = 0;
  for (let p = 0; p < n; p += 1) {
    if (alphaBytes[p * 4 + 3] === 0) continue;
    const v = values[p];
    if (v < min) min = v;
    if (v > max) max = v;
    countOpaque += 1;
  }

  const writePassthrough = () => {
    for (let p = 0; p < n; p += 1) out[p * 4 + channel] = original[p * 4 + channel];
  };

  if (countOpaque === 0 || !(max > min)) {
    writePassthrough();
    return;
  }

  // Histogram-based quantiles.
  const bins = 4096;
  const hist = new Int32Array(bins);
  const scale = (bins - 1) / (max - min);
  for (let p = 0; p < n; p += 1) {
    if (alphaBytes[p * 4 + 3] === 0) continue;
    let bin = Math.floor((values[p] - min) * scale);
    if (bin < 0) bin = 0;
    else if (bin >= bins) bin = bins - 1;
    hist[bin] += 1;
  }

  const loTarget = (clipPct / 100) * countOpaque;
  const hiTarget = (1 - clipPct / 100) * countOpaque;
  let cum = 0;
  let loBin = 0;
  let hiBin = bins - 1;
  let loSet = false;
  for (let b = 0; b < bins; b += 1) {
    cum += hist[b];
    if (!loSet && cum > loTarget) {
      loBin = b;
      loSet = true;
    }
    if (cum >= hiTarget) {
      hiBin = b;
      break;
    }
  }

  const loVal = min + loBin / scale;
  const hiVal = min + hiBin / scale;
  if (!(hiVal > loVal)) {
    writePassthrough();
    return;
  }

  const span = 255 / (hiVal - loVal);
  for (let p = 0; p < n; p += 1) {
    if (alphaBytes[p * 4 + 3] === 0) {
      // Leave hidden RGB of transparent pixels untouched (they were excluded from
      // the range/histogram stats above, so the stretch isn't defined for them).
      out[p * 4 + channel] = original[p * 4 + channel];
      continue;
    }
    let v = (values[p] - loVal) * span;
    if (v < 0) v = 0;
    else if (v > 255) v = 255;
    out[p * 4 + channel] = Math.round(v);
  }
}

/** Larger (or non-finite) surround sigmas stay on the JS path. */
const MAX_WASM_SIGMA = 10_000;

/**
 * Apply MSRCR. Returns a new image; the input is not mutated and alpha is
 * preserved.
 */
export function multiScaleRetinex(img: RgbaImage, options: RetinexOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const scales = (options.scales ?? [15, 80, 250]).filter((s) => s > 0);
  if (scales.length === 0) return out;
  const alpha = Math.max(1e-3, options.alpha ?? 125); // keep log(alpha·(I+1)) finite
  const beta = options.beta ?? 46;
  const clip = Math.max(0, Math.min(20, options.clip ?? 1));
  const n = width * height;

  // WASM-SIMD path (within 2/255 of this one, see filtersWasm.parity.test.ts) when loaded and the inputs are plain.
  if (scales.every((s) => s <= MAX_WASM_SIGMA) && Number.isFinite(alpha) && Number.isFinite(beta) && Number.isFinite(clip)) {
    const fast = multiScaleRetinexWasm(data, width, height, scales, alpha, beta, clip);
    if (fast) return { width, height, data: fast };
  }

  // Split channels to float, and note whether any pixel is even partly
  // transparent. A fully opaque layer — the overwhelmingly common case — has an
  // all-ones weight plane, where normalised convolution is the identity, so it
  // skips both the extra blur per scale and the divide.
  const chan: Float32Array[] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let fullyOpaque = true;
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    chan[0][p] = data[i];
    chan[1][p] = data[i + 1];
    chan[2][p] = data[i + 2];
    if (data[i + 3] !== 255) fullyOpaque = false;
  }
  // A channel with one value over every visible pixel has no retinex signal (its MSR is zero up to
  // float rounding, which the final stretch would blow up to full range): it passes through unchanged,
  // as on the WASM path. Hidden RGB under alpha 0 does not count.
  const flat = [true, true, true];
  const first = [-1, -1, -1];
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c += 1) {
      if (first[c] < 0) first[c] = data[i + c];
      else if (data[i + c] !== first[c]) flat[c] = false;
    }
  }

  // The alpha plane and its per-scale blurs are channel-independent, so they are
  // computed once here instead of once per channel.
  let weight: Float32Array | null = null;
  let blurredWeights: Float32Array[] | null = null;
  if (!fullyOpaque) {
    weight = new Float32Array(n);
    for (let p = 0; p < n; p += 1) weight[p] = data[p * 4 + 3] / 255;
    blurredWeights = scales.map((sigma) => approxGaussianBlur(weight!, width, height, sigma));
  }

  // Multi-scale retinex per channel (log domain), accumulate. `logI` stays the
  // pixel's own value rather than a neighbourhood estimate, so it needs no
  // alpha weighting — transparent pixels' results are discarded downstream.
  const msr: Float32Array[] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const scratchA = new Float32Array(n);
  const scratchB = new Float32Array(n);
  const colSums = new Float64Array(width);
  const logI = new Float32Array(n);
  const premultiplied = weight ? new Float32Array(n) : null;
  const invN = 1 / scales.length;
  for (let c = 0; c < 3; c += 1) {
    const channelData = chan[c];
    const msrChannel = msr[c];
    for (let p = 0; p < n; p += 1) logI[p] = Math.log(channelData[p] + 1);

    if (weight && premultiplied) {
      for (let p = 0; p < n; p += 1) premultiplied[p] = channelData[p] * weight[p];
    }

    for (let s = 0; s < scales.length; s += 1) {
      const sigma = scales[s];
      const blur = premultiplied && blurredWeights
        ? alphaWeightedSurround(premultiplied, blurredWeights[s], scratchA, scratchB, colSums, width, height, sigma)
        : approxGaussianBlurInto(channelData, scratchA, scratchB, colSums, width, height, sigma);
      for (let p = 0; p < n; p += 1) {
        msrChannel[p] += (logI[p] - Math.log(blur[p] + 1)) * invN;
      }
    }
  }

  // Colour restoration and combination → MSRCR per channel.
  const msrcr: Float32Array[] = [msr[0], msr[1], msr[2]];
  for (let p = 0; p < n; p += 1) {
    const sumI = chan[0][p] + chan[1][p] + chan[2][p] + 3; // (r+1)+(g+1)+(b+1)
    const logSum = Math.log(sumI);
    for (let c = 0; c < 3; c += 1) {
      const crf = beta * (Math.log(alpha * (chan[c][p] + 1)) - logSum);
      msrcr[c][p] = msr[c][p] * crf;
    }
  }

  // Final per-channel stretch.
  for (let c = 0; c < 3; c += 1) {
    if (flat[c]) continue; // `out` already holds the original bytes
    simplestColorBalance(msrcr[c], n, data, data, c, out.data, clip);
  }
  // alpha already copied from data in the out constructor.

  return out;
}
