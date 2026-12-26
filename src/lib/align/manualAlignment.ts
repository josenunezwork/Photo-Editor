/**
 * Manual correspondence-based alignment for when two photos have too little visual overlap for
 * automatic matching (e.g., 1960 street photo vs today, heavy seasonal change, sketches vs photos).
 *
 * - 2 pairs -> exact similarity transform (move, turn, uniform scale)
 * - 3 pairs -> exact affine transform (move, turn, scale, shear/tilt)
 * - 4+ pairs -> normalized DLT projective homography + LM refinement (full perspective tilt)
 */

import { invertHomography, type Homography } from '@/lib/homography';

import { fitHomographyDlt, isSaneHomography, refineHomographyLm } from './featureMatch';
import { solveLinearSystem } from './linearSystem';

export interface ManualPointPair {
  /** Landmark position on the base/reference photo (in full-res document pixels). */
  readonly refX: number;
  readonly refY: number;
  /** Matching landmark position on the photo being lined up (in full-res document pixels). */
  readonly srcX: number;
  readonly srcY: number;
}

export type ManualAlignmentResult =
  | {
    readonly ok: true;
    /** Maps `src` pixels -> `ref` pixels. */
    readonly forwardH: Homography;
    /** Maps `ref` pixels -> `src` pixels. */
    readonly backwardH: Homography;
    readonly model: 'similarity' | 'affine' | 'perspective';
  }
  | {
    readonly ok: false;
    readonly reason: string;
  };

/** Fits the exact similarity (`src -> ref`) from 2 point pairs. */
function fitSimilarity2(p0: ManualPointPair, p1: ManualPointPair): Homography | null {
  const dxS = p1.srcX - p0.srcX;
  const dyS = p1.srcY - p0.srcY;
  const lenSq = dxS * dxS + dyS * dyS;
  if (lenSq < 16) return null;
  const dxR = p1.refX - p0.refX;
  const dyR = p1.refY - p0.refY;
  if (dxR * dxR + dyR * dyR < 16) return null;

  // x_r = a * x_s - b * y_s + tx
  // y_r = b * x_s + a * y_s + ty
  const a = (dxS * dxR + dyS * dyR) / lenSq;
  const b = (dxS * dyR - dyS * dxR) / lenSq;
  const tx = p0.refX - (a * p0.srcX - b * p0.srcY);
  const ty = p0.refY - (b * p0.srcX + a * p0.srcY);
  return [a, -b, tx, b, a, ty, 0, 0, 1];
}

/** Fits the exact affine (`src -> ref`) from 3 non-collinear point pairs. */
function fitAffine3(p0: ManualPointPair, p1: ManualPointPair, p2: ManualPointPair): Homography | null {
  // Check non-collinearity in both source and reference frames.
  const areaS = Math.abs((p1.srcX - p0.srcX) * (p2.srcY - p0.srcY) - (p1.srcY - p0.srcY) * (p2.srcX - p0.srcX));
  const areaR = Math.abs((p1.refX - p0.refX) * (p2.refY - p0.refY) - (p1.refY - p0.refY) * (p2.refX - p0.refX));
  if (areaS < 64 || areaR < 64) return null;

  const A = new Float64Array([
    p0.srcX, p0.srcY, 1,
    p1.srcX, p1.srcY, 1,
    p2.srcX, p2.srcY, 1,
  ]);
  const bx = new Float64Array([p0.refX, p1.refX, p2.refX]);
  const by = new Float64Array([p0.refY, p1.refY, p2.refY]);
  const rx = solveLinearSystem(A, bx, 3);
  const ry = solveLinearSystem(A, by, 3);
  if (!rx || !ry) return null;
  return [rx[0]!, rx[1]!, rx[2]!, ry[0]!, ry[1]!, ry[2]!, 0, 0, 1];
}

/**
 * Fits a homography (`src -> ref`) from 2, 3, or 4+ manually placed matching points.
 * Rejects coincident, collinear, or flipped/degenerate configurations with a plain message.
 */
export function fitManualAlignment(
  pairs: readonly ManualPointPair[],
  srcW: number,
  srcH: number,
  refW: number,
  refH: number,
): ManualAlignmentResult {
  if (pairs.length < 2) {
    return { ok: false, reason: 'Mark at least 2 matching pairs of points.' };
  }

  let forwardH: Homography | null = null;
  let model: 'similarity' | 'affine' | 'perspective';

  if (pairs.length === 2) {
    model = 'similarity';
    forwardH = fitSimilarity2(pairs[0]!, pairs[1]!);
    if (!forwardH) {
      return { ok: false, reason: 'Place the 2 points further apart on both photos.' };
    }
  } else if (pairs.length === 3) {
    model = 'affine';
    forwardH = fitAffine3(pairs[0]!, pairs[1]!, pairs[2]!);
    if (!forwardH) {
      return { ok: false, reason: 'Spread the 3 points out so they do not sit in a straight line.' };
    }
  } else {
    model = 'perspective';
    const matches = pairs.map((p) => ({ x1: p.srcX, y1: p.srcY, x2: p.refX, y2: p.refY }));
    const indices = matches.map((_, idx) => idx);
    const dlt = fitHomographyDlt(matches, indices);
    forwardH = dlt ? (pairs.length > 4 ? refineHomographyLm(dlt, matches) : dlt) : null;
    if (!forwardH) {
      return { ok: false, reason: 'Spread the points across the photo so they do not sit in a line.' };
    }
  }

  if (!isSaneHomography(forwardH, srcW, srcH, refW, refH, 0.05, 20.0)) {
    return { ok: false, reason: 'Those points twist the photo too far. Check that each numbered pair marks the same spot.' };
  }

  const backwardH = invertHomography(forwardH);
  if (!backwardH) {
    return { ok: false, reason: 'Those points could not form a valid alignment. Check that each pair matches.' };
  }

  return { ok: true, forwardH, backwardH, model };
}
