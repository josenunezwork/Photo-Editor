/**
 * Shared coarse-to-fine 4-DOF similarity Normalized Gradient Field (NGF) alignment primitives.
 *
 * Used by both Focus Stack (`focusStackAlign.ts`) and Exposure Fusion (`exposureBracketAlign.ts`).
 * Edge direction (`n = grad / sqrt(|grad|^2 + eps^2)`) stays invariant under both isotropic defocus
 * and monotonic exposure changes, so minimizing `mean(1 - max(0, n1 · R(-theta) n2(T(x)))^2)` over
 * 4-DOF similarity `[a, b, tx, ty]` aligns handheld brackets cleanly without warping stationary shots.
 *
 * Pure math, zero DOM/React dependencies. Pinned to `menu-rare-photographic-merge`.
 */

import type { Homography } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';

import { blur5, sampleGrayBilinear, type GrayFloatImage } from './featureMatch';

/** 4-DOF similarity around `(cx, cy)`: `u = movCx + a*(x - cx) - b*(y - cy) + tx`, `v = movCy + b*(x - cx) + a*(y - cy) + ty`. */
export interface NgfSimParams {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export interface NgfLevel {
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly gx: Float32Array;
  readonly gy: Float32Array;
  readonly eps2: number;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly meanGrad: number;
  /** Packed pixel indices of interior edge samples on a strided grid. */
  readonly samples: Int32Array;
}

export interface NgfLevelOptions {
  readonly sampleStride: number;
  readonly minNormSq?: number;
  readonly evenGradSample?: boolean;
}

export interface NgfSolveOptions {
  readonly minSamples?: number;
  readonly maxProbeCap?: number;
  readonly probeFraction?: number;
  readonly coarseIters?: number;
  readonly coarseIdIters?: number;
  readonly midIters?: number;
  readonly fineIters?: number;
}

export interface NgfAgreementOptions {
  readonly gridDivisor?: number;
  readonly minSamples?: number;
}

export const IDENTITY_NGF_SIM: Readonly<NgfSimParams> = Object.freeze({ a: 1, b: 0, tx: 0, ty: 0 });

export function simToHomography(p: NgfSimParams, baseCx: number, baseCy: number, movCx: number, movCy: number): Homography {
  return [
    p.a, -p.b, movCx - p.a * baseCx + p.b * baseCy + p.tx,
    p.b, p.a, movCy - p.b * baseCx - p.a * baseCy + p.ty,
    0, 0, 1,
  ];
}

export function isSaneNgfSim(p: NgfSimParams, width: number, height: number): boolean {
  const sc = Math.hypot(p.a, p.b);
  if (!Number.isFinite(sc) || sc < 0.80 || sc > 1.25) return false;
  if (Math.abs(Math.atan2(p.b, p.a)) > (15 * Math.PI) / 180) return false;
  if (!Number.isFinite(p.tx) || !Number.isFinite(p.ty)) return false;
  return Math.abs(p.tx) <= width * 0.35 && Math.abs(p.ty) <= height * 0.35;
}

/** Anti-aliased 2x downsample (`[1, 4, 6, 4, 1]/16` separable blur then drop every other sample). */
export function reduceGray2x(img: GrayFloatImage): GrayFloatImage {
  const sm = blur5(img);
  const ow = Math.max(16, Math.ceil(img.width / 2));
  const oh = Math.max(16, Math.ceil(img.height / 2));
  const out = new Float32Array(ow * oh);
  const { data, width: sw, height: sh } = sm;
  for (let y = 0; y < oh; y += 1) {
    const sRow = Math.min(sh - 1, y * 2) * sw;
    const dRow = y * ow;
    for (let x = 0; x < ow; x += 1) {
      out[dRow + x] = data[sRow + Math.min(sw - 1, x * 2)]!;
    }
  }
  return { data: out, width: ow, height: oh };
}

export function buildNgfLevel(gray: GrayFloatImage, opts: NgfLevelOptions): NgfLevel {
  // Two 5-tap blurs (sigma ~ 1.41 px) band-limit gradients below Nyquist so subpixel bilinear
  // lookup has zero integer-grid cusp at identity while suppressing flat-wall sensor grain.
  const sm = blur5(blur5(gray));
  const { data, width: w, height: h } = sm;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const evenGrad = Boolean(opts.evenGradSample);
  let sumG = 0;
  let cntG = 0;
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = row + x;
      const dx = (data[i + 1]! - data[i - 1]!) * 0.5;
      const dy = (data[i + w]! - data[i - w]!) * 0.5;
      gx[i] = dx;
      gy[i] = dy;
      if (evenGrad ? ((x & 1) === 0 && (y & 1) === 0) : (y >= 2 && y < h - 2 && x >= 2 && x < w - 2)) {
        sumG += Math.hypot(dx, dy);
        cntG += 1;
      }
    }
  }
  const meanGrad = cntG > 0 ? sumG / cntG : 0;
  const eps = Math.max(0.0015, 0.8 * meanGrad);
  const eps2 = eps * eps;
  const nx = new Float32Array(w * h);
  const ny = new Float32Array(w * h);
  const picked: number[] = [];
  const margin = Math.max(3, Math.min(8, Math.floor(Math.min(w, h) * 0.02)));
  const minNormSq = opts.minNormSq ?? 0.12;
  const stride = Math.max(1, opts.sampleStride);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = row + x;
      const vx = gx[i]!;
      const vy = gy[i]!;
      const inv = 1 / Math.sqrt(vx * vx + vy * vy + eps2);
      const ux = vx * inv;
      const uy = vy * inv;
      nx[i] = ux;
      ny[i] = uy;
      if (
        y >= margin && y < h - margin && x >= margin && x < w - margin
        && (y - margin) % stride === 0 && (x - margin) % stride === 0
        && ux * ux + uy * uy >= minNormSq
      ) {
        picked.push(i);
      }
    }
  }
  return {
    width: w,
    height: h,
    cx: w * 0.5,
    cy: h * 0.5,
    radius: Math.max(1, Math.hypot(w * 0.5, h * 0.5)),
    gx,
    gy,
    eps2,
    nx,
    ny,
    meanGrad,
    samples: Int32Array.from(picked),
  };
}

