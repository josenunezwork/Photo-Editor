/**
 * Sub-pixel (<= 0.1 px) 8-DOF homography refinement directly on native full-resolution patches,
 * plus end-to-end pair alignment (`alignPhotoPair`).
 *
 * Uses Variable Projection: at each iteration, per-patch robust photometric `(gain, bias)` is solved
 * in closed form (handling HDR brackets, uneven shadows, and exposure drift), followed by a damped
 * Cauchy-weighted 8x8 Levenberg-Marquardt step in centered normalized homography coordinates.
 * On old-vs-new photo pairs with weak photometric ZNCC, refines on gradient-magnitude outlines instead.
 *
 * Never allocates full-resolution float copies: only <= 24 small 64x64 patches live in memory (< 1 MB).
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import {
  blur5,
  extractAlignFeatures,
  isSaneHomography,
  matchFeaturePair,
  multiplyHomography,
  rescaleHomography,
  rgbaToWorkingGray,
  type FeatureSet,
  type GrayFloatImage,
  type PairwiseMatchResult,
  type PointMatch,
} from './featureMatch';
import { solveLinearSystem } from './linearSystem';

export interface PairAlignmentResult {
  readonly aligned: boolean;
  /** Forward homography mapping `src` full-res pixels `(u, v)` -> `ref` full-res pixels `(x, y)`. */
  readonly forwardH: Homography;
  /** Backward homography mapping `ref` full-res pixels `(x, y)` -> `src` full-res pixels `(u, v)`. */
  readonly backwardH: Homography;
  readonly inlierCount: number;
  readonly overlapFraction: number;
  readonly overlapZncc: number;
  readonly edgeAgreement: number;
  /** True when the photo was already pixel-aligned (< 0.05 px max corner shift). */
  readonly isIdentity: boolean;
  /** Plain diagnostic reason when `aligned` is false. */
  readonly reason: 'ok' | 'too-little-overlap' | 'not-same-place' | 'too-few-features';
}

export const IDENTITY_HOMOGRAPHY: Homography = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);

/** Maximum displacement of any source corner under `forwardH` relative to identity. */
export function maxCornerDisplacement(forwardH: Homography, width: number, height: number): number {
  const corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  let maxD = 0;
  for (const c of corners) {
    const p = applyHomography(forwardH, c);
    if (!p) return Infinity;
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d > maxD) maxD = d;
  }
  return maxD;
}

interface PatchData {
  readonly refData: Float32Array;
  readonly refW: number;
  readonly refH: number;
  readonly refX0: number;
  readonly refY0: number;
  readonly srcData: Float32Array;
  readonly srcW: number;
  readonly srcH: number;
  readonly srcX0: number;
  readonly srcY0: number;
}

function extractLumaPatchFromRgba(
  img: RgbaImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Float32Array {
  const out = new Float32Array(w * h);
  const { data, width } = img;
  const inv255 = 1 / 255;
  for (let y = 0; y < h; y += 1) {
    const srcRow = (y0 + y) * width + x0;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = (srcRow + x) * 4;
      out[dstRow + x] = (0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!) * inv255;
    }
  }
  return out;
}

function toOutlinePatch(data: Float32Array, w: number, h: number): Float32Array {
  const blurred = blur5({ data, width: w, height: h }).data;
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const idx = row + x;
      const dx = (blurred[idx + 1]! - blurred[idx - 1]!) * 0.5;
      const dy = (blurred[idx + w]! - blurred[idx - w]!) * 0.5;
      out[idx] = Math.hypot(dx, dy);
    }
  }
  return out;
}

