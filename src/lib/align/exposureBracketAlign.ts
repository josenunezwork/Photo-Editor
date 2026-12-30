/**
 * Fast handheld Exposure-Bracket alignment, stray-shot exclusion, and fixed-point affine warp.
 *
 * Uses shared coarse-to-fine strided Normalized Gradient Field (NGF) alignment over 4-DOF similarity
 * (`ngfSimilarityAlign.ts`) on 720 px working copies (~0.06 s/pair at 24 MP) with a fixed-point
 * bilinear affine warp (~0.5 s/frame at 24 MP). Any shot that does not belong to the scene is named
 * and left out before fusion rather than blended as a ghost.
 *
 * Pure math, zero DOM/React dependencies. Pinned to `menu-rare-photographic-merge`.
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
import { selectMiddleExposureIndex } from '@/lib/pixelOps/exposureFusion';
import { SRGB_TO_LIN } from '@/lib/pixelOps/imagePyramid';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';

import {
  IDENTITY_HOMOGRAPHY, isSaneHomography, maxCornerDisplacement, rescaleHomography, sampleGrayBilinear,
  type GrayFloatImage,
} from './featureMatch';
import {
  buildNgfLevel, IDENTITY_NGF_SIM, measureNgfAgreement, reduceGray2x, simToHomography,
  solveNgfPyramidSimilarity, type NgfLevel,
} from './ngfSimilarityAlign';

const ALIGN_WORK_MAX_EDGE = 720;
const TILT_WORK_MAX_EDGE = 360;
const SAME_WAY = 0.9;
/** Beyond this share of the long side a fit can look settled and still be many pixels off. */
const MAX_MOVE = 0.08;

/** Fast strided 2x2-sample box downsample centered symmetrically on each cell (`< 45 ms` at 24 MP). */
export function downsampleForExposureAlign(src: RgbaImage, maxLongEdge = ALIGN_WORK_MAX_EDGE): RgbaImage {
  const { width: sw, height: sh, data: sData } = src;
  const longEdge = Math.max(sw, sh);
  if (longEdge <= maxLongEdge) return src;
  const scale = maxLongEdge / longEdge;
  const outW = Math.max(16, Math.round(sw * scale));
  const outH = Math.max(16, Math.round(sh * scale));
  const out = new Uint8ClampedArray(outW * outH * 4);
  const stepX = sw / outW;
  const stepY = sh / outH;
  const halfQtrX = stepX * 0.25;
  const halfQtrY = stepY * 0.25;
  const maxX = sw - 1;
  const maxY = sh - 1;
  for (let y = 0; y < outH; y += 1) {
    const cy = (y + 0.5) * stepY - 0.5;
    const y0 = Math.max(0, Math.min(maxY, Math.round(cy - halfQtrY)));
    const y1 = Math.max(0, Math.min(maxY, Math.round(cy + halfQtrY)));
    const r0 = y0 * sw;
    const r1 = y1 * sw;
    const dstRow = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const cx = (x + 0.5) * stepX - 0.5;
      const x0 = Math.max(0, Math.min(maxX, Math.round(cx - halfQtrX)));
      const x1 = Math.max(0, Math.min(maxX, Math.round(cx + halfQtrX)));
      const p00 = (r0 + x0) * 4, p10 = (r0 + x1) * 4, p01 = (r1 + x0) * 4, p11 = (r1 + x1) * 4;
      const d = (dstRow + x) * 4;
      out[d] = (sData[p00]! + sData[p10]! + sData[p01]! + sData[p11]! + 2) >> 2;
      out[d + 1] = (sData[p00 + 1]! + sData[p10 + 1]! + sData[p01 + 1]! + sData[p11 + 1]! + 2) >> 2;
      out[d + 2] = (sData[p00 + 2]! + sData[p10 + 2]! + sData[p01 + 2]! + sData[p11 + 2]! + 2) >> 2;
      out[d + 3] = (sData[p00 + 3]! + sData[p10 + 3]! + sData[p01 + 3]! + sData[p11 + 3]! + 2) >> 2;
    }
  }
  return { width: outW, height: outH, data: out };
}