/** Evaluates `mean(1 - max(0, nA · R(-theta) nB(T(x)))^2)` over the fixed edge set `base.samples`. */
export function evalNgfCost(base: NgfLevel, mov: NgfLevel, p: NgfSimParams, step = 1, minSamples = 32): number {
  const { width: wA, cx, cy, nx: nxA, ny: nyA, samples } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const n = samples.length;
  if (n < minSamples) return 1;
  const sc = Math.hypot(p.a, p.b);
  if (sc < 1e-6) return 1;
  const c = p.a / sc;
  const sn = p.b / sc;
  const limX = wB - 2;
  const limY = hB - 2;
  let sum = 0;
  let count = 0;
  for (let s = 0; s < n; s += step) {
    const idx = samples[s]!;
    const y = (idx / wA) | 0;
    const x = idx - y * wA;
    const rx = x - cx;
    const ry = y - cy;
    const u = movCx + p.a * rx - p.b * ry + p.tx;
    const v = movCy + p.b * rx + p.a * ry + p.ty;
    count += 1;
    if (u < 1 || v < 1 || u >= limX || v >= limY) {
      sum += 1;
      continue;
    }
    const ax = nxA[idx]!;
    const ay = nyA[idx]!;
    const apx = c * ax - sn * ay;
    const apy = sn * ax + c * ay;
    const gbx = sampleGrayBilinear(gxB, wB, hB, u, v);
    const gby = sampleGrayBilinear(gyB, wB, hB, u, v);
    const invB = 1 / Math.sqrt(gbx * gbx + gby * gby + eps2);
    const d = (apx * gbx + apy * gby) * invB;
    sum += d > 0 ? 1 - d * d : 1;
  }
  return count > 0 ? sum / count : 1;
}

/** Signed cosine agreement and geometric overlap on the full interior grid (used to refuse unrelated pairs). */
export function measureNgfAgreement(
  base: NgfLevel,
  mov: NgfLevel,
  p: NgfSimParams,
  opts: NgfAgreementOptions = {},
): { readonly signedAgreement: number; readonly overlapFraction: number } {
  const { width: wA, height: hA, cx, cy, nx: nxA, ny: nyA } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const sc = Math.hypot(p.a, p.b);
  if (sc < 1e-6) return { signedAgreement: 0, overlapFraction: 0 };
  const c = p.a / sc;
  const sn = p.b / sc;
  const st = Math.max(2, Math.floor(Math.max(wA, hA) / (opts.gridDivisor ?? 90)));
  const minSamples = opts.minSamples ?? 48;
  const limX = wB - 2;
  const limY = hB - 2;
  let tot = 0;
  let ins = 0;
  let dotSum = 0;
  let normASum = 0;
  let normBSum = 0;
  for (let y = 2; y < hA - 2; y += st) {
    const row = y * wA;
    const ry = y - cy;
    for (let x = 2; x < wA - 2; x += st) {
      tot += 1;
      const rx = x - cx;
      const u = movCx + p.a * rx - p.b * ry + p.tx;
      const v = movCy + p.b * rx + p.a * ry + p.ty;
      if (u < 1 || v < 1 || u >= limX || v >= limY) continue;
      ins += 1;
      const idx = row + x;
      const ax = nxA[idx]!;
      const ay = nyA[idx]!;
      const apx = c * ax - sn * ay;
      const apy = sn * ax + c * ay;
      const gbx = sampleGrayBilinear(gxB, wB, hB, u, v);
      const gby = sampleGrayBilinear(gyB, wB, hB, u, v);
      const invB = 1 / Math.sqrt(gbx * gbx + gby * gby + eps2);
      const bx = gbx * invB;
      const by = gby * invB;
      dotSum += apx * bx + apy * by;
      normASum += ax * ax + ay * ay;
      normBSum += bx * bx + by * by;
    }
  }
  const overlapFraction = tot > 0 ? ins / tot : 0;
  const denom = Math.sqrt(normASum * normBSum);
  const signedAgreement = ins >= minSamples && denom > 1e-6 ? dotSum / denom : 0;
  return { signedAgreement, overlapFraction };
}

