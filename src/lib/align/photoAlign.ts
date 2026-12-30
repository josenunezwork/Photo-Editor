/**
 * Full-res sub-pixel homography refinement, fast bilinear stack warp, shared-overlap crop, and
 * manual 2–4 point alignment. Pure math with zero DOM or React dependencies.
 */

import { applyHomography, invertHomography, quadSignedArea, type Homography, type QuadCorners } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';
import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { selectMiddleExposureIndex } from '@/lib/pixelOps/exposureFusion';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';

import {
  blur5, extractAlignFeatures, fitHomographyDlt, gradientMagData, IDENTITY_HOMOGRAPHY, isSaneHomography,
  matchFeaturePair, maxCornerDisplacement, multiplyHomography, refineHomographyLm, rescaleHomography,
  rgbaToWorkingGray, sampleGrayBilinear, type FeatureSet, type GrayFloatImage,
} from './featureMatch';
import { alignExposureBracketStack } from './exposureBracketAlign';
import { alignFocusStackChained } from './focusStackAlign';

export { IDENTITY_HOMOGRAPHY, maxCornerDisplacement };

export interface PairAlignmentResult {
  readonly aligned: boolean; readonly forwardH: Homography; readonly backwardH: Homography;
  readonly inlierCount: number; readonly overlapFraction: number; readonly overlapZncc: number;
  readonly edgeAgreement: number; readonly isIdentity: boolean;
  readonly reason: 'ok' | 'too-little-overlap' | 'not-same-place' | 'too-few-features';
}
export interface PreparedAlignPhoto { readonly full: RgbaImage; readonly workGray: GrayFloatImage; readonly features: FeatureSet }
export interface CropRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface ManualPointPair { readonly refX: number; readonly refY: number; readonly srcX: number; readonly srcY: number }
export type ManualAlignmentResult =
  | { readonly ok: true; readonly forwardH: Homography; readonly backwardH: Homography; readonly model: 'similarity' | 'affine' | 'perspective' }
  | { readonly ok: false; readonly reason: string };

interface Patch { refD: Float32Array; rw: number; rh: number; rx0: number; ry0: number; srcD: Float32Array; sw: number; sh: number; sx0: number; sy0: number; gain: number; bias: number }

function extractPatch(img: RgbaImage, x0: number, y0: number, w: number, h: number, outline: boolean): Float32Array {
  const out = new Float32Array(w * h), { data, width } = img, inv = 1 / 255;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = ((y0 + y) * width + x0 + x) * 4;
    out[y * w + x] = (0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!) * inv;
  }
  // Symmetric 5-tap smoothing preserves exact subpixel edge centers while suppressing high-ISO noise
  // so dark-burst intensity patches correlate cleanly and converge in Gauss-Newton refinement.
  return outline ? gradientMagData({ data: out, width: w, height: h }) : blur5({ data: out, width: w, height: h }).data;
}

const TILT_HOLD = 5;

