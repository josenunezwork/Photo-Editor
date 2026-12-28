/**
 * Global panorama camera geometry:
 * - Automatic ordering via largest connected component + central-root Maximum Spanning Tree
 * - Closed-form focal length estimation from homographies (with EXIF prior when present)
 * - Global Levenberg-Marquardt bundle adjustment over SO(3) camera rotations, focal length f, and weak radial lens bend k1
 * - Automatic projection choice (cylindrical vs planar/flat wall)
 * - Automatic Brown & Lowe horizon straightening (wave correction) + optional user horizon tilt
 * - Exact O(W*H) largest inscribed full rectangle ("Cut to a Full Rectangle")
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';

import {
  fitHomographyDlt,
  histogramSimilarity,
  refineHomographyLm,
  type FeatureSet,
  type PairwiseMatchResult,
  type PointMatch,
} from './panoramaFeatures';

export type PanoramaProjection = 'cylindrical' | 'planar';

/** 3x3 row-major rotation matrix (camera-to-world: `p_world = R * d_cam`). */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export interface ShotDimensions {
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly workWidth: number;
  readonly workHeight: number;
  /** EXIF focal length in full-res pixels, or null when missing. */
  readonly exifFocalFullPx: number | null;
}

export interface CameraModel {
  readonly shotIndex: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
  /** Camera-to-leveled-world rotation matrix (`p_world = R * d_cam`). */
  readonly R: Mat3;
  /** Leveled-world-to-camera rotation (`R^T`). */
  readonly Rt: Mat3;
  /** Focal length in full-res pixels. */
  readonly focalFullPx: number;
  /** Inverse radial lens distortion coefficient `r_src = r_u * (1 + k1 * r_u^2)` where `r_u` is normalized by half-diagonal. */
  readonly k1: number;
  /** For pure flat-wall planar mode: backward homography from centered full-res panorama pixels `(X, Y)` to full-res source `(x, y)`. */
  readonly planarBackH: Homography | null;
}

export interface SolvedPanoramaGeometry {
  readonly ok: true;
  /** Matched photo indices ordered left-to-right in the leveled panorama. */
  readonly orderedIndices: readonly number[];
  /** Indices of photos that did not match the main connected group. */
  readonly excludedIndices: readonly number[];
  /** Chosen projection ('cylindrical' for turned wide views, 'planar' for few shots or flat walls). */
  readonly projection: PanoramaProjection;
  /** Per-matched-shot camera models, indexed parallel to `orderedIndices`. */
  readonly cameras: readonly CameraModel[];
  /** Focal length / cylinder radius in full-res output pixels (1 output px ~= 1 source px near center). */
  readonly outputFocalFullPx: number;
  /** True when camera-motion horizon leveling is under-constrained (2-view, narrow 3-view, or 2×2 grid). */
  readonly needsHorizonRefine?: boolean;
  readonly horizonRefineMode?: 'none' | 'sure' | 'full';
  /** True when the matched photos form a vertical stack rather than a horizontal row. */
  readonly isVertical?: boolean;
}

/** Why the photos cannot be joined, in one sentence for the person. */
export interface FailedPanoramaGeometry {
  readonly ok: false;
  readonly message: string;
}

const TOO_LITTLE_OVERLAP: FailedPanoramaGeometry = {
  ok: false,
  message: 'These photos do not overlap enough to join. Overlap each photo by at least a fifth.',
};
const NOT_ONE_PLACE: FailedPanoramaGeometry = {
  ok: false,
  message: 'These photos do not look like they were taken from the same place. Choose overlapping photos taken from one spot.',
};

export type PanoramaGeometryOutcome = SolvedPanoramaGeometry | FailedPanoramaGeometry;

export interface PanoramaCanvasBounds {
  /** Panorama coordinate of pixel `(0, 0)` of the output image (in full-res centered panorama units). */
  readonly minX: number;
  readonly minY: number;
  /** Native uncropped full-resolution dimensions. */
  readonly uncroppedFullW: number;
  readonly uncroppedFullH: number;
  /** Largest full-rectangle crop inside the uncropped bounds (in native full-res pixels relative to uncropped `(0, 0)`). */
  readonly cropX: number;
  readonly cropY: number;
  readonly cropW: number;
  readonly cropH: number;
}

const IDENTITY_MAT3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ── 3x3 Matrix & SO(3) helpers ───────────────────────────────────────────────

