/**
 * Exposure Fusion — combines 2–8 aligned exposures into one natural, low-noise photo.
 *
 * When the stack forms a consistent camera exposure bracket (distinct global linear
 * exposure ratios measured from unclipped midtones), fusion reconstructs de-ghosted
 * linear scene radiance anchored to the lower-middle exposure in a single streaming pass:
 *   1. Reference-consistent coarse + pixel de-ghosting suppresses moving objects and
 *      their anti-aliased borders before SNR weighting so high-gain frames cannot ghost.
 *   2. SNR-weighted linear radiance reconstruction draws clean shadows from longer
 *      exposures and unclipped highlights from shorter exposures without hue shifts.
 *   3. A smooth monotonic chromaticity-preserving highlight shoulder and shadow lift
 *      (scaled by `strength` from 0 = natural to 1 = strong) rolls wide-range highlights
 *      and dark corners into display range with zero wide edge halos or flat glow.
 *
 * Non-bracket stacks (synthetic masks or matched-exposure blends) keep the Mertens,
 * Kautz & Van Reeth (2007) Laplacian-pyramid weight blend (`exposureFusionWeights`).
 *
 * Pure, deterministic, no GPU. Dynamically imported so it never enters the boot bundle.
 */

import { DEFAULT_EXPOSURE_FUSION_STRENGTH } from '@/lib/multiLayerMerge';
import {
  assertMergeInputs,
  blendImagesByWeightMaps,
  fillHiddenPlane,
  gaussianBlurPlane,
  laplacian3x3,
  linToSrgbByte,
  maxFilter3x3,
  SRGB_TO_LIN,
  visibleLumaPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

/**
 * Guards the weight product against a single zero measure annihilating a pixel that the
 * other two rate highly, and guarantees a strictly positive total for any opaque input.
 */
export const FUSION_WEIGHT_EPSILON = 1e-12;

/** The paper's well-exposedness Gaussian width, centred on mid-grey. */
export const FUSION_WELL_EXPOSED_SIGMA = 0.2;

export { DEFAULT_EXPOSURE_FUSION_STRENGTH };

export interface ExposureFusionOptions {
  /** Tone-recovery strength from `0` (natural) to `1` (strong). Defaults to `0.35`. */
  readonly strength?: number;
}

const BYTE_TO_UNIT_F64 = Float64Array.from({ length: 256 }, (_, v) => v / 255);

const WELL_EXPOSED_CHANNEL_LUT = Float64Array.from({ length: 256 }, (_, v) => {
  const e = v / 255 - 0.5;
  return Math.exp(-(e * e) / (2 * FUSION_WELL_EXPOSED_SIGMA * FUSION_WELL_EXPOSED_SIGMA));
});

/** Smooth highlight unclipped validity: 1 up to 220, ramping smoothly to 0 by 252. */
const UNCLIP_LUT = Float32Array.from({ length: 256 }, (_, v) => {
  if (v <= 220) return 1;
  if (v >= 252) return 0;
  const t = (252 - v) / 32;
  return t * t * (3 - 2 * t);
});

/** Mild shadow floor taper so zero-clipped dark frames do not bias deep shadows upward. */
const UNCRUSH_LUT = Float32Array.from({ length: 256 }, (_, v) => {
  if (v >= 28) return 1;
  const t = v / 28;
  return 0.2 + 0.8 * t * t * (3 - 2 * t);
});

/**
 * Per-pixel Mertens fusion weight for one exposure, before cross-image normalization.
 * Alpha is folded in here per §8.4, so a transparent pixel contributes nothing.
 */
export function exposureFusionWeights(image: RgbaImage): Float32Array {
  const { width, height, data } = image;
  const pixelCount = width * height;
  const contrast = laplacian3x3(visibleLumaPlane(image)).data;
  const weights = new Float32Array(pixelCount);

  for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
    const rb = data[i];
    const gb = data[i + 1];
    const bb = data[i + 2];
    const r = BYTE_TO_UNIT_F64[rb];
    const g = BYTE_TO_UNIT_F64[gb];
    const b = BYTE_TO_UNIT_F64[bb];
    const alpha = BYTE_TO_UNIT_F64[data[i + 3]];

    const mean = (r + g + b) / 3;
    const dr = r - mean;
    const dg = g - mean;
    const db = b - mean;
    const saturation = Math.sqrt((dr * dr + dg * dg + db * db) / 3);
    const wellExposed = WELL_EXPOSED_CHANNEL_LUT[rb]
      * WELL_EXPOSED_CHANNEL_LUT[gb]
      * WELL_EXPOSED_CHANNEL_LUT[bb];

    weights[p] = (Math.abs(contrast[p]) + FUSION_WEIGHT_EPSILON)
      * (saturation + FUSION_WEIGHT_EPSILON)
      * (wellExposed + FUSION_WEIGHT_EPSILON)
      * alpha;
  }

  return weights;
}

interface BracketInfo {
  readonly refIdx: number;
  /** Linear exposure multiplier relative to `refIdx` (`relGains[refIdx] = 1`), used for de-ghosting. */
  readonly relGains: readonly number[];
  /** Linear exposure multiplier relative to the bracket midpoint, used for radiance reconstruction. */
  readonly radGains: readonly number[];
  readonly maxRadGain: number;
}

/**
 * Picks the lower-middle exposure by Rec. 709 luma so odd brackets pick the exact center and
 * even brackets (e.g. 2-shot `-1 / +1 EV`) anchor on the darker highlight-safe shot rather than
 * the brighter overexposed frame. Accepts an optional `subset` of indices.
 */
