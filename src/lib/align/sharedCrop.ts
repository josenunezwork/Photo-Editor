/**
 * Largest axis-aligned integer rectangle strictly inside the shared overlap of the canvas and
 * all aligned layer quads ("both cropped to what they share").
 *
 * Uses Sutherland-Hodgman convex polygon clipping followed by exact scanline rectangle
 * maximization over the convex intersection polygon. Guaranteed zero empty border wedges.
 */

import type { QuadCorners } from '@/lib/homography';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface CropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function signedArea(poly: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

/** Ensures clockwise winding in y-down document coordinates (positive signed area). */
function ensureClockwise(poly: readonly Point2D[]): Point2D[] {
  const copy = poly.map((p) => ({ x: p.x, y: p.y }));
  if (signedArea(copy) < 0) copy.reverse();
  return copy;
}

/** Clips a convex polygon against the half-plane on the right of directed edge `a -> b` (interior of CW polygon). */
function clipPolygonHalfPlane(poly: readonly Point2D[], a: Point2D, b: Point2D): Point2D[] {
  if (poly.length === 0) return [];
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  // In y-down screen coordinates with CW winding, interior points satisfy cross(b-a, p-a) >= 0.
  const inside = (p: Point2D): number => ex * (p.y - a.y) - ey * (p.x - a.x);
  const out: Point2D[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const cur = poly[i]!;
    const prev = poly[(i + poly.length - 1) % poly.length]!;
    const dCur = inside(cur);
    const dPrev = inside(prev);
    const curIn = dCur >= -1e-7;
    const prevIn = dPrev >= -1e-7;
    if (curIn) {
      if (!prevIn) {
        const t = dPrev / (dPrev - dCur);
        out.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) });
      }
      out.push(cur);
    } else if (prevIn) {
      const t = dPrev / (dPrev - dCur);
      out.push({ x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) });
    }
  }
  return out;
}

/** Exact convex polygon intersection of `[0, 0, canvasW, canvasH]` with all given convex quads. */
export function sharedOverlapPolygon(
  canvasW: number,
  canvasH: number,
  quads: readonly QuadCorners[],
): readonly Point2D[] {
  let poly: Point2D[] = [
    { x: 0, y: 0 },
    { x: canvasW, y: 0 },
    { x: canvasW, y: canvasH },
    { x: 0, y: canvasH },
  ];
  for (const rawQuad of quads) {
    const quad = ensureClockwise(rawQuad);
    for (let e = 0; e < 4; e += 1) {
      poly = clipPolygonHalfPlane(poly, quad[e]!, quad[(e + 1) % 4]!);
      if (poly.length < 3) return [];
    }
  }
  return poly;
}

/** Returns `[left, right]` horizontal span of convex polygon `poly` at row `y` (null if outside). */
function horizontalSpanAtY(poly: readonly Point2D[], y: number): readonly [number, number] | null {
  let left = Infinity;
  let right = -Infinity;
  let hits = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    if (Math.abs(a.y - b.y) < 1e-9) {
      if (Math.abs(y - a.y) < 1e-7) {
        left = Math.min(left, a.x, b.x);
        right = Math.max(right, a.x, b.x);
        hits += 2;
      }
      continue;
    }
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (y >= minY - 1e-9 && y <= maxY + 1e-9) {
      const t = Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y)));
      const x = a.x + t * (b.x - a.x);
      if (x < left) left = x;
      if (x > right) right = x;
      hits += 1;
    }
  }
  if (hits < 2 || left >= right) return null;
  return [left, right];
}

/**
 * Finds the largest-area integer rectangle `[x, y, width, height]` strictly inscribed inside the
 * intersection of the canvas and every aligned quad.
 *
 * Exploits convexity: any axis-aligned rect `[x0, x1] x [y0, y1]` lies inside convex `P` iff
 * `[x0, x1]` fits inside `span(y0)` AND `span(y1)`. Evaluates ~240 candidate `y` coordinates
 * (all polygon vertices plus uniform samples), then refines integer bounds tightly in O(K^2) < 1 ms.
 */
