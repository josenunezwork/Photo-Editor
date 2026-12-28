/**
 * Chained Normalized Gradient Field (NGF) alignment for Focus Stack.
 *
 * Across a focus rail or handheld focus bracket, changing focus shifts magnification slightly
 * ("focus breathing") and blurs edges so Harris corners vanish or drift around bokeh rims.
 * Edge *direction* (`n = grad / sqrt(|grad|^2 + eps^2)`) stays invariant under isotropic blur,
 * so minimizing `mean(1 - max(0, n1 · n2)^2)` coarse-to-fine (1/4 -> 1/2 -> 1) over 4-DOF
 * similarity (scale, rotation, translation) aligns adjacent focus slices cleanly while keeping
 * stationary tripod stacks at exact identity.
 *
 * Interpolating band-limited `(gx, gy)` and normalizing *after* bilinear lookup avoids both
 * unit-vector shrinkage and integer-grid aliasing cusps at `(0, 0)`.
 *
 * Pure math, zero DOM/React dependencies. Pinned to `menu-rare-photographic-merge`.
 */

import { invertHomography, type Homography } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import {
  blur5, IDENTITY_HOMOGRAPHY, isSaneHomography, maxCornerDisplacement, multiplyHomography, rescaleHomography,
  rgbaToWorkingGray, sampleGrayBilinear, type GrayFloatImage,
} from './featureMatch';