export function selectMiddleExposureIndex(images: readonly RgbaImage[], subset?: readonly number[]): number {
  const indices = subset ?? Array.from({ length: images.length }, (_, i) => i);
  if (indices.length <= 1) return indices[0] ?? 0;
  const first = images[indices[0]!]!;
  const stride = Math.max(1, Math.floor((first.width * first.height) / 5000));
  const means = indices.map((index) => {
    const img = images[index]!;
    let sum = 0;
    let n = 0;
    const d = img.data;
    const total = img.width * img.height;
    for (let i = 0; i < total; i += stride) {
      const p = i * 4;
      if (d[p + 3]! < 200) continue;
      sum += 0.2126 * d[p]! + 0.7152 * d[p + 1]! + 0.0722 * d[p + 2]!;
      n += 1;
    }
    return { index, mean: n > 0 ? sum / n : 128 };
  }).sort((a, b) => a.mean - b.mean);
  return means[(means.length - 1) >> 1]!.index;
}

/** Detects whether the stack is a real multi-exposure bracket with consistent global exposure ratios. */
function detectExposureBracket(images: readonly RgbaImage[]): BracketInfo | null {
  const count = images.length;
  const { width, height } = images[0]!;
  const nPix = width * height;
  if (nPix < 64) return null;

  const stride = Math.max(1, Math.floor(nPix / 5000));
  const refIdx = selectMiddleExposureIndex(images);
  const refD = images[refIdx]!.data;

  const relGains = new Array<number>(count).fill(1);
  let maxStopDiff = 0;

  for (let k = 0; k < count; k += 1) {
    if (k === refIdx) continue;
    const d = images[k]!.data;
    const logs: number[] = [];
    const chanLogs: [number[], number[], number[]] = [[], [], []];
    for (let i = 0; i < nPix; i += stride) {
      const p = i * 4;
      if (refD[p + 3]! < 200 || d[p + 3]! < 200) continue;
      const rr = refD[p]!, rg = refD[p + 1]!, rb = refD[p + 2]!;
      const kr = d[p]!, kg = d[p + 1]!, kb = d[p + 2]!;
      const rMax = Math.max(rr, rg, rb), kMax = Math.max(kr, kg, kb);
      if (rMax > 238 || kMax > 238) continue;
      const yRef = 0.2126 * SRGB_TO_LIN[rr]! + 0.7152 * SRGB_TO_LIN[rg]! + 0.0722 * SRGB_TO_LIN[rb]!;
      const yK = 0.2126 * SRGB_TO_LIN[kr]! + 0.7152 * SRGB_TO_LIN[kg]! + 0.0722 * SRGB_TO_LIN[kb]!;
      if (yRef < 0.01 || yK < 0.01) continue;
      logs.push(Math.log(yK / yRef));
      if (rr >= 48 && kr >= 48) chanLogs[0].push(Math.log(SRGB_TO_LIN[kr]! / SRGB_TO_LIN[rr]!));
      if (rg >= 48 && kg >= 48) chanLogs[1].push(Math.log(SRGB_TO_LIN[kg]! / SRGB_TO_LIN[rg]!));
      if (rb >= 48 && kb >= 48) chanLogs[2].push(Math.log(SRGB_TO_LIN[kb]! / SRGB_TO_LIN[rb]!));
    }
    if (logs.length < 48) return null;
    logs.sort((a, b) => a - b);
    const med = logs[logs.length >> 1]!;
    const devs = logs.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const mad = devs[devs.length >> 1]!;
    if (mad > 0.30) return null;
    // Verify global per-channel exposure ratios agree (rules out pure color-cast/hue flips).
    for (let c = 0; c < 3; c += 1) {
      const cl = chanLogs[c]!;
      if (cl.length >= 32) {
        cl.sort((a, b) => a - b);
        if (Math.abs(cl[cl.length >> 1]! - med) > 0.38) return null;
      }
    }
    const g = Math.exp(med);
    if (!Number.isFinite(g) || g < 0.03 || g > 32) return null;
    relGains[k] = g;
    maxStopDiff = Math.max(maxStopDiff, Math.abs(Math.log2(g)));
  }

  if (maxStopDiff < 0.45) return null;

  // Normalize radiance to the geometric mean of the middle exposure gains: exact identity for odd
  // brackets (3, 5, 7 shots) and midpoint exposure for even brackets (e.g. 2-shot -1/+1 EV).
  const sortedGains = [...relGains].sort((a, b) => a - b);
  const midScale = Math.sqrt(sortedGains[(count - 1) >> 1]! * sortedGains[count >> 1]!);
  const radGains = relGains.map((g) => g / midScale);
  let maxRadGain = 0;
  for (const g of radGains) if (g > maxRadGain) maxRadGain = g;

  return { refIdx, relGains, radGains, maxRadGain };
}

/**
 * Builds coarse reference-consistency maps (`1` = consistent static scene, `0` = moving object)
 * for every non-reference exposure. Requires uniform cell clipping (`>= 0.85`) before flagging
 * clipped-region mismatches so mixed bright/dark edges (windows, candles) never falsely reject
 * highlight frames and cause wide edge halos.
 */