export function refineHomographySubpixel(
  refImg: RgbaImage, srcImg: RgbaImage, initBackH: Homography,
  inliersRef: readonly { readonly x: number; readonly y: number }[], outline = false, similarityOnly = false, tiltPerShift?: number | null,
): Homography {
  const { width: rW, height: rH } = refImg, { width: sW, height: sH } = srcImg;
  const side = Math.max(24, Math.min(64, Math.floor(Math.min(rW, rH) / 6))), half = side >> 1;
  const margin = Math.max(10, Math.min(20, Math.round(side * 0.35)));
  const buckets: { x: number; y: number }[][] = Array.from({ length: 24 }, () => []);
  for (const pt of inliersRef) {
    if (pt.x >= half + 4 && pt.x < rW - half - 4 && pt.y >= half + 4 && pt.y < rH - half - 4) {
      buckets[Math.min(3, Math.floor((pt.y / rH) * 4)) * 6 + Math.min(5, Math.floor((pt.x / rW) * 6))]!.push(pt);
    }
  }
  for (let i = 0; i < 24; i += 1) if (buckets[i]!.length === 0) {
    const px = Math.round((((i % 6) + 0.5) / 6) * rW), py = Math.round(((((i / 6) | 0) + 0.5) / 4) * rH);
    if (px >= half + 4 && px < rW - half - 4 && py >= half + 4 && py < rH - half - 4) buckets[i]!.push({ x: px, y: py });
  }

  const patches: Patch[] = [];
  for (let round = 0; round < 2 && patches.length < 24; round += 1) {
    for (let bi = 0; bi < 24 && patches.length < 24; bi += 1) {
      const pt = buckets[bi]![round];
      if (!pt) continue;
      const rx0 = Math.max(0, Math.min(rW - side, Math.round(pt.x - half))), ry0 = Math.max(0, Math.min(rH - side, Math.round(pt.y - half)));
      const cs = [{ x: rx0, y: ry0 }, { x: rx0 + side, y: ry0 }, { x: rx0 + side, y: ry0 + side }, { x: rx0, y: ry0 + side }].map((c) => applyHomography(initBackH, c));
      if (cs.some((c) => c === null)) continue;
      const sx0 = Math.floor(Math.min(...cs.map((c) => c!.x))) - margin, sy0 = Math.floor(Math.min(...cs.map((c) => c!.y))) - margin;
      const sx1 = Math.ceil(Math.max(...cs.map((c) => c!.x))) + margin, sy1 = Math.ceil(Math.max(...cs.map((c) => c!.y))) + margin;
      const sw = sx1 - sx0, sh = sy1 - sy0;
      if (sx0 < 0 || sy0 < 0 || sx1 > sW || sy1 > sH || sw < 12 || sh < 12 || sw > 240 || sh > 240) continue;
      const refSmooth = extractPatch(refImg, rx0, ry0, side, side, false);
      let m = 0, v = 0;
      for (let i = 0; i < refSmooth.length; i += 1) m += refSmooth[i]!;
      m /= refSmooth.length;
      for (let i = 0; i < refSmooth.length; i += 1) v += (refSmooth[i]! - m) ** 2;
      if (v / refSmooth.length < 1.5e-4) continue;
      const refD = outline ? extractPatch(refImg, rx0, ry0, side, side, true) : refSmooth;
      const srcD = extractPatch(srcImg, sx0, sy0, sw, sh, outline);
      let sR = 0, sS = 0, sRR = 0, sSS = 0, sRS = 0, n = 0;
      for (let py = 2; py < side - 2; py += 2) for (let px = 2; px < side - 2; px += 2) {
        const gx = rx0 + px, gy = ry0 + py, w = initBackH[6] * gx + initBackH[7] * gy + initBackH[8];
        if (w <= 1e-6) continue;
        const lu = (initBackH[0] * gx + initBackH[1] * gy + initBackH[2]) / w - sx0, lv = (initBackH[3] * gx + initBackH[4] * gy + initBackH[5]) / w - sy0;
        if (lu < 1 || lv < 1 || lu >= sw - 2 || lv >= sh - 2) continue;
        const rv = refD[py * side + px]!, sv = sampleGrayBilinear(srcD, sw, sh, lu, lv);
        if (!outline && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
        sR += rv; sS += sv; sRR += rv * rv; sSS += sv * sv; sRS += rv * sv; n += 1;
      }
      if (n < 32) continue;
      const vR = sRR / n - (sR / n) ** 2, vS = sSS / n - (sS / n) ** 2;
      if (vR < 1e-6 || vS < 1e-6 || (sRS / n - (sR / n) * (sS / n)) / Math.sqrt(vR * vS) < (outline ? 0.2 : 0.3)) continue;
      patches.push({ refD, rw: side, rh: side, rx0, ry0, srcD, sw, sh, sx0, sy0, gain: 1, bias: 0 });
    }
  }
  if (patches.length < (similarityOnly ? 2 : 4)) return initBackH;

  const rcx = rW * 0.5, rcy = rH * 0.5, scx = sW * 0.5, scy = sH * 0.5, invR = 1 / Math.max(1, Math.hypot(rcx, rcy));
  const centered = multiplyHomography([1, 0, -scx, 0, 1, -scy, 0, 0, 1], multiplyHomography(initBackH, [1 / invR, 0, rcx, 0, 1 / invR, rcy, 0, 0, 1]));
  if (Math.abs(centered[8]) < 1e-10) return initBackH;
  const h = Float64Array.from(centered, (x) => x / centered[8]);
  const toPx = (vec: Float64Array): Homography => {
    const raw = multiplyHomography([1, 0, scx, 0, 1, scy, 0, 0, 1], multiplyHomography([vec[0]!, vec[1]!, vec[2]!, vec[3]!, vec[4]!, vec[5]!, vec[6]!, vec[7]!, 1], [invR, 0, -rcx * invR, 0, invR, -rcy * invR, 0, 0, 1]));
    const s = Math.abs(raw[8]) > 1e-10 ? 1 / raw[8] : 1;
    return [raw[0] * s, raw[1] * s, raw[2] * s, raw[3] * s, raw[4] * s, raw[5] * s, raw[6] * s, raw[7] * s, raw[8] * s];
  };
  const fitPhotometry = (vec: Float64Array) => {
    for (const p of patches) {
      let sR = 0, sS = 0, sSS = 0, sRS = 0, n = 0;
      for (let py = 2; py < p.rh - 2; py += 2) for (let px = 2; px < p.rw - 2; px += 2) {
        const nx = (p.rx0 + px - rcx) * invR, ny = (p.ry0 + py - rcy) * invR, w = vec[6]! * nx + vec[7]! * ny + 1;
        if (w <= 0.1) continue;
        const lu = (vec[0]! * nx + vec[1]! * ny + vec[2]!) / w + scx - p.sx0, lv = (vec[3]! * nx + vec[4]! * ny + vec[5]!) / w + scy - p.sy0;
        if (lu < 1 || lv < 1 || lu >= p.sw - 2 || lv >= p.sh - 2) continue;
        const rv = p.refD[py * p.rw + px]!, sv = sampleGrayBilinear(p.srcD, p.sw, p.sh, lu, lv);
        if (!outline && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
        sR += rv; sS += sv; sSS += sv * sv; sRS += rv * sv; n += 1;
      }
      if (n < 24) { p.gain = 1; p.bias = 0; continue; }
      const vS = sSS / n - (sS / n) ** 2;
      p.gain = vS > 1e-6 ? Math.max(0.25, Math.min(4, (sRS / n - (sR / n) * (sS / n)) / vS)) : 1;
      p.bias = Math.max(-0.6, Math.min(0.6, sR / n - p.gain * (sS / n)));
    }
  };
  // A camera that turns hardly stretches the photo, and tilts it in step with how far it shifts.
  // Where a shot shows too few edges to tell, the fit keeps to that; clear edges outweigh it.
  const hold = typeof tiltPerShift === 'number' ? TILT_HOLD : 0, perShift = tiltPerShift ?? 0;
  const tiltTerms = (vec: Float64Array): readonly (readonly [number, readonly (readonly [number, number])[]])[] => {
    const a = vec[0]! * invR, b = vec[3]! * invR, tx = vec[2]! * invR, ty = vec[5]! * invR;
    return [
      [a - vec[4]! * invR, [[0, invR], [4, -invR]]],
      [vec[1]! * invR + b, [[1, invR], [3, invR]]],
      [vec[6]! + perShift * (a * tx + b * ty), [[6, 1], [2, perShift * invR]]],
      [vec[7]! + perShift * (a * ty - b * tx), [[7, 1], [5, perShift * invR]]],
    ];
  };
  const evalCost = (vec: Float64Array, s2: number) => {
    let sum = 0, n = 0;
    for (const p of patches) for (let py = 2; py < p.rh - 2; py += 2) for (let px = 2; px < p.rw - 2; px += 2) {
      const nx = (p.rx0 + px - rcx) * invR, ny = (p.ry0 + py - rcy) * invR, w = vec[6]! * nx + vec[7]! * ny + 1;
      if (w <= 0.1) continue;
      const lu = (vec[0]! * nx + vec[1]! * ny + vec[2]!) / w + scx - p.sx0, lv = (vec[3]! * nx + vec[4]! * ny + vec[5]!) / w + scy - p.sy0;
      if (lu < 1 || lv < 1 || lu >= p.sw - 2 || lv >= p.sh - 2) continue;
      const rv = p.refD[py * p.rw + px]!, sv = sampleGrayBilinear(p.srcD, p.sw, p.sh, lu, lv);
      if (!outline && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
      const r = p.gain * sv + p.bias - rv;
      sum += Math.log(1 + (r * r) / s2); n += 1;
    }
    return n > 64 ? sum / n + (hold * tiltTerms(vec).reduce((t, [value]) => t + value * value, 0)) / s2 : Infinity;
  };

  fitPhotometry(h);
  const dof = similarityOnly ? 4 : 8, stride = tiltPerShift === undefined ? 1 : 2;
  const Hm = new Float64Array(dof * dof), gr = new Float64Array(dof), J = new Float64Array(dof);
  let sigma = outline ? 0.025 : 0.05, lambda = 1e-3;
  for (let it = 0; it < 12; it += 1) {
    if (it === 3 || it === 7) fitPhotometry(h);
    Hm.fill(0); gr.fill(0);
    const s2 = sigma * sigma;
    let absSum = 0, cnt = 0;
    for (const p of patches) for (let py = 2; py < p.rh - 2; py += stride) for (let px = 2; px < p.rw - 2; px += stride) {
      const nx = (p.rx0 + px - rcx) * invR, ny = (p.ry0 + py - rcy) * invR, w = h[6]! * nx + h[7]! * ny + 1;
      if (w <= 0.1) continue;
      const iw = 1 / w, uc = (h[0]! * nx + h[1]! * ny + h[2]!) * iw, vc = (h[3]! * nx + h[4]! * ny + h[5]!) * iw;
      const lu = uc + scx - p.sx0, lv = vc + scy - p.sy0;
      if (lu < 1 || lv < 1 || lu >= p.sw - 2 || lv >= p.sh - 2) continue;
      const rv = p.refD[py * p.rw + px]!, sv = sampleGrayBilinear(p.srcD, p.sw, p.sh, lu, lv);
      if (!outline && (rv < 0.02 || rv > 0.98 || sv < 0.02 || sv > 0.98)) continue;
      const gx = p.gain * (sampleGrayBilinear(p.srcD, p.sw, p.sh, lu + 0.5, lv) - sampleGrayBilinear(p.srcD, p.sw, p.sh, lu - 0.5, lv)) * iw;
      const gy = p.gain * (sampleGrayBilinear(p.srcD, p.sw, p.sh, lu, lv + 0.5) - sampleGrayBilinear(p.srcD, p.sw, p.sh, lu, lv - 0.5)) * iw;
      const r = p.gain * sv + p.bias - rv, wt = 1 / (1 + (r * r) / s2);
      absSum += Math.abs(r); cnt += 1;
      if (similarityOnly) {
        J[0] = gx * nx + gy * ny; J[1] = -gx * ny + gy * nx; J[2] = gx; J[3] = gy;
      } else {
        J[0] = gx * nx; J[1] = gx * ny; J[2] = gx; J[3] = gy * nx; J[4] = gy * ny; J[5] = gy; J[6] = -(gx * uc + gy * vc) * nx; J[7] = -(gx * uc + gy * vc) * ny;
      }
      for (let i = 0; i < dof; i += 1) {
        const wJi = wt * J[i]!;
        gr[i] = gr[i]! - wJi * r;
        for (let j = i; j < dof; j += 1) Hm[i * dof + j] = Hm[i * dof + j]! + wJi * J[j]!;
      }
    }
    if (cnt < 256) break;
    if (hold > 0) for (const [value, parts] of tiltTerms(h)) for (const [i, a] of parts) {
      gr[i] = gr[i]! - hold * cnt * a * value;
      for (const [j, b] of parts) if (j >= i) Hm[i * dof + j] = Hm[i * dof + j]! + hold * cnt * a * b;
    }
    for (let i = 0; i < dof; i += 1) { for (let j = 0; j < i; j += 1) Hm[i * dof + j] = Hm[j * dof + i]!; Hm[i * dof + i] = Hm[i * dof + i]! * (1 + lambda) + 1e-7; }
    const d = solveLinearSystem(Hm, gr, dof);
    if (!d) break;
    const cand = h.slice();
    if (similarityOnly) {
      cand[0] = h[0]! + d[0]!; cand[1] = h[1]! - d[1]!; cand[2] = h[2]! + d[2]!;
      cand[3] = h[3]! + d[1]!; cand[4] = h[4]! + d[0]!; cand[5] = h[5]! + d[3]!;
      cand[6] = 0; cand[7] = 0;
    } else {
      for (let k = 0; k < 8; k += 1) cand[k] = h[k]! + d[k]!;
    }
    const cPx = toPx(cand), pPx = toPx(h);
    let maxDrift = 0, maxStep = 0, ok = true;
    for (const c of [{ x: 0, y: 0 }, { x: rW, y: 0 }, { x: rW, y: rH }, { x: 0, y: rH }]) {
      const a = applyHomography(initBackH, c), b = applyHomography(pPx, c), e = applyHomography(cPx, c);
      if (!a || !b || !e) { ok = false; break; }
      maxDrift = Math.max(maxDrift, Math.hypot(e.x - a.x, e.y - a.y));
      maxStep = Math.max(maxStep, Math.hypot(e.x - b.x, e.y - b.y));
    }
    if (ok && maxDrift <= Math.max(16, Math.max(rW, rH) * 0.008) && evalCost(cand, s2) < evalCost(h, s2)) {
      h.set(cand);
      lambda = Math.max(1e-6, lambda * 0.35);
      sigma = Math.max(outline ? 0.005 : 0.01, Math.min(outline ? 0.05 : 0.08, (absSum / cnt) * 1.4));
      if (maxStep < 0.015) break;
    } else if ((lambda = Math.min(1e4, lambda * 5)) >= 1e4) break;
  }
  const finalH = toPx(h), invF = invertHomography(finalH);
  return invF && isSaneHomography(invF, sW, sH, rW, rH) ? finalH : initBackH;
}

export function prepareAlignPhoto(full: RgbaImage, maxLongEdge = 900, maxFeatures = 800): PreparedAlignPhoto {
  const workGray = rgbaToWorkingGray(full.data, full.width, full.height, maxLongEdge);
  return { full, workGray, features: extractAlignFeatures(workGray, maxFeatures) };
}

export function alignPreparedPair(ref: PreparedAlignPhoto, moving: PreparedAlignPhoto, opts: { readonly minOverlap?: number; readonly refineSubpixel?: boolean } = {}): PairAlignmentResult {
  const fail = (reason: PairAlignmentResult['reason'], extra?: Partial<PairAlignmentResult>): PairAlignmentResult => ({
    aligned: false, forwardH: IDENTITY_HOMOGRAPHY, backwardH: IDENTITY_HOMOGRAPHY, inlierCount: 0,
    overlapFraction: 0, overlapZncc: 0, edgeAgreement: 0, isIdentity: false, reason, ...extra,
  });
  if (ref.features.keypoints.length < 8 || moving.features.keypoints.length < 8) return fail('too-few-features');
  const m = matchFeaturePair(1, 0, moving.features, ref.features, moving.workGray, ref.workGray, { minOverlap: opts.minOverlap ?? 0.15, enableOutlineFallback: true });
  if (!m.matched || !m.hIJ) return fail(m.rejectReason === 'too-little-overlap' ? 'too-little-overlap' : 'not-same-place', { inlierCount: m.inliers.length, overlapFraction: m.overlapFraction, overlapZncc: m.overlapZncc, edgeAgreement: m.edgeAgreement });
  let fwd = rescaleHomography(m.hIJ, moving.workGray.width, moving.workGray.height, ref.workGray.width, ref.workGray.height, moving.full.width, moving.full.height, ref.full.width, ref.full.height);
  let back = invertHomography(fwd);
  if (!back) return fail('not-same-place');
  if (opts.refineSubpixel !== false) {
    const sx = ref.full.width / ref.workGray.width, sy = ref.full.height / ref.workGray.height;
    const rb = refineHomographySubpixel(ref.full, moving.full, back, m.inliers.map((p) => ({ x: p.x2 * sx, y: p.y2 * sy })), m.usedOutlineFallback || m.overlapZncc < 0.35, m.isSimilarity === true);
    const rf = invertHomography(rb);
    if (rf && isSaneHomography(rf, moving.full.width, moving.full.height, ref.full.width, ref.full.height)) { back = rb; fwd = rf; }
  }
  const isIdentity = moving.full.width === ref.full.width && moving.full.height === ref.full.height && maxCornerDisplacement(fwd, moving.full.width, moving.full.height) < 0.05;
  return { aligned: true, forwardH: isIdentity ? IDENTITY_HOMOGRAPHY : fwd, backwardH: isIdentity ? IDENTITY_HOMOGRAPHY : back, inlierCount: m.inliers.length, overlapFraction: m.overlapFraction, overlapZncc: m.overlapZncc, edgeAgreement: m.edgeAgreement, isIdentity, reason: 'ok' };
}

export function alignPhotoPair(ref: RgbaImage, moving: RgbaImage, opts: { readonly maxLongEdge?: number; readonly minOverlap?: number; readonly refineSubpixel?: boolean } = {}): PairAlignmentResult {
  return alignPreparedPair(prepareAlignPhoto(ref, opts.maxLongEdge ?? 900), prepareAlignPhoto(moving, opts.maxLongEdge ?? 900), opts);
}

const CUBIC_BINS = 256;
const CUBIC_LUT = (() => {
  const lut = new Float32Array((CUBIC_BINS + 1) * 4);
  for (let i = 0; i <= CUBIC_BINS; i += 1) {
    const t = i / CUBIC_BINS, t2 = t * t, t3 = t2 * t, o = i * 4;
    lut[o] = -0.5 * t + t2 - 0.5 * t3;
    lut[o + 1] = 1 - 2.5 * t2 + 1.5 * t3;
    lut[o + 2] = 0.5 * t + 2 * t2 - 1.5 * t3;
    lut[o + 3] = -0.5 * t2 + 0.5 * t3;
  }
  return lut;
})();

export function warpRgbaHomography(src: RgbaImage, outW: number, outH: number, backwardH: Homography): RgbaImage {
  if (src.width === outW && src.height === outH && maxCornerDisplacement(backwardH, outW, outH) < 0.05) return src;
  const { width: sw, height: sh, data: sData } = src, out = new Uint8ClampedArray(outW * outH * 4);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = backwardH, maxU = sw - 1, maxV = sh - 1, limU = sw - 2, limV = sh - 2, rowStride = sw * 4;
  for (let y = 0; y < outH; y += 1) {
    const hyU = h1 * y + h2, hyV = h4 * y + h5, hyW = h7 * y + h8;
    for (let x = 0, dst = y * outW * 4; x < outW; x += 1, dst += 4) {
      const w = h6 * x + hyW;
      if (w <= 1e-6) continue;
      const u = (h0 * x + hyU) / w, v = (h3 * x + hyV) / w;
      if (u < -0.5 || v < -0.5 || u > maxU + 0.5 || v > maxV + 0.5) continue;
      if (u >= 1 && v >= 1 && u < limU && v < limV) {
        const x0 = u | 0, y0 = v | 0, ix = (((u - x0) * CUBIC_BINS + 0.5) | 0) << 2, iy = (((v - y0) * CUBIC_BINS + 0.5) | 0) << 2;
        const wx0 = CUBIC_LUT[ix]!, wx1 = CUBIC_LUT[ix + 1]!, wx2 = CUBIC_LUT[ix + 2]!, wx3 = CUBIC_LUT[ix + 3]!;
        const wy0 = CUBIC_LUT[iy]!, wy1 = CUBIC_LUT[iy + 1]!, wy2 = CUBIC_LUT[iy + 2]!, wy3 = CUBIC_LUT[iy + 3]!;
        const r1 = (y0 * sw + x0) * 4, r0 = r1 - rowStride, r2 = r1 + rowStride, r3 = r2 + rowStride;
        const a00 = sData[r1 + 3]!, a10 = sData[r1 + 7]!, a01 = sData[r2 + 3]!, a11 = sData[r2 + 7]!;
        if ((a00 & a10 & a01 & a11 & sData[r0 - 1]! & sData[r0 + 11]! & sData[r3 - 1]! & sData[r3 + 11]!) === 255) {
          const sr0 = sData[r0 - 4]! * wx0 + sData[r0]! * wx1 + sData[r0 + 4]! * wx2 + sData[r0 + 8]! * wx3;
          const sr1 = sData[r1 - 4]! * wx0 + sData[r1]! * wx1 + sData[r1 + 4]! * wx2 + sData[r1 + 8]! * wx3;
          const sr2 = sData[r2 - 4]! * wx0 + sData[r2]! * wx1 + sData[r2 + 4]! * wx2 + sData[r2 + 8]! * wx3;
          const sr3 = sData[r3 - 4]! * wx0 + sData[r3]! * wx1 + sData[r3 + 4]! * wx2 + sData[r3 + 8]! * wx3;
          const sg0 = sData[r0 - 3]! * wx0 + sData[r0 + 1]! * wx1 + sData[r0 + 5]! * wx2 + sData[r0 + 9]! * wx3;
          const sg1 = sData[r1 - 3]! * wx0 + sData[r1 + 1]! * wx1 + sData[r1 + 5]! * wx2 + sData[r1 + 9]! * wx3;
          const sg2 = sData[r2 - 3]! * wx0 + sData[r2 + 1]! * wx1 + sData[r2 + 5]! * wx2 + sData[r2 + 9]! * wx3;
          const sg3 = sData[r3 - 3]! * wx0 + sData[r3 + 1]! * wx1 + sData[r3 + 5]! * wx2 + sData[r3 + 9]! * wx3;
          const sb0 = sData[r0 - 2]! * wx0 + sData[r0 + 2]! * wx1 + sData[r0 + 6]! * wx2 + sData[r0 + 10]! * wx3;
          const sb1 = sData[r1 - 2]! * wx0 + sData[r1 + 2]! * wx1 + sData[r1 + 6]! * wx2 + sData[r1 + 10]! * wx3;
          const sb2 = sData[r2 - 2]! * wx0 + sData[r2 + 2]! * wx1 + sData[r2 + 6]! * wx2 + sData[r2 + 10]! * wx3;
          const sb3 = sData[r3 - 2]! * wx0 + sData[r3 + 2]! * wx1 + sData[r3 + 6]! * wx2 + sData[r3 + 10]! * wx3;
          const rr = sr0 * wy0 + sr1 * wy1 + sr2 * wy2 + sr3 * wy3;
          const gg = sg0 * wy0 + sg1 * wy1 + sg2 * wy2 + sg3 * wy3;
          const bb = sb0 * wy0 + sb1 * wy1 + sb2 * wy2 + sb3 * wy3;
          out[dst] = rr <= 0 ? 0 : rr >= 255 ? 255 : (rr + 0.5) | 0;
          out[dst + 1] = gg <= 0 ? 0 : gg >= 255 ? 255 : (gg + 0.5) | 0;
          out[dst + 2] = bb <= 0 ? 0 : bb >= 255 ? 255 : (bb + 0.5) | 0;
          out[dst + 3] = 255;
          continue;
        }
      }
      const cu = u < 0 ? 0 : u > maxU ? maxU : u, cv = v < 0 ? 0 : v > maxV ? maxV : v;
      const x0 = cu | 0, y0 = cv | 0, x1 = x0 < maxU ? x0 + 1 : maxU, y1 = y0 < maxV ? y0 + 1 : maxV;
      const fx = cu - x0, fy = cv - y0, w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const p00 = (y0 * sw + x0) * 4, p10 = (y0 * sw + x1) * 4, p01 = (y1 * sw + x0) * 4, p11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 4; c += 1) out[dst + c] = (sData[p00 + c]! * w00 + sData[p10 + c]! * w10 + sData[p01 + c]! * w01 + sData[p11 + c]! * w11 + 0.5) | 0;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Re-export of the single lower-middle Rec. 709 luma exposure picker. */
export const pickMiddleExposureIndex = selectMiddleExposureIndex;

/** Noise-subtracted edge sharpness (top-1.5% minus median smoothed interior gradient) so shaken shots score well below sharp ones even under high-ISO noise and small subjects. */
export function frameSharpnessScore(img: RgbaImage, maxLongEdge = 900): number {
  const work = blur5(blur5(rgbaToWorkingGray(img.data, img.width, img.height, maxLongEdge)));
  const { data, width: w, height: h } = work;
  if (w < 6 || h < 6) return 0;
  const insetX = Math.max(2, Math.floor(w * 0.04));
  const insetY = Math.max(2, Math.floor(h * 0.04));
  const xStart = insetX < w - 3 ? insetX : 2;
  const yStart = insetY < h - 3 ? insetY : 2;
  const xEnd = w - xStart;
  const yEnd = h - yStart;
  const mags: number[] = [];
  const step = Math.max(1, Math.floor(Math.max(w, h) / 280));
  for (let y = yStart; y < yEnd; y += step) {
    const row = y * w;
    for (let x = xStart; x < xEnd; x += step) {
      const gx = (data[row + x + 1]! - data[row + x - 1]!) * 0.5;
      const gy = (data[row + x + w]! - data[row + x - w]!) * 0.5;
      mags.push(Math.hypot(gx, gy));
    }
  }
  if (mags.length === 0) return 0;
  mags.sort((a, b) => a - b);
  const floor = mags[mags.length >> 1]!;
  const start = Math.min(mags.length - 1, Math.floor(mags.length * 0.985));
  let sum = 0;
  for (let i = start; i < mags.length; i += 1) sum += mags[i]!;
  return Math.max(0, sum / Math.max(1, mags.length - start) - floor);
}

/** Picks the sharpest frame in a burst so camera-shake shots never become the alignment or denoise anchor. */
export function pickSharpestFrameIndex(images: readonly RgbaImage[]): number {
  if (images.length <= 1) return 0;
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < images.length; i += 1) {
    const s = frameSharpnessScore(images[i]!);
    if (s > bestScore + 1e-6) {
      bestScore = s;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function alignPhotoStack(
  images: readonly RgbaImage[],
  opts: {
    readonly referenceIndex?: number;
    readonly chainAdjacent?: boolean;
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  } = {},
) {
  if (opts.chainAdjacent) {
    return alignFocusStackChained(images, warpRgbaHomography, opts);
  }
  const refIdx = opts.referenceIndex ?? 0, ref = images[refIdx]!;
  if (Math.min(ref.width, ref.height) < 64) {
    return { referenceIndex: refIdx, images, alignedCount: Math.max(0, images.length - 1), unalignedIndices: [] as number[] };
  }
  opts.onProgress?.(0.05, 'Finding shared points…');
  const prepRef = prepareAlignPhoto(ref, 900, 760);
  const alignedImages: RgbaImage[] = new Array(images.length), unalignedIndices: number[] = [];
  let alignedCount = 0;
  for (let i = 0; i < images.length; i += 1) {
    if (i === refIdx) { alignedImages[i] = ref; continue; }
    const src = images[i]!;
    opts.onProgress?.(0.10 + (0.65 * i) / images.length, `Lining up shot ${i + 1} of ${images.length}…`);
    const prepCur = prepareAlignPhoto(src, 900, 760);
    const res = alignPreparedPair(prepRef, prepCur);
    if (res.aligned) { alignedCount += 1; alignedImages[i] = res.isIdentity ? src : warpRgbaHomography(src, ref.width, ref.height, res.backwardH); }
    else { unalignedIndices.push(i); alignedImages[i] = src; }
    opts.releaseInput?.(i);
  }
  return { referenceIndex: refIdx, images: alignedImages, alignedCount, unalignedIndices };
}

export interface PhotographicMergeAlignment {
  readonly referenceIndex: number;
  readonly images: readonly RgbaImage[];
  readonly alignedCount: number;
  readonly unalignedIndices: readonly number[];
  readonly excludedIndices?: readonly number[];
  readonly sharpnessScores?: readonly number[];
  readonly notice?: string;
}

/**
 * Shared photographic-merge alignment entry point used by both `multiLayerMerge.worker.ts` and the
 * fallback runner in `layerMergeRun.ts`: picks the reference frame, computes sharpness once for
 * Less Noise, aligns while releasing consumed buffers, and formats any unaligned notice.
 */
export function alignForPhotographicMerge(
  kind: MultiLayerMergeKind,
  images: readonly RgbaImage[],
  opts: {
    readonly layerNames?: readonly string[];
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  } = {},
): PhotographicMergeAlignment {
  if (kind === 'exposure-fusion') {
    const preparedCache = new Map<number, PreparedAlignPhoto>();
    const getPrepared = (idx: number, img: RgbaImage): PreparedAlignPhoto => {
      let entry = preparedCache.get(idx);
      if (!entry) {
        entry = prepareAlignPhoto(img, 640);
        preparedCache.set(idx, entry);
      }
      return entry;
    };
    const aligned = alignExposureBracketStack(images, {
      layerNames: opts.layerNames,
      fallbackAlignPair: (refIdx, movIdx, ref, mov) => alignPreparedPair(
        getPrepared(refIdx, ref),
        getPrepared(movIdx, mov),
        { minOverlap: 0.35, refineSubpixel: true },
      ),
      refineSubpixel: (ref, mov, initBackH, edgePoints, tiltPerShift) => refineHomographySubpixel(ref, mov, initBackH, edgePoints, false, false, tiltPerShift),
      onProgress: opts.onProgress,
      releaseInput: opts.releaseInput,
    });
    return aligned;
  }
  let referenceIndex = 0;
  let sharpnessScores: number[] | undefined;
  const chainAdjacent = kind === 'focus-stack';
  if (kind === 'focus-stack') {
    referenceIndex = images.length >> 1;
  } else if (kind === 'less-noise') {
    sharpnessScores = images.map((img) => frameSharpnessScore(img));
    for (let i = 1; i < sharpnessScores.length; i += 1) {
      if (sharpnessScores[i]! > sharpnessScores[referenceIndex]! + 1e-6) referenceIndex = i;
    }
  }
  const aligned = alignPhotoStack(images, {
    referenceIndex,
    chainAdjacent,
    onProgress: opts.onProgress,
    releaseInput: opts.releaseInput,
  });
  const n = aligned.unalignedIndices.length;
  const notice = n > 0
    ? `${n === 1 ? 'One photo' : countNoun(n, 'photo')} had too little in common to line up and ${n === 1 ? 'was' : 'were'} kept as placed.`
    : undefined;
  return {
    ...aligned,
    ...(sharpnessScores ? { sharpnessScores } : {}),
    ...(notice ? { notice } : {}),
  };
}

export function computeSharedCropRect(canvasW: number, canvasH: number, quads: readonly QuadCorners[]): CropRect | null {
  let poly: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: canvasW, y: 0 }, { x: canvasW, y: canvasH }, { x: 0, y: canvasH }];
  for (const raw of quads) {
    const q = quadSignedArea(raw) < 0 ? [...raw].reverse() : [...raw];
    for (let e = 0; e < 4 && poly.length >= 3; e += 1) {
      const a = q[e]!, b = q[(e + 1) % 4]!, ex = b.x - a.x, ey = b.y - a.y;
      const next: { x: number; y: number }[] = [];
      for (let i = 0; i < poly.length; i += 1) {
        const cur = poly[i]!, prev = poly[(i + poly.length - 1) % poly.length]!;
        const dC = ex * (cur.y - a.y) - ey * (cur.x - a.x), dP = ex * (prev.y - a.y) - ey * (prev.x - a.x);
        if (dC >= -1e-7) { if (dP < -1e-7) { const t = dP / (dP - dC); next.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) }); } next.push(cur); }
        else if (dP >= -1e-7) { const t = dP / (dP - dC); next.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) }); }
      }
      poly = next;
    }
  }
  if (poly.length < 3) return null;
  const spanAt = (y: number): [number, number] | null => {
    let l = Infinity, r = -Infinity, hits = 0;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
      if (Math.abs(a.y - b.y) < 1e-9) { if (Math.abs(y - a.y) < 1e-7) { l = Math.min(l, a.x, b.x); r = Math.max(r, a.x, b.x); hits += 2; } continue; }
      if (y >= Math.min(a.y, b.y) - 1e-9 && y <= Math.max(a.y, b.y) + 1e-9) {
        const x = a.x + Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y))) * (b.x - a.x);
        l = Math.min(l, x); r = Math.max(r, x); hits += 1;
      }
    }
    return hits >= 2 && l < r ? [Math.max(0, Math.ceil(l - 1e-6)), Math.min(canvasW, Math.floor(r + 1e-6))] : null;
  };
  const y0Min = Math.max(0, Math.ceil(Math.min(...poly.map((p) => p.y)) - 1e-6));
  const y1Max = Math.min(canvasH, Math.floor(Math.max(...poly.map((p) => p.y)) + 1e-6));
  if (y1Max - y0Min < 2) return null;
  const ySet = new Set<number>([y0Min, y1Max]);
  for (const p of poly) { ySet.add(Math.max(y0Min, Math.min(y1Max, Math.ceil(p.y)))); ySet.add(Math.max(y0Min, Math.min(y1Max, Math.floor(p.y)))); }
  const steps = Math.min(200, y1Max - y0Min);
  for (let s = 0; s <= steps; s += 1) ySet.add(Math.round(y0Min + ((y1Max - y0Min) * s) / steps));
  const ys = [...ySet].sort((a, b) => a - b), spans = ys.map(spanAt);
  let best: CropRect | null = null, bestA = 0;
  for (let i = 0; i < ys.length; i += 1) {
    const s0 = spans[i];
    if (!s0) continue;
    for (let j = i + 1; j < ys.length; j += 1) {
      const s1 = spans[j];
      if (!s1) continue;
      const x0 = Math.max(s0[0], s1[0]), x1 = Math.min(s0[1], s1[1]), w = x1 - x0, h = ys[j]! - ys[i]!;
      if (w >= 2 && h >= 2 && w * h > bestA) { bestA = w * h; best = { x: x0, y: ys[i]!, width: w, height: h }; }
    }
  }
  return best;
}

