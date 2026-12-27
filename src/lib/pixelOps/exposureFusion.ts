/**
 * Exposure Fusion — combines 2–8 aligned exposures into one natural, low-noise photo.
 *
 * When the stack forms a consistent camera exposure bracket (distinct global linear
 * exposure ratios measured from unclipped midtones), fusion reconstructs de-ghosted
 * linear scene radiance anchored to the middle exposure:
 *   1. Reference-consistent de-ghosting suppresses moving objects in darker/brighter shots.
 *   2. SNR-weighted linear radiance reconstruction draws clean shadows from longer
 *      exposures and unclipped highlights from shorter exposures without single-channel
 *      hue shifts.
 *   3. A smooth monotonic chromaticity-preserving shoulder rolls recovered highlights
 *      above midtones into display range without gray compression or edge halos.
 *
 * Non-bracket stacks (synthetic masks or matched-exposure blends) keep the Mertens,
 * Kautz & Van Reeth (2007) Laplacian-pyramid weight blend (`exposureFusionWeights`).
 *
 * Pure, deterministic, no GPU. Dynamically imported so it never enters the boot bundle.
 */

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import {
  assertMergeInputs,
  blendImagesByWeightMaps,
  gaussianBlurPlane,
  laplacian3x3,
  maxFilter3x3,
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

const BYTE_TO_UNIT_F64 = Float64Array.from({ length: 256 }, (_, v) => v / 255);
const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
const LIN_LUT_SIZE = 8192;
const LIN_TO_SRGB = Uint8Array.from({ length: LIN_LUT_SIZE + 1 }, (_, i) =>
  Math.round(linearToSrgbChannel(i / LIN_LUT_SIZE) * 255));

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
 * the brighter overexposed frame. Matches `pickMiddleExposureIndex` in `photoAlign.ts`.
 */
export function selectMiddleExposureIndex(images: readonly RgbaImage[]): number {
  if (images.length <= 1) return 0;
  const nPix = images[0]!.width * images[0]!.height;
  const stride = Math.max(1, Math.floor(nPix / 5000));
  const means = images.map((img, index) => {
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
    if (mad > 0.26) return null;
    // Verify global per-channel exposure ratios agree (rules out pure color-cast/hue flips).
    for (let c = 0; c < 3; c += 1) {
      const cl = chanLogs[c]!;
      if (cl.length >= 32) {
        cl.sort((a, b) => a - b);
        if (Math.abs(cl[cl.length >> 1]! - med) > 0.35) return null;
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

function linToSrgbByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LIN_TO_SRGB[(v * LIN_LUT_SIZE + 0.5) | 0]!;
}

/**
 * Builds coarse reference-consistency maps (`1` = consistent static scene, `0` = moving object)
 * for every non-reference exposure. Uses WASM-accelerated `gaussianBlurPlane` for smooth masks.
 */
function buildCoarseGhostMaps(
  images: readonly RgbaImage[],
  bracket: BracketInfo,
): { readonly cw: number; readonly ch: number; readonly scale: number; readonly maps: readonly (Float32Array | null)[]; readonly noiseFloors: readonly number[] } {
  const { width, height } = images[0]!;
  const scale = Math.max(2, Math.min(8, Math.round(Math.max(width, height) / 480) || 2));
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
          linR[ci] = sr / n; linG[ci] = sg / n; linB[ci] = sb / n;
          valid[ci] = 1;
          clipFrac[ci] = clip / n;
          crushFrac[ci] = crush / n;
        }
      }
    }
    return { linR, linG, linB, valid, clipFrac, crushFrac };
  });

  const refC = coarse[bracket.refIdx]!;
  const maps: (Float32Array | null)[] = new Array<Float32Array | null>(images.length).fill(null);
  const noiseFloors = new Array<number>(images.length).fill(6);

  for (let k = 0; k < images.length; k += 1) {
    if (k === bracket.refIdx) continue;
    const curC = coarse[k]!;
    const g = bracket.relGains[k]!;
    const invG = 1 / g;
    const rawDiff = new Float32Array(cells);
    const statDiffs: number[] = [];
    const expectedRefWhenKClipped = g > 1.15 ? linToSrgbByte(0.86 * invG) : 255;

    for (let ci = 0; ci < cells; ci += 1) {
      if (!refC.valid[ci] || !curC.valid[ci]) continue;
      const rR = linToSrgbByte(refC.linR[ci]!), rG = linToSrgbByte(refC.linG[ci]!), rB = linToSrgbByte(refC.linB[ci]!);
      const pR = linToSrgbByte(curC.linR[ci]! * invG), pG = linToSrgbByte(curC.linG[ci]! * invG), pB = linToSrgbByte(curC.linB[ci]! * invG);
      const refClip = refC.clipFrac[ci]! >= 0.35;
      const kClip = curC.clipFrac[ci]! >= 0.35;
      const refCrush = refC.crushFrac[ci]! >= 0.5;
      const kCrush = curC.crushFrac[ci]! >= 0.5;

      let diff = 0;
      if (!refClip && !kClip && !refCrush && !kCrush) {
        diff = Math.max(Math.abs(pR - rR), Math.abs(pG - rG), Math.abs(pB - rB));
        statDiffs.push(diff);
      } else if (refClip && !kClip && g < 0.85) {
        // Ref is clipped white; a darker moving object in the -EV frame will predict well below white.
        diff = Math.max(0, 234 - Math.min(pR, pG, pB));
      } else if (refClip && g > 1.15) {
        // A brighter (+EV) shot must also be clipped white wherever ref already clipped; any unclipped darker pixel is a mover.
        const kMin = Math.min(linToSrgbByte(curC.linR[ci]!), linToSrgbByte(curC.linG[ci]!), linToSrgbByte(curC.linB[ci]!));
        if (kMin < 245) diff = 255 - kMin;
      } else if (kClip && !refClip && g > 1.15) {
        // +EV frame is clipped; if ref is much darker than the +EV clip threshold, a bright object moved in.
        diff = Math.max(0, expectedRefWhenKClipped - Math.max(rR, rG, rB));
      } else if (kCrush && !refCrush && g < 0.85) {
        const expectedMinRef = linToSrgbByte(0.012 * invG);
        if (Math.max(rR, rG, rB) > expectedMinRef + 35) diff = Math.max(rR, rG, rB) - expectedMinRef - 20;
      } else if (refCrush && !kCrush && g > 1.15) {
        const maxPred = Math.max(pR, pG, pB);
        if (maxPred > 42) diff = maxPred - 28;
      }
      rawDiff[ci] = diff;
    }

    statDiffs.sort((a, b) => a - b);
    const floor = statDiffs.length >= 24 ? Math.max(3, Math.min(18, statDiffs[statDiffs.length >> 1]!)) : 6;
    noiseFloors[k] = floor;
    const thresh = Math.max(16, floor * 3.0 + 11);
    const ghost = new Float32Array(cells);
    for (let ci = 0; ci < cells; ci += 1) {
      const d = rawDiff[ci]!;
      if (d > thresh) ghost[ci] = Math.min(1, (d - thresh) / Math.max(10, thresh * 0.65));
    }
    const dilated = maxFilter3x3(ghost, cw, ch);
    const smoothed = gaussianBlurPlane({ width: cw, height: ch, data: dilated }, 1.4).data;
    const consistency = new Float32Array(cells);
    for (let ci = 0; ci < cells; ci += 1) {
      consistency[ci] = Math.max(0, Math.min(1, 1 - smoothed[ci]! * 1.15));
    }
    maps[k] = consistency;
  }

  return { cw, ch, scale, maps, noiseFloors };
}