function buildCoarseGhostMaps(
  images: readonly RgbaImage[],
  bracket: BracketInfo,
): { readonly cw: number; readonly ch: number; readonly scale: number; readonly maps: readonly Float32Array[]; readonly noiseFloors: readonly number[] } {
  const { width, height } = images[0]!;
  const scale = Math.max(2, Math.min(12, Math.round(Math.max(width, height) / 420) || 2));
  const cw = Math.max(4, Math.ceil(width / scale));
  const ch = Math.max(4, Math.ceil(height / scale));
  const cells = cw * ch;
  const step = Math.max(1, scale >> 1);

  interface CoarseFrame {
    readonly linR: Float32Array;
    readonly linG: Float32Array;
    readonly linB: Float32Array;
    readonly valid: Uint8Array;
    readonly clipFrac: Float32Array;
    readonly crushFrac: Float32Array;
  }

  const coarse: CoarseFrame[] = images.map((img) => {
    const linR = new Float32Array(cells), linG = new Float32Array(cells), linB = new Float32Array(cells);
    const valid = new Uint8Array(cells), clipFrac = new Float32Array(cells), crushFrac = new Float32Array(cells);
    const d = img.data;
    for (let cy = 0; cy < ch; cy += 1) {
      const yEnd = Math.min(height, (cy + 1) * scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const xEnd = Math.min(width, (cx + 1) * scale);
        let sr = 0, sg = 0, sb = 0, n = 0, clip = 0, crush = 0;
        for (let y = cy * scale; y < yEnd; y += step) {
          const row = y * width;
          for (let x = cx * scale; x < xEnd; x += step) {
            const p = (row + x) * 4;
            if (d[p + 3]! < 128) continue;
            const rb = d[p]!, gb = d[p + 1]!, bb = d[p + 2]!;
            sr += SRGB_TO_LIN[rb]!; sg += SRGB_TO_LIN[gb]!; sb += SRGB_TO_LIN[bb]!;
            if (rb >= 245 || gb >= 245 || bb >= 245) clip += 1;
            if (rb <= 10 && gb <= 10 && bb <= 10) crush += 1;
            n += 1;
          }
        }
        if (n > 0) {
          const ci = cy * cw + cx;
          const invN = 1 / n;
          linR[ci] = sr * invN; linG[ci] = sg * invN; linB[ci] = sb * invN;
          valid[ci] = 1;
          clipFrac[ci] = clip * invN;
          crushFrac[ci] = crush * invN;
        }
      }
    }
    return { linR, linG, linB, valid, clipFrac, crushFrac };
  });

  const refC = coarse[bracket.refIdx]!;
  const maps: Float32Array[] = new Array<Float32Array>(images.length);
  const fullStatic = new Float32Array(cells).fill(1);
  maps[bracket.refIdx] = fullStatic;
  const noiseFloors = new Array<number>(images.length).fill(6);

  for (let k = 0; k < images.length; k += 1) {
    if (k === bracket.refIdx) continue;
    const curC = coarse[k]!;
    const g = bracket.relGains[k]!;
    const invG = 1 / g;
    const rawDiff = new Float32Array(cells);
    const statDiffs: number[] = [];
    const expectedRefWhenKClipped = g > 1.15 ? linToSrgbByte(0.84 * invG) : 255;

    for (let ci = 0; ci < cells; ci += 1) {
      if (!refC.valid[ci] || !curC.valid[ci]) continue;
      const rR = linToSrgbByte(refC.linR[ci]!), rG = linToSrgbByte(refC.linG[ci]!), rB = linToSrgbByte(refC.linB[ci]!);
      const pR = linToSrgbByte(curC.linR[ci]! * invG), pG = linToSrgbByte(curC.linG[ci]! * invG), pB = linToSrgbByte(curC.linB[ci]! * invG);
      const refAnyClip = refC.clipFrac[ci]! > 0.01;
      const refClip = refC.clipFrac[ci]! >= 0.94;
      const kAnyClip = curC.clipFrac[ci]! > 0.01;
      const kClip = curC.clipFrac[ci]! >= 0.35;
      const refCrush = refC.crushFrac[ci]! >= 0.55;
      const kCrush = curC.crushFrac[ci]! >= 0.55;

      let diff = 0;
      if (!refAnyClip && !kAnyClip && !refCrush && !kCrush) {
        diff = Math.max(Math.abs(pR - rR), Math.abs(pG - rG), Math.abs(pB - rB));
        statDiffs.push(diff);
      } else if (refAnyClip && !kClip && g < 0.85) {
        // Ref clipped some or all bright pixels in this cell, so the -EV shot's unclipped mean is
        // legitimately >= ref; only a darker deficit indicates a moving object (prevents sky/rim halos).
        const dR = rR >= 242 ? Math.max(0, 226 - pR) : Math.max(0, rR - pR);
        const dG = rG >= 242 ? Math.max(0, 226 - pG) : Math.max(0, rG - pG);
        const dB = rB >= 242 ? Math.max(0, 226 - pB) : Math.max(0, rB - pB);
        diff = Math.max(dR, dG, dB);
      } else if (refClip && g > 1.15) {
        // A brighter (+EV) shot must also be clipped white wherever ref already clipped; darker means a mover.
        const kMin = Math.min(linToSrgbByte(curC.linR[ci]!), linToSrgbByte(curC.linG[ci]!), linToSrgbByte(curC.linB[ci]!));
        if (kMin < 245) diff = 255 - kMin;
      } else if (kClip && !refClip && g > 1.15) {
        // +EV frame clipped; if ref sits well below the +EV clip threshold, a bright object moved in.
        diff = Math.max(0, expectedRefWhenKClipped - Math.max(rR, rG, rB));
      } else if (kAnyClip && !refAnyClip && g > 1.15) {
        // Partially clipped +EV edge biases predicted radiance downward; only excess above ref signals a mover.
        diff = Math.max(0, pR - rR, pG - rG, pB - rB);
      } else if (kCrush && !refCrush && g < 0.85) {
        const expectedMinRef = linToSrgbByte(0.012 * invG);
        const rMax = Math.max(rR, rG, rB);
        if (rMax > expectedMinRef + 30) diff = rMax - expectedMinRef - 18;
      } else if (refCrush && !kCrush && g > 1.15) {
        const maxPred = Math.max(pR, pG, pB);
        if (maxPred > 36) diff = maxPred - 22;
      }
      rawDiff[ci] = diff;
    }

    statDiffs.sort((a, b) => a - b);
    const floor = statDiffs.length >= 24 ? Math.max(3, Math.min(16, statDiffs[statDiffs.length >> 1]!)) : 6;
    noiseFloors[k] = floor;
    const thresh = Math.max(14, floor * 2.6 + 8);
    const ghost = new Float32Array(cells);
    for (let ci = 0; ci < cells; ci += 1) {
      const d = rawDiff[ci]!;
      if (d > thresh) ghost[ci] = Math.min(1, (d - thresh) / Math.max(8, thresh * 0.55));
    }
    const dilated = maxFilter3x3(ghost, cw, ch);
    const smoothed = gaussianBlurPlane({ width: cw, height: ch, data: dilated }, 1.25).data;
    const consistency = new Float32Array(cells);
    for (let ci = 0; ci < cells; ci += 1) {
      const v = 1 - smoothed[ci]! * 1.35;
      consistency[ci] = v <= 0 ? 0 : v >= 1 ? 1 : v;
    }
    maps[k] = consistency;
  }

  return { cw, ch, scale, maps, noiseFloors };
}

