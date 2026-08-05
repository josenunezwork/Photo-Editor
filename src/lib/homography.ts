import type { Point } from '@/model/types';

/**
 * Projective (homogeneous) 2D transforms for the optional per-layer perspective
 * quad recorded in `docs/adr/0012-layer-quad-transform.md`.
 *
 * Everything here is pure, dependency-free, and closed-form: the 4-point solve is
 * Heckbert's basis-mapping construction, not an iterative or matrix-library DLT.
 */

/** Row-major 3×3: `[m00, m01, m02, m10, m11, m12, m20, m21, m22]`. */
export type Homography = readonly [number, number, number, number, number, number, number, number, number];

/** Document-space corners of a layer's display rect, in TL, TR, BR, BL order. */
export type QuadCorners = readonly [Point, Point, Point, Point];

/** Coordinates beyond this are treated as malformed rather than merely extreme. */
const MAX_QUAD_COORDINATE = 1e7;
/** A quad thinner than this in area cannot carry a stable inverse mapping. */
const MIN_QUAD_AREA = 1;
/** Corner cross-products below this fraction of the quad area read as collinear. */
const MIN_CORNER_CROSS_RATIO = 1e-6;
/** Homogeneous w below this maps to "behind the horizon", never to a sample. */
export const HOMOGRAPHY_MIN_W = 1e-6;

function finitePoint(value: unknown): value is Point {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  const { x, y } = value as { x?: unknown; y?: unknown };

  return (
    typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= MAX_QUAD_COORDINATE &&
    typeof y === 'number' && Number.isFinite(y) && Math.abs(y) <= MAX_QUAD_COORDINATE
  );
}

/** Signed shoelace area; positive for the document's clockwise (y-down) winding. */
export function quadSignedArea(corners: QuadCorners): number {
  let total = 0;

  for (let index = 0; index < 4; index += 1) {
    const current = corners[index] as Point;
    const next = corners[(index + 1) % 4] as Point;
    total += current.x * next.y - next.x * current.y;
  }

  return total * 0.5;
}

/**
 * A quad is renderable exactly when it is finite, strictly convex, and has real
 * area. Convexity is the load-bearing condition: it is equivalent to the w = 0
 * horizon staying outside the source rect, which is what keeps the projective
 * mapping single-valued and finite everywhere the layer is drawn.
 */
export function isRenderableQuad(corners: unknown): corners is QuadCorners {
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every(finitePoint)) {
    return false;
  }

  const quad = corners as unknown as QuadCorners;
  const area = Math.abs(quadSignedArea(quad));

  if (!Number.isFinite(area) || area < MIN_QUAD_AREA) {
    return false;
  }

  let sign = 0;

  for (let index = 0; index < 4; index += 1) {
    const a = quad[index] as Point;
    const b = quad[(index + 1) % 4] as Point;
    const c = quad[(index + 2) % 4] as Point;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);

    if (!Number.isFinite(cross) || Math.abs(cross) < area * MIN_CORNER_CROSS_RATIO) {
      return false;
    }

    const currentSign = cross > 0 ? 1 : -1;

    if (sign === 0) {
      sign = currentSign;
    } else if (sign !== currentSign) {
      return false;
    }
  }

  return true;
}

/**
 * Maps the unit square — (0,0) → TL, (1,0) → TR, (1,1) → BR, (0,1) → BL — onto
 * the quad. Normalized so `m22 = 1`, which makes w positive across the square
 * for every convex quad and lets the shader reject `w <= 0` as off-layer.
 */
export function homographyFromUnitSquare(corners: QuadCorners): Homography | null {
  if (!isRenderableQuad(corners)) {
    return null;
  }

  const [tl, tr, br, bl] = corners;
  const sumX = tl.x - tr.x + br.x - bl.x;
  const sumY = tl.y - tr.y + br.y - bl.y;
  let g = 0;
  let h = 0;

  if (Math.abs(sumX) > 1e-12 || Math.abs(sumY) > 1e-12) {
    const dx1 = tr.x - br.x;
    const dx2 = bl.x - br.x;
    const dy1 = tr.y - br.y;
    const dy2 = bl.y - br.y;
    const denominator = dx1 * dy2 - dy1 * dx2;

    if (!Number.isFinite(denominator) || denominator === 0) {
      return null;
    }

    g = (sumX * dy2 - sumY * dx2) / denominator;
    h = (dx1 * sumY - dy1 * sumX) / denominator;
  }

  const matrix: Homography = [
    tr.x - tl.x + g * tr.x, bl.x - tl.x + h * bl.x, tl.x,
    tr.y - tl.y + g * tr.y, bl.y - tl.y + h * bl.y, tl.y,
    g, h, 1,
  ];

  return matrix.every((value) => Number.isFinite(value)) ? matrix : null;
}

/**
 * Maps layer-local display pixels (`0..width`, `0..height`) onto the document
 * quad — the unit-square solve composed with the source-rect scale.
 */
export function homographyFromRect(width: number, height: number, corners: QuadCorners): Homography | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }

  const unit = homographyFromUnitSquare(corners);

  if (!unit) {
    return null;
  }

  return [
    unit[0] / width, unit[1] / height, unit[2],
    unit[3] / width, unit[4] / height, unit[5],
    unit[6] / width, unit[7] / height, unit[8],
  ];
}

/**
 * Adjugate inverse, divided by the determinant rather than left unnormalized.
 * A homography is scale-invariant, so the divide is not needed for the mapping —
 * it is needed for the *sign*. The true inverse satisfies w⁻¹(H p) = 1 / w(p),
 * so document points that the forward map covers keep a strictly positive w, and
 * the shader's `w <= 0` rejection stays meaningful. The bare adjugate would flip
 * that sign whenever the determinant is negative.
 */
export function invertHomography(matrix: Homography): Homography | null {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix;
  const c00 = m11 * m22 - m12 * m21;
  const c01 = m12 * m20 - m10 * m22;
  const c02 = m10 * m21 - m11 * m20;
  const determinant = m00 * c00 + m01 * c01 + m02 * c02;

  if (!Number.isFinite(determinant) || determinant === 0) {
    return null;
  }

  const scale = 1 / determinant;
  const inverse: Homography = [
    c00 * scale, (m02 * m21 - m01 * m22) * scale, (m01 * m12 - m02 * m11) * scale,
    c01 * scale, (m00 * m22 - m02 * m20) * scale, (m02 * m10 - m00 * m12) * scale,
    c02 * scale, (m01 * m20 - m00 * m21) * scale, (m00 * m11 - m01 * m10) * scale,
  ];

  if (!inverse.every((value) => Number.isFinite(value))) {
    return null;
  }

  return inverse;
}

/** Projects a point, returning null when it lies on or beyond the w = 0 horizon. */
export function applyHomography(matrix: Homography, point: Point): Point | null {
  const w = matrix[6] * point.x + matrix[7] * point.y + matrix[8];

  if (!Number.isFinite(w) || w <= HOMOGRAPHY_MIN_W) {
    return null;
  }

  const x = (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / w;
  const y = (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / w;

  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** GLSL `mat3` upload order: `uniformMatrix3fv` reads columns, this stores rows. */
export function homographyToColumnMajor(matrix: Homography, out?: Float32Array): Float32Array {
  const target = out ?? new Float32Array(9);
  target[0] = matrix[0];
  target[1] = matrix[3];
  target[2] = matrix[6];
  target[3] = matrix[1];
  target[4] = matrix[4];
  target[5] = matrix[7];
  target[6] = matrix[2];
  target[7] = matrix[5];
  target[8] = matrix[8];
  return target;
}