function rgbaToGray(img: RgbaImage): GrayFloatImage {
  const n = img.width * img.height;
  const data = new Float32Array(n);
  const d = img.data;
  const inv = 1 / 255;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    data[i] = (0.299 * d[p]! + 0.587 * d[p + 1]! + 0.114 * d[p + 2]!) * inv;
  }
  return { width: img.width, height: img.height, data };
}

function buildExposureNgfPyramid(img: RgbaImage): readonly NgfLevel[] {
  const grays: GrayFloatImage[] = [rgbaToGray(img)];
  while (grays.length < 3 && Math.min(grays[grays.length - 1]!.width, grays[grays.length - 1]!.height) >= 96) {
    grays.push(reduceGray2x(grays[grays.length - 1]!));
  }
  grays.reverse();
  return grays.map((g) => buildNgfLevel(g, {
    sampleStride: Math.max(1, Math.round(Math.sqrt((g.width * g.height) / 5500))),
    minNormSq: 0.14,
    evenGradSample: true,
  }));
}

interface EdgePoint { readonly x: number; readonly y: number }

/** Where the reference has its clearest edges, strongest first, as shares of its width and height. */
function strongestEdges(pyramid: readonly NgfLevel[]): readonly EdgePoint[] {
  const { width, height, gx, gy, samples } = pyramid[pyramid.length - 1]!;
  const strength = (i: number) => gx[i]! * gx[i]! + gy[i]! * gy[i]!;
  return Array.from(samples).sort((a, b) => strength(b) - strength(a))
    .map((i) => ({ x: ((i % width) + 0.5) / width, y: (Math.floor(i / width) + 0.5) / height }));
}

/**
 * The reference's edges that this shot shows too. Next to blown white an edge seems to move, and one that runs another
 * way here belongs to something that moved: both would pull the fit off.
 */
function pickSharedEdges(edges: readonly EdgePoint[], ref: RgbaImage, mov: RgbaImage, refLevel: NgfLevel, movLevel: NgfLevel, backH: Homography): readonly EdgePoint[] {
  const isShown = (img: RgbaImage, x: number, y: number) => {
    const i = (Math.round(y) * img.width + Math.round(x)) * 4;
    const light = Math.max(img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0);
    return light > 14 && light < 246;
  };
  const turn = Math.atan2(backH[3], backH[0]), c = Math.cos(turn), sn = Math.sin(turn);
  return edges.filter((p) => {
    const x = Math.floor(p.x * ref.width), y = Math.floor(p.y * ref.height), i = y * ref.width + x;
    const at = applyHomography(backH, { x, y });
    if (!at || at.x < 0 || at.y < 0 || at.x >= mov.width - 1 || at.y >= mov.height - 1) return false;
    if (!isShown(ref, x, y) || !isShown(mov, at.x, at.y)) return false;
    const ax = refLevel.gx[i]!, ay = refLevel.gy[i]!;
    const bx = sampleGrayBilinear(movLevel.gx, mov.width, mov.height, at.x, at.y);
    const by = sampleGrayBilinear(movLevel.gy, mov.width, mov.height, at.x, at.y);
    return (c * ax - sn * ay) * bx + (sn * ax + c * ay) * by > SAME_WAY * Math.hypot(ax, ay) * Math.hypot(bx, by);
  });
}

/** How far the farthest corner lands from where it was, as a share of the long side. */
function measureCornerStep(from: Homography, to: Homography, mov: RgbaImage, ref: RgbaImage): number {
  const steps = [[0, 0], [ref.width, 0], [0, ref.height], [ref.width, ref.height]].map(([x, y]) => {
    const a = applyHomography(from, { x: x!, y: y! }), b = applyHomography(to, { x: x!, y: y! });
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity;
  });
  return Math.max(...steps) / Math.max(mov.width, mov.height);
}