function mat3Mul(A: Mat3, B: Mat3): Mat3 {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

function mat3Transpose(A: Mat3): Mat3 {
  return [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
}

/** Rodrigues exponential map `exp([wx, wy, wz]_x)`. */
export function rodrigues(wx: number, wy: number, wz: number): Mat3 {
  const theta = Math.hypot(wx, wy, wz);
  if (theta < 1e-10) {
    return [1, -wz, wy, wz, 1, -wx, -wy, wx, 1];
  }
  const inv = 1 / theta;
  const kx = wx * inv;
  const ky = wy * inv;
  const kz = wz * inv;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const omc = 1 - c;
  return [
    c + kx * kx * omc, kx * ky * omc - kz * s, kx * kz * omc + ky * s,
    ky * kx * omc + kz * s, c + ky * ky * omc, ky * kz * omc - kx * s,
    kz * kx * omc - ky * s, kz * ky * omc + kx * s, c + kz * kz * omc,
  ];
}

/** Projects a nearly-orthogonal 3x3 matrix onto the nearest proper rotation matrix in SO(3) via polar iteration. */
function orthonormalizeSO3(M: Mat3): Mat3 {
  let A = Float64Array.from(M);
  for (let iter = 0; iter < 6; iter += 1) {
    // A_next = 0.5 * (A + (A^T)^(-1))
    const a0 = A[0]!, a1 = A[1]!, a2 = A[2]!;
    const a3 = A[3]!, a4 = A[4]!, a5 = A[5]!;
    const a6 = A[6]!, a7 = A[7]!, a8 = A[8]!;
    const c00 = a4 * a8 - a5 * a7;
    const c01 = a5 * a6 - a3 * a8;
    const c02 = a3 * a7 - a4 * a6;
    const det = a0 * c00 + a1 * c01 + a2 * c02;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return IDENTITY_MAT3;
    const inv = 1 / det;
    const next = new Float64Array(9);
    // Row i of (A^T)^-1 = (cofactor row i) / det!
    next[0] = 0.5 * (a0 + c00 * inv);
    next[1] = 0.5 * (a1 + c01 * inv);
    next[2] = 0.5 * (a2 + c02 * inv);
    next[3] = 0.5 * (a3 + (a2 * a7 - a1 * a8) * inv);
    next[4] = 0.5 * (a4 + (a0 * a8 - a2 * a6) * inv);
    next[5] = 0.5 * (a5 + (a1 * a6 - a0 * a7) * inv);
    next[6] = 0.5 * (a6 + (a1 * a5 - a2 * a4) * inv);
    next[7] = 0.5 * (a7 + (a2 * a3 - a0 * a5) * inv);
    next[8] = 0.5 * (a8 + (a0 * a4 - a1 * a3) * inv);
    A = next;
  }
  return [A[0]!, A[1]!, A[2]!, A[3]!, A[4]!, A[5]!, A[6]!, A[7]!, A[8]!];
}

/** Smallest eigenvector of a symmetric 3x3 matrix via Jacobi eigenvalue iteration. */
function smallestEigenvector3x3(S: readonly number[]): [number, number, number] {
  const A = Float64Array.from(S);
  const V = Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const pairs: readonly [number, number][] = [[0, 1], [0, 2], [1, 2]];
  for (let sweep = 0; sweep < 12; sweep += 1) {
    for (const [p, q] of pairs) {
      const apq = A[p * 3 + q]!;
      if (Math.abs(apq) < 1e-13) continue;
      const app = A[p * 3 + p]!;
      const aqq = A[q * 3 + q]!;
      const tau = (aqq - app) / (2 * apq);
      const t = tau >= 0 ? 1 / (tau + Math.hypot(1, tau)) : -1 / (-tau + Math.hypot(1, tau));
      const c = 1 / Math.hypot(1, t);
      const s = t * c;
      A[p * 3 + p] = app - t * apq;
      A[q * 3 + q] = aqq + t * apq;
      A[p * 3 + q] = 0;
      A[q * 3 + p] = 0;
      const r = 3 - p - q;
      const arp = A[r * 3 + p]!;
      const arq = A[r * 3 + q]!;
      A[r * 3 + p] = A[p * 3 + r] = c * arp - s * arq;
      A[r * 3 + q] = A[q * 3 + r] = s * arp + c * arq;
      for (let k = 0; k < 3; k += 1) {
        const vp = V[k * 3 + p]!;
        const vq = V[k * 3 + q]!;
        V[k * 3 + p] = c * vp - s * vq;
        V[k * 3 + q] = s * vp + c * vq;
      }
    }
  }
  let minIdx = 0;
  if (A[4]! < A[minIdx * 4]!) minIdx = 1;
  if (A[8]! < A[minIdx * 4]!) minIdx = 2;
  const vx = V[minIdx]!;
  const vy = V[3 + minIdx]!;
  const vz = V[6 + minIdx]!;
  const len = Math.hypot(vx, vy, vz) || 1;
  return [vx / len, vy / len, vz / len];
}

// ── Closed-form focal length estimation from centered homographies ───────────

/** Converts pixel homography `H: i -> j` to centered coordinates `(x - W/2, y - H/2)`. */
function centerHomography(H: Homography, wI: number, hI: number, wJ: number, hJ: number): Homography {
  const cxI = wI * 0.5;
  const cyI = hI * 0.5;
  const cxJ = wJ * 0.5;
  const cyJ = hJ * 0.5;
  // T_j * H * T_i^{-1} where T_j subtracts (cxJ, cyJ) and T_i^{-1} adds (cxI, cyI).
  const TI: Homography = [1, 0, cxI, 0, 1, cyI, 0, 0, 1];
  const TJ: Homography = [1, 0, -cxJ, 0, 1, -cyJ, 0, 0, 1];
  const A = mat3Mul(H, TI);
  const C = mat3Mul(TJ, A);
  const s = Math.abs(C[8]) > 1e-10 ? 1 / C[8] : 1;
  return [C[0] * s, C[1] * s, C[2] * s, C[3] * s, C[4] * s, C[5] * s, C[6] * s, C[7] * s, C[8] * s];
}

/**
 * Estimates normalized focal length `f / max(W, H)` from a centered homography using Brown & Lowe / Shum & Szeliski
 * orthogonality equations on `R ~ K^{-1} H K`. Returns candidate estimates (may be empty if motion is near pure shift).
 */
function estimateFocalCandidatesFromCenteredH(H: Homography, normS: number, maxNormF = 5.0): number[] {
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  const out: number[] = [];
  const accept = (f2: number) => {
    if (!Number.isFinite(f2) || f2 <= 0) return;
    const fNorm = Math.sqrt(f2) / normS;
    if (fNorm >= 0.50 && fNorm <= maxNormF) out.push(fNorm);
  };
  // Row orthogonality: h0*h3 + h1*h4 + h2*h5 / f^2 = 0
  const d1 = h0 * h3 + h1 * h4;
  if (Math.abs(d1) > 1e-6) accept(-(h2 * h5) / d1);
  // Row equal norms: h0^2 + h1^2 + h2^2/f^2 = h3^2 + h4^2 + h5^2/f^2
  const d2 = h0 * h0 + h1 * h1 - h3 * h3 - h4 * h4;
  if (Math.abs(d2) > 1e-5) accept((h5 * h5 - h2 * h2) / d2);
  // Col orthogonality: h0*h1 + h3*h4 + f^2 * h6*h7 = 0
  const d3 = h6 * h7;
  if (Math.abs(d3) > 1e-11) accept(-(h0 * h1 + h3 * h4) / d3);
  // Col equal norms: h0^2 + h3^2 + f^2*h6^2 = h1^2 + h4^2 + f^2*h7^2
  const d4 = h6 * h6 - h7 * h7;
  if (Math.abs(d4) > 1e-11) accept((h1 * h1 + h4 * h4 - h0 * h0 - h3 * h3) / d4);
  return out;
}

/** Converts centered pixel `(u, v)` to undistorted `(uu, vu)` by inverting `r = r_u * (1 + k1 * r_u^2)`. */
function undistortCentered(u: number, v: number, halfDiag: number, k1: number): { readonly x: number; readonly y: number } {
  if (Math.abs(k1) < 1e-7) return { x: u, y: v };
  const rPx = Math.hypot(u, v);
  if (rPx < 1e-9) return { x: u, y: v };
  const r = rPx / halfDiag;
  let ru = r;
  for (let it = 0; it < 3; it += 1) {
    const f = ru * (1 + k1 * ru * ru) - r;
    const df = 1 + 3 * k1 * ru * ru;
    if (Math.abs(df) < 0.1) break;
    ru -= f / df;
  }
  const ratio = ru / r;
  return { x: u * ratio, y: v * ratio };
}

/** Applies radial distortion `r_src = r_u * (1 + k1 * r_u^2)` in centered pixels. */
function distortCentered(uu: number, vu: number, halfDiag: number, k1: number): { readonly x: number; readonly y: number } {
  if (Math.abs(k1) < 1e-7) return { x: uu, y: vu };
  const rn2 = (uu * uu + vu * vu) / (halfDiag * halfDiag);
  const s = 1 + k1 * rn2;
  return { x: uu * s, y: vu * s };
}

// ── Global Rotation + Focal + Lens Distortion Bundle Adjustment ──────────────

interface BaShot {
  readonly workW: number;
  readonly workH: number;
  readonly normS: number;
  readonly halfDiag: number;
  readonly exifNormF: number | null;
}

interface BaEdge {
  readonly a: number; // local index in component [0..M-1]
  readonly b: number;
  readonly pts: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }[];
}

function runRotationBundleAdjustment(
  baShots: readonly BaShot[],
  edges: readonly BaEdge[],
  initR: readonly Mat3[],
  rootLocal: number,
  initNormF: number,
  hasExifPrior: boolean,
): { readonly rotations: readonly Mat3[]; readonly normF: number; readonly k1: number; readonly rmsPx: number } {
  const M = baShots.length;
  const rotIndices: number[] = [];
  for (let i = 0; i < M; i += 1) if (i !== rootLocal) rotIndices.push(i);
  const nRot = rotIndices.length;
  const fParamIdx = nRot * 3;
  const kParamIdx = fParamIdx + 1;
  const nParams = nRot * 3 + 2;

  let R = initR.map((m) => orthonormalizeSO3(m));
  let normF = Math.max(0.45, Math.min(4.5, initNormF));
  let k1 = 0;

  // Subsample edges if huge so BA finishes in < 20 ms even with 8 shots.
  const sampledEdges = edges.map((e) => {
    if (e.pts.length <= 90) return e;
    const step = e.pts.length / 90;
    const pts = [];
    for (let t = 0; t < 90; t += 1) pts.push(e.pts[Math.floor(t * step)]!);
    return { a: e.a, b: e.b, pts };
  });

  // Total 2D residuals (bidirectional: a->b and b->a for each correspondence).
  let totalPairs = 0;
  let outerInliers = 0;
  for (const e of sampledEdges) {
    totalPairs += e.pts.length;
    const sA = baShots[e.a]!;
    const sB = baShots[e.b]!;
    const cxA = sA.workW * 0.5, cyA = sA.workH * 0.5;
    const cxB = sB.workW * 0.5, cyB = sB.workH * 0.5;
    const rThreshA = 0.55 * sA.halfDiag;
    const rThreshB = 0.55 * sB.halfDiag;
    for (const p of e.pts) {
      if (Math.hypot(p.x1 - cxA, p.y1 - cyA) > rThreshA || Math.hypot(p.x2 - cxB, p.y2 - cyB) > rThreshB) {
        outerInliers += 1;
      }
    }
  }
  const nRes = totalPairs * 4;
  if (nRes < 8) return { rotations: R, normF, k1, rmsPx: 0 };
  // Lock k1 = 0 on 2-view no-EXIF pairs (f, k1, and yaw are collinear) or when inliers lack peripheral radial spread.
  const unlockK1 = (M > 2 || hasExifPrior) && outerInliers >= 24;
  const kPriorW = hasExifPrior ? 12.0 : 28.0;
  const twoViewNoExif = M <= 2 && !hasExifPrior;

  const sigma = 2.0;
  const sigma2 = sigma * sigma;

  const evalResiduals = (rots: readonly Mat3[], fNorm: number, kVal: number, out: Float64Array): { cost: number; rms: number } => {
    let idx = 0;
    let cost = 0;
    let sqSum = 0;
    let validCount = 0;
    for (const e of sampledEdges) {
      const sA = baShots[e.a]!;
      const sB = baShots[e.b]!;
      const fA = sA.exifNormF !== null && hasExifPrior ? sA.exifNormF * sA.normS * (fNorm / initNormF) : fNorm * sA.normS;
      const fB = sB.exifNormF !== null && hasExifPrior ? sB.exifNormF * sB.normS * (fNorm / initNormF) : fNorm * sB.normS;
      const rA = rots[e.a]!;
      const rB = rots[e.b]!;
      // Relative rotation A -> B: R_ab = R_b^T * R_a; B -> A = R_ab^T.
      const Rab = mat3Mul(mat3Transpose(rB), rA);
      const cxA = sA.workW * 0.5;
      const cyA = sA.workH * 0.5;
      const cxB = sB.workW * 0.5;
      const cyB = sB.workH * 0.5;

      for (const p of e.pts) {
        // Forward A -> B
        const uA = undistortCentered(p.x1 - cxA, p.y1 - cyA, sA.halfDiag, kVal);
        const rx = uA.x / fA;
        const ry = uA.y / fA;
        const qx = Rab[0] * rx + Rab[1] * ry + Rab[2];
        const qy = Rab[3] * rx + Rab[4] * ry + Rab[5];
        const qz = Math.max(0.05, Rab[6] * rx + Rab[7] * ry + Rab[8]);
        const dB = distortCentered((qx / qz) * fB, (qy / qz) * fB, sB.halfDiag, kVal);
        const ex1 = dB.x + cxB - p.x2;
        const ey1 = dB.y + cyB - p.y2;

        // Backward B -> A
        const uB = undistortCentered(p.x2 - cxB, p.y2 - cyB, sB.halfDiag, kVal);
        const bx = uB.x / fB;
        const by = uB.y / fB;
        const px = Rab[0] * bx + Rab[3] * by + Rab[6];
        const py = Rab[1] * bx + Rab[4] * by + Rab[7];
        const pz = Math.max(0.05, Rab[2] * bx + Rab[5] * by + Rab[8]);
        const dA = distortCentered((px / pz) * fA, (py / pz) * fA, sA.halfDiag, kVal);
        const ex2 = dA.x + cxA - p.x1;
        const ey2 = dA.y + cyA - p.y1;

        out[idx++] = ex1;
        out[idx++] = ey1;
        out[idx++] = ex2;
        out[idx++] = ey2;
        const e1Sq = ex1 * ex1 + ey1 * ey1;
        const e2Sq = ex2 * ex2 + ey2 * ey2;
        cost += Math.log(1 + e1Sq / sigma2) + Math.log(1 + e2Sq / sigma2);
        sqSum += Math.min(25, e1Sq) + Math.min(25, e2Sq);
        validCount += 2;
      }
    }
    // Gentle priors on k1 (near 0) and on focal length if EXIF is known or 2-view no-EXIF.
    cost += kPriorW * kVal * kVal;
    if (hasExifPrior) {
      const df = (fNorm - initNormF) / Math.max(0.2, initNormF);
      cost += 24.0 * df * df;
    } else if (twoViewNoExif) {
      const logF = Math.log(Math.max(0.2, fNorm) / Math.max(0.55, initNormF));
      cost += 6.0 * logF * logF;
    } else {
      const logF = Math.log(Math.max(0.2, fNorm) / 1.15);
      cost += 0.25 * logF * logF;
    }
    return { cost, rms: validCount > 0 ? Math.sqrt(sqSum / validCount) : 0 };
  };

  const r0 = new Float64Array(nRes);
  const rPert = new Float64Array(nRes);
  const J = new Float64Array(nRes * nParams);
  const JTJ = new Float64Array(nParams * nParams);
  const JTr = new Float64Array(nParams);

  let state = evalResiduals(R, normF, k1, r0);
  let lambda = 1e-2;
  const epsRot = 1e-5;
  const epsF = 1e-4;
  const epsK = 1e-5;

  for (let iter = 0; iter < 22; iter += 1) {
    // Numerical Jacobian (forward differences, super stable and exact for SO(3) + k1).
    for (let pi = 0; pi < nRot; pi += 1) {
      const shotIdx = rotIndices[pi]!;
      for (let axis = 0; axis < 3; axis += 1) {
        const col = pi * 3 + axis;
        const dR = rodrigues(axis === 0 ? epsRot : 0, axis === 1 ? epsRot : 0, axis === 2 ? epsRot : 0);
        const Rtrial = R.slice();
        Rtrial[shotIdx] = mat3Mul(R[shotIdx]!, dR);
        evalResiduals(Rtrial, normF, k1, rPert);
        const invEps = 1 / epsRot;
        for (let k = 0; k < nRes; k += 1) J[k * nParams + col] = (rPert[k]! - r0[k]!) * invEps;
      }
    }
    evalResiduals(R, normF + epsF, k1, rPert);
    for (let k = 0; k < nRes; k += 1) J[k * nParams + fParamIdx] = (rPert[k]! - r0[k]!) / epsF;
    if (unlockK1) {
      evalResiduals(R, normF, k1 + epsK, rPert);
      for (let k = 0; k < nRes; k += 1) J[k * nParams + kParamIdx] = (rPert[k]! - r0[k]!) / epsK;
    } else {
      for (let k = 0; k < nRes; k += 1) J[k * nParams + kParamIdx] = 0;
    }

    JTJ.fill(0);
    JTr.fill(0);
    for (let pairIdx = 0; pairIdx < totalPairs * 2; pairIdx += 1) {
      const rxIdx = pairIdx * 2;
      const ex = r0[rxIdx]!;
      const ey = r0[rxIdx + 1]!;
      const wt = 1 / (1 + (ex * ex + ey * ey) / sigma2);
      const offX = rxIdx * nParams;
      const offY = (rxIdx + 1) * nParams;
      for (let r = 0; r < nParams; r += 1) {
        const jxr = J[offX + r]!;
        const jyr = J[offY + r]!;
        if (jxr === 0 && jyr === 0) continue;
        JTr[r] = JTr[r]! - wt * (jxr * ex + jyr * ey);
        const rowOff = r * nParams;
        for (let c = r; c < nParams; c += 1) {
          JTJ[rowOff + c] = JTJ[rowOff + c]! + wt * (jxr * J[offX + c]! + jyr * J[offY + c]!);
        }
      }
    }

    // Add prior gradient/Hessian for k1 and focal length.
    JTJ[kParamIdx * nParams + kParamIdx] = JTJ[kParamIdx * nParams + kParamIdx]! + 2 * kPriorW;
    JTr[kParamIdx] = JTr[kParamIdx]! - 2 * kPriorW * k1;
    if (hasExifPrior) {
      const invS2 = 48.0 / (Math.max(0.2, initNormF) ** 2);
      JTJ[fParamIdx * nParams + fParamIdx] = JTJ[fParamIdx * nParams + fParamIdx]! + invS2;
      JTr[fParamIdx] = JTr[fParamIdx]! - invS2 * (normF - initNormF);
    } else if (twoViewNoExif) {
      const targetF = Math.max(0.55, initNormF);
      JTJ[fParamIdx * nParams + fParamIdx] = JTJ[fParamIdx * nParams + fParamIdx]! + 12.0 / Math.max(0.2, normF * normF);
      JTr[fParamIdx] = JTr[fParamIdx]! - 12.0 * Math.log(Math.max(0.2, normF) / targetF) / Math.max(0.2, normF);
    } else {
      JTJ[fParamIdx * nParams + fParamIdx] = JTJ[fParamIdx * nParams + fParamIdx]! + 0.5 / Math.max(0.2, normF * normF);
      JTr[fParamIdx] = JTr[fParamIdx]! - 0.5 * Math.log(Math.max(0.2, normF) / 1.15) / Math.max(0.2, normF);
    }

    for (let r = 0; r < nParams; r += 1) {
      for (let c = 0; c < r; c += 1) JTJ[r * nParams + c] = JTJ[c * nParams + r]!;
      JTJ[r * nParams + r] = JTJ[r * nParams + r]! * (1 + lambda) + 1e-6;
    }

    const delta = solveLinearSystem(JTJ, JTr, nParams);
    if (!delta) break;

    const nextR = R.slice();
    let maxStep = 0;
    for (let pi = 0; pi < nRot; pi += 1) {
      const wx = Math.max(-0.25, Math.min(0.25, delta[pi * 3]!));
      const wy = Math.max(-0.25, Math.min(0.25, delta[pi * 3 + 1]!));
      const wz = Math.max(-0.25, Math.min(0.25, delta[pi * 3 + 2]!));
      maxStep = Math.max(maxStep, Math.abs(wx), Math.abs(wy), Math.abs(wz));
      nextR[rotIndices[pi]!] = orthonormalizeSO3(mat3Mul(R[rotIndices[pi]!]!, rodrigues(wx, wy, wz)));
    }
    const nextF = Math.max(0.50, Math.min(twoViewNoExif ? 2.2 : 4.5, normF + Math.max(-0.4, Math.min(0.4, delta[fParamIdx]!))));
    const nextK = unlockK1 ? Math.max(-0.18, Math.min(0.18, k1 + Math.max(-0.04, Math.min(0.04, delta[kParamIdx]!)))) : 0;
    maxStep = Math.max(maxStep, Math.abs(nextF - normF) * 0.2, Math.abs(nextK - k1));

    const candRes = new Float64Array(nRes);
    const candState = evalResiduals(nextR, nextF, nextK, candRes);
    if (candState.cost < state.cost) {
      R = nextR;
      normF = nextF;
      k1 = nextK;
      r0.set(candRes);
      state = candState;
      lambda = Math.max(1e-5, lambda * 0.35);
      if (maxStep < 1e-5) break;
    } else {
      lambda = Math.min(1e5, lambda * 5);
      if (lambda >= 1e5) break;
    }
  }

  return { rotations: R, normF, k1, rmsPx: state.rms };
}

/**
 * Brown & Lowe automatic horizon straightening (wave correction):
 * finds the world-down axis `u` orthogonal to all camera right-axes `x_i`, centers the panorama on the mean
 * viewing direction `z_c`, and builds `R_level` mapping old world coords into leveled panorama world coords.
 */
function computeHorizonLevelRotation(rotations: readonly Mat3[]): { readonly Rlevel: Mat3; readonly needsHorizonRefine: boolean; readonly horizonRefineMode: 'none' | 'sure' | 'full' } {
  const n = rotations.length;
  let horizonRefineMode: 'none' | 'sure' | 'full' = n <= 2 ? 'full' : 'none';
  // Mean camera-down (y) and mean camera-forward (z).
  let myX = 0, myY = 0, myZ = 0;
  let mzX = 0, mzY = 0, mzZ = 0;
  for (const R of rotations) {
    myX += R[1]; myY += R[4]; myZ += R[7];
    mzX += R[2]; mzY += R[5]; mzZ += R[8];
  }
  const myLen = Math.hypot(myX, myY, myZ) || 1;
  myX /= myLen; myY /= myLen; myZ /= myLen;
  const mzLen = Math.hypot(mzX, mzY, mzZ) || 1;
  mzX /= mzLen; mzY /= mzLen; mzZ /= mzLen;

  // Covariance C = sum(x_i x_i^T) + small Tikhonov anchor toward mean-down so tiny-yaw pairs stay stable.
  const eps = 0.015 * n;
  const C = [
    eps * (1 - myX * myX), -eps * myX * myY, -eps * myX * myZ,
    -eps * myY * myX, eps * (1 - myY * myY), -eps * myY * myZ,
    -eps * myZ * myX, -eps * myZ * myY, eps * (1 - myZ * myZ),
  ];
  for (const R of rotations) {
    const x0 = R[0], x1 = R[3], x2 = R[6];
    C[0] = C[0]! + x0 * x0; C[1] = C[1]! + x0 * x1; C[2] = C[2]! + x0 * x2;
    C[3] = C[3]! + x1 * x0; C[4] = C[4]! + x1 * x1; C[5] = C[5]! + x1 * x2;
    C[6] = C[6]! + x2 * x0; C[7] = C[7]! + x2 * x1; C[8] = C[8]! + x2 * x2;
  }

  // Optical-axis pan constraint (invariant to uniform camera roll and constant upward/downward skyline pitch):
  // - Single-row pans (n >= 3): constrain world-down orthogonal to the principal horizontal axis of centered optical
  //   axes `(z_i - z_mean)`, scaled smoothly by horizontal span so wide pans remove uniform roll without tilting
  //   pitched-up skyline pans or amplifying single-shot pitch jitter.
  // - Multi-row grids (n >= 4): constrain world-down orthogonal to both same-row horizontal steps `h` and
  //   perpendicular-to-column axes `v × mz` (strictly rejecting diagonals), weighted directly by `len^2`
  //   (inverse angular variance) so both grid axes balance handheld pitch/yaw jitter without overfitting short rows.
  if (n >= 3) {
    const meanZx = (mzX * mzLen) / n;
    const meanZy = (mzY * mzLen) / n;
    const meanZz = (mzZ * mzLen) / n;
    const negZc = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const H = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    let maxHorizSq = 0;
    let maxVert = 0;
    let sumGridWeight = 0;
    for (let i = 0; i < n; i += 1) {
      const Ri = rotations[i]!;
      const czx = Ri[2] - meanZx;
      const czy = Ri[5] - meanZy;
      const czz = Ri[8] - meanZz;
      negZc[0] = negZc[0]! - czx * czx; negZc[1] = negZc[1]! - czx * czy; negZc[2] = negZc[2]! - czx * czz;
      negZc[3] = negZc[3]! - czy * czx; negZc[4] = negZc[4]! - czy * czy; negZc[5] = negZc[5]! - czy * czz;
      negZc[6] = negZc[6]! - czz * czx; negZc[7] = negZc[7]! - czz * czy; negZc[8] = negZc[8]! - czz * czz;
      for (let j = i + 1; j < n; j += 1) {
        const Rj = rotations[j]!;
        const dx = Rj[2] - Ri[2], dy = Rj[5] - Ri[5], dzv = Rj[8] - Ri[8];
        const projDown = dx * myX + dy * myY + dzv * myZ;
        const absDown = Math.abs(projDown);
        if (absDown > maxVert) maxVert = absDown;
        const h2 = dx * dx + dy * dy + dzv * dzv - projDown * projDown;
        if (h2 > maxHorizSq) maxHorizSq = h2;
        const len = Math.hypot(dx, dy, dzv);
        if (len >= 0.25 && absDown <= 0.28 * len) {
          const w = len * len;
          sumGridWeight += w;
          const ux = dx / len, uy = dy / len, uz = dzv / len;
          H[0] = H[0]! + w * ux * ux; H[1] = H[1]! + w * ux * uy; H[2] = H[2]! + w * ux * uz;
          H[3] = H[3]! + w * uy * ux; H[4] = H[4]! + w * uy * uy; H[5] = H[5]! + w * uy * uz;
          H[6] = H[6]! + w * uz * ux; H[7] = H[7]! + w * uz * uy; H[8] = H[8]! + w * uz * uz;
        } else if (len >= 0.25 && absDown >= 0.96 * len) {
          // Vertical column step: world-down aligns with `v`, so it is orthogonal to `v × mz` (pure roll, zero pitch bias).
          let nx = dy * mzZ - dzv * mzY;
          let ny = dzv * mzX - dx * mzZ;
          let nz = dx * mzY - dy * mzX;
          const nLen = Math.hypot(nx, ny, nz);
          if (nLen > 1e-6) {
            nx /= nLen; ny /= nLen; nz /= nLen;
            const w = len * len;
            sumGridWeight += w;
            H[0] = H[0]! + w * nx * nx; H[1] = H[1]! + w * nx * ny; H[2] = H[2]! + w * nx * nz;
            H[3] = H[3]! + w * ny * nx; H[4] = H[4]! + w * ny * ny; H[5] = H[5]! + w * ny * nz;
            H[6] = H[6]! + w * nz * nx; H[7] = H[7]! + w * nz * ny; H[8] = H[8]! + w * nz * nz;
          }
        }
      }
    }
    const horizSpan = Math.sqrt(maxHorizSq);
    const isSingleRow = horizSpan > 0.35 && maxVert / horizSpan < 0.16;
    if (isSingleRow) {
      if (horizSpan < 0.88) horizonRefineMode = 'full';
      // Largest eigenvector of centered Zc (= smallest eigenvector of -Zc) gives the horizontal pan axis `p`.
      const [px, py, pz] = smallestEigenvector3x3(negZc);
      const alongDown = Math.abs(px * myX + py * myY + pz * myZ);
      if (alongDown < 0.5) {
        // Confidence ramps smoothly with yaw span: narrow pans are sensitive to handheld pitch jitter,
        // while wider pans pin down the pan direction cleanly.
        const spanConf = Math.max(0, Math.min(1, (horizSpan - 0.52) / 0.50));
        const wPan = 10 * n * spanConf * spanConf;
        if (wPan > 0.05) {
          C[0] = C[0]! + wPan * px * px; C[1] = C[1]! + wPan * px * py; C[2] = C[2]! + wPan * px * pz;
          C[3] = C[3]! + wPan * py * px; C[4] = C[4]! + wPan * py * py; C[5] = C[5]! + wPan * py * pz;
          C[6] = C[6]! + wPan * pz * px; C[7] = C[7]! + wPan * pz * py; C[8] = C[8]! + wPan * pz * pz;
        }
      }
    } else if (n >= 4 && horizSpan >= 0.25 && sumGridWeight > 0.01) {
      if (n <= 4) horizonRefineMode = 'sure';
      const scaleGrid = 11;
      for (let k = 0; k < 9; k += 1) C[k] = C[k]! + scaleGrid * H[k]!;
    }
  }

  let [uy, uy1, uy2] = smallestEigenvector3x3(C);
  // Orient world-down `u` to agree with mean camera-down `my`.
  const downDot = uy * myX + uy1 * myY + uy2 * myZ;
  if (downDot < 0) {
    uy = -uy; uy1 = -uy1; uy2 = -uy2;
  }
  // Never roll a panorama more than 30° from the cameras' mean upright axis (protects vertical pans).
  if (Math.abs(downDot) < 0.866) {
    uy = myX; uy1 = myY; uy2 = myZ;
  }

  // Orthogonalize center forward axis `z_c` against world-down `u`.
  const dotZU = mzX * uy + mzY * uy1 + mzZ * uy2;
  let zx = mzX - dotZU * uy;
  let zy = mzY - dotZU * uy1;
  let zz = mzZ - dotZU * uy2;
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;

  // World-right `x_c = u x z_c` (right-handed with +x right, +y down, +z forward: y x z = x).
  const xx = uy1 * zz - uy2 * zy;
  const xy = uy2 * zx - uy * zz;
  const xz = uy * zy - uy1 * zx;

  // R_level has rows [x_c^T; u^T; z_c^T] so R_level * x_c = (1,0,0), R_level * u = (0,1,0), R_level * z_c = (0,0,1).
  return { Rlevel: orthonormalizeSO3([xx, xy, xz, uy, uy1, uy2, zx, zy, zz]), needsHorizonRefine: horizonRefineMode !== 'none', horizonRefineMode };
}

/** Evaluates RMS reprojection error of a planar homography chain relative to root (used to detect flat walls). */
function evaluatePlanarChainError(
  chainToRoot: readonly Homography[],
  edges: readonly BaEdge[],
): number {
  let sqSum = 0;
  let count = 0;
  for (const e of edges) {
    const hA = chainToRoot[e.a]!;
    const hB = chainToRoot[e.b]!;
    const hBInv = invertHomography(hB);
    if (!hBInv) return Infinity;
    const hAB = mat3Mul(hBInv, hA);
    for (const p of e.pts) {
      const q = applyHomography(hAB, { x: p.x1, y: p.y1 });
      if (!q) return Infinity;
      const errSq = (q.x - p.x2) ** 2 + (q.y - p.y2) ** 2;
      sqSum += Math.min(400, errSq);
      count += 1;
    }
  }
  return count > 0 ? Math.sqrt(sqSum / count) : Infinity;
}

/**
 * Solves full panorama geometry from pairwise feature matches:
 * orders photos, drops outliers, estimates focal length & weak lens bend, straightens horizon, and chooses projection.
 */
export function solvePanoramaGeometry(
  shots: readonly ShotDimensions[],
  features: readonly FeatureSet[],
  pairs: readonly PairwiseMatchResult[],
): PanoramaGeometryOutcome {
  const n = shots.length;
  const matchedPairs = pairs.filter((p) => p.matched && p.hIJ !== null);

  if (matchedPairs.length === 0) {
    // Classify honest failure reason from rejected pairs + image similarity.
    const anyTooLittle = pairs.some((p) => p.rejectReason === 'too-little-overlap');
    const anyParallax = pairs.some((p) => p.rejectReason === 'parallax');
    if (anyParallax) return NOT_ONE_PLACE;
    if (anyTooLittle) return TOO_LITTLE_OVERLAP;
    // Check if photos share the same scene palette/brightness (likely non-overlapping shots of same view vs different places).
    let maxHistSim = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        maxHistSim = Math.max(maxHistSim, histogramSimilarity(features[i]!.hist, features[j]!.hist));
      }
    }
    return maxHistSim >= 0.78 ? TOO_LITTLE_OVERLAP : NOT_ONE_PLACE;
  }

  // 1. Find connected components and select the largest component (tie-break by total inlier weight).
  const adj: { to: number; pair: PairwiseMatchResult; forward: boolean }[][] = Array.from({ length: n }, () => []);
  for (const p of matchedPairs) {
    adj[p.i]!.push({ to: p.j, pair: p, forward: true });
    adj[p.j]!.push({ to: p.i, pair: p, forward: false });
  }
  const visited = new Uint8Array(n);
  let bestComp: number[] = [];
  let bestWeight = -1;
  for (let i = 0; i < n; i += 1) {
    if (visited[i]) continue;
    const comp: number[] = [];
    const stack = [i];
    visited[i] = 1;
    let weight = 0;
    while (stack.length > 0) {
      const u = stack.pop()!;
      comp.push(u);
      for (const e of adj[u]!) {
        weight += e.pair.inliers.length;
        if (!visited[e.to]) {
          visited[e.to] = 1;
          stack.push(e.to);
        }
      }
    }
    if (comp.length > bestComp.length || (comp.length === bestComp.length && weight > bestWeight)) {
      bestComp = comp;
      bestWeight = weight;
    }
  }

  if (bestComp.length < 2) return TOO_LITTLE_OVERLAP;

  bestComp.sort((a, b) => a - b);
  const compSet = new Set(bestComp);
  const excludedIndices: number[] = [];
  for (let i = 0; i < n; i += 1) if (!compSet.has(i)) excludedIndices.push(i);
  const M = bestComp.length;
  const localOf = new Map<number, number>();
  bestComp.forEach((orig, loc) => localOf.set(orig, loc));

  const activePairs = matchedPairs.filter((p) => compSet.has(p.i) && compSet.has(p.j));

  // 2. Maximum Spanning Tree (Prim/Kruskal by inlier count) so chaining takes the strongest overlaps.
  const sortedEdges = [...activePairs].sort((a, b) => b.inliers.length - a.inliers.length);
  const parent = Array.from({ length: M }, (_, k) => k);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const mstAdj: { to: number; pair: PairwiseMatchResult; forward: boolean }[][] = Array.from({ length: M }, () => []);
  for (const p of sortedEdges) {
    const a = localOf.get(p.i)!;
    const b = localOf.get(p.j)!;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) continue;
    parent[ra] = rb;
    mstAdj[a]!.push({ to: b, pair: p, forward: true });
    mstAdj[b]!.push({ to: a, pair: p, forward: false });
  }

  // Pick central MST node (minimum eccentricity) as root to minimize chain drift symmetrically.
  let rootLocal = 0;
  let minEcc = Infinity;
  for (let start = 0; start < M; start += 1) {
    const dist = new Int32Array(M).fill(-1);
    dist[start] = 0;
    const q = [start];
    let ecc = 0;
    for (let head = 0; head < q.length; head += 1) {
      const u = q[head]!;
      ecc = Math.max(ecc, dist[u]!);
      for (const e of mstAdj[u]!) {
        if (dist[e.to] === -1) {
          dist[e.to] = dist[u]! + 1;
          q.push(e.to);
        }
      }
    }
    if (ecc < minEcc) { minEcc = ecc; rootLocal = start; }
  }

  // 3. Gather EXIF focal lengths and closed-form homography focal estimates.
  const exifNorms: number[] = [];
  const baShots: BaShot[] = bestComp.map((orig) => {
    const s = shots[orig]!;
    const fullLong = Math.max(s.fullWidth, s.fullHeight);
    const exifNormF = s.exifFocalFullPx !== null ? s.exifFocalFullPx / fullLong : null;
    if (exifNormF !== null) exifNorms.push(exifNormF);
    return {
      workW: s.workWidth,
      workH: s.workHeight,
      normS: Math.max(s.workWidth, s.workHeight),
      halfDiag: 0.5 * Math.hypot(s.workWidth, s.workHeight),
      exifNormF,
    };
  });

  const usedExifFocal = exifNorms.length > 0;
  let initNormF = 1.1; // ~40mm full-frame default fallback
  if (usedExifFocal) {
    exifNorms.sort((a, b) => a - b);
    initNormF = exifNorms[Math.floor(exifNorms.length * 0.5)]!;
  } else {
    const focalCands: number[] = [];
    const maxCandF = activePairs.length <= 2 ? 2.2 : 4.5;
    for (const p of activePairs) {
      const sI = shots[p.i]!;
      const sJ = shots[p.j]!;
      const hc = centerHomography(p.hIJ!, sI.workWidth, sI.workHeight, sJ.workWidth, sJ.workHeight);
      const normS = 0.5 * (Math.max(sI.workWidth, sI.workHeight) + Math.max(sJ.workWidth, sJ.workHeight));
      focalCands.push(...estimateFocalCandidatesFromCenteredH(hc, normS, maxCandF));
    }
    if (focalCands.length > 0) {
      focalCands.sort((a, b) => a - b);
      initNormF = focalCands[Math.floor(focalCands.length * 0.5)]!;
    }
    if (M <= 2) initNormF = Math.max(0.70, Math.min(1.85, initNormF));
  }
  initNormF = Math.max(0.55, Math.min(3.5, initNormF));

  // 4. Chain initial camera-to-world rotations and planar homographies along MST from rootLocal.
  const initR: Mat3[] = Array.from({ length: M }, () => IDENTITY_MAT3);
  const chainToRootH: Homography[] = Array.from({ length: M }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const treeVisited = new Uint8Array(M);
  treeVisited[rootLocal] = 1;
  const bfs = [rootLocal];
  for (let head = 0; head < bfs.length; head += 1) {
    const u = bfs[head]!;
    const sU = baShots[u]!;
    const fU = (sU.exifNormF ?? initNormF) * sU.normS;
    for (const edge of mstAdj[u]!) {
      const v = edge.to;
      if (treeVisited[v]) continue;
      treeVisited[v] = 1;
      const sV = baShots[v]!;
      const fV = (sV.exifNormF ?? initNormF) * sV.normS;
      // hUV maps pixels in u -> pixels in v.
      const hUV = edge.forward ? edge.pair.hIJ! : invertHomography(edge.pair.hIJ!)!;
      const hVU = invertHomography(hUV)!;
      // Chain homography from v -> root: H_v->root = H_u->root * H_v->u
      chainToRootH[v] = mat3Mul(chainToRootH[u]!, hVU);

      // Centered homography maps u -> v, so d_v ~ K_v^{-1} H_c K_u d_u = R_{v<-u} d_u
      // Therefore R_v (cam v -> world) = R_u * (R_{v<-u})^T!
      const hc = centerHomography(hUV, sU.workW, sU.workH, sV.workW, sV.workH);
      const R_vu_raw: Mat3 = [
        (hc[0] * fU) / fV, (hc[1] * fU) / fV, hc[2] / fV,
        (hc[3] * fU) / fV, (hc[4] * fU) / fV, hc[5] / fV,
        hc[6] * fU, hc[7] * fU, hc[8],
      ];
      // Normalize scale by cube root of determinant so orthonormalizeSO3 converges cleanly.
      const det = R_vu_raw[0] * (R_vu_raw[4] * R_vu_raw[8] - R_vu_raw[5] * R_vu_raw[7])
        - R_vu_raw[1] * (R_vu_raw[3] * R_vu_raw[8] - R_vu_raw[5] * R_vu_raw[6])
        + R_vu_raw[2] * (R_vu_raw[3] * R_vu_raw[7] - R_vu_raw[4] * R_vu_raw[6]);
      const scale = Math.cbrt(Math.abs(det) > 1e-12 ? det : 1);
      const invS = 1 / (Math.abs(scale) > 1e-9 ? scale : 1);
      const R_vu = orthonormalizeSO3(R_vu_raw.map((x) => x * invS) as unknown as Mat3);
      initR[v] = orthonormalizeSO3(mat3Mul(initR[u]!, mat3Transpose(R_vu)));
      bfs.push(v);
    }
  }

  // 5. Run Global Bundle Adjustment over all active pairs.
  const baEdges: BaEdge[] = activePairs.map((p) => ({
    a: localOf.get(p.i)!,
    b: localOf.get(p.j)!,
    pts: p.inliers,
  }));
  const ba = runRotationBundleAdjustment(baShots, baEdges, initR, rootLocal, initNormF, usedExifFocal);

  // 6. Straighten horizon (Brown & Lowe wave correction).
  const { Rlevel, needsHorizonRefine, horizonRefineMode } = computeHorizonLevelRotation(ba.rotations);
  const leveledR = ba.rotations.map((R) => orthonormalizeSO3(mat3Mul(Rlevel, R)));

  // 7. Compute yaw & pitch angles of each camera to order cleanly and measure horizontal FOV.
  const yaws: { local: number; yaw: number; pitch: number; fullF: number }[] = [];
  let minTheta = Infinity;
  let maxTheta = -Infinity;
  let minYaw = Infinity;
  let maxYaw = -Infinity;
  let minPitch = Infinity;
  let maxPitch = -Infinity;
  for (let i = 0; i < M; i += 1) {
    const s = shots[bestComp[i]!]!;
    const fullLong = Math.max(s.fullWidth, s.fullHeight);
    const shotNormF = baShots[i]!.exifNormF !== null && usedExifFocal
      ? baShots[i]!.exifNormF! * (ba.normF / initNormF)
      : ba.normF;
    const fullF = shotNormF * fullLong;
    const R = leveledR[i]!;
    // Optical axis in leveled world = column 2 of R = (R[2], R[5], R[8]).
    const yaw = Math.atan2(R[2], R[8]);
    const pitch = Math.atan2(R[5], Math.hypot(R[2], R[8]));
    yaws.push({ local: i, yaw, pitch, fullF });
    if (yaw < minYaw) minYaw = yaw;
    if (yaw > maxYaw) maxYaw = yaw;
    if (pitch < minPitch) minPitch = pitch;
    if (pitch > maxPitch) maxPitch = pitch;
    const halfFov = Math.atan((s.fullWidth * 0.5) / fullF);
    minTheta = Math.min(minTheta, yaw - halfFov);
    maxTheta = Math.max(maxTheta, yaw + halfFov);
  }
  const horizontalFovDeg = ((maxTheta - minTheta) * 180) / Math.PI;

  // Order cameras left-to-right by yaw (or top-to-bottom by pitch for a vertical stack) so sweep tiles stay contiguous.
  const isVerticalPan = (maxPitch - minPitch) > (maxYaw - minYaw) * 1.25;
  yaws.sort((a, b) => (isVerticalPan ? a.pitch - b.pitch : a.yaw - b.yaw));
  const orderedLocals = yaws.map((item) => item.local);
  const sortedFocals = yaws.map((y) => y.fullF).sort((a, b) => a - b);
  const outputFocalFullPx = sortedFocals[Math.floor(sortedFocals.length * 0.5)]!;

  // 8. Automatic projection choice: cylinder for wide turned views, planar for few shots or flat walls.
  const planarChainRms = evaluatePlanarChainError(chainToRootH, baEdges);
  // Check planar corner stretch (if we project all shots onto a plane at distance outputFocalFullPx).
  let maxPlanarStretch = 1;
  let planarSafe = horizontalFovDeg <= 105;
  if (planarSafe) {
    for (let i = 0; i < M; i += 1) {
      const s = shots[bestComp[i]!]!;
      const R = leveledR[i]!;
      const fullF = yaws.find((y) => y.local === i)!.fullF;
      for (const sx of [-s.fullWidth * 0.5, s.fullWidth * 0.5]) {
        for (const sy of [-s.fullHeight * 0.5, s.fullHeight * 0.5]) {
          const rx = sx / fullF;
          const ry = sy / fullF;
          const wz = R[6] * rx + R[7] * ry + R[8];
          if (wz <= 0.35) { planarSafe = false; break; }
          maxPlanarStretch = Math.max(maxPlanarStretch, 1 / (wz * wz));
        }
      }
    }
  }

  const isFlatWallMotion = planarSafe && planarChainRms < ba.rmsPx * 0.68 && ba.rmsPx > 0.9 && maxPlanarStretch <= 2.2;
  const isNarrowPlanar = planarSafe && horizontalFovDeg <= 76 && maxPlanarStretch <= 1.75;
  const projection: PanoramaProjection = (isFlatWallMotion || isNarrowPlanar) ? 'planar' : 'cylindrical';

  // For flat-wall motion where pure rotation had higher residual than planar homographies, refit with radial
  // undistortion when helpful and compose 2D horizon leveling + centering into the planar homographies.
  let activeFlatChainH = chainToRootH;
  let flatK1 = 0;
  let flatLevelTransform: Homography | null = null;
  let finalOrderedLocals = orderedLocals;

  if (isFlatWallMotion) {
    // Helper to refit the MST planar homography chain for a candidate radial distortion coefficient `kCand`.
    const evalFlatWallForK1 = (kCand: number): { readonly chain: Homography[]; readonly rms: number } | null => {
      const undistEdges: BaEdge[] = baEdges.map((e) => {
        const sA = baShots[e.a]!;
        const sB = baShots[e.b]!;
        const cxA = sA.workW * 0.5, cyA = sA.workH * 0.5;
        const cxB = sB.workW * 0.5, cyB = sB.workH * 0.5;
        return {
          a: e.a,
          b: e.b,
          pts: e.pts.map((p) => {
            const uA = undistortCentered(p.x1 - cxA, p.y1 - cyA, sA.halfDiag, kCand);
            const uB = undistortCentered(p.x2 - cxB, p.y2 - cyB, sB.halfDiag, kCand);
            return { x1: uA.x + cxA, y1: uA.y + cyA, x2: uB.x + cxB, y2: uB.y + cyB };
          }),
        };
      });
      const undistChain: Homography[] = Array.from({ length: M }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]);
      const seen = new Uint8Array(M);
      seen[rootLocal] = 1;
      const q = [rootLocal];
      for (let head = 0; head < q.length; head += 1) {
        const u = q[head]!;
        const sU = baShots[u]!;
        const cxU = sU.workW * 0.5, cyU = sU.workH * 0.5;
        for (const edge of mstAdj[u]!) {
          const v = edge.to;
          if (seen[v]) continue;
          seen[v] = 1;
          const sV = baShots[v]!;
          const cxV = sV.workW * 0.5, cyV = sV.workH * 0.5;
          const ptsUV: PointMatch[] = edge.pair.inliers.map((p) => {
            const aPt = edge.forward ? { x: p.x1, y: p.y1 } : { x: p.x2, y: p.y2 };
            const bPt = edge.forward ? { x: p.x2, y: p.y2 } : { x: p.x1, y: p.y1 };
            const uA = undistortCentered(aPt.x - cxU, aPt.y - cyU, sU.halfDiag, kCand);
            const uB = undistortCentered(bPt.x - cxV, bPt.y - cyV, sV.halfDiag, kCand);
            return { x1: uA.x + cxU, y1: uA.y + cyU, x2: uB.x + cxV, y2: uB.y + cyV };
          });
          const idxs = ptsUV.map((_, k) => k);
          const rawH = fitHomographyDlt(ptsUV, idxs);
          if (!rawH) return null;
          const refH = refineHomographyLm(rawH, ptsUV);
          const hVU = invertHomography(refH);
          if (!hVU) return null;
          undistChain[v] = mat3Mul(undistChain[u]!, hVU);
          q.push(v);
        }
      }
      return { chain: undistChain, rms: evaluatePlanarChainError(undistChain, undistEdges) };
    };

    // Coarse-to-fine 1D search over radial distortion k1 directly under the planar homography model (independent of
    // rotation-BA parallax), adopting k1 only when it genuinely reduces planar reprojection error.
    let bestK = 0;
    let bestRms = planarChainRms;
    let bestChain = chainToRootH;
    const coarse = [-0.07, -0.045, -0.025, -0.01, 0.01, 0.025, 0.045, 0.07];
    if (Math.abs(ba.k1) > 1e-4) coarse.push(ba.k1);
    for (const kCand of coarse) {
      const trial = evalFlatWallForK1(kCand);
      if (trial && trial.rms < bestRms * 0.96) {
        bestK = kCand;
        bestRms = trial.rms;
        bestChain = trial.chain;
      }
    }
    if (bestK !== 0) {
      for (const step of [0.008, 0.003]) {
        for (const delta of [-step, step]) {
          const kCand = Math.max(-0.12, Math.min(0.12, bestK + delta));
          const trial = evalFlatWallForK1(kCand);
          if (trial && trial.rms < bestRms) {
            bestK = kCand;
            bestRms = trial.rms;
            bestChain = trial.chain;
          }
        }
      }
      activeFlatChainH = bestChain;
      flatK1 = bestK;
    }

    // Build full-res root-centered homographies, then level the horizon along the shot-center path and center at origin.
    const rootShot = shots[bestComp[rootLocal]!]!;
    const sxRoot = rootShot.fullWidth / rootShot.workWidth;
    const syRoot = rootShot.fullHeight / rootShot.workHeight;
    const S_root: Homography = [sxRoot, 0, -rootShot.fullWidth * 0.5, 0, syRoot, -rootShot.fullHeight * 0.5, 0, 0, 1];
    const centers: { readonly loc: number; readonly x: number; readonly y: number }[] = [];
    for (let loc = 0; loc < M; loc += 1) {
      const s = shots[bestComp[loc]!]!;
      const sxShot = s.fullWidth / s.workWidth;
      const syShot = s.fullHeight / s.workHeight;
      const S_shotInv: Homography = [1 / sxShot, 0, 0, 0, 1 / syShot, 0, 0, 0, 1];
      const fwdRaw = mat3Mul(S_root, mat3Mul(activeFlatChainH[loc]!, S_shotInv));
      const cPt = applyHomography(fwdRaw, { x: s.fullWidth * 0.5, y: s.fullHeight * 0.5 });
      if (cPt) centers.push({ loc, x: cPt.x, y: cPt.y });
    }
    if (centers.length >= 2) {
      let meanX = 0;
      let meanY = 0;
      for (const c of centers) { meanX += c.x; meanY += c.y; }
      meanX /= centers.length;
      meanY /= centers.length;
      // Principal axis of shot centers in the root plane via 2x2 covariance.
      let cxx = 0, cxy = 0, cyy = 0;
      for (const c of centers) {
        const dx = c.x - meanX;
        const dy = c.y - meanY;
        cxx += dx * dx;
        cxy += dx * dy;
        cyy += dy * dy;
      }
      let slopeRad = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      // Keep principal axis oriented toward +x (left-to-right).
      if (Math.cos(slopeRad) < 0) slopeRad += Math.PI;
      if (slopeRad > Math.PI) slopeRad -= 2 * Math.PI;
      const maxAutoLevelRad = (25 * Math.PI) / 180;
      const levelAngle = Math.abs(slopeRad) <= maxAutoLevelRad
        ? -slopeRad
        : Math.atan2(leveledR[rootLocal]![1], leveledR[rootLocal]![0]);
      const cosL = Math.cos(levelAngle);
      const sinL = Math.sin(levelAngle);
      flatLevelTransform = [
        cosL, -sinL, -(cosL * meanX - sinL * meanY),
        sinL, cosL, -(sinL * meanX + cosL * meanY),
        0, 0, 1,
      ];
      // Order shots left-to-right along the leveled flat-wall plane.
      finalOrderedLocals = [...centers]
        .map((c) => ({ loc: c.loc, lx: cosL * (c.x - meanX) - sinL * (c.y - meanY) }))
        .sort((a, b) => a.lx - b.lx)
        .map((item) => item.loc);
    }
  }

  const finalOrderedIndices = finalOrderedLocals.map((loc) => bestComp[loc]!);
  const cameras: CameraModel[] = finalOrderedLocals.map((loc) => {
    const orig = bestComp[loc]!;
    const s = shots[orig]!;
    const fullF = yaws.find((y) => y.local === loc)!.fullF;
    const R = leveledR[loc]!;
    const Rt = mat3Transpose(R);
    let planarBackH: Homography | null = null;
    if (isFlatWallMotion) {
      const rootShot = shots[bestComp[rootLocal]!]!;
      const sxRoot = rootShot.fullWidth / rootShot.workWidth;
      const syRoot = rootShot.fullHeight / rootShot.workHeight;
      const sxShot = s.fullWidth / s.workWidth;
      const syShot = s.fullHeight / s.workHeight;
      const S_root: Homography = [sxRoot, 0, -rootShot.fullWidth * 0.5, 0, syRoot, -rootShot.fullHeight * 0.5, 0, 0, 1];
      const S_shotInv: Homography = [1 / sxShot, 0, 0, 0, 1 / syShot, 0, 0, 0, 1];
      const fullFwdRaw = mat3Mul(S_root, mat3Mul(activeFlatChainH[loc]!, S_shotInv));
      const fullFwd = flatLevelTransform ? mat3Mul(flatLevelTransform, fullFwdRaw) : fullFwdRaw;
      planarBackH = invertHomography(fullFwd);
    }
    return {
      shotIndex: orig,
      fullWidth: s.fullWidth,
      fullHeight: s.fullHeight,
      R,
      Rt,
      focalFullPx: fullF,
      k1: isFlatWallMotion ? flatK1 : ba.k1,
      planarBackH,
    };
  });

  return {
    ok: true,
    orderedIndices: finalOrderedIndices,
    excludedIndices,
    projection,
    cameras,
    outputFocalFullPx,
    needsHorizonRefine,
    horizonRefineMode,
    isVertical: isVerticalPan,
  };
}