function fuseExposureBracketLinear(images: readonly RgbaImage[], bracket: BracketInfo): RgbaImage {
  const count = images.length;
  const { width, height } = images[0]!;
  const nPix = width * height;
  const { refIdx, relGains, radGains, maxRadGain } = bracket;
  const { cw, ch, scale, maps, noiseFloors } = buildCoarseGhostMaps(images, bracket);

  const invRadGains = radGains.map((g) => 1 / g);
  const radGSq = radGains.map((g) => g * g);
  const datas = images.map((im) => im.data);
  const refD = datas[refIdx]!;

  // Precompute pixel-level exposure-compensated sRGB lookup tables (relative to refIdx) for de-ghosting.
  const predSrgbLuts = relGains.map((g) => Uint8Array.from({ length: 256 }, (_, v) => linToSrgbByte(SRGB_TO_LIN[v]! / g)));
  const pixCuts = noiseFloors.map((f) => Math.max(30, f * 4.5 + 22));

  // Reconstructed linear radiance planes (only 3 Float32 planes + alpha + 1-bit clipped-fallback mask).
  const radR = new Float32Array(nPix);
  const radG = new Float32Array(nPix);
  const radB = new Float32Array(nPix);
  const outA = new Uint8Array(nPix);
  const clippedFallback = new Uint8Array((nPix + 7) >> 3);

  // Frame order by ascending exposure gain for all-clipped highlight fallback.
  const darkestOrder = Array.from({ length: count }, (_, i) => i).sort((a, b) => radGains[a]! - radGains[b]!);
  const darkestGain = radGains[darkestOrder[0]!]!;

  for (let y = 0; y < height; y += 1) {
    const cyF = (y + 0.5) / scale - 0.5;
    const cy0 = Math.max(0, Math.min(ch - 1, Math.floor(cyF)));
    const cy1 = Math.min(ch - 1, cy0 + 1);
    const fy = Math.max(0, Math.min(1, cyF - cy0));
    const cRow0 = cy0 * cw, cRow1 = cy1 * cw;
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const p = idx * 4;
      const refA = refD[p + 3]!;
      const refR = refD[p]!, refG = refD[p + 1]!, refB = refD[p + 2]!;
      const refMax = refR > refG ? (refR > refB ? refR : refB) : (refG > refB ? refG : refB);
      const refMin = refR < refG ? (refR < refB ? refR : refB) : (refG < refB ? refG : refB);
      const refReliable = refA >= 128 && refMax < 245 && refMin > 10;
      const refClipped = refA >= 128 && refMax >= 246;

      const cxF = (x + 0.5) / scale - 0.5;
      const cx0 = Math.max(0, Math.min(cw - 1, Math.floor(cxF)));
      const cx1 = Math.min(cw - 1, cx0 + 1);
      const fx = Math.max(0, Math.min(1, cxF - cx0));
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;

      let sR = 0, sG = 0, sB = 0, sA = 0, sW = 0, anyOpaque = false;

      for (let k = 0; k < count; k += 1) {
        const d = datas[k]!;
        const ak = d[p + 3]!;
        if (ak === 0) continue;
        anyOpaque = true;
        const rb = d[p]!, gb = d[p + 1]!, bb = d[p + 2]!;
        const vMax = rb > gb ? (rb > bb ? rb : bb) : (gb > bb ? gb : bb);
        const u = UNCLIP_LUT[vMax]!;
        if (u <= 0) continue;

        let c = 1;
        if (k !== refIdx && refA >= 128) {
          // A brighter (+EV) exposure can never recover highlights where ref already clipped.
          if (refClipped && relGains[k]! > 1.15) continue;
          const cmap = maps[k]!;
          c = cmap[cRow0 + cx0]! * w00 + cmap[cRow0 + cx1]! * w10 + cmap[cRow1 + cx0]! * w01 + cmap[cRow1 + cx1]! * w11;
          if (c < 0.2) continue;
          const lut = predSrgbLuts[k]!;
          const pr = lut[rb]!, pg = lut[gb]!, pb = lut[bb]!;
          if (refReliable && vMax < 245 && (rb > 10 || gb > 10 || bb > 10)) {
            const dp = Math.max(Math.abs(pr - refR), Math.abs(pg - refG), Math.abs(pb - refB));
            const cut = pixCuts[k]!;
            if (dp > cut) {
              const t = (dp - cut) / cut;
              c *= 1 / (1 + t * t * t * t);
            }
          } else if (refClipped && relGains[k]! < 0.85) {
            const pMin = pr < pg ? (pr < pb ? pr : pb) : (pg < pb ? pg : pb);
            if (pMin < 228) {
              const t = (228 - pMin) / 22;
              c *= 1 / (1 + t * t * t * t);
            }
          }
          // Hard-drop strongly rejected ghosts so they can never win normalization when ref clipped (`u_ref = 0`).
          if (c < 0.25) continue;
        }

        const invG = invRadGains[k]!;
        const lr = SRGB_TO_LIN[rb]! * invG;
        const lg = SRGB_TO_LIN[gb]! * invG;
        const lb = SRGB_TO_LIN[bb]! * invG;
        const yEst = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        // Inverse-variance weight: longer unclipped exposures dominate shadows (~g^2), midtones blend for lower noise.
        const snr = radGSq[k]! / (0.025 + radGains[k]! * yEst);
        const w = u * UNCRUSH_LUT[vMax]! * snr * c * (ak / 255);
        sR += lr * w; sG += lg * w; sB += lb * w; sA += ak * w; sW += w;
      }

      if (!anyOpaque) continue;

      if (sW > 1e-7) {
        const invW = 1 / sW;
        radR[idx] = sR * invW;
        radG[idx] = sG * invW;
        radB[idx] = sB * invW;
        outA[idx] = Math.min(255, (sA * invW + 0.5) | 0);
      } else {
        // All consistent opaque exposures clipped white at this pixel: pick the darkest consistent opaque frame.
        let picked = refA > 0 ? refIdx : -1;
        for (const k of darkestOrder) {
          if (datas[k]![p + 3]! === 0) continue;
          if (k === refIdx || refA < 128) { picked = k; break; }
          const cmap = maps[k]!;
          const c = cmap[cRow0 + cx0]! * w00 + cmap[cRow0 + cx1]! * w10 + cmap[cRow1 + cx0]! * w01 + cmap[cRow1 + cx1]! * w11;
          if (c >= 0.25) { picked = k; break; }
        }
        if (picked >= 0) {
          const d = datas[picked]!;
          const invG = invRadGains[picked]!;
          radR[idx] = SRGB_TO_LIN[d[p]!]! * invG;
          radG[idx] = SRGB_TO_LIN[d[p + 1]!]! * invG;
          radB[idx] = SRGB_TO_LIN[d[p + 2]!]! * invG;
          outA[idx] = d[p + 3]!;
          // When a darker exposure was rejected (e.g. a moving object crossing a clipped bright sky
          // in -2 EV), `picked` is saturated below the true highlight radiance; flag it so the
          // highlight shoulder does not compress its clipped ceiling down to a gray cutout.
          if (radGains[picked]! > darkestGain * 1.15) {
            clippedFallback[idx >> 3] = clippedFallback[idx >> 3]! | (1 << (idx & 7));
          }
        }
      }
    }
  }

  // Find robust peak radiance (99.6th percentile) to calibrate the monotonic highlight shoulder.
  const ySamples: number[] = [];
  const yStride = Math.max(1, Math.floor(nPix / 16_000));
  for (let i = 0; i < nPix; i += yStride) {
    if (outA[i] === 0 || (clippedFallback[i >> 3]! & (1 << (i & 7))) !== 0) continue;
    ySamples.push(0.2126 * radR[i]! + 0.7152 * radG[i]! + 0.0722 * radB[i]!);
  }
  ySamples.sort((a, b) => a - b);
  const yPeak = ySamples.length > 0 ? ySamples[Math.min(ySamples.length - 1, Math.floor(ySamples.length * 0.996))]! : 1;

  const knee = 0.48;
  const headroom = 1 - knee;
  const compressHighlights = yPeak > 1.02;
  const shoulderSpan = Math.max(headroom * 1.05, Math.min(yPeak, 5.0) - knee);
  const shoulderSlope = 1 - headroom / shoulderSpan;
  const liftDeepShadows = maxRadGain >= 1.8;

  const out = new Uint8ClampedArray(nPix * 4);
  for (let i = 0, p = 0; i < nPix; i += 1, p += 4) {
    const a = outA[i]!;
    if (a === 0) continue;
    let r = radR[i]!, g = radG[i]!, b = radB[i]!;
    if ((clippedFallback[i >> 3]! & (1 << (i & 7))) !== 0) {
      // Keep the clipped fallback at the display white ceiling (preserving any unclipped channel hue).
      const cMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (cMax > 1) {
        const inv = 1 / cMax;
        r *= inv; g *= inv; b *= inv;
      }
      out[p] = linToSrgbByte(r);
      out[p + 1] = linToSrgbByte(g);
      out[p + 2] = linToSrgbByte(b);
      out[p + 3] = a;
      continue;
    }
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let yOut = y;
    if (compressHighlights && y > knee) {
      const t = y - knee;
      yOut = knee + (headroom * t) / (headroom + t * shoulderSlope);
    } else if (liftDeepShadows && y > 0 && y < 0.1) {
      const t = (0.1 - y) / 0.1;
      yOut = y * (1 + 0.42 * t * t);
    }
    if (y > 1e-6 && yOut !== y) {
      const s = yOut / y;
      r *= s; g *= s; b *= s;
    }
    // Preserve hue when a saturated highlight channel exceeds 1.0 by compressing excess toward yOut.
    const cMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
    if (cMax > 1) {
      const base = Math.min(0.995, yOut);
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

  return { width, height, data: out };
}

/**
 * Fuse 2–8 aligned, document-sized exposures into one image.
 * Throws `MergeInputError` on a bad input set.
 */
export function fuseExposures(images: readonly RgbaImage[]): RgbaImage {
  assertMergeInputs(images);
  const bracket = detectExposureBracket(images);
  if (bracket) return fuseExposureBracketLinear(images, bracket);
  return blendImagesByWeightMaps(images, (i) => exposureFusionWeights(images[i]!));
}