/** How much the photo tilts for each bit it shifts when this camera turns (large for a wide lens), or null when it hardly moved. */
function measureTiltPerShift(backH: Homography, ref: RgbaImage, mov: RgbaImage): number | null {
  const cx = ref.width / 2, cy = ref.height / 2, half = Math.hypot(cx, cy);
  const w = backH[6] * cx + backH[7] * cy + backH[8];
  const tx = ((backH[0] * cx + backH[1] * cy + backH[2]) / w - mov.width / 2) / half;
  const ty = ((backH[3] * cx + backH[4] * cy + backH[5]) / w - mov.height / 2) / half;
  const shift = tx * tx + ty * ty;
  if (shift < 2.5e-6) return null;
  const a = backH[0] / w, b = backH[3] / w;
  const tilt = -half * (backH[6] * (a * tx + b * ty) + backH[7] * (a * ty - b * tx)) / (w * shift);
  return Math.max(0, Math.min(2, tilt));
}

function alignExposurePyramids(pyrA: readonly NgfLevel[], pyrB: readonly NgfLevel[]) {
  const { sim: cur, costIdentity: costId, costFitted: costFit, fineA: fA, fineB: fB } = solveNgfPyramidSimilarity(pyrA, pyrB, {
    minSamples: 24,
    maxProbeCap: 16,
    probeFraction: 0.14,
    coarseIters: 10,
    coarseIdIters: 8,
    midIters: 10,
    fineIters: 12,
  });
  const backH = simToHomography(cur, fA.cx, fA.cy, fB.cx, fB.cy);
  const keepId = fA.width === fB.width && fA.height === fB.height
    && (maxCornerDisplacement(backH, fA.width, fA.height) < 0.08 || costFit >= costId);
  const chosen = keepId ? IDENTITY_NGF_SIM : cur;
  const { signedAgreement, overlapFraction } = measureNgfAgreement(fA, fB, chosen, {
    gridDivisor: 52,
    minSamples: 40,
  });
  const aligned = overlapFraction >= 0.45 && signedAgreement >= 0.20 && (1 - Math.min(costId, costFit)) >= 0.10;
  return { aligned, smallBackH: keepId ? IDENTITY_HOMOGRAPHY : backH, isIdentity: keepId, signedAgreement, overlapFraction };
}

const WARP_SPAN = 32;

/**
 * Fixed-point bilinear warp. A perspective row is walked in short spans that are exact at both ends, so it costs
 * two divisions per span and stays within a hundredth of a pixel of the true position.
 */