// ── Backward / Forward Panorama Mapping ──────────────────────────────────────

/**
 * Maps a centered full-res panorama pixel `(X, Y)` (after inverse horizon tilt) into a camera's full-res source pixel
 * `(u, v)`. Returns `null` when behind the camera or outside the photo.
 */
export function panoramaPointToSource(
  cam: CameraModel,
  projection: PanoramaProjection,
  outputFocal: number,
  X: number,
  Y: number,
  cosTilt: number,
  sinTilt: number,
): { readonly u: number; readonly v: number } | null {
  // Apply inverse 2D horizon tilt around panorama center so dragging the horizon tilts smoothly in one resampling pass.
  const rx = cosTilt * X + sinTilt * Y;
  const ry = -sinTilt * X + cosTilt * Y;

  if (cam.planarBackH) {
    const H = cam.planarBackH;
    const w = H[6] * rx + H[7] * ry + H[8];
    if (w <= 1e-4) return null;
    const uUnd = (H[0] * rx + H[1] * ry + H[2]) / w;
    const vUnd = (H[3] * rx + H[4] * ry + H[5]) / w;
    let u = uUnd;
    let v = vUnd;
    if (Math.abs(cam.k1) > 1e-7) {
      const halfW = cam.fullWidth * 0.5;
      const halfH = cam.fullHeight * 0.5;
      const uu = uUnd - halfW;
      const vu = vUnd - halfH;
      const halfDiag = 0.5 * Math.hypot(cam.fullWidth, cam.fullHeight);
      const rn2 = (uu * uu + vu * vu) / (halfDiag * halfDiag);
      if (rn2 > 1.65 || (cam.k1 < 0 && 1 + 3 * cam.k1 * rn2 <= 0.05)) return null;
      const s = 1 + cam.k1 * rn2;
      u = uu * s + halfW;
      v = vu * s + halfH;
    }
    if (u < 0 || v < 0 || u > cam.fullWidth - 1 || v > cam.fullHeight - 1) return null;
    return { u, v };
  }

  let wx: number;
  let wy: number;
  let wz: number;
  if (projection === 'cylindrical') {
    const theta = rx / outputFocal;
    if (Math.abs(theta) > Math.PI * 0.98) return null;
    wx = Math.sin(theta);
    wy = ry / outputFocal;
    wz = Math.cos(theta);
  } else {
    wx = rx / outputFocal;
    wy = ry / outputFocal;
    wz = 1;
  }

  const Rt = cam.Rt;
  const qz = Rt[6] * wx + Rt[7] * wy + Rt[8] * wz;
  if (qz <= 0.05) return null;
  const qx = Rt[0] * wx + Rt[1] * wy + Rt[2] * wz;
  const qy = Rt[3] * wx + Rt[4] * wy + Rt[5] * wz;
  const f = cam.focalFullPx;
  const uu = (qx / qz) * f;
  const vu = (qy / qz) * f;

  let sx = uu;
  let sy = vu;
  if (Math.abs(cam.k1) > 1e-7) {
    const halfDiag = 0.5 * Math.hypot(cam.fullWidth, cam.fullHeight);
    const rn2 = (uu * uu + vu * vu) / (halfDiag * halfDiag);
    // Reject rays past the monotonic domain of r_d = r_u * (1 + k1 * r_u^2) so barrel distortion (k1 < 0)
    // can never fold far off-axis angles back inside the source photo bounds.
    if (rn2 > 1.65 || (cam.k1 < 0 && 1 + 3 * cam.k1 * rn2 <= 0.05)) return null;
    const s = 1 + cam.k1 * rn2;
    sx = uu * s;
    sy = vu * s;
  }
  const u = sx + cam.fullWidth * 0.5;
  const v = sy + cam.fullHeight * 0.5;
  if (u < 0 || v < 0 || u > cam.fullWidth - 1 || v > cam.fullHeight - 1) return null;
  return { u, v };
}