function samplePatchBilinearWithGrad(
  data: Float32Array,
  w: number,
  h: number,
  u: number,
  v: number,
  out: Float64Array,
): boolean {
  if (u < 1 || v < 1 || u >= w - 2 || v >= h - 2) return false;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const idx = y0 * w + x0;
  const v00 = data[idx]!;
  const v10 = data[idx + 1]!;
  const v01 = data[idx + w]!;
  const v11 = data[idx + w + 1]!;
  out[0] = (v00 + (v10 - v00) * fx) * (1 - fy) + (v01 + (v11 - v01) * fx) * fy;

  const gx00 = (data[idx + 1]! - data[idx - 1]!) * 0.5;
  const gx10 = (data[idx + 2]! - data[idx]!) * 0.5;
  const gx01 = (data[idx + w + 1]! - data[idx + w - 1]!) * 0.5;
  const gx11 = (data[idx + w + 2]! - data[idx + w]!) * 0.5;
  const gy00 = (data[idx + w]! - data[idx - w]!) * 0.5;
  const gy10 = (data[idx + w + 1]! - data[idx - w + 1]!) * 0.5;
  const gy01 = (data[idx + 2 * w]! - data[idx]!) * 0.5;
  const gy11 = (data[idx + 2 * w + 1]! - data[idx + 1]!) * 0.5;
  out[1] = (gx00 + (gx10 - gx00) * fx) * (1 - fy) + (gx01 + (gx11 - gx01) * fx) * fy;
  out[2] = (gy00 + (gy10 - gy00) * fx) * (1 - fy) + (gy01 + (gy11 - gy01) * fx) * fy;
  return true;
}

function samplePatchBilinear(data: Float32Array, w: number, h: number, u: number, v: number): number {
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const idx = y0 * w + x0;
  const top = data[idx]! + (data[idx + 1]! - data[idx]!) * fx;
  const bot = data[idx + w]! + (data[idx + w + 1]! - data[idx + w]!) * fx;
  return top + (bot - top) * fy;
}

/**
 * Picks up to `maxPatches` well-distributed full-res patches anchored near RANSAC inliers so
 * changed/added objects are skipped automatically while covering the full overlap span.
 */