export function warpRgbaFast(src: RgbaImage, outW: number, outH: number, backwardH: Homography): RgbaImage {
  if (src.width === outW && src.height === outH && maxCornerDisplacement(backwardH, outW, outH) < 0.05) return src;
  const inv8 = 1 / backwardH[8];
  const [h0, h1, h2, h3, h4, h5, h6, h7] = backwardH.map((v) => v * inv8) as unknown as Homography;
  const isAffine = Math.abs(h6) < 1e-10 && Math.abs(h7) < 1e-10;

  const { width: sw, height: sh, data: sData } = src;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const maxU = sw - 1, maxV = sh - 1, rowStride = sw * 4;
  // The fast loop reads four neighbours without looking; the margin keeps rounding along a row from
  // stepping past the last pixel, and `sampleEdge` does the rim.
  const safeMin = 1e-3, safeMaxU = maxU - safeMin, safeMaxV = maxV - safeMin;
  const isSafe = (u: number, v: number) => u >= safeMin && v >= safeMin && u <= safeMaxU && v <= safeMaxV;

  const sampleEdge = (px: number, y: number, dOff: number): void => {
    const w = isAffine ? 1 : h6 * px + h7 * y + 1;
    if (w <= 1e-4) return;
    const uu = (h0 * px + h1 * y + h2) / w, vv = (h3 * px + h4 * y + h5) / w;
    if (uu < -0.5 || vv < -0.5 || uu > maxU + 0.5 || vv > maxV + 0.5) return;
    const cu = uu < 0 ? 0 : uu > maxU ? maxU : uu, cv = vv < 0 ? 0 : vv > maxV ? maxV : vv;
    const x0 = cu | 0, y0 = cv | 0, x1 = x0 < maxU ? x0 + 1 : maxU, y1 = y0 < maxV ? y0 + 1 : maxV;
    const fx = ((cu - x0) * 256) | 0, fy = ((cv - y0) * 256) | 0, ifx = 256 - fx, ify = 256 - fy;
    const w00 = ifx * ify, w10 = fx * ify, w01 = ifx * fy, w11 = fx * fy;
    const p00 = (y0 * sw + x0) * 4, p10 = (y0 * sw + x1) * 4, p01 = (y1 * sw + x0) * 4, p11 = (y1 * sw + x1) * 4;
    for (let c = 0; c < 4; c += 1) {
      out[dOff + c] = (sData[p00 + c]! * w00 + sData[p10 + c]! * w10 + sData[p01 + c]! * w01 + sData[p11 + c]! * w11 + 32768) >>> 16;
    }
  };

  const fillSpan = (from: number, to: number, y: number, uFrom: number, vFrom: number, du: number, dv: number): void => {
    let u = uFrom, v = vFrom;
    for (let x = from, dst = (y * outW + from) * 4; x < to; x += 1, dst += 4, u += du, v += dv) {
      const x0 = u | 0, y0 = v | 0;
      const fx = ((u - x0) * 256) | 0, fy = ((v - y0) * 256) | 0, ifx = 256 - fx, ify = 256 - fy;
      const w00 = ifx * ify, w10 = fx * ify, w01 = ifx * fy, w11 = fx * fy;
      const p00 = (y0 * sw + x0) * 4, p10 = p00 + 4, p01 = p00 + rowStride, p11 = p01 + 4;
      out[dst] = (sData[p00]! * w00 + sData[p10]! * w10 + sData[p01]! * w01 + sData[p11]! * w11 + 32768) >>> 16;
      out[dst + 1] = (sData[p00 + 1]! * w00 + sData[p10 + 1]! * w10 + sData[p01 + 1]! * w01 + sData[p11 + 1]! * w11 + 32768) >>> 16;
      out[dst + 2] = (sData[p00 + 2]! * w00 + sData[p10 + 2]! * w10 + sData[p01 + 2]! * w01 + sData[p11 + 2]! * w11 + 32768) >>> 16;
      out[dst + 3] = (sData[p00 + 3]! * w00 + sData[p10 + 3]! * w10 + sData[p01 + 3]! * w01 + sData[p11 + 3]! * w11 + 32768) >>> 16;
    }
  };

  for (let y = 0; y < outH; y += 1) {
    const at = (x: number): readonly [number, number] => {
      const w = isAffine ? 1 : h6 * x + h7 * y + 1;
      return w > 1e-4 ? [(h0 * x + h1 * y + h2) / w, (h3 * x + h4 * y + h5) / w] : [-1, -1];
    };
    let [u0, v0] = at(0);
    for (let x = 0; x < outW; x += WARP_SPAN) {
      const to = Math.min(outW, x + WARP_SPAN), n = to - x;
      const [u1, v1] = at(to);
      if (isSafe(u0, v0) && isSafe(u1, v1)) fillSpan(x, to, y, u0, v0, (u1 - u0) / n, (v1 - v0) / n);
      else for (let px = x; px < to; px += 1) sampleEdge(px, y, (y * outW + px) * 4);
      u0 = u1; v0 = v1;
    }
  }
  return { width: outW, height: outH, data: out };
}

/**
 * Checks whether two aligned frames share a consistent global exposure ratio on unclipped midtones.
 * Fails closed (`false`) when fewer than 24 valid samples exist so sparse, near-black, or blown-out
 * stray frames are never accepted on missing evidence.
 */