/** Maps a source pixel `(u, v)` of camera `cam` forward into centered full-res panorama `(X, Y)`. */
export function sourcePointToPanorama(
  cam: CameraModel,
  projection: PanoramaProjection,
  outputFocal: number,
  u: number,
  v: number,
  cosTilt: number,
  sinTilt: number,
): { readonly X: number; readonly Y: number } | null {
  let rx: number;
  let ry: number;
  if (cam.planarBackH) {
    const fwd = invertHomography(cam.planarBackH);
    if (!fwd) return null;
    let srcU = u;
    let srcV = v;
    if (Math.abs(cam.k1) > 1e-7) {
      const halfW = cam.fullWidth * 0.5;
      const halfH = cam.fullHeight * 0.5;
      const halfDiag = 0.5 * Math.hypot(cam.fullWidth, cam.fullHeight);
      const und = undistortCentered(u - halfW, v - halfH, halfDiag, cam.k1);
      srcU = und.x + halfW;
      srcV = und.y + halfH;
    }
    const p = applyHomography(fwd, { x: srcU, y: srcV });
    if (!p) return null;
    rx = p.x;
    ry = p.y;
  } else {
    const halfDiag = 0.5 * Math.hypot(cam.fullWidth, cam.fullHeight);
    const und = undistortCentered(u - cam.fullWidth * 0.5, v - cam.fullHeight * 0.5, halfDiag, cam.k1);
    const dx = und.x / cam.focalFullPx;
    const dy = und.y / cam.focalFullPx;
    const R = cam.R;
    const wx = R[0] * dx + R[1] * dy + R[2];
    const wy = R[3] * dx + R[4] * dy + R[5];
    const wz = R[6] * dx + R[7] * dy + R[8];
    if (projection === 'cylindrical') {
      const horiz = Math.hypot(wx, wz);
      if (horiz < 1e-6) return null;
      rx = Math.atan2(wx, wz) * outputFocal;
      ry = (wy / horiz) * outputFocal;
    } else {
      if (wz <= 0.1) return null;
      rx = (wx / wz) * outputFocal;
      ry = (wy / wz) * outputFocal;
    }
  }
  return {
    X: cosTilt * rx - sinTilt * ry,
    Y: sinTilt * rx + cosTilt * ry,
  };
}