/**
 * Levenberg-Marquardt minimization of `mean(1 - max(0, nA · R(-theta) nB(T(x)))^2)` over 4-DOF
 * similarity `[a, b, tx, ty]`. Uses the exact positive-definite Gauss-Newton Hessian of
 * `r_i = sqrt(1 - d_i^2 + delta)` so every step is a strict descent direction.
 */
export function optimizeNgfLevel(
  base: NgfLevel,
  mov: NgfLevel,
  init: NgfSimParams,
  maxIters: number,
  minSamples = 32,
): NgfSimParams {
  const { width: wA, height: hA, cx, cy, radius: R, nx: nxA, ny: nyA, samples } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const n = samples.length;
  if (n < minSamples) return { ...init };

  let cur: NgfSimParams = { ...init };
  let curCost = evalNgfCost(base, mov, cur, 1, minSamples);
  let lambda = 1e-2;
  const invR = 1 / R;
  const limX = wB - 2.5;
  const limY = hB - 2.5;
  const Hm = new Float64Array(16);
  const gr = new Float64Array(4);
  const J = new Float64Array(4);
  const delta = 0.05;

  for (let it = 0; it < maxIters; it += 1) {
    const sc = Math.hypot(cur.a, cur.b);
    if (sc < 1e-6) break;
    const sc2 = sc * sc;
    const c = cur.a / sc;
    const sn = cur.b / sc;
    Hm.fill(0);
    gr.fill(0);
    let used = 0;

    for (let s = 0; s < n; s += 1) {
      const idx = samples[s]!;
      const y = (idx / wA) | 0;
      const x = idx - y * wA;
      const rx = x - cx;
      const ry = y - cy;
      const u = movCx + cur.a * rx - cur.b * ry + cur.tx;
      const v = movCy + cur.b * rx + cur.a * ry + cur.ty;
      if (u < 1.5 || v < 1.5 || u >= limX || v >= limY) continue;

      const ax = nxA[idx]!;
      const ay = nyA[idx]!;
      const apx = c * ax - sn * ay;
      const apy = sn * ax + c * ay;

      const gbx = sampleGrayBilinear(gxB, wB, hB, u, v);
      const gby = sampleGrayBilinear(gyB, wB, hB, u, v);
      const invB = 1 / Math.sqrt(gbx * gbx + gby * gby + eps2);
      const bx = gbx * invB;
      const by = gby * invB;
      const d = apx * bx + apy * by;
      if (d <= 0.01) continue;

      const dotAt = (uu: number, vv: number): number => {
        const gx = sampleGrayBilinear(gxB, wB, hB, uu, vv);
        const gy = sampleGrayBilinear(gyB, wB, hB, uu, vv);
        return (apx * gx + apy * gy) / Math.sqrt(gx * gx + gy * gy + eps2);
      };
      const dU = dotAt(u + 0.5, v) - dotAt(u - 0.5, v);
      const dV = dotAt(u, v + 0.5) - dotAt(u, v - 0.5);
      const dTheta = -apy * bx + apx * by;

      J[0] = (dU * rx + dV * ry - dTheta * (cur.b / sc2)) * invR;
      J[1] = (-dU * ry + dV * rx + dTheta * (cur.a / sc2)) * invR;
      J[2] = dU;
      J[3] = dV;

      const wt = (d * d) / (Math.max(0, 1 - d * d) + delta);
      used += 1;
      for (let i = 0; i < 4; i += 1) {
        const Ji = J[i]!;
        gr[i] = gr[i]! + d * Ji;
        const wJi = wt * Ji;
        for (let j = i; j < 4; j += 1) Hm[i * 4 + j] = Hm[i * 4 + j]! + wJi * J[j]!;
      }
    }

    if (used < minSamples) break;
    for (let i = 0; i < 4; i += 1) {
      for (let j = 0; j < i; j += 1) Hm[i * 4 + j] = Hm[j * 4 + i]!;
      Hm[i * 4 + i] = Hm[i * 4 + i]! * (1 + lambda) + 1e-6;
    }
    const step = solveLinearSystem(Hm, gr, 4);
    if (!step) break;

    const cand: NgfSimParams = {
      a: cur.a + step[0]! * invR,
      b: cur.b + step[1]! * invR,
      tx: cur.tx + step[2]!,
      ty: cur.ty + step[3]!,
    };
    const candCost = isSaneNgfSim(cand, wA, hA) ? evalNgfCost(base, mov, cand, 1, minSamples) : Infinity;
    if (candCost < curCost - 1e-7) {
      const movePx = Math.hypot(step[0]!, step[1]!, step[2]!, step[3]!);
      cur = cand;
      curCost = candCost;
      lambda = Math.max(1e-5, lambda * 0.35);
      if (movePx < 0.005) break;
    } else {
      lambda = Math.min(1e4, lambda * 5);
      if (lambda >= 1e4) break;
    }
  }

  return cur;
}