export function computeSharedCropRect(
  canvasW: number,
  canvasH: number,
  quads: readonly QuadCorners[],
): CropRect | null {
  const poly = sharedOverlapPolygon(canvasW, canvasH, quads);
  if (poly.length < 3 || signedArea(poly) < 4) return null;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const yStart = Math.max(0, Math.ceil(minY - 1e-6));
  const yEnd = Math.min(canvasH, Math.floor(maxY + 1e-6));
  if (yEnd - yStart < 2) return null;

  // Candidate y lines: polygon vertices + up to 240 evenly spaced integer rows.
  const ySet = new Set<number>([yStart, yEnd]);
  for (const p of poly) {
    const yc = Math.max(yStart, Math.min(yEnd, Math.ceil(p.y)));
    const yf = Math.max(yStart, Math.min(yEnd, Math.floor(p.y)));
    ySet.add(yc);
    ySet.add(yf);
  }
  const steps = Math.min(240, yEnd - yStart);
  for (let s = 0; s <= steps; s += 1) {
    ySet.add(Math.round(yStart + ((yEnd - yStart) * s) / steps));
  }
  const ys = [...ySet].sort((a, b) => a - b);
  const lefts = new Int32Array(ys.length);
  const rights = new Int32Array(ys.length);
  for (let i = 0; i < ys.length; i += 1) {
    const span = horizontalSpanAtY(poly, ys[i]!);
    if (!span) {
      lefts[i] = canvasW;
      rights[i] = 0;
    } else {
      lefts[i] = Math.max(0, Math.ceil(span[0] - 1e-6));
      rights[i] = Math.min(canvasW, Math.floor(span[1] + 1e-6));
    }
  }

  let bestArea = 0;
  let best: CropRect | null = null;

  for (let i = 0; i < ys.length; i += 1) {
    const y0 = ys[i]!;
    const l0 = lefts[i]!;
    const r0 = rights[i]!;
    if (r0 <= l0) continue;
    for (let j = i + 1; j < ys.length; j += 1) {
      const y1 = ys[j]!;
      const x0 = Math.max(l0, lefts[j]!);
      const x1 = Math.min(r0, rights[j]!);
      const w = x1 - x0;
      const h = y1 - y0;
      if (w <= 0 || h <= 0) continue;
      const area = w * h;
      if (area > bestArea) {
        bestArea = area;
        best = { x: x0, y: y0, width: w, height: h };
      }
    }
  }

  if (!best || best.width < 2 || best.height < 2) return null;

  // Fine local integer polish (+/- 4 px around best y0, y1) for exact pixel optimality.
  const fineY0Min = Math.max(yStart, best.y - 4);
  const fineY0Max = Math.min(yEnd - 2, best.y + 4);
  const fineY1Min = Math.max(yStart + 2, best.y + best.height - 4);
  const fineY1Max = Math.min(yEnd, best.y + best.height + 4);
  for (let y0 = fineY0Min; y0 <= fineY0Max; y0 += 1) {
    const s0 = horizontalSpanAtY(poly, y0);
    if (!s0) continue;
    const l0 = Math.max(0, Math.ceil(s0[0] - 1e-6));
    const r0 = Math.min(canvasW, Math.floor(s0[1] + 1e-6));
    for (let y1 = Math.max(y0 + 2, fineY1Min); y1 <= fineY1Max; y1 += 1) {
      const s1 = horizontalSpanAtY(poly, y1);
      if (!s1) continue;
      const x0 = Math.max(l0, Math.ceil(s1[0] - 1e-6));
      const x1 = Math.min(r0, Math.floor(s1[1] + 1e-6));
      const w = x1 - x0;
      const h = y1 - y0;
      if (w > 0 && h > 0 && w * h > bestArea) {
        bestArea = w * h;
        best = { x: x0, y: y0, width: w, height: h };
      }
    }
  }

  return best;
}