// ── Exact O(W*H) Largest Inscribed Axis-Aligned Rectangle ────────────────────

/**
 * Finds the maximum-area axis-aligned rectangle strictly inside `mask` (`1` = covered, `0` = empty)
 * using the exact linear-time monotonic-stack Largest Rectangle in Histogram algorithm per row.
 */
function findLargestInscribedRectangle(
  mask: Uint8Array,
  width: number,
  height: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const heights = new Int32Array(width);
  const stack = new Int32Array(width + 1);
  let bestArea = 0;
  let bestX = 0;
  let bestY = 0;
  let bestW = width;
  let bestH = height;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      heights[x] = mask[row + x] ? heights[x]! + 1 : 0;
    }
    let top = 0;
    for (let x = 0; x <= width; x += 1) {
      const curH = x < width ? heights[x]! : 0;
      while (top > 0 && heights[stack[top - 1]!]! > curH) {
        const h = heights[stack[--top]!]!;
        const left = top > 0 ? stack[top - 1]! + 1 : 0;
        const w = x - left;
        const area = w * h;
        if (area > bestArea) {
          bestArea = area;
          bestX = left;
          bestY = y - h + 1;
          bestW = w;
          bestH = h;
        }
      }
      stack[top++] = x;
    }
  }
  return { x: bestX, y: bestY, w: bestW, h: bestH };
}