export function fitManualAlignment(pairs: readonly ManualPointPair[], srcW: number, srcH: number, refW: number, refH: number): ManualAlignmentResult {
  if (pairs.length < 2) return { ok: false, reason: 'Mark at least 2 matching pairs of points.' };
  let fwd: Homography | null = null;
  let model: 'similarity' | 'affine' | 'perspective';
  if (pairs.length === 2) {
    model = 'similarity';
    const [p0, p1] = pairs, dxS = p1!.srcX - p0!.srcX, dyS = p1!.srcY - p0!.srcY, lenSq = dxS * dxS + dyS * dyS;
    const dxR = p1!.refX - p0!.refX, dyR = p1!.refY - p0!.refY;
    if (lenSq < 16 || dxR * dxR + dyR * dyR < 16) return { ok: false, reason: 'Place the 2 points further apart on both photos.' };
    const a = (dxS * dxR + dyS * dyR) / lenSq, b = (dxS * dyR - dyS * dxR) / lenSq;
    fwd = [a, -b, p0!.refX - (a * p0!.srcX - b * p0!.srcY), b, a, p0!.refY - (b * p0!.srcX + a * p0!.srcY), 0, 0, 1];
  } else if (pairs.length === 3) {
    model = 'affine';
    const [p0, p1, p2] = pairs;
    const aS = Math.abs((p1!.srcX - p0!.srcX) * (p2!.srcY - p0!.srcY) - (p1!.srcY - p0!.srcY) * (p2!.srcX - p0!.srcX));
    const aR = Math.abs((p1!.refX - p0!.refX) * (p2!.refY - p0!.refY) - (p1!.refY - p0!.refY) * (p2!.refX - p0!.refX));
    if (aS < 64 || aR < 64) return { ok: false, reason: 'Spread the 3 points out so they do not sit in a straight line.' };
    const A = new Float64Array([p0!.srcX, p0!.srcY, 1, p1!.srcX, p1!.srcY, 1, p2!.srcX, p2!.srcY, 1]);
    const rx = solveLinearSystem(A, new Float64Array([p0!.refX, p1!.refX, p2!.refX]), 3);
    const ry = solveLinearSystem(A, new Float64Array([p0!.refY, p1!.refY, p2!.refY]), 3);
    if (!rx || !ry) return { ok: false, reason: 'Spread the 3 points out so they do not sit in a straight line.' };
    fwd = [rx[0]!, rx[1]!, rx[2]!, ry[0]!, ry[1]!, ry[2]!, 0, 0, 1];
  } else {
    model = 'perspective';
    const ms = pairs.map((p) => ({ x1: p.srcX, y1: p.srcY, x2: p.refX, y2: p.refY }));
    const dlt = fitHomographyDlt(ms, ms.map((_, i) => i));
    fwd = dlt ? (pairs.length > 4 ? refineHomographyLm(dlt, ms) : dlt) : null;
    if (!fwd) return { ok: false, reason: 'Spread the points across the photo so they do not sit in a line.' };
  }
  const back = isSaneHomography(fwd, srcW, srcH, refW, refH, 0.05, 20) ? invertHomography(fwd) : null;
  return back
    ? { ok: true, forwardH: fwd, backwardH: back, model }
    : { ok: false, reason: 'Those points twist the photo too far. Check that each numbered pair marks the same spot.' };
}