/** Fast 16K-sample pre-pass to estimate the 99.6th-percentile scene highlight radiance without allocating full float planes. */
function estimatePeakRadiance(
  images: readonly RgbaImage[],
  bracket: BracketInfo,
  linGains: readonly Float32Array[],
  cw: number,
  ch: number,
  scale: number,
  maps: readonly Float32Array[],
): number {
  const { width, height } = images[0]!;
  const nPix = width * height;
  const stride = Math.max(1, Math.floor(nPix / 16_000));
  const { refIdx, relGains, radGains } = bracket;
  const count = images.length;
  const datas = images.map((im) => im.data);
  const refD = datas[refIdx]!;
  const samples: number[] = [];

  for (let idx = 0; idx < nPix; idx += stride) {
    const p = idx * 4;
    const refA = refD[p + 3]!;
    const y = (idx / width) | 0;
    const x = idx - y * width;
    const cx = Math.min(cw - 1, (x / scale) | 0);
    const cy = Math.min(ch - 1, (y / scale) | 0);
    const ci = cy * cw + cx;

    const refR = refD[p]!, refG = refD[p + 1]!, refB = refD[p + 2]!;
    const refMax = refR > refG ? (refR > refB ? refR : refB) : (refG > refB ? refG : refB);
    const refClipped = refA >= 128 && refMax >= 246;

    let sY = 0;
    let sW = 0;
    for (let k = 0; k < count; k += 1) {
      const d = datas[k]!;
      const ak = d[p + 3]!;
      if (ak === 0) continue;
      const rb = d[p]!, gb = d[p + 1]!, bb = d[p + 2]!;
      const vMax = rb > gb ? (rb > bb ? rb : bb) : (gb > bb ? gb : bb);
      const u = UNCLIP_LUT[vMax]!;
      if (u <= 0) continue;
      let c = 1;
      if (k !== refIdx && refA >= 128) {
        if (refClipped && relGains[k]! > 1.15) continue;
        c = maps[k]![ci]!;
        if (c < 0.45) continue;
      }
      const lg = linGains[k]!;
      const yEst = 0.2126 * lg[rb]! + 0.7152 * lg[gb]! + 0.0722 * lg[bb]!;
      const effG = Math.min(radGains[k]!, 4.5);
      const w = u * UNCRUSH_LUT[vMax]! * (effG * effG) / (0.025 + effG * yEst) * c * c;
      sY += yEst * w;
      sW += w;
    }
    if (sW > 1e-7) samples.push(sY / sW);
  }

  if (samples.length === 0) return 1;
  samples.sort((a, b) => a - b);
  return samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.996))]!;
}

/**
 * How far a shot is from what the reference shows, in sRGB steps, where the reference is clipped. A clipped channel
 * is only a lower bound; the others compare directly.
 */
function mismatchUnderClippedReference(refR: number, refG: number, refB: number, pr: number, pg: number, pb: number): number {
  const dr = refR >= 245 ? 228 - pr : Math.abs(pr - refR);
  const dg = refG >= 245 ? 228 - pg : Math.abs(pg - refG);
  const db = refB >= 245 ? 228 - pb : Math.abs(pb - refB);
  return Math.max(0, dr, dg, db);
}

/**
 * Light of the blown highlights on the coarse grid, read from the darker shots and carried on to where none of them
 * shows it: past the border of a shot that moved, and under something that moved. The fourth plane says how near that light was seen. Null when no darker shot helps.
 */