export function isExposureConsistentPair(refSmall: RgbaImage, movSmall: RgbaImage, smallBackH: Homography): boolean {
  const { width: rw, height: rh, data: rD } = refSmall;
  const { width: mw, height: mh, data: mD } = movSmall;
  const step = Math.max(2, Math.floor(Math.sqrt((rw * rh) / 2200)));
  const logs: number[] = [];
  for (let y = 2; y < rh - 2; y += step) {
    for (let x = 2; x < rw - 2; x += step) {
      const w = smallBackH[6] * x + smallBackH[7] * y + smallBackH[8];
      if (w <= 1e-4) continue;
      const u = Math.round((smallBackH[0] * x + smallBackH[1] * y + smallBackH[2]) / w);
      const v = Math.round((smallBackH[3] * x + smallBackH[4] * y + smallBackH[5]) / w);
      if (u < 1 || v < 1 || u >= mw - 1 || v >= mh - 1) continue;
      const pr = (y * rw + x) * 4, pm = (v * mw + u) * 4;
      if (rD[pr + 3]! < 200 || mD[pm + 3]! < 200) continue;
      const rr = rD[pr]!, rg = rD[pr + 1]!, rb = rD[pr + 2]!;
      const mr = mD[pm]!, mg = mD[pm + 1]!, mb = mD[pm + 2]!;
      if (Math.max(rr, rg, rb) > 240 || Math.max(mr, mg, mb) > 240) continue;
      const yR = 0.2126 * SRGB_TO_LIN[rr]! + 0.7152 * SRGB_TO_LIN[rg]! + 0.0722 * SRGB_TO_LIN[rb]!;
      const yM = 0.2126 * SRGB_TO_LIN[mr]! + 0.7152 * SRGB_TO_LIN[mg]! + 0.0722 * SRGB_TO_LIN[mb]!;
      if (yR < 0.008 || yM < 0.008) continue;
      logs.push(Math.log(yM / yR));
    }
  }
  if (logs.length < 24) return false;
  logs.sort((a, b) => a - b);
  const med = logs[logs.length >> 1]!;
  const devs = logs.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  return devs[devs.length >> 1]! <= 0.36;
}

function formatExcludedNames(indices: readonly number[], layerNames?: readonly string[]): string {
  const names = indices.map((i) => layerNames?.[i]?.trim()).filter((n): n is string => Boolean(n));
  if (names.length === indices.length && names.length > 0) {
    const quoted = names.map((n) => `“${n}”`);
    const list = quoted.length === 1
      ? quoted[0]!
      : quoted.length === 2
        ? `${quoted[0]} and ${quoted[1]}`
        : `${quoted.slice(0, -1).join(', ')}, and ${quoted[quoted.length - 1]}`;
    return `Left out ${list} because ${quoted.length === 1 ? 'it does' : 'they do'} not match the other shots.`;
  }
  return `Left out ${countNoun(indices.length, 'photo')} that did not match the other shots.`;
}

export interface ExposureBracketAlignment {
  readonly referenceIndex: number;
  readonly images: readonly RgbaImage[];
  readonly keptIndices: readonly number[];
  readonly excludedIndices: readonly number[];
  readonly alignedCount: number;
  readonly unalignedIndices: readonly number[];
  readonly notice?: string;
}

interface PairAttemptResult {
  readonly aligned: boolean;
  readonly smallBackH: Homography;
  readonly isIdentity: boolean;
}