/** 4-DOF similarity around `(cx, cy)`: `u = cx + a*(x - cx) - b*(y - cy) + tx`, `v = cy + b*(x - cx) + a*(y - cy) + ty`. */
interface SimParams {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

interface NgfLevel {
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
  /** Packed pixel indices of interior edge samples (`|n|^2 >= 0.12`) on a strided grid. */
  readonly samples: Int32Array;
}

interface NgfPyramid {
  /** Coarsest first (`1/4`, `1/2`, `1` of working resolution). */
  readonly levels: readonly NgfLevel[];
}

export interface FocusPairAlignmentResult {
  readonly aligned: boolean;
  readonly forwardH: Homography;
  readonly backwardH: Homography;
  readonly isIdentity: boolean;
  readonly costIdentity: number;
  readonly costFitted: number;
  readonly signedAgreement: number;
  readonly overlapFraction: number;
}

function simToHomography(p: SimParams, baseCx: number, baseCy: number, movCx: number, movCy: number): Homography {
  return [
    p.a, -p.b, movCx - p.a * baseCx + p.b * baseCy + p.tx,
    p.b, p.a, movCy - p.b * baseCx - p.a * baseCy + p.ty,
    0, 0, 1,
  ];
}

function isSaneFocusSim(p: SimParams, width: number, height: number): boolean {
  const sc = Math.hypot(p.a, p.b);
  if (!Number.isFinite(sc) || sc < 0.80 || sc > 1.25) return false;
  if (Math.abs(Math.atan2(p.b, p.a)) > (15 * Math.PI) / 180) return false;
  if (!Number.isFinite(p.tx) || !Number.isFinite(p.ty)) return false;
  return Math.abs(p.tx) <= width * 0.35 && Math.abs(p.ty) <= height * 0.35;
}

/** Anti-aliased 2x downsample (`[1, 4, 6, 4, 1]/16` separable blur then drop every other sample). */
function reduceGray2x(img: GrayFloatImage): GrayFloatImage {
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

function buildNgfLevel(gray: GrayFloatImage, sampleStride: number): NgfLevel {
  // Two 5-tap blurs (sigma ~ 1.41 px) band-limit gradients below Nyquist so subpixel bilinear
  // lookup has zero integer-grid cusp at identity while suppressing flat-wall sensor grain.
  const sm = blur5(blur5(gray));
  const { data, width: w, height: h } = sm;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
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
      if (y >= 2 && y < h - 2 && x >= 2 && x < w - 2) {
        sumG += Math.hypot(dx, dy);
        cntG += 1;
      }
    }
  }
  const meanGrad = cntG > 0 ? sumG / cntG : 0;
  // Regularizer `eps = max(0.0015, 0.8 * meanGrad)` (~3–5% of strong-edge gradient) suppresses
  // flat-wall noise while normalizing both sharp and defocused edges to unit direction.
  const eps = Math.max(0.0015, 0.8 * meanGrad);
  const eps2 = eps * eps;
  const nx = new Float32Array(w * h);
  const ny = new Float32Array(w * h);
  const picked: number[] = [];
  const margin = Math.max(3, Math.min(8, Math.floor(Math.min(w, h) * 0.02)));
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
        && (y - margin) % sampleStride === 0 && (x - margin) % sampleStride === 0
        && ux * ux + uy * uy >= 0.12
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
function evalNgfCost(base: NgfLevel, mov: NgfLevel, p: SimParams, step = 1): number {
  const { width: wA, cx, cy, nx: nxA, ny: nyA, samples } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const n = samples.length;
  if (n < 32) return 1;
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
function measureNgfAgreement(base: NgfLevel, mov: NgfLevel, p: SimParams): {
  readonly signedAgreement: number;
  readonly overlapFraction: number;
} {
  const { width: wA, height: hA, cx, cy, nx: nxA, ny: nyA } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const sc = Math.hypot(p.a, p.b);
  if (sc < 1e-6) return { signedAgreement: 0, overlapFraction: 0 };
  const c = p.a / sc;
  const sn = p.b / sc;
  const st = Math.max(2, Math.floor(Math.max(wA, hA) / 90));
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
  const signedAgreement = ins >= 48 && denom > 1e-6 ? dotSum / denom : 0;
  return { signedAgreement, overlapFraction };
}

/**
 * Levenberg-Marquardt minimization of `mean(1 - max(0, nA · R(-theta) nB(T(x)))^2)` over 4-DOF
 * similarity `[a, b, tx, ty]`. Uses the exact positive-definite Gauss-Newton Hessian of
 * `r_i = sqrt(1 - d_i^2 + delta)` so every step is a strict descent direction.
 */
function optimizeNgfLevel(base: NgfLevel, mov: NgfLevel, init: SimParams, maxIters: number): SimParams {
  const { width: wA, height: hA, cx, cy, radius: R, nx: nxA, ny: nyA, samples } = base;
  const { width: wB, height: hB, cx: movCx, cy: movCy, gx: gxB, gy: gyB, eps2 } = mov;
  const n = samples.length;
  if (n < 32) return { ...init };

  let cur: SimParams = { ...init };
  let curCost = evalNgfCost(base, mov, cur);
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

      // Normalized gradient finite differences in `(u, v)` without intermediate array allocation.
      const gxp = sampleGrayBilinear(gxB, wB, hB, u + 0.5, v);
      const gyp = sampleGrayBilinear(gyB, wB, hB, u + 0.5, v);
      const invP = 1 / Math.sqrt(gxp * gxp + gyp * gyp + eps2);
      const gxm = sampleGrayBilinear(gxB, wB, hB, u - 0.5, v);
      const gym = sampleGrayBilinear(gyB, wB, hB, u - 0.5, v);
      const invM = 1 / Math.sqrt(gxm * gxm + gym * gym + eps2);
      const dU = apx * (gxp * invP - gxm * invM) + apy * (gyp * invP - gym * invM);

      const gxu = sampleGrayBilinear(gxB, wB, hB, u, v + 0.5);
      const gyu = sampleGrayBilinear(gyB, wB, hB, u, v + 0.5);
      const invU = 1 / Math.sqrt(gxu * gxu + gyu * gyu + eps2);
      const gxd = sampleGrayBilinear(gxB, wB, hB, u, v - 0.5);
      const gyd = sampleGrayBilinear(gyB, wB, hB, u, v - 0.5);
      const invD = 1 / Math.sqrt(gxd * gxd + gyd * gyd + eps2);
      const dV = apx * (gxu * invU - gxd * invD) + apy * (gyu * invU - gyd * invD);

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

    if (used < 32) break;
    for (let i = 0; i < 4; i += 1) {
      for (let j = 0; j < i; j += 1) Hm[i * 4 + j] = Hm[j * 4 + i]!;
      Hm[i * 4 + i] = Hm[i * 4 + i]! * (1 + lambda) + 1e-6;
    }
    const step = solveLinearSystem(Hm, gr, 4);
    if (!step) break;

    const cand: SimParams = {
      a: cur.a + step[0]! * invR,
      b: cur.b + step[1]! * invR,
      tx: cur.tx + step[2]!,
      ty: cur.ty + step[3]!,
    };
    const candCost = isSaneFocusSim(cand, wA, hA) ? evalNgfCost(base, mov, cand) : Infinity;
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

function buildNgfPyramid(img: RgbaImage, maxLongEdge = 1400): NgfPyramid {
  const work = rgbaToWorkingGray(img.data, img.width, img.height, maxLongEdge);
  const grays: GrayFloatImage[] = [work];
  while (grays.length < 3 && Math.min(grays[grays.length - 1]!.width, grays[grays.length - 1]!.height) >= 120) {
    grays.push(reduceGray2x(grays[grays.length - 1]!));
  }
  grays.reverse();
  const levels = grays.map((g, idx) => {
    const isFine = idx === grays.length - 1;
    const stride = isFine && Math.max(g.width, g.height) >= 800 ? 2 : 1;
    return buildNgfLevel(g, stride);
  });
  return { levels };
}

function alignFocusPairPyramids(
  baseW: number,
  baseH: number,
  pyrA: NgfPyramid,
  movW: number,
  movH: number,
  pyrB: NgfPyramid,
): FocusPairAlignmentResult {
  const fail = (costIdentity = 1, costFitted = 1, signedAgreement = 0, overlapFraction = 0): FocusPairAlignmentResult => ({
    aligned: false,
    forwardH: IDENTITY_HOMOGRAPHY,
    backwardH: IDENTITY_HOMOGRAPHY,
    isIdentity: false,
    costIdentity,
    costFitted,
    signedAgreement,
    overlapFraction,
  });

  if (Math.min(baseW, baseH, movW, movH) < 32) return fail();
  const depth = Math.min(pyrA.levels.length, pyrB.levels.length);
  const fineA = pyrA.levels[depth - 1]!;
  const fineB = pyrB.levels[depth - 1]!;
  if (fineA.samples.length < 32 || fineB.meanGrad < 1e-4) return fail();

  // Coarse 2D translation probe at 1/4 working scale catches larger handheld shifts cleanly.
  const coarseA = pyrA.levels[0]!;
  const coarseB = pyrB.levels[0]!;
  const idSim: SimParams = { a: 1, b: 0, tx: 0, ty: 0 };
  let bestCoarse: SimParams = { ...idSim };
  let bestCoarseCost = evalNgfCost(coarseA, coarseB, idSim, 2);
  const maxProbe = Math.min(12, Math.floor(Math.min(coarseA.width, coarseA.height) * 0.12));
  const probeStep = Math.max(2, Math.round(maxProbe / 4));
  for (let dy = -maxProbe; dy <= maxProbe; dy += probeStep) {
    for (let dx = -maxProbe; dx <= maxProbe; dx += probeStep) {
      if (dx === 0 && dy === 0) continue;
      const cand: SimParams = { a: 1, b: 0, tx: dx, ty: dy };
      const c = evalNgfCost(coarseA, coarseB, cand, 2);
      if (c < bestCoarseCost) {
        bestCoarseCost = c;
        bestCoarse = cand;
      }
    }
  }

  let cur = optimizeNgfLevel(coarseA, coarseB, bestCoarse, 14);
  if (bestCoarse.tx !== 0 || bestCoarse.ty !== 0) {
    const fromId = optimizeNgfLevel(coarseA, coarseB, idSim, 12);
    if (evalNgfCost(coarseA, coarseB, fromId) < evalNgfCost(coarseA, coarseB, cur)) cur = fromId;
  }

  for (let lv = 1; lv < depth; lv += 1) {
    const prevB = pyrB.levels[lv - 1]!;
    const nextA = pyrA.levels[lv]!;
    const nextB = pyrB.levels[lv]!;
    cur = {
      a: cur.a,
      b: cur.b,
      tx: cur.tx * (nextB.width / prevB.width),
      ty: cur.ty * (nextB.height / prevB.height),
    };
    cur = optimizeNgfLevel(nextA, nextB, cur, lv === depth - 1 ? 16 : 14);
  }

  const costIdentity = evalNgfCost(fineA, fineB, idSim);
  const costFitted = evalNgfCost(fineA, fineB, cur);
  const scoreId = Math.max(0, 1 - costIdentity);
  const scoreFit = Math.max(0, 1 - costFitted);
  const relImprovement = (scoreFit - scoreId) / Math.max(0.01, scoreId);

  const workBackH = simToHomography(cur, fineA.cx, fineA.cy, fineB.cx, fineB.cy);
  const fullBackH = rescaleHomography(
    workBackH, fineA.width, fineA.height, fineB.width, fineB.height, baseW, baseH, movW, movH,
  );
  const dispFull = maxCornerDisplacement(fullBackH, baseW, baseH);

  // Keep exact identity unless the fitted similarity clearly improves NGF alignment (tripod stacks
  // sit below ~0.35% relative improvement; genuine handheld motion exceeds 0.45% and 2+ px).
  const sameSize = baseW === movW && baseH === movH;
  const keepIdentity = sameSize && (
    dispFull < 0.50
    || costFitted >= costIdentity
    || (relImprovement < 0.0040 && (scoreFit - scoreId) < 0.0013)
  );

  const chosenSim = keepIdentity ? idSim : cur;
  const finalCost = keepIdentity ? costIdentity : costFitted;
  const { signedAgreement, overlapFraction } = measureNgfAgreement(fineA, fineB, chosenSim);

  // Refuse unrelated photos cleanly without bending them.
  const aligned = overlapFraction >= 0.45 && signedAgreement >= 0.16 && (1 - finalCost) >= 0.08;
  if (!aligned) return fail(costIdentity, finalCost, signedAgreement, overlapFraction);

  if (keepIdentity) {
    return {
      aligned: true,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      isIdentity: true,
      costIdentity,
      costFitted: costIdentity,
      signedAgreement,
      overlapFraction,
    };
  }

  const forwardH = invertHomography(fullBackH);
  if (!forwardH || !isSaneHomography(forwardH, movW, movH, baseW, baseH)) {
    return fail(costIdentity, finalCost, signedAgreement, overlapFraction);
  }
  return {
    aligned: true,
    forwardH,
    backwardH: fullBackH,
    isIdentity: false,
    costIdentity,
    costFitted: finalCost,
    signedAgreement,
    overlapFraction,
  };
}

/**
 * Aligns one focus-stack slice `mov` against an adjacent focus slice `base` using coarse-to-fine
 * Normalized Gradient Fields over 4-DOF similarity (scale, rotation, translation).
 * Keeps exact identity unless the fitted transform clearly lowers NGF cost; refuses unrelated
 * photos cleanly without bending them.
 */
export function alignFocusPairNgf(
  base: RgbaImage,
  mov: RgbaImage,
  basePyr?: NgfPyramid,
  movPyr?: NgfPyramid,
): FocusPairAlignmentResult {
  if (Math.min(base.width, base.height, mov.width, mov.height) < 32) {
    return {
      aligned: false,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      isIdentity: false,
      costIdentity: 1,
      costFitted: 1,
      signedAgreement: 0,
      overlapFraction: 0,
    };
  }
  return alignFocusPairPyramids(
    base.width,
    base.height,
    basePyr ?? buildNgfPyramid(base),
    mov.width,
    mov.height,
    movPyr ?? buildNgfPyramid(mov),
  );
}

/**
 * Chains adjacent focus-stack slices outward from the middle slice (`referenceIndex = N >> 1`),
 * composing 4-DOF similarity homographies along the chain so opposite depth planes never align
 * directly across heavy defocus. Releases each consumed input immediately once its chain link
 * finishes, keeping peak resident memory to `N + 1` frames.
 */
export function alignFocusStackChained(
  images: readonly RgbaImage[],
  warp: (src: RgbaImage, outW: number, outH: number, backwardH: Homography) => RgbaImage,
  opts: {
    readonly referenceIndex?: number;
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  } = {},
): {
  readonly referenceIndex: number;
  readonly images: RgbaImage[];
  readonly alignedCount: number;
  readonly unalignedIndices: number[];
} {
  const count = images.length;
  const refIdx = opts.referenceIndex ?? (count >> 1);
  const ref = images[refIdx]!;
  if (Math.min(ref.width, ref.height) < 64) {
    return { referenceIndex: refIdx, images: [...images], alignedCount: Math.max(0, count - 1), unalignedIndices: [] };
  }

  opts.onProgress?.(0.05, 'Finding shared edges…');
  const alignedImages: RgbaImage[] = new Array(count);
  alignedImages[refIdx] = ref;
  const unalignedIndices: number[] = [];
  let alignedCount = 0;
  let doneSteps = 0;

  const refPyr = buildNgfPyramid(ref);

  const runChain = (indices: readonly number[]): void => {
    let parentIdx = refIdx;
    let parentPyr = refPyr;
    let parentBackH: Homography = IDENTITY_HOMOGRAPHY;
    let parentW = ref.width;
    let parentH = ref.height;

    for (let stepIdx = 0; stepIdx < indices.length; stepIdx += 1) {
      const idx = indices[stepIdx]!;
      const src = images[idx]!;
      doneSteps += 1;
      opts.onProgress?.(0.10 + (0.65 * doneSteps) / Math.max(1, count - 1), `Lining up shot ${doneSteps + 1} of ${count}…`);

      const curPyr = buildNgfPyramid(src);
      let pair = alignFocusPairPyramids(parentW, parentH, parentPyr, src.width, src.height, curPyr);
      let chainBackH: Homography | null = pair.aligned
        ? multiplyHomography(pair.backwardH, parentBackH)
        : null;
      if (chainBackH) {
        const chainFwdH = invertHomography(chainBackH);
        const centerMapped = chainFwdH
          ? {
            x: (chainFwdH[0] * src.width * 0.5 + chainFwdH[1] * src.height * 0.5 + chainFwdH[2]) / (chainFwdH[6] * src.width * 0.5 + chainFwdH[7] * src.height * 0.5 + chainFwdH[8]),
            y: (chainFwdH[3] * src.width * 0.5 + chainFwdH[4] * src.height * 0.5 + chainFwdH[5]) / (chainFwdH[6] * src.width * 0.5 + chainFwdH[7] * src.height * 0.5 + chainFwdH[8]),
          }
          : null;
        const shiftOk = centerMapped !== null
          && Math.abs(centerMapped.x - ref.width * 0.5) <= ref.width * 0.45
          && Math.abs(centerMapped.y - ref.height * 0.5) <= ref.height * 0.45;
        if (!chainFwdH || !shiftOk || !isSaneHomography(chainFwdH, src.width, src.height, ref.width, ref.height, 0.5, 2.0)) {
          chainBackH = null;
        }
      }

      if (!chainBackH && parentIdx !== refIdx) {
        pair = alignFocusPairPyramids(ref.width, ref.height, refPyr, src.width, src.height, curPyr);
        if (pair.aligned) chainBackH = pair.backwardH;
      }

      if (chainBackH) {
        const isId = src.width === ref.width && src.height === ref.height && maxCornerDisplacement(chainBackH, ref.width, ref.height) < 0.15;
        alignedImages[idx] = isId ? src : warp(src, ref.width, ref.height, chainBackH);
        alignedCount += 1;
        parentIdx = idx;
        parentPyr = curPyr;
        parentBackH = isId ? IDENTITY_HOMOGRAPHY : chainBackH;
        parentW = src.width;
        parentH = src.height;
      } else {
        alignedImages[idx] = src;
        unalignedIndices.push(idx);
      }
      // Release the consumed input slot right after building `curPyr` and warping, keeping peak memory to N + 1 frames.
      opts.releaseInput?.(idx);
    }
  };

  const right: number[] = [];
  for (let i = refIdx + 1; i < count; i += 1) right.push(i);
  const left: number[] = [];
  for (let i = refIdx - 1; i >= 0; i -= 1) left.push(i);

  runChain(right);
  runChain(left);

  unalignedIndices.sort((a, b) => a - b);
  return { referenceIndex: refIdx, images: alignedImages, alignedCount, unalignedIndices };
}