function buildHighlightLight(
  images: readonly RgbaImage[],
  bracket: BracketInfo,
  linGains: readonly Float32Array[],
  predSrgbLuts: readonly Uint8Array[],
  pixCuts: readonly number[],
  cw: number,
  ch: number,
  scale: number,
  maps: readonly Float32Array[],
): readonly Float32Array[] | null {
  const { width, height } = images[0]!;
  const { refIdx, relGains } = bracket;
  const refD = images[refIdx]!.data;
  const darker = relGains.flatMap((g, k) => (g < 0.85 ? [k] : []));
  if (darker.length === 0) return null;
  const step = Math.max(1, scale >> 1);
  const sums = [0, 1, 2].map(() => new Float32Array(cw * ch));
  const known = new Uint8Array(cw * ch);
  const blown = new Uint8Array(cw * ch);
  for (let ci = 0; ci < known.length; ci += 1) {
    const cx = ci % cw, cy = (ci / cw) | 0;
    let n = 0;
    for (let y = cy * scale; y < Math.min(height, (cy + 1) * scale); y += step) {
      for (let x = cx * scale; x < Math.min(width, (cx + 1) * scale); x += step) {
        const p = (y * width + x) * 4;
        const refR = refD[p]!, refG = refD[p + 1]!, refB = refD[p + 2]!;
        if (refD[p + 3]! < 128 || Math.max(refR, refG, refB) < 246) continue;
        blown[ci] = 1;
        for (const k of darker) {
          const d = images[k]!.data, lut = predSrgbLuts[k]!, lg = linGains[k]!;
          const rb = d[p]!, gb = d[p + 1]!, bb = d[p + 2]!;
          if (d[p + 3]! < 200 || maps[k]![ci]! < 0.9) continue;
          if (mismatchUnderClippedReference(refR, refG, refB, lut[rb]!, lut[gb]!, lut[bb]!) > pixCuts[k]!) continue;
          sums[0]![ci]! += lg[rb]!; sums[1]![ci]! += lg[gb]!; sums[2]![ci]! += lg[bb]!;
          n += 1;
        }
      }
    }
    if (n === 0) continue;
    known[ci] = 1;
    for (const sum of sums) sum[ci]! /= n;
  }
  if (!known.includes(1)) return null;
  // Light travels freely inside one blown area and fades over a hand's shake outside it, so a gloss spot does not
  // take the color of a lamp at the other side of the photo.
  const near = Float32Array.from(known);
  const reach = Math.ceil(Math.max(cw, ch) / 30);
  let frontier = Array.from(known.keys()).filter((ci) => known[ci] === 1);
  for (let far = 0; far < reach && frontier.length > 0; far += 1) {
    const outside: number[] = [];
    for (let i = 0; i < frontier.length; i += 1) {
      const ci = frontier[i]!, cx = ci % cw;
      for (const next of [cx > 0 ? ci - 1 : -1, cx < cw - 1 ? ci + 1 : -1, ci - cw, ci + cw]) {
        if (next < 0 || next >= near.length || near[next]! > 0) continue;
        if (blown[next]) { near[next] = 1 - far / reach; frontier.push(next); } else outside.push(next);
      }
    }
    frontier = outside.filter((ci) => {
      if (near[ci]! > 0) return false;
      near[ci] = 1 - (far + 1) / reach;
      return true;
    });
  }
  return [...sums.map((data) => fillHiddenPlane({ width: cw, height: ch, data }, known).data), near];
}