function buildFullResPatches(
  refImg: RgbaImage,
  srcImg: RgbaImage,
  backwardH: Homography,
  inliersRefSpace: readonly { readonly x: number; readonly y: number }[],
  useOutlineMode: boolean,
  maxPatches = 24,
): PatchData[] {
  const refW = refImg.width;
  const refH = refImg.height;
  const srcW = srcImg.width;
  const srcH = srcImg.height;
  const patchSide = Math.max(24, Math.min(64, Math.floor(Math.min(refW, refH) / 6)));
  const half = patchSide >> 1;
  const margin = Math.max(10, Math.min(20, Math.round(patchSide * 0.35)));

  // Stratify candidates onto a 6x4 spatial grid across the reference frame.
  const gx = 6;
  const gy = 4;
  const gridBuckets: { x: number; y: number }[][] = Array.from({ length: gx * gy }, () => []);
  for (const pt of inliersRefSpace) {
    if (pt.x < half + 4 || pt.x >= refW - half - 4 || pt.y < half + 4 || pt.y >= refH - half - 4) continue;
    const cx = Math.min(gx - 1, Math.max(0, Math.floor((pt.x / refW) * gx)));
    const cy = Math.min(gy - 1, Math.max(0, Math.floor((pt.y / refH) * gy)));
    gridBuckets[cy * gx + cx]!.push(pt);
  }
  // Fill empty cells with grid centers so even sparse inlier distributions get full-frame coverage.
  for (let cy = 0; cy < gy; cy += 1) {
    for (let cx = 0; cx < gx; cx += 1) {
      const bucket = gridBuckets[cy * gx + cx]!;
      if (bucket.length === 0) {
        const px = Math.round(((cx + 0.5) / gx) * refW);
        const py = Math.round(((cy + 0.5) / gy) * refH);
        if (px >= half + 4 && px < refW - half - 4 && py >= half + 4 && py < refH - half - 4) {
          bucket.push({ x: px, y: py });
        }
      }
    }
  }

  const patches: PatchData[] = [];
  for (let round = 0; round < 2 && patches.length < maxPatches; round += 1) {
    for (let cell = 0; cell < gridBuckets.length && patches.length < maxPatches; cell += 1) {
      const pt = gridBuckets[cell]![round];
      if (!pt) continue;
      const rx0 = Math.max(0, Math.min(refW - patchSide, Math.round(pt.x - half)));
      const ry0 = Math.max(0, Math.min(refH - patchSide, Math.round(pt.y - half)));

      // Project all 4 corners of the reference patch into source pixels to find its exact source bounding box.
      const corners = [
        applyHomography(backwardH, { x: rx0, y: ry0 }),
        applyHomography(backwardH, { x: rx0 + patchSide, y: ry0 }),
        applyHomography(backwardH, { x: rx0 + patchSide, y: ry0 + patchSide }),
        applyHomography(backwardH, { x: rx0, y: ry0 + patchSide }),
      ];
      if (corners.some((c) => c === null)) continue;
      let minU = Infinity; let maxU = -Infinity;
      let minV = Infinity; let maxV = -Infinity;
      for (const c of corners) {
        if (c!.x < minU) minU = c!.x;
        if (c!.x > maxU) maxU = c!.x;
        if (c!.y < minV) minV = c!.y;
        if (c!.y > maxV) maxV = c!.y;
      }
      const sx0 = Math.floor(minU) - margin;
      const sy0 = Math.floor(minV) - margin;
      const sx1 = Math.ceil(maxU) + margin;
      const sy1 = Math.ceil(maxV) + margin;
      if (sx0 < 0 || sy0 < 0 || sx1 > srcW || sy1 > srcH) continue;
      const sw = sx1 - sx0;
      const sh = sy1 - sy0;
      if (sw < 12 || sh < 12 || sw > 240 || sh > 240) continue;

      let refData = extractLumaPatchFromRgba(refImg, rx0, ry0, patchSide, patchSide);
      let srcData = extractLumaPatchFromRgba(srcImg, sx0, sy0, sw, sh);

      // Skip flat / textureless patches (sky, blank wall).
      let mean = 0;
      for (let i = 0; i < refData.length; i += 1) mean += refData[i]!;
      mean /= refData.length;
      let variance = 0;
      for (let i = 0; i < refData.length; i += 1) {
        const d = refData[i]! - mean;
        variance += d * d;
      }
      if (variance / refData.length < 2.5e-4) continue;

      if (useOutlineMode) {
        refData = toOutlinePatch(refData, patchSide, patchSide);
        srcData = toOutlinePatch(srcData, sw, sh);
      }

      // Skip patches where ref and src strongly disagree (e.g., an added/moved object).
      let sR = 0; let sS = 0; let sRR = 0; let sSS = 0; let sRS = 0; let n = 0;
      for (let py = 2; py < patchSide - 2; py += 2) {
        const gyPos = ry0 + py;
        const rRow = py * patchSide;
        for (let px = 2; px < patchSide - 2; px += 2) {
          const gxPos = rx0 + px;
          const w = backwardH[6] * gxPos + backwardH[7] * gyPos + backwardH[8];
          if (w <= 1e-6) continue;
          const lu = (backwardH[0] * gxPos + backwardH[1] * gyPos + backwardH[2]) / w - sx0;
          const lv = (backwardH[3] * gxPos + backwardH[4] * gyPos + backwardH[5]) / w - sy0;
          if (lu < 1 || lv < 1 || lu >= sw - 2 || lv >= sh - 2) continue;
          const rv = refData[rRow + px]!;
          const sv = samplePatchBilinear(srcData, sw, sh, lu, lv);
          if (!useOutlineMode && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
          sR += rv; sS += sv; sRR += rv * rv; sSS += sv * sv; sRS += rv * sv; n += 1;
        }
      }
      if (n < 32) continue;
      const vR = sRR / n - (sR / n) ** 2;
      const vS = sSS / n - (sS / n) ** 2;
      if (vR < 1e-6 || vS < 1e-6) continue;
      const patchCorr = (sRS / n - (sR / n) * (sS / n)) / Math.sqrt(vR * vS);
      if (patchCorr < (useOutlineMode ? 0.20 : 0.30)) continue;

      patches.push({ refData, refW: patchSide, refH: patchSide, refX0: rx0, refY0: ry0, srcData, srcW: sw, srcH: sh, srcX0: sx0, srcY0: sy0 });
    }
  }
  return patches;
}

/**
 * Refines `backwardH` (`ref -> src`) directly on full-resolution patches using centered normalized
 * homography coordinates and Variable Projection per-patch `(gain, bias)` with Cauchy IRLS.
 */
export function refineHomographySubpixel(
  refImg: RgbaImage,
  srcImg: RgbaImage,
  initialBackwardH: Homography,
  inliersRefSpace: readonly { readonly x: number; readonly y: number }[],
  useOutlineMode = false,
  iterations = 12,
): Homography {
  const patches = buildFullResPatches(refImg, srcImg, initialBackwardH, inliersRefSpace, useOutlineMode);
  if (patches.length < 4) return initialBackwardH;

  const refW = refImg.width;
  const refH = refImg.height;
  const srcW = srcImg.width;
  const srcH = srcImg.height;
  const rcx = refW * 0.5;
  const rcy = refH * 0.5;
  const scx = srcW * 0.5;
  const scy = srcH * 0.5;
  const invR = 1 / Math.max(1, Math.hypot(rcx, rcy));

  // Reparameterize in centered, radius-normalized reference coordinates -> centered source pixels:
  //   u_c = (h0*nx + h1*ny + h2) / (h6*nx + h7*ny + 1)
  //   v_c = (h3*nx + h4*ny + h5) / (h6*nx + h7*ny + 1)
  // where nx = (x - rcx) * invR, ny = (y - rcy) * invR, and u = u_c + scx, v = v_c + scy.
  const TrefInv: Homography = [1 / invR, 0, rcx, 0, 1 / invR, rcy, 0, 0, 1];
  const Tsrc: Homography = [1, 0, -scx, 0, 1, -scy, 0, 0, 1];
  const centered = multiplyHomography(Tsrc, multiplyHomography(initialBackwardH, TrefInv));
  if (Math.abs(centered[8]) < 1e-10) return initialBackwardH;
  const h = Float64Array.from(centered, (v) => v / centered[8]);

  const toPixelBackwardH = (vec: Float64Array): Homography => {
    const Tref: Homography = [invR, 0, -rcx * invR, 0, invR, -rcy * invR, 0, 0, 1];
    const TsrcInv: Homography = [1, 0, scx, 0, 1, scy, 0, 0, 1];
    const raw: Homography = [vec[0]!, vec[1]!, vec[2]!, vec[3]!, vec[4]!, vec[5]!, vec[6]!, vec[7]!, 1];
    const pxH = multiplyHomography(TsrcInv, multiplyHomography(raw, Tref));
    const s = Math.abs(pxH[8]) > 1e-10 ? 1 / pxH[8] : 1;
    return [
      pxH[0] * s, pxH[1] * s, pxH[2] * s,
      pxH[3] * s, pxH[4] * s, pxH[5] * s,
      pxH[6] * s, pxH[7] * s, pxH[8] * s,
    ];
  };

  const patchGains = new Float64Array(patches.length).fill(1);
  const patchBiases = new Float64Array(patches.length).fill(0);

  const fitPatchPhotometry = (vec: Float64Array): void => {
    for (let pi = 0; pi < patches.length; pi += 1) {
      const p = patches[pi]!;
      let sR = 0; let sS = 0; let sSS = 0; let sRS = 0; let n = 0;
      for (let py = 2; py < p.refH - 2; py += 2) {
        const ny = (p.refY0 + py - rcy) * invR;
        const rRow = py * p.refW;
        for (let px = 2; px < p.refW - 2; px += 2) {
          const nx = (p.refX0 + px - rcx) * invR;
          const w = vec[6]! * nx + vec[7]! * ny + 1;
          if (w <= 0.1) continue;
          const lu = (vec[0]! * nx + vec[1]! * ny + vec[2]!) / w + scx - p.srcX0;
          const lv = (vec[3]! * nx + vec[4]! * ny + vec[5]!) / w + scy - p.srcY0;
          if (lu < 1 || lv < 1 || lu >= p.srcW - 2 || lv >= p.srcH - 2) continue;
          const rv = p.refData[rRow + px]!;
          const sv = samplePatchBilinear(p.srcData, p.srcW, p.srcH, lu, lv);
          if (!useOutlineMode && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
          sR += rv; sS += sv; sSS += sv * sv; sRS += rv * sv; n += 1;
        }
      }
      if (n < 24) {
        patchGains[pi] = 1;
        patchBiases[pi] = 0;
        continue;
      }
      const mR = sR / n;
      const mS = sS / n;
      const vS = sSS / n - mS * mS;
      const cov = sRS / n - mR * mS;
      const gain = vS > 1e-6 ? Math.max(0.25, Math.min(4.0, cov / vS)) : 1;
      const bias = Math.max(-0.6, Math.min(0.6, mR - gain * mS));
      patchGains[pi] = gain;
      patchBiases[pi] = bias;
    }
  };

  const evalCost = (vec: Float64Array, s2: number): number => {
    let sum = 0;
    let n = 0;
    for (let pi = 0; pi < patches.length; pi += 1) {
      const p = patches[pi]!;
      const gain = patchGains[pi]!;
      const bias = patchBiases[pi]!;
      for (let py = 2; py < p.refH - 2; py += 2) {
        const ny = (p.refY0 + py - rcy) * invR;
        const rRow = py * p.refW;
        for (let px = 2; px < p.refW - 2; px += 2) {
          const nx = (p.refX0 + px - rcx) * invR;
          const w = vec[6]! * nx + vec[7]! * ny + 1;
          if (w <= 0.1) continue;
          const lu = (vec[0]! * nx + vec[1]! * ny + vec[2]!) / w + scx - p.srcX0;
          const lv = (vec[3]! * nx + vec[4]! * ny + vec[5]!) / w + scy - p.srcY0;
          if (lu < 1 || lv < 1 || lu >= p.srcW - 2 || lv >= p.srcH - 2) continue;
          const rv = p.refData[rRow + px]!;
          const sv = samplePatchBilinear(p.srcData, p.srcW, p.srcH, lu, lv);
          if (!useOutlineMode && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
          const r = gain * sv + bias - rv;
          sum += Math.log(1 + (r * r) / s2);
          n += 1;
        }
      }
    }
    return n > 64 ? sum / n : Infinity;
  };

  fitPatchPhotometry(h);
  const sample = new Float64Array(3);
  const Hmat = new Float64Array(64);
  const grad = new Float64Array(8);
  const J = new Float64Array(8);
  let sigma = useOutlineMode ? 0.025 : 0.05;
  let lambda = 1e-3;

  for (let iter = 0; iter < iterations; iter += 1) {
    if (iter === 3 || iter === 7) fitPatchPhotometry(h);
    Hmat.fill(0);
    grad.fill(0);
    const s2 = sigma * sigma;
    let absSum = 0;
    let count = 0;

    for (let pi = 0; pi < patches.length; pi += 1) {
      const p = patches[pi]!;
      const gain = patchGains[pi]!;
      const bias = patchBiases[pi]!;
      for (let py = 2; py < p.refH - 2; py += 1) {
        const ny = (p.refY0 + py - rcy) * invR;
        const rRow = py * p.refW;
        for (let px = 2; px < p.refW - 2; px += 1) {
          const nx = (p.refX0 + px - rcx) * invR;
          const w = h[6]! * nx + h[7]! * ny + 1;
          if (w <= 0.1) continue;
          const invW = 1 / w;
          const uc = (h[0]! * nx + h[1]! * ny + h[2]!) * invW;
          const vc = (h[3]! * nx + h[4]! * ny + h[5]!) * invW;
          const lu = uc + scx - p.srcX0;
          const lv = vc + scy - p.srcY0;
          if (!samplePatchBilinearWithGrad(p.srcData, p.srcW, p.srcH, lu, lv, sample)) continue;
          const rv = p.refData[rRow + px]!;
          const sv = sample[0]!;
          if (!useOutlineMode && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
          const gx = gain * sample[1]! * invW;
          const gy = gain * sample[2]! * invW;
          const r = gain * sv + bias - rv;
          absSum += Math.abs(r);
          count += 1;
          const wt = 1 / (1 + (r * r) / s2);

          J[0] = gx * nx;
          J[1] = gx * ny;
          J[2] = gx;
          J[3] = gy * nx;
          J[4] = gy * ny;
          J[5] = gy;
          J[6] = -(gx * uc + gy * vc) * nx;
          J[7] = -(gx * uc + gy * vc) * ny;

          for (let i = 0; i < 8; i += 1) {
            const wJi = wt * J[i]!;
            grad[i] = grad[i]! - wJi * r;
            const rowOff = i * 8;
            for (let j = i; j < 8; j += 1) {
              Hmat[rowOff + j] = Hmat[rowOff + j]! + wJi * J[j]!;
            }
          }
        }
      }
    }

    if (count < 256) break;
    for (let i = 0; i < 8; i += 1) {
      for (let j = 0; j < i; j += 1) Hmat[i * 8 + j] = Hmat[j * 8 + i]!;
      Hmat[i * 8 + i] = Hmat[i * 8 + i]! * (1 + lambda) + 1e-7;
    }

    const delta = solveLinearSystem(Hmat, grad, 8);
    if (!delta) break;

    const cand = h.slice();
    for (let k = 0; k < 8; k += 1) cand[k] = cand[k]! + delta[k]!;

    // Trust region: check max corner move from the initial estimate stays bounded (< 14 px).
    const candPxH = toPixelBackwardH(cand);
    let maxDrift = 0;
    let maxStep = 0;
    const prevPxH = toPixelBackwardH(h);
    const checkCorners = [
      { x: 0, y: 0 }, { x: refW, y: 0 }, { x: refW, y: refH }, { x: 0, y: refH },
    ];
    let validCorners = true;
    for (const c of checkCorners) {
      const pInit = applyHomography(initialBackwardH, c);
      const pPrev = applyHomography(prevPxH, c);
      const pCand = applyHomography(candPxH, c);
      if (!pInit || !pPrev || !pCand) { validCorners = false; break; }
      const drift = Math.hypot(pCand.x - pInit.x, pCand.y - pInit.y);
      const step = Math.hypot(pCand.x - pPrev.x, pCand.y - pPrev.y);
      if (drift > maxDrift) maxDrift = drift;
      if (step > maxStep) maxStep = step;
    }

    if (!validCorners || maxDrift > Math.max(16, Math.max(refW, refH) * 0.008)) {
      lambda = Math.min(1e4, lambda * 5);
      if (lambda >= 1e4) break;
      continue;
    }

    const curCost = evalCost(h, s2);
    const nextCost = evalCost(cand, s2);
    if (nextCost < curCost) {
      h.set(cand);
      lambda = Math.max(1e-6, lambda * 0.35);
      const meanAbs = absSum / count;
      sigma = useOutlineMode
        ? Math.max(0.005, Math.min(0.05, meanAbs * 1.4))
        : Math.max(0.01, Math.min(0.08, meanAbs * 1.4));
      if (maxStep < 0.015) break;
    } else {
      lambda = Math.min(1e4, lambda * 5);
      if (lambda >= 1e4) break;
    }
  }

  const finalH = toPixelBackwardH(h);
  const invFinal = invertHomography(finalH);
  if (!invFinal || !isSaneHomography(invFinal, srcW, srcH, refW, refH)) {
    return initialBackwardH;
  }
  return finalH;
}

export interface PreparedAlignPhoto {
  readonly full: RgbaImage;
  readonly workGray: GrayFloatImage;
  readonly features: FeatureSet;
}

/** Downsamples + extracts multi-scale features once per photo (reused across all pairwise matches). */
export function prepareAlignPhoto(full: RgbaImage, maxLongEdge = 900, maxFeatures = 800): PreparedAlignPhoto {
  const workGray = rgbaToWorkingGray(full.data, full.width, full.height, maxLongEdge);
  const features = extractAlignFeatures(workGray, undefined, maxFeatures);
  return { full, workGray, features };
}

/**
 * Aligns `moving` onto `ref` (returning `forwardH: moving -> ref` and `backwardH: ref -> moving`).
 * Runs coarse RootSIFT + PROSAC/RANSAC on working copies, then sub-pixel full-res patch refinement.
 */
export function alignPreparedPair(
  ref: PreparedAlignPhoto,
  moving: PreparedAlignPhoto,
  options: { readonly minOverlap?: number; readonly refineSubpixel?: boolean } = {},
): PairAlignmentResult {
  const minOverlap = options.minOverlap ?? 0.15;
  const refineSubpixel = options.refineSubpixel ?? true;

  if (ref.features.keypoints.length < 8 || moving.features.keypoints.length < 8) {
    return {
      aligned: false,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      inlierCount: 0,
      overlapFraction: 0,
      overlapZncc: 0,
      edgeAgreement: 0,
      isIdentity: false,
      reason: 'too-few-features',
    };
  }

  // Match moving (i=1) -> ref (j=0) so hIJ maps moving work px -> ref work px.
  const match: PairwiseMatchResult = matchFeaturePair(
    1, 0, moving.features, ref.features, moving.workGray, ref.workGray,
    { minOverlap, enableOutlineFallback: true },
  );

  if (!match.matched || !match.hIJ) {
    return {
      aligned: false,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      inlierCount: match.inliers.length,
      overlapFraction: match.overlapFraction,
      overlapZncc: match.overlapZncc,
      edgeAgreement: match.edgeAgreement,
      isIdentity: false,
      reason: match.rejectReason === 'too-little-overlap' ? 'too-little-overlap' : 'not-same-place',
    };
  }

  let forwardH = rescaleHomography(
    match.hIJ,
    moving.workGray.width, moving.workGray.height,
    ref.workGray.width, ref.workGray.height,
    moving.full.width, moving.full.height,
    ref.full.width, ref.full.height,
  );
  let backwardH = invertHomography(forwardH);
  if (!backwardH) {
    return {
      aligned: false,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      inlierCount: match.inliers.length,
      overlapFraction: match.overlapFraction,
      overlapZncc: match.overlapZncc,
      edgeAgreement: match.edgeAgreement,
      isIdentity: false,
      reason: 'not-same-place',
    };
  }

  if (refineSubpixel) {
    const scaleRefX = ref.full.width / ref.workGray.width;
    const scaleRefY = ref.full.height / ref.workGray.height;
    const inliersRefSpace = match.inliers.map((m: PointMatch) => ({
      x: m.x2 * scaleRefX,
      y: m.y2 * scaleRefY,
    }));
    const useOutlineMode = match.usedOutlineFallback || match.overlapZncc < 0.35;
    const refinedBack = refineHomographySubpixel(
      ref.full, moving.full, backwardH, inliersRefSpace, useOutlineMode,
    );
    const refinedFwd = invertHomography(refinedBack);
    if (refinedFwd && isSaneHomography(refinedFwd, moving.full.width, moving.full.height, ref.full.width, ref.full.height)) {
      backwardH = refinedBack;
      forwardH = refinedFwd;
    }
  }

  const sameDims = moving.full.width === ref.full.width && moving.full.height === ref.full.height;
  const maxDisp = sameDims ? maxCornerDisplacement(forwardH, moving.full.width, moving.full.height) : Infinity;
  const isIdentity = sameDims && maxDisp < 0.05;

  return {
    aligned: true,
    forwardH: isIdentity ? IDENTITY_HOMOGRAPHY : forwardH,
    backwardH: isIdentity ? IDENTITY_HOMOGRAPHY : backwardH,
    inlierCount: match.inliers.length,
    overlapFraction: match.overlapFraction,
    overlapZncc: match.overlapZncc,
    edgeAgreement: match.edgeAgreement,
    isIdentity,
    reason: 'ok',
  };
}

/** Convenience wrapper that prepares both full-resolution images and aligns `moving` onto `ref`. */
export function alignPhotoPair(
  ref: RgbaImage,
  moving: RgbaImage,
  options: { readonly maxLongEdge?: number; readonly minOverlap?: number; readonly refineSubpixel?: boolean } = {},
): PairAlignmentResult {
  const prepRef = prepareAlignPhoto(ref, options.maxLongEdge ?? 900);
  const prepMov = prepareAlignPhoto(moving, options.maxLongEdge ?? 900);
  return alignPreparedPair(prepRef, prepMov, options);
}