/**
 * Computes exact uncropped full-resolution bounding box AND largest clean inscribed full rectangle
 * ("Cut to a Full Rectangle") for a given horizon tilt angle in degrees.
 */
export function computePanoramaBounds(
  geom: SolvedPanoramaGeometry,
  horizonTiltDeg = 0,
): PanoramaCanvasBounds {
  const tiltRad = (horizonTiltDeg * Math.PI) / 180;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // Sample border of every camera densely (24 samples per edge) to capture cylindrical curvature accurately.
  const samples = 24;
  for (const cam of geom.cameras) {
    const w = cam.fullWidth - 1;
    const h = cam.fullHeight - 1;
    for (let s = 0; s <= samples; s += 1) {
      const t = s / samples;
      const borderPts: readonly [number, number][] = [
        [t * w, 0],
        [t * w, h],
        [0, t * h],
        [w, t * h],
      ];
      for (const [u, v] of borderPts) {
        const pt = sourcePointToPanorama(cam, geom.projection, geom.outputFocalFullPx, u, v, cosT, sinT);
        if (!pt) continue;
        if (pt.X < minX) minX = pt.X;
        if (pt.Y < minY) minY = pt.Y;
        if (pt.X > maxX) maxX = pt.X;
        if (pt.Y > maxY) maxY = pt.Y;
      }
    }
  }

  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
    return { minX: 0, minY: 0, uncroppedFullW: 1, uncroppedFullH: 1, cropX: 0, cropY: 0, cropW: 1, cropH: 1 };
  }

  const uncroppedFullW = Math.max(1, Math.round(maxX - minX));
  const uncroppedFullH = Math.max(1, Math.round(maxY - minY));

  // Rasterize coverage mask on a fast ~560 px wide grid to find the exact largest inscribed full rectangle.
  const maskLong = 560;
  const mScale = Math.min(1, maskLong / Math.max(uncroppedFullW, uncroppedFullH));
  const mw = Math.max(16, Math.round(uncroppedFullW * mScale));
  const mh = Math.max(16, Math.round(uncroppedFullH * mScale));
  const mask = new Uint8Array(mw * mh);
  const stepX = uncroppedFullW / mw;
  const stepY = uncroppedFullH / mh;

  // Require a 1.5-cell margin inside source borders so the inscribed rectangle has zero transparent edge pixels.
  for (let my = 0; my < mh; my += 1) {
    const Y = minY + (my + 0.5) * stepY;
    const row = my * mw;
    for (let mx = 0; mx < mw; mx += 1) {
      const X = minX + (mx + 0.5) * stepX;
      for (const cam of geom.cameras) {
        const src = panoramaPointToSource(cam, geom.projection, geom.outputFocalFullPx, X, Y, cosT, sinT);
        if (src && src.u >= 2 && src.v >= 2 && src.u <= cam.fullWidth - 3 && src.v <= cam.fullHeight - 3) {
          mask[row + mx] = 1;
          break;
        }
      }
    }
  }

  // Erode mask by 1 cell so rounding up to full-res coordinates never reveals a 1 px empty sliver.
  const eroded = new Uint8Array(mw * mh);
  for (let my = 1; my < mh - 1; my += 1) {
    const row = my * mw;
    for (let mx = 1; mx < mw - 1; mx += 1) {
      const i = row + mx;
      if (mask[i] && mask[i - 1] && mask[i + 1] && mask[i - mw] && mask[i + mw]) {
        eroded[i] = 1;
      }
    }
  }

  const rect = findLargestInscribedRectangle(eroded, mw, mh);
  const cropX = Math.max(0, Math.min(uncroppedFullW - 1, Math.ceil(rect.x * stepX)));
  const cropY = Math.max(0, Math.min(uncroppedFullH - 1, Math.ceil(rect.y * stepY)));
  const cropW = Math.max(1, Math.min(uncroppedFullW - cropX, Math.floor(rect.w * stepX)));
  const cropH = Math.max(1, Math.min(uncroppedFullH - cropY, Math.floor(rect.h * stepY)));

  return { minX, minY, uncroppedFullW, uncroppedFullH, cropX, cropY, cropW, cropH };
}