function fuseExposureBracketLinear(images: readonly RgbaImage[], bracket: BracketInfo, rawStrength: number): RgbaImage {
  const strength = Math.max(0, Math.min(1, Number.isFinite(rawStrength) ? rawStrength : DEFAULT_EXPOSURE_FUSION_STRENGTH));
  const count = images.length;
  const { width, height } = images[0]!;
  const nPix = width * height;
  const { refIdx, relGains, radGains, maxRadGain } = bracket;
  const { cw, ch, scale, maps, noiseFloors } = buildCoarseGhostMaps(images, bracket);

  const datas = images.map((im) => im.data);
  const refD = datas[refIdx]!;

  // Precompute per-frame radiance lookup tables (`SRGB_TO_LIN[v] / radGain[k]`) and de-ghosting prediction LUTs.
  const linGains = radGains.map((g) => {
    const invG = 1 / g;
    return Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[v]! * invG);
  });
  const effGains = radGains.map((g) => Math.min(g, 4.5));
  const effGainsSq = effGains.map((g) => g * g);
  const predSrgbLuts = relGains.map((g) => Uint8Array.from({ length: 256 }, (_, v) => linToSrgbByte(SRGB_TO_LIN[v]! / g)));
  const pixCuts = noiseFloors.map((f) => Math.max(20, f * 3.0 + 13));
  const expectedRefClipAtK = relGains.map((g) => (g > 1.15 ? linToSrgbByte(0.84 / g) : 255));

  const highlightLight = buildHighlightLight(images, bracket, linGains, predSrgbLuts, pixCuts, cw, ch, scale, maps);

  // Frame order by ascending exposure gain for all-clipped highlight fallback.
  const darkestOrder = Array.from({ length: count }, (_, i) => i).sort((a, b) => radGains[a]! - radGains[b]!);

  // Estimate highlight peak in < 3 ms so we can stream directly to `out` with zero 288 MB float planes.
  const yPeak = estimatePeakRadiance(images, bracket, linGains, cw, ch, scale, maps);

  // Calibrate monotonic highlight shoulder and deep-shadow lift from `strength` (0 = natural .. 1 = strong).
  // Purely monotonic per-pixel radiance mapping guarantees 0 px halo width at every strength.
  const knee = 0.56 - strength * 0.24; // 0.56 (natural) -> 0.48 (default 0.35) -> 0.32 (strong)
  const headroom = 1 - knee;
  const compressHighlights = yPeak > 1.02 || strength > 0.4;
  const effectivePeak = Math.max(yPeak, 1 + strength * 1.15);
  const shoulderSpan = Math.max(headroom * 1.05, Math.min(effectivePeak, 5.5) - knee);
  const shoulderSlope = 1 - headroom / shoulderSpan;
  const liftDeepShadows = maxRadGain >= 1.6;
  const shadowLiftMax = 0.08 + strength * 0.80; // 0.08 (natural) -> 0.36 (default 0.35) -> 0.88 (strong)
  const shadowZone = 0.06 + strength * 0.09;    // 0.06 -> 0.09 -> 0.15 linear
  const invShadowZone = 1 / shadowZone;
  const satBoost = strength > 0.45 ? 1 + (strength - 0.45) * 0.18 : 1;

  // Precompute column coarse-grid coordinates once (length `width` instead of `width * height`).
  const cx0Col = new Int32Array(width);
  const cx1Col = new Int32Array(width);
  const fxCol = new Float32Array(width);
  const invScale = 1 / scale;
  const maxCx = cw - 1;
  const maxCy = ch - 1;
  for (let x = 0; x < width; x += 1) {
    const cxF = (x + 0.5) * invScale - 0.5;
    const c0 = cxF <= 0 ? 0 : cxF >= maxCx ? maxCx : cxF | 0;
    cx0Col[x] = c0;
    cx1Col[x] = c0 < maxCx ? c0 + 1 : maxCx;
    const f = cxF - c0;
    fxCol[x] = f <= 0 ? 0 : f >= 1 ? 1 : f;
  }

  const out = new Uint8ClampedArray(nPix * 4);
  const inv255 = 1 / 255;

  for (let y = 0; y < height; y += 1) {
    const cyF = (y + 0.5) * invScale - 0.5;
    const cy0 = cyF <= 0 ? 0 : cyF >= maxCy ? maxCy : cyF | 0;
    const cy1 = cy0 < maxCy ? cy0 + 1 : maxCy;
    const fyRaw = cyF - cy0;
    const fy = fyRaw <= 0 ? 0 : fyRaw >= 1 ? 1 : fyRaw;
    const ify = 1 - fy;
    const cRow0 = cy0 * cw;
    const cRow1 = cy1 * cw;
    const rowBase = y * width;

    // Detect completely static coarse bands once per row so 90–100% of rows skip coarse bilinear lookups.
    let rowAllStatic = true;
    for (let k = 0; k < count && rowAllStatic; k += 1) {
      if (k === refIdx) continue;
      const cm = maps[k]!;
      for (let cx = 0; cx < cw; cx += 1) {
        if (cm[cRow0 + cx]! !== 1 || cm[cRow1 + cx]! !== 1) {
          rowAllStatic = false;
          break;
        }
      }
    }

    for (let x = 0; x < width; x += 1) {
      const p = (rowBase + x) * 4;
      const refA = refD[p + 3]!;
      const refR = refD[p]!, refG = refD[p + 1]!, refB = refD[p + 2]!;
      const refMax = refR > refG ? (refR > refB ? refR : refB) : (refG > refB ? refG : refB);
      const refU = refA >= 128 ? UNCLIP_LUT[refMax]! : 0;
      const refClipped = refA >= 128 && refMax >= 246;
      const refUnclipped = refA >= 128 && refMax < 245;

      let w00 = 0, w10 = 0, w01 = 0, w11 = 0, i00 = 0, i10 = 0, i01 = 0, i11 = 0;
      if (!rowAllStatic) {
        const cx0 = cx0Col[x]!;
        const cx1 = cx1Col[x]!;
        const fx = fxCol[x]!;
        const ifx = 1 - fx;
        w00 = ifx * ify;
        w10 = fx * ify;
        w01 = ifx * fy;
        w11 = fx * fy;
        i00 = cRow0 + cx0;
        i10 = cRow0 + cx1;
        i01 = cRow1 + cx0;
        i11 = cRow1 + cx1;
      }

      let sR = 0, sG = 0, sB = 0, sA = 0, sW = 0;
      let anyOpaque = false;
      let seenDarker = 0;

      for (let k = 0; k < count; k += 1) {
        const d = datas[k]!;
        const ak = d[p + 3]!;
        if (ak === 0) continue;
        anyOpaque = true;
        const rb = d[p]!, gb = d[p + 1]!, bb = d[p + 2]!;
        const vMax = rb > gb ? (rb > bb ? rb : bb) : (gb > bb ? gb : bb);
        const u = vMax <= 220 ? 1 : UNCLIP_LUT[vMax]!;
        const relG = relGains[k]!;
        if (u <= 0) {
          if (relG < 0.85) seenDarker = 1;
          continue;
        }

        let cEff = 1;
        if (k !== refIdx && refA >= 128) {
          // A brighter (+EV) exposure can never recover highlights where ref already clipped.
          if (refClipped && relG > 1.15) continue;
          let c = 1;
          if (!rowAllStatic) {
            const cmap = maps[k]!;
            const c00 = cmap[i00]!;
            c = (c00 === 1 && cmap[i10]! === 1 && cmap[i01]! === 1 && cmap[i11]! === 1)
              ? 1
              : c00 * w00 + cmap[i10]! * w10 + cmap[i01]! * w01 + cmap[i11]! * w11;
            if (c < 0.35) continue;
          }
          const lut = predSrgbLuts[k]!;
          const pr = lut[rb]!, pg = lut[gb]!, pb = lut[bb]!;
          if (refUnclipped && vMax < 245) {
            const dr = pr > refR ? pr - refR : refR - pr;
            const dg = pg > refG ? pg - refG : refG - pg;
            const db = pb > refB ? pb - refB : refB - pb;
            const dp = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
            const cut = pixCuts[k]!;
            if (dp > cut) {
              const t = (dp - cut) / (cut * 0.75);
              c *= 1 / (1 + t * t * t * t);
            }
          } else if (refUnclipped && vMax >= 245 && relG > 1.15) {
            // Near-clipped +EV pixel must agree with ref being near the clip threshold; otherwise a bright mover entered.
            const expRef = expectedRefClipAtK[k]!;
            if (refMax + pixCuts[k]! < expRef) continue;
          } else if (refClipped && relG < 0.85) {
            const dp = mismatchUnderClippedReference(refR, refG, refB, pr, pg, pb);
            const cut = pixCuts[k]!;
            if (dp > cut) {
              const t = (dp - cut) / (cut * 0.75);
              c *= 1 / (1 + t * t * t * t);
            }
          }
          // Steep quartic roll-off + strict threshold when ref is usable prevents high-gain frames from ghosting rims.
          if (c < (refU > 0.05 ? 0.55 : 0.35)) continue;
          if (c < 1) {
            const c2 = c * c;
            cEff = c2 * c2;
          }
        }
        if (relG < 0.85 && cEff > seenDarker) seenDarker = cEff;

        const lg = linGains[k]!;
        const lr = lg[rb]!;
        const lgg = lg[gb]!;
        const lb = lg[bb]!;
        const yEst = 0.2126 * lr + 0.7152 * lgg + 0.0722 * lb;
        const snr = effGainsSq[k]! / (0.025 + effGains[k]! * yEst);
        const uncrush = vMax >= 28 ? 1 : UNCRUSH_LUT[vMax]!;
        const w = u * uncrush * snr * cEff * (ak === 255 ? 1 : ak * inv255);
        sR += lr * w;
        sG += lgg * w;
        sB += lb * w;
        sA += ak * w;
        sW += w;
      }

      if (!anyOpaque) continue;

      if (highlightLight && refU < 1 && refA >= 128 && seenDarker < 1) {
        // A channel the reference still shows sets how bright this pixel is; only the clipped ones are carried on.
        const cx0 = cx0Col[x]!, cx1 = cx1Col[x]!, fx = fxCol[x]!;
        const light = (plane: Float32Array) => (plane[cRow0 + cx0]! * (1 - fx) + plane[cRow0 + cx1]! * fx) * ify
          + (plane[cRow1 + cx0]! * (1 - fx) + plane[cRow1 + cx1]! * fx) * fy;
        const hR = light(highlightLight[0]!), hG = light(highlightLight[1]!), hB = light(highlightLight[2]!), near = light(highlightLight[3]!);
        const lg = linGains[refIdx]!;
        const lr = lg[refR]!, lgg = lg[refG]!, lb = lg[refB]!;
        let shown = 0, around = 0;
        if (refR < 245) { shown += lr; around += hR; }
        if (refG < 245) { shown += lgg; around += hG; }
        if (refB < 245) { shown += lb; around += hB; }
        const s = around > 1e-6 ? shown / around : 1;
        const w = 0.2 * (1 - refU) * (1 - seenDarker);
        sR += (refR < 245 ? lr : lr + Math.max(0, hR * s - lr) * near) * w;
        sG += (refG < 245 ? lgg : lgg + Math.max(0, hG * s - lgg) * near) * w;
        sB += (refB < 245 ? lb : lb + Math.max(0, hB * s - lb) * near) * w;
        sA += refA * w;
        sW += w;
      }

      let r = 0, g = 0, b = 0, a = 0;

      if (sW > 1e-7) {
        const invW = 1 / sW;
        r = sR * invW;
        g = sG * invW;
        b = sB * invW;
        a = Math.min(255, (sA * invW + 0.5) | 0);
      } else {
        // All consistent opaque exposures clipped white at this pixel: pick the darkest consistent opaque frame.
        let picked = refA > 0 ? refIdx : -1;
        for (let oi = 0; oi < count; oi += 1) {
          const k = darkestOrder[oi]!;
          if (datas[k]![p + 3]! === 0) continue;
          if (k === refIdx || refA < 128 || rowAllStatic) { picked = k; break; }
          const cmap = maps[k]!;
          const c = cmap[i00]! * w00 + cmap[i10]! * w10 + cmap[i01]! * w01 + cmap[i11]! * w11;
          if (c >= 0.40) { picked = k; break; }
        }
        if (picked >= 0) {
          const d = datas[picked]!;
          const lg = linGains[picked]!;
          r = lg[d[p]!]!;
          g = lg[d[p + 1]!]!;
          b = lg[d[p + 2]!]!;
          a = d[p + 3]!;
        }
      }

      if (a === 0) continue;

      const yLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let yOut = yLin;
      if (compressHighlights && yLin > knee) {
        const t = yLin - knee;
        yOut = knee + (headroom * t) / (headroom + t * shoulderSlope);
      } else if (liftDeepShadows && yLin > 0 && yLin < shadowZone) {
        const t = (shadowZone - yLin) * invShadowZone;
        yOut = yLin * (1 + shadowLiftMax * t * t);
      }
      if (yLin > 1e-6 && yOut !== yLin) {
        const s = yOut / yLin;
        r *= s; g *= s; b *= s;
      }
      if (satBoost > 1) {
        r = yOut + (r - yOut) * satBoost;
        g = yOut + (g - yOut) * satBoost;
        b = yOut + (b - yOut) * satBoost;
        if (r < 0) r = 0;
        if (g < 0) g = 0;
        if (b < 0) b = 0;
      }
      // Preserve hue when a saturated highlight channel exceeds 1.0 by compressing excess toward yOut.
      const cMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (cMax > 1) {
        const base = yOut < 0.995 ? yOut : 0.995;
        const keep = (1 - base) / Math.max(1e-6, cMax - base);
        r = base + (r - base) * keep;
        g = base + (g - base) * keep;
        b = base + (b - base) * keep;
      }
      out[p] = linToSrgbByte(r);
      out[p + 1] = linToSrgbByte(g);
      out[p + 2] = linToSrgbByte(b);
      out[p + 3] = a;
    }
  }

  return { width, height, data: out };
}