/** Coarse-to-fine 2D translation probe followed by multi-scale LM 4-DOF similarity solve. */
export function solveNgfPyramidSimilarity(
  pyrA: readonly NgfLevel[],
  pyrB: readonly NgfLevel[],
  opts: NgfSolveOptions = {},
): { readonly sim: NgfSimParams; readonly costIdentity: number; readonly costFitted: number; readonly fineA: NgfLevel; readonly fineB: NgfLevel } {
  const depth = Math.min(pyrA.length, pyrB.length);
  const minSamples = opts.minSamples ?? 32;
  const coarseA = pyrA[0]!;
  const coarseB = pyrB[0]!;
  const idSim: NgfSimParams = { ...IDENTITY_NGF_SIM };
  let bestCoarse: NgfSimParams = { ...idSim };
  let bestCoarseCost = evalNgfCost(coarseA, coarseB, idSim, 2, minSamples);
  const maxProbe = Math.min(
    opts.maxProbeCap ?? 12,
    Math.floor(Math.min(coarseA.width, coarseA.height) * (opts.probeFraction ?? 0.12)),
  );
  const probeStep = Math.max(2, Math.round(maxProbe / 4));
  for (let dy = -maxProbe; dy <= maxProbe; dy += probeStep) {
    for (let dx = -maxProbe; dx <= maxProbe; dx += probeStep) {
      if (dx === 0 && dy === 0) continue;
      const cand: NgfSimParams = { a: 1, b: 0, tx: dx, ty: dy };
      const c = evalNgfCost(coarseA, coarseB, cand, 2, minSamples);
      if (c < bestCoarseCost) {
        bestCoarseCost = c;
        bestCoarse = cand;
      }
    }
  }

  let cur = optimizeNgfLevel(coarseA, coarseB, bestCoarse, opts.coarseIters ?? 14, minSamples);
  if (bestCoarse.tx !== 0 || bestCoarse.ty !== 0) {
    const fromId = optimizeNgfLevel(coarseA, coarseB, idSim, opts.coarseIdIters ?? 12, minSamples);
    if (evalNgfCost(coarseA, coarseB, fromId, 1, minSamples) < evalNgfCost(coarseA, coarseB, cur, 1, minSamples)) {
      cur = fromId;
    }
  }

  for (let lv = 1; lv < depth; lv += 1) {
    const prevB = pyrB[lv - 1]!;
    const nextA = pyrA[lv]!;
    const nextB = pyrB[lv]!;
    cur = {
      a: cur.a,
      b: cur.b,
      tx: cur.tx * (nextB.width / prevB.width),
      ty: cur.ty * (nextB.height / prevB.height),
    };
    const iters = lv === depth - 1 ? (opts.fineIters ?? 16) : (opts.midIters ?? 14);
    cur = optimizeNgfLevel(nextA, nextB, cur, iters, minSamples);
  }

  const fineA = pyrA[depth - 1]!;
  const fineB = pyrB[depth - 1]!;
  const costIdentity = evalNgfCost(fineA, fineB, idSim, 1, minSamples);
  const costFitted = evalNgfCost(fineA, fineB, cur, 1, minSamples);
  return { sim: cur, costIdentity, costFitted, fineA, fineB };
}