export type ExcludedPhotoReason = 'low-detail' | 'too-little-overlap' | 'different-scene';

/** Classifies why a shot was left out and which end of the panorama it resembles most closely. */
export function classifyExcludedPhoto(
  shotIndex: number,
  geometry: SolvedPanoramaGeometry,
  features: readonly FeatureSet[],
  pairs: readonly PairwiseMatchResult[],
): { readonly reason: ExcludedPhotoReason; readonly suggestedSide: 'left' | 'right' } {
  const leftSim = histogramSimilarity(features[shotIndex]!.hist, features[geometry.orderedIndices[0]!]!.hist);
  const rightSim = histogramSimilarity(features[shotIndex]!.hist, features[geometry.orderedIndices[geometry.orderedIndices.length - 1]!]!.hist);
  const suggestedSide: 'left' | 'right' = leftSim >= rightSim ? 'left' : 'right';
  if (pairs.some((p) => (p.i === shotIndex || p.j === shotIndex) && p.rejectReason === 'too-little-overlap')) {
    return { reason: 'too-little-overlap', suggestedSide };
  }
  const kpCount = features[shotIndex]!.keypoints.length;
  const bestSim = Math.max(leftSim, rightSim);
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  const hist = features[shotIndex]!.hist;
  for (let k = 0; k < 16; k += 1) {
    const v = hist[k]!;
    if (v >= b1) { b3 = b2; b2 = b1; b1 = v; }
    else if (v >= b2) { b3 = b2; b2 = v; }
    else if (v > b3) { b3 = v; }
  }
  const isLowDetail = bestSim >= 0.60 && (kpCount < 220 || b1 + b2 + b3 >= 0.72);
  return { reason: isLowDetail ? 'low-detail' : 'different-scene', suggestedSide };
}