/**
 * Applies compatible Natural-to-Strong tone balance to the Mertens fallback so small-EV or
 * heavily tone-curved stacks still respond smoothly to the Tone balance slider.
 * At `DEFAULT_EXPOSURE_FUSION_STRENGTH` (0.35), returns the Mertens blend unchanged.
 */
function applyMertensToneBalance(mertens: RgbaImage, reference: RgbaImage, rawStrength: number): RgbaImage {
  const strength = Math.max(0, Math.min(1, Number.isFinite(rawStrength) ? rawStrength : DEFAULT_EXPOSURE_FUSION_STRENGTH));
  const delta = strength - DEFAULT_EXPOSURE_FUSION_STRENGTH;
  if (Math.abs(delta) < 1e-4) return mertens;

  const { width, height, data } = mertens;
  const out = new Uint8ClampedArray(data.length);
  const refD = reference.data;
  const canMixRef = delta < 0 && reference.width === width && reference.height === height;
  const refMix = canMixRef ? Math.min(0.55, (-delta / DEFAULT_EXPOSURE_FUSION_STRENGTH) * 0.55) : 0;
  const posT = delta > 0 ? delta / (1 - DEFAULT_EXPOSURE_FUSION_STRENGTH) : 0;
  const shadowLift = posT * 0.55;
  const shadowZone = 0.14;
  const invShadowZone = 1 / shadowZone;
  const knee = 0.62 - posT * 0.16;
  const headroom = 1 - knee;
  const shoulderSlope = posT * 0.42;
  const satBoost = 1 + posT * 0.12;

  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3]!;
    if (a === 0) continue;
    let r = SRGB_TO_LIN[data[p]!]!;
    let g = SRGB_TO_LIN[data[p + 1]!]!;
    let b = SRGB_TO_LIN[data[p + 2]!]!;
    if (refMix > 0 && refD[p + 3]! >= 128) {
      const keep = 1 - refMix;
      r = r * keep + SRGB_TO_LIN[refD[p]!]! * refMix;
      g = g * keep + SRGB_TO_LIN[refD[p + 1]!]! * refMix;
      b = b * keep + SRGB_TO_LIN[refD[p + 2]!]! * refMix;
    } else if (posT > 0) {
      const yLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let yOut = yLin;
      if (yLin > knee) {
        const t = yLin - knee;
        yOut = knee + (headroom * t) / (headroom + t * shoulderSlope);
      } else if (yLin > 0 && yLin < shadowZone) {
        const t = (shadowZone - yLin) * invShadowZone;
        yOut = yLin * (1 + shadowLift * t * t);
      }
      if (yLin > 1e-6 && yOut !== yLin) {
        const s = yOut / yLin;
        r *= s; g *= s; b *= s;
      }
      r = Math.max(0, yOut + (r - yOut) * satBoost);
      g = Math.max(0, yOut + (g - yOut) * satBoost);
      b = Math.max(0, yOut + (b - yOut) * satBoost);
      const cMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (cMax > 1) {
        const base = yOut < 0.995 ? yOut : 0.995;
        const keep = (1 - base) / Math.max(1e-6, cMax - base);
        r = base + (r - base) * keep;
        g = base + (g - base) * keep;
        b = base + (b - base) * keep;
      }
    }
    out[p] = linToSrgbByte(r);
    out[p + 1] = linToSrgbByte(g);
    out[p + 2] = linToSrgbByte(b);
    out[p + 3] = a;
  }
  return { width, height, data: out };
}

/**
 * Fuse 2–8 aligned, document-sized exposures into one image.
 * Throws `MergeInputError` on a bad input set.
 */
export function fuseExposures(images: readonly RgbaImage[], options: ExposureFusionOptions = {}): RgbaImage {
  assertMergeInputs(images);
  const strength = options.strength ?? DEFAULT_EXPOSURE_FUSION_STRENGTH;
  const bracket = detectExposureBracket(images);
  if (bracket) return fuseExposureBracketLinear(images, bracket, strength);
  const mertens = blendImagesByWeightMaps(images, (i) => exposureFusionWeights(images[i]!));
  return applyMertensToneBalance(mertens, images[selectMiddleExposureIndex(images)]!, strength);
}