export function alignExposureBracketStack(
  images: readonly RgbaImage[],
  opts: {
    readonly layerNames?: readonly string[];
    readonly fallbackAlignPair?: (refIdx: number, movIdx: number, ref: RgbaImage, mov: RgbaImage) => { readonly aligned: boolean; readonly backwardH: Homography; readonly isIdentity: boolean };
    readonly refineSubpixel: (ref: RgbaImage, mov: RgbaImage, initBackH: Homography, edgePoints: readonly EdgePoint[], tiltPerShift: number | null) => Homography;
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  },
): ExposureBracketAlignment {
  const count = images.length;
  const allIndices = Array.from({ length: count }, (_, i) => i);
  if (count < 2 || Math.min(images[0]!.width, images[0]!.height) < 64) {
    return { referenceIndex: selectMiddleExposureIndex(images, allIndices), images, keptIndices: allIndices, excludedIndices: [], alignedCount: Math.max(0, count - 1), unalignedIndices: [] };
  }

  opts.onProgress?.(0.05, 'Finding shared edges…');
  const smalls = images.map((img) => downsampleForExposureAlign(img, ALIGN_WORK_MAX_EDGE));
  const pyramids = smalls.map(buildExposureNgfPyramid);

  const pairCache = new Map<string, PairAttemptResult>();
  const failedUndirected = new Set<string>();
  const undirectedKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  const tryPair = (refIdx: number, movIdx: number): PairAttemptResult => {
    const dirKey = `${refIdx}>${movIdx}`;
    const cached = pairCache.get(dirKey);
    if (cached) return cached;
    const uKey = undirectedKey(refIdx, movIdx);
    if (failedUndirected.has(uKey)) {
      return { aligned: false, smallBackH: IDENTITY_HOMOGRAPHY, isIdentity: false };
    }
    const ngf = alignExposurePyramids(pyramids[refIdx]!, pyramids[movIdx]!);
    if (ngf.aligned && (ngf.signedAgreement >= 0.32 || isExposureConsistentPair(smalls[refIdx]!, smalls[movIdx]!, ngf.smallBackH))) {
      const hit: PairAttemptResult = { aligned: true, smallBackH: ngf.smallBackH, isIdentity: ngf.isIdentity };
      pairCache.set(dirKey, hit);
      return hit;
    }
    if (opts.fallbackAlignPair) {
      const fb = opts.fallbackAlignPair(refIdx, movIdx, smalls[refIdx]!, smalls[movIdx]!);
      if (fb.aligned && isExposureConsistentPair(smalls[refIdx]!, smalls[movIdx]!, fb.backwardH)) {
        const hit: PairAttemptResult = { aligned: true, smallBackH: fb.backwardH, isIdentity: fb.isIdentity };
        pairCache.set(dirKey, hit);
        return hit;
      }
    }
    const miss: PairAttemptResult = { aligned: false, smallBackH: IDENTITY_HOMOGRAPHY, isIdentity: false };
    pairCache.set(dirKey, miss);
    failedUndirected.add(uKey);
    return miss;
  };

  const alignAgainst = (anchor: number) => {
    const matched = new Map<number, { readonly smallBackH: Homography; readonly isIdentity: boolean }>();
    for (let i = 0; i < count; i += 1) {
      if (i === anchor) continue;
      const res = tryPair(anchor, i);
      if (res.aligned) matched.set(i, { smallBackH: res.smallBackH, isIdentity: res.isIdentity });
    }
    return matched;
  };

  let refIdx = selectMiddleExposureIndex(smalls, allIndices);
  let pairMap = alignAgainst(refIdx);

  if (pairMap.size === 0 && count >= 3) {
    let bestCluster: number[] = [];
    let bestAnchor = -1;
    let bestMap = new Map<number, { readonly smallBackH: Homography; readonly isIdentity: boolean }>();
    for (let cand = 0; cand < count; cand += 1) {
      if (cand === refIdx) continue;
      const m = alignAgainst(cand);
      if (m.size + 1 > bestCluster.length) {
        bestCluster = [cand, ...m.keys()].sort((a, b) => a - b);
        bestAnchor = cand;
        bestMap = m;
      }
    }
    if (bestCluster.length >= 2) {
      refIdx = selectMiddleExposureIndex(smalls, bestCluster);
      pairMap = refIdx === bestAnchor ? bestMap : alignAgainst(refIdx);
    }
  }

  const refImg = images[refIdx]!, sRef = smalls[refIdx]!;
  const keptImages = new Map<number, RgbaImage>([[refIdx, refImg]]);
  const edges = strongestEdges(pyramids[refIdx]!);
  // The shot that shows the most tells how this camera tilts; a mostly white one could not.
  const clearestFirst = [...pairMap]
    .map(([i, entry]) => ({ i, entry, shared: pickSharedEdges(edges, sRef, smalls[i]!, pyramids[refIdx]!.at(-1)!, pyramids[i]!.at(-1)!, entry.smallBackH) }))
    .sort((a, b) => b.shared.length - a.shared.length);
  let tiltPerShift: number | null = null;
  let warpedDone = 0;
  for (const { i, entry, shared } of clearestFirst) {
    const src = images[i]!, sMov = smalls[i]!;
    warpedDone += 1;
    opts.onProgress?.(0.18 + (0.54 * warpedDone) / Math.max(1, clearestFirst.length), `Lining up shot ${warpedDone + 1} of ${clearestFirst.length + 1}…`);
    let fullBackH = IDENTITY_HOMOGRAPHY;
    if (!entry.isIdentity) {
      const middle = applyHomography(entry.smallBackH, { x: sRef.width / 2, y: sRef.height / 2 });
      if (!middle || Math.hypot(middle.x - sMov.width / 2, middle.y - sMov.height / 2) > MAX_MOVE * Math.max(sMov.width, sMov.height)) continue;
      // A turned camera also tilts the picture, by many pixels in the corners of a large photo: a tiny copy finds
      // most of that, the full photo the rest. A right fit soon stands still; a shot whose fit keeps moving is left out.
      let fit = entry.smallBackH, fitRef = sRef, fitMov = sMov, step = 1;
      for (const [ref, mov] of [[downsampleForExposureAlign(sRef, TILT_WORK_MAX_EDGE), downsampleForExposureAlign(sMov, TILT_WORK_MAX_EDGE)], [refImg, src]] as const) {
        fit = rescaleHomography(fit, fitRef.width, fitRef.height, fitMov.width, fitMov.height, ref.width, ref.height, mov.width, mov.height);
        const points = shared.map((p) => ({ x: p.x * ref.width, y: p.y * ref.height }));
        step = 1;
        for (let pass = 0; pass < 4 && step > 0.004; pass += 1) {
          const next = opts.refineSubpixel(ref, mov, fit, points, tiltPerShift);
          step = measureCornerStep(fit, next, mov, ref);
          fit = next;
        }
        fitRef = ref;
        fitMov = mov;
      }
      if (step > 0.004) continue;
      const scaled = fit;
      const fwd = invertHomography(scaled);
      if (!fwd || !isSaneHomography(fwd, src.width, src.height, refImg.width, refImg.height)) continue;
      tiltPerShift ??= measureTiltPerShift(scaled, refImg, src);
      fullBackH = scaled;
    }
    const isId = src.width === refImg.width && src.height === refImg.height && maxCornerDisplacement(fullBackH, refImg.width, refImg.height) < 0.08;
    keptImages.set(i, isId ? src : warpRgbaFast(src, refImg.width, refImg.height, fullBackH));
    opts.releaseInput?.(i);
  }

  const keptIndices: number[] = [];
  const excludedIndices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (keptImages.has(i)) keptIndices.push(i);
    else excludedIndices.push(i);
  }

  for (const i of excludedIndices) opts.releaseInput?.(i);
  if (keptIndices.length < 2) {
    const notice = 'These photos do not show the same scene, so nothing was merged.';
    return { referenceIndex: 0, images: [images[refIdx]!], keptIndices: [refIdx], excludedIndices, alignedCount: 0, unalignedIndices: excludedIndices, notice };
  }

  const notice = excludedIndices.length > 0 ? formatExcludedNames(excludedIndices, opts.layerNames) : undefined;
  return {
    referenceIndex: keptIndices.indexOf(refIdx),
    images: keptIndices.map((i) => keptImages.get(i)!),
    keptIndices,
    excludedIndices,
    alignedCount: keptIndices.length - 1,
    unalignedIndices: excludedIndices,
    ...(notice ? { notice } : {}),
  };
}