/** Places an excluded photo by hand beside the left/right (or above/below for vertical stacks) neighbor camera. */
export function placeManualPanoramaShot(
  geometry: SolvedPanoramaGeometry,
  shotIndex: number,
  shot: ShotDimensions,
  side: 'left' | 'right',
  overlapFrac: number,
  shiftYFrac: number,
): SolvedPanoramaGeometry {
  const ov = Math.max(0.05, Math.min(0.65, overlapFrac));
  const shift = Math.max(-0.35, Math.min(0.35, shiftYFrac));
  const nb = side === 'left' ? geometry.cameras[0]! : geometry.cameras[geometry.cameras.length - 1]!;
  const focalFullPx = shot.exifFocalFullPx ?? (nb.focalFullPx / Math.max(nb.fullWidth, nb.fullHeight)) * Math.max(shot.fullWidth, shot.fullHeight);
  let R: Mat3;
  if (geometry.isVertical) {
    const stepPitch = (Math.atan((nb.fullHeight * 0.5) / nb.focalFullPx) + Math.atan((shot.fullHeight * 0.5) / focalFullPx)) * (1 - ov);
    const shiftYaw = shift * 2 * Math.atan((shot.fullWidth * 0.5) / focalFullPx);
    R = orthonormalizeSO3(mat3Mul(rodrigues(side === 'left' ? -stepPitch : stepPitch, 0, 0), mat3Mul(rodrigues(0, shiftYaw, 0), nb.R)));
  } else {
    const stepYaw = (Math.atan((nb.fullWidth * 0.5) / nb.focalFullPx) + Math.atan((shot.fullWidth * 0.5) / focalFullPx)) * (1 - ov);
    const shiftPitch = shift * 2 * Math.atan((shot.fullHeight * 0.5) / focalFullPx);
    R = orthonormalizeSO3(mat3Mul(rodrigues(0, side === 'left' ? -stepYaw : stepYaw, 0), mat3Mul(rodrigues(shiftPitch, 0, 0), nb.R)));
  }
  const cam: CameraModel = { shotIndex, fullWidth: shot.fullWidth, fullHeight: shot.fullHeight, R, Rt: mat3Transpose(R), focalFullPx, k1: nb.k1, planarBackH: null };
  const cameras = side === 'left' ? [cam, ...geometry.cameras] : [...geometry.cameras, cam];
  const orderedIndices = side === 'left' ? [shotIndex, ...geometry.orderedIndices] : [...geometry.orderedIndices, shotIndex];
  return { ...geometry, orderedIndices, excludedIndices: geometry.excludedIndices.filter((i) => i !== shotIndex), projection: 'cylindrical', cameras: cameras.map((c) => ({ ...c, planarBackH: null })) };
}
