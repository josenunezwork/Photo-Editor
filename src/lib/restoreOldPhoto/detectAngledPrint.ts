import {
  applyHomography,
  homographyFromUnitSquare,
  invertHomography,
  isRenderableQuad,
  type Homography,
  type QuadCorners,
} from '@/lib/homography';
import type { Point } from '@/model/types';

import type { AngledPrintParams, RestoreImage } from './restoreTypes';

/**
 * Finds a physical print photographed at an angle (or resting askew on a surface): four straight edges forming a
 * convex quadrilateral on a reasonably even surround. Handles perspective trapezoid distortion that flat-bed
 * rectangle detectors reject, while leaving full-bleed photos completely untouched.
 */

const DETECT_MAX_EDGE = 768;
const RIM_SHARE = 0.015;
const BED_ROUND = 0.86;
const LEAST_OFF = 7;
const MOST_OFF = 24;
const GRAIN_MULT = 5.2;
const MIN_PRINT_AREA = 0.14;
const MAX_PRINT_AREA = 0.92;
const MAX_SECOND_RATIO = 0.12;
const LINE_SAMPLES = 84;
const MIN_SIDE_STRAIGHTNESS = 0.68;
const MIN_SKEW_DEGREES = 1.6;
const MIN_LEAN_DEGREES = 1.1;

function medianNumber(values: number[]): number {
  if (values.length === 0) return 0;
  const copy = values.slice().sort((a, b) => a - b);
  return copy[copy.length >> 1]!;
}

function downscaleForDetect(image: RestoreImage): RestoreImage {
  const longest = Math.max(image.width, image.height);
  if (longest <= DETECT_MAX_EDGE) return image;
  const scale = DETECT_MAX_EDGE / longest;
  const width = Math.max(32, Math.round(image.width * scale));
  const height = Math.max(32, Math.round(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  const sx = image.width / width;
  const sy = image.height / height;
  for (let y = 0; y < height; y += 1) {
    const iy = Math.min(image.height - 1, Math.floor((y + 0.5) * sy));
    for (let x = 0; x < width; x += 1) {
      const ix = Math.min(image.width - 1, Math.floor((x + 0.5) * sx));
      const src = (iy * image.width + ix) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = image.data[src]!;
      data[dst + 1] = image.data[src + 1]!;
      data[dst + 2] = image.data[src + 2]!;
      data[dst + 3] = image.data[src + 3]!;
    }
  }
  return { width, height, data };
}

/** Distance of each pixel from the surface plane fitted to the image rim; null if no uniform surface surrounds it. */
function surfacePlane(image: RestoreImage): { readonly off: Float32Array; readonly threshold: number } | null {
  const { width, height, data } = image;
  const rim = Math.max(3, Math.round(Math.min(width, height) * RIM_SHARE));
  const strips = [
    [0, 0, rim, height],
    [width - rim, 0, width, height],
    [0, 0, width, rim],
    [0, height - rim, width, height],
  ] as const;
  const planes = [0, 1, 2].map((c) => {
    const [left, right, top, bottom] = strips.map(([x0, y0, x1, y1]) => {
      const vals: number[] = [];
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const at = (y * width + x) * 4;
          if (data[at + 3]! >= 250) vals.push(data[at + c]!);
        }
      }
      return medianNumber(vals);
    }) as [number, number, number, number];
    return { middle: (left + right + top + bottom) / 4, across: right - left, down: bottom - top };
  });
  const off = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const ny = y / height - 0.5;
    for (let x = 0; x < width; x += 1) {
      const nx = x / width - 0.5;
      const idx = y * width + x;
      let maxDiff = 0;
      for (let c = 0; c < 3; c += 1) {
        const p = planes[c]!;
        const d = Math.abs(data[idx * 4 + c]! - (p.middle + p.across * nx + p.down * ny));
        if (d > maxDiff) maxDiff = d;
      }
      off[idx] = maxDiff;
    }
  }
  const rimVals: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < rim || y < rim || x >= width - rim || y >= height - rim) rimVals.push(off[y * width + x]!);
    }
  }
  const threshold = Math.max(LEAST_OFF, Math.min(MOST_OFF, medianNumber(rimVals) * GRAIN_MULT));
  const bedCount = rimVals.reduce((acc, v) => acc + (v < threshold ? 1 : 0), 0);
  if (bedCount < rimVals.length * BED_ROUND) return null;
  // Require each individual rim side to be mostly surface so a portrait on a wall whose shirt hits the bottom fails.
  for (const [x0, y0, x1, y1] of strips) {
    let ok = 0;
    let total = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        total += 1;
        if (off[y * width + x]! < threshold) ok += 1;
      }
    }
    if (ok < total * 0.72) return null;
  }
  return { off, threshold };
}

/** Flood-fill background from edges, return the largest interior silhouette mask (holes filled). */
function foregroundMask(width: number, height: number, off: Float32Array, threshold: number): Uint8Array | null {
  const total = width * height;
  const label = new Int32Array(total);
  const stack = new Int32Array(total);
  const flood = (start: number, mark: number, accept: (idx: number) => boolean): number => {
    if (label[start] || !accept(start)) return 0;
    let sp = 0;
    let count = 0;
    label[start] = mark;
    stack[sp++] = start;
    while (sp > 0) {
      const i = stack[--sp]!;
      count += 1;
      const x = i % width;
      if (x > 0 && !label[i - 1] && accept(i - 1)) { label[i - 1] = mark; stack[sp++] = i - 1; }
      if (x + 1 < width && !label[i + 1] && accept(i + 1)) { label[i + 1] = mark; stack[sp++] = i + 1; }
      if (i >= width && !label[i - width] && accept(i - width)) { label[i - width] = mark; stack[sp++] = i - width; }
      if (i + width < total && !label[i + width] && accept(i + width)) { label[i + width] = mark; stack[sp++] = i + width; }
    }
    return count;
  };
  const isBed = (idx: number) => off[idx]! < threshold;
  for (let x = 0; x < width; x += 1) {
    flood(x, 1, isBed);
    flood((height - 1) * width + x, 1, isBed);
  }
  for (let y = 0; y < height; y += 1) {
    flood(y * width, 1, isBed);
    flood(y * width + width - 1, 1, isBed);
  }
  let bestSize = 0;
  let secondSize = 0;
  let bestMark = 0;
  let nextMark = 2;
  for (let i = 0; i < total; i += 1) {
    if (label[i]) continue;
    const size = flood(i, nextMark, () => true);
    if (size > bestSize) {
      secondSize = bestSize;
      bestSize = size;
      bestMark = nextMark;
    } else if (size > secondSize) {
      secondSize = size;
    }
    nextMark += 1;
  }
  if (bestSize < total * MIN_PRINT_AREA || bestSize > total * MAX_PRINT_AREA) return null;
  if (secondSize > bestSize * MAX_SECOND_RATIO) return null;
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) if (label[i] === bestMark) mask[i] = 1;
  return mask;
}

/** Monotone-chain convex hull of boundary pixels of `mask`. */
function maskConvexHull(mask: Uint8Array, width: number, height: number): Point[] {
  const pts: Point[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first >= 0) {
      pts.push({ x: first, y: y + 0.5 });
      if (last > first) pts.push({ x: last + 1, y: y + 0.5 });
    }
  }
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  // Returns clockwise winding in screen (y-down) coordinates.
  return lower.concat(upper);
}

/** Order four corners into TL, TR, BR, BL in y-down screen coordinates. */
function orderQuadCorners(corners: readonly [Point, Point, Point, Point]): QuadCorners {
  const cx = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4;
  const cy = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4;
  const sorted = [...corners].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // Rotate so top-left (smallest x + y) is index 0.
  let tlIndex = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const s = sorted[i]!.x + sorted[i]!.y;
    if (s < bestSum) { bestSum = s; tlIndex = i; }
  }
  return [
    sorted[tlIndex]!,
    sorted[(tlIndex + 1) % 4]!,
    sorted[(tlIndex + 2) % 4]!,
    sorted[(tlIndex + 3) % 4]!,
  ];
}

/** Pick 4 vertices on a convex hull that maximize enclosed quadrilateral area (exact O(n^2) with two-pointer diagonals). */
function maxAreaQuadOnHull(hull: readonly Point[]): QuadCorners | null {
  const n = hull.length;
  if (n < 4) return null;
  const triArea = (a: Point, b: Point, c: Point) => Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5;
  let bestArea = 0;
  let best: [Point, Point, Point, Point] | null = null;
  // Subsample hull if huge so it stays under a couple milliseconds.
  const step = Math.max(1, Math.floor(n / 72));
  const verts: Point[] = [];
  for (let i = 0; i < n; i += step) verts.push(hull[i]!);
  const m = verts.length;
  if (m < 4) return null;
  for (let a = 0; a < m; a += 1) {
    let b = (a + 1) % m;
    let d = (a + 3) % m;
    for (let c = a + 2; c < m - (a === 0 ? 1 : 0); c += 1) {
      while ((b + 1) % m !== c && triArea(verts[a]!, verts[(b + 1) % m]!, verts[c]!) >= triArea(verts[a]!, verts[b]!, verts[c]!)) {
        b = (b + 1) % m;
      }
      if (d <= c && d >= a) d = (c + 1) % m;
      while ((d + 1) % m !== a && triArea(verts[a]!, verts[c]!, verts[(d + 1) % m]!) >= triArea(verts[a]!, verts[c]!, verts[d]!)) {
        d = (d + 1) % m;
      }
      const area = triArea(verts[a]!, verts[b]!, verts[c]!) + triArea(verts[a]!, verts[c]!, verts[d]!);
      if (area > bestArea) {
        bestArea = area;
        best = [verts[a]!, verts[b]!, verts[c]!, verts[d]!];
      }
    }
  }
  return best ? orderQuadCorners(best) : null;
}

interface FitLine { readonly a: number; readonly b: number; readonly c: number; readonly inlierRatio: number }

/** Robust line ax + by + c = 0 (a^2 + b^2 = 1) fitted via RANSAC + TLS over edge points. */
function fitStraightSide(points: readonly Point[], tol: number): FitLine | null {
  if (points.length < 16) return null;
  let bestInliers: Point[] = [];
  const step = Math.max(1, Math.floor(points.length / 24));
  for (let i = 0; i < points.length; i += step) {
    const p1 = points[i]!;
    for (let j = i + step; j < points.length; j += step) {
      const p2 = points[j]!;
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (len < 12) continue;
      const a = -(p2.y - p1.y) / len;
      const b = (p2.x - p1.x) / len;
      const c = -(a * p1.x + b * p1.y);
      const inliers: Point[] = [];
      for (const p of points) {
        if (Math.abs(a * p.x + b * p.y + c) <= tol) inliers.push(p);
      }
      if (inliers.length > bestInliers.length) bestInliers = inliers;
    }
  }
  const inlierRatio = bestInliers.length / points.length;
  if (inlierRatio < MIN_SIDE_STRAIGHTNESS) return null;
  let mx = 0;
  let my = 0;
  for (const p of bestInliers) { mx += p.x; my += p.y; }
  mx /= bestInliers.length;
  my /= bestInliers.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of bestInliers) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Normal perpendicular to principal direction (cos theta, sin theta)
  const a = -Math.sin(theta);
  const b = Math.cos(theta);
  const c = -(a * mx + b * my);
  return { a, b, c, inlierRatio };
}

function intersectLines(l1: FitLine, l2: FitLine): Point | null {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (l1.b * l2.c - l2.b * l1.c) / det,
    y: (l2.a * l1.c - l1.a * l2.c) / det,
  };
}

function cornerAngleDegrees(prev: Point, corner: Point, next: Point): number {
  const v1x = prev.x - corner.x;
  const v1y = prev.y - corner.y;
  const v2x = next.x - corner.x;
  const v2y = next.y - corner.y;
  const denom = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (denom < 1e-6) return 90;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / denom));
  return Math.acos(cos) * 180 / Math.PI;
}

/** Detect an angled or perspectively skewed physical print resting on a plain surface. */
export function detectAngledPrint(source: RestoreImage): AngledPrintParams | null {
  const image = downscaleForDetect(source);
  const { width, height, data } = image;
  if (Math.min(width, height) < 64) return null;
  const surface = surfacePlane(image);
  if (!surface) return null;
  const mask = foregroundMask(width, height, surface.off, surface.threshold);
  if (!mask) return null;
  const hull = maskConvexHull(mask, width, height);
  const rough = maxAreaQuadOnHull(hull);
  if (!rough) return null;

  // Verify the foreground actually fills the fitted quad tightly (rules out irregular cutouts like shoes/plants/people!).
  let maskPixels = 0;
  for (let i = 0; i < mask.length; i += 1) maskPixels += mask[i]!;
  const quadArea = 0.5 * Math.abs(
    rough[0].x * rough[1].y - rough[1].x * rough[0].y
    + rough[1].x * rough[2].y - rough[2].x * rough[1].y
    + rough[2].x * rough[3].y - rough[3].x * rough[2].y
    + rough[3].x * rough[0].y - rough[0].x * rough[3].y,
  );
  const fillRatio = maskPixels / Math.max(1, quadArea);
  if (fillRatio < 0.89 || fillRatio > 1.07) return null;

  const toneAt = (x: number, y: number, c: number): number => {
    const lx = Math.max(0, Math.min(width - 2, Math.floor(x)));
    const ly = Math.max(0, Math.min(height - 2, Math.floor(y)));
    const fx = Math.max(0, Math.min(1, x - lx));
    const fy = Math.max(0, Math.min(1, y - ly));
    const p00 = data[(ly * width + lx) * 4 + c]!;
    const p10 = data[(ly * width + lx + 1) * 4 + c]!;
    const p01 = data[((ly + 1) * width + lx) * 4 + c]!;
    const p11 = data[((ly + 1) * width + lx + 1) * 4 + c]!;
    return (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
  };

  // Refine each of the four straight edges using maximum color gradient across the paper edge.
  const center = {
    x: (rough[0].x + rough[1].x + rough[2].x + rough[3].x) / 4,
    y: (rough[0].y + rough[1].y + rough[2].y + rough[3].y) / 4,
  };
  const lines: FitLine[] = [];
  for (let side = 0; side < 4; side += 1) {
    const pA = rough[side]!;
    const pB = rough[(side + 1) % 4]!;
    const sideLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
    if (sideLen < Math.min(width, height) * 0.22) return null;
    const tx = (pB.x - pA.x) / sideLen;
    const ty = (pB.y - pA.y) / sideLen;
    // Outward normal pointing away from quad center
    let nx = -ty;
    let ny = tx;
    const midX = (pA.x + pB.x) * 0.5;
    const midY = (pA.y + pB.y) * 0.5;
    if ((midX - center.x) * nx + (midY - center.y) * ny < 0) { nx = -nx; ny = -ny; }

    const edgePts: Point[] = [];
    for (let k = 0; k < LINE_SAMPLES; k += 1) {
      const frac = 0.06 + 0.88 * (k / (LINE_SAMPLES - 1));
      const bx = pA.x + (pB.x - pA.x) * frac;
      const by = pA.y + (pB.y - pA.y) * frac;
      let bestGrad = -1;
      let bestShift = 0;
      for (let shift = -10; shift <= 10; shift += 0.5) {
        const sx = bx + nx * shift;
        const sy = by + ny * shift;
        const x1 = sx - nx * 0.8;
        const y1 = sy - ny * 0.8;
        const x2 = sx + nx * 0.8;
        const y2 = sy + ny * 0.8;
        if (x1 < 1 || y1 < 1 || x1 >= width - 2 || y1 >= height - 2) continue;
        if (x2 < 1 || y2 < 1 || x2 >= width - 2 || y2 >= height - 2) continue;
        const dr = toneAt(x2, y2, 0) - toneAt(x1, y1, 0);
        const dg = toneAt(x2, y2, 1) - toneAt(x1, y1, 1);
        const db = toneAt(x2, y2, 2) - toneAt(x1, y1, 2);
        const grad = Math.hypot(dr, dg, db);
        if (grad > bestGrad) { bestGrad = grad; bestShift = shift; }
      }
      if (bestGrad >= 10) edgePts.push({ x: bx + nx * bestShift, y: by + ny * bestShift });
    }
    const fit = fitStraightSide(edgePts, Math.max(1.5, sideLen * 0.005));
    if (!fit) return null;
    lines.push(fit);
  }

  const rawCorners: Point[] = [];
  for (let side = 0; side < 4; side += 1) {
    const pt = intersectLines(lines[(side + 3) % 4]!, lines[side]!);
    if (!pt || pt.x < -width * 0.1 || pt.x > width * 1.1 || pt.y < -height * 0.1 || pt.y > height * 1.1) return null;
    rawCorners.push(pt);
  }
  const ordered = orderQuadCorners(rawCorners as [Point, Point, Point, Point]);
  if (!isRenderableQuad(ordered)) return null;

  // Measure skew (perspective deviation from 90°) and overall lean angle.
  let maxSkew = 0;
  for (let i = 0; i < 4; i += 1) {
    const ang = cornerAngleDegrees(ordered[(i + 3) % 4]!, ordered[i]!, ordered[(i + 1) % 4]!);
    maxSkew = Math.max(maxSkew, Math.abs(ang - 90));
  }
  if (maxSkew > 35) return null; // Extreme distortion is not a print photographed at an angle

  const topAngle = Math.atan2(ordered[1].y - ordered[0].y, ordered[1].x - ordered[0].x) * 180 / Math.PI;
  const botAngle = Math.atan2(ordered[2].y - ordered[3].y, ordered[2].x - ordered[3].x) * 180 / Math.PI;
  const leanDegrees = Math.abs((topAngle + botAngle) * 0.5);
  const skewDegrees = Math.max(maxSkew, leanDegrees);

  // If the print is sitting squarely upright with huge uniform margin, only trigger if it is tilted/skewed OR a clear tabletop print.
  const marginRatio = 1 - quadArea / (width * height);
  if (maxSkew < MIN_SKEW_DEGREES && leanDegrees < MIN_LEAN_DEGREES && marginRatio < 0.16) return null;

  // Step slightly inward (~2px in detect space) so no fringe of dark desk/shadow survives along the rectified rim.
  const insetPx = 2.5;
  const cx = (ordered[0].x + ordered[1].x + ordered[2].x + ordered[3].x) * 0.25;
  const cy = (ordered[0].y + ordered[1].y + ordered[2].y + ordered[3].y) * 0.25;
  const inset: QuadCorners = ordered.map((pt) => {
    const dx = cx - pt.x;
    const dy = cy - pt.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    return {
      x: Math.max(0, Math.min(1, (pt.x + (dx / len) * insetPx) / width)),
      y: Math.max(0, Math.min(1, (pt.y + (dy / len) * insetPx) / height)),
    };
  }) as unknown as QuadCorners;

  // Estimate natural aspect ratio of the rectified print in source pixel units.
  const topW = Math.hypot((inset[1].x - inset[0].x) * source.width, (inset[1].y - inset[0].y) * source.height);
  const botW = Math.hypot((inset[2].x - inset[3].x) * source.width, (inset[2].y - inset[3].y) * source.height);
  const leftH = Math.hypot((inset[3].x - inset[0].x) * source.width, (inset[3].y - inset[0].y) * source.height);
  const rightH = Math.hypot((inset[2].x - inset[1].x) * source.width, (inset[2].y - inset[1].y) * source.height);
  const aspectRatio = ((topW + botW) * 0.5) / Math.max(1, (leftH + rightH) * 0.5);
  if (aspectRatio < 0.22 || aspectRatio > 4.5) return null;

  return { corners: inset, aspectRatio, skewDegrees };
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Centered normalized [0..1] rectangle inside `(canvasWidth, canvasHeight)` preserving the print's natural aspect ratio. */
export function fitRectForAspect(canvasWidth: number, canvasHeight: number, aspectRatio: number): NormalizedRect {
  const canvasAspect = canvasWidth / Math.max(1, canvasHeight);
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  if (aspectRatio >= canvasAspect) {
    const h = Math.max(0.1, Math.min(1, canvasAspect / aspectRatio));
    return { x: 0, y: (1 - h) * 0.5, w: 1, h };
  }
  const w = Math.max(0.1, Math.min(1, aspectRatio / canvasAspect));
  return { x: (1 - w) * 0.5, y: 0, w, h: 1 };
}

/** Output normalized [0..1] quad where the print sits at `strength` (0 = raw source quad, 1 = aspect-preserving upright rect). */
export function angledPrintOutputQuad(
  angle: AngledPrintParams,
  canvasWidth: number,
  canvasHeight: number,
  strength: number,
): QuadCorners {
  const s = Math.max(0, Math.min(1, strength));
  const fit = fitRectForAspect(canvasWidth, canvasHeight, angle.aspectRatio);
  const target: QuadCorners = [
    { x: fit.x, y: fit.y },
    { x: fit.x + fit.w, y: fit.y },
    { x: fit.x + fit.w, y: fit.y + fit.h },
    { x: fit.x, y: fit.y + fit.h },
  ];
  if (s <= 0) return angle.corners;
  if (s >= 1) return target;
  return [0, 1, 2, 3].map((i) => ({
    x: angle.corners[i]!.x + (target[i]!.x - angle.corners[i]!.x) * s,
    y: angle.corners[i]!.y + (target[i]!.y - angle.corners[i]!.y) * s,
  })) as unknown as QuadCorners;
}

export function multiplyHomography(a: Homography, b: Homography): Homography {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

function scaleQuad(corners: QuadCorners, width: number, height: number): QuadCorners {
  return [
    { x: corners[0].x * width, y: corners[0].y * height },
    { x: corners[1].x * width, y: corners[1].y * height },
    { x: corners[2].x * width, y: corners[2].y * height },
    { x: corners[3].x * width, y: corners[3].y * height },
  ];
}

/** Maps normalized print coords `[0..1]²` -> output pixel coords `[0..outWidth] × [0..outHeight]` at `strength`. */
export function printToPixelHomography(
  angle: AngledPrintParams,
  outWidth: number,
  outHeight: number,
  strength: number,
): Homography | null {
  const quad = angledPrintOutputQuad(angle, outWidth, outHeight, strength);
  return homographyFromUnitSquare(scaleQuad(quad, outWidth, outHeight));
}

/** Maps output pixel coords `[0..outWidth] × [0..outHeight]` -> normalized print coords `[0..1]²` at `strength`. */
export function pixelToPrintHomography(
  angle: AngledPrintParams,
  outWidth: number,
  outHeight: number,
  strength: number,
): Homography | null {
  const fwd = printToPixelHomography(angle, outWidth, outHeight, strength);
  return fwd ? invertHomography(fwd) : null;
}

/** Dimensions matching `aspectRatio` with longer edge capped at `maxEdge`. */
export function rectifiedDimensionsForAspect(maxEdge: number, aspectRatio: number): { readonly width: number; readonly height: number } {
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  if (ratio >= 1) {
    return { width: Math.max(32, Math.round(maxEdge)), height: Math.max(32, Math.round(maxEdge / ratio)) };
  }
  return { width: Math.max(32, Math.round(maxEdge * ratio)), height: Math.max(32, Math.round(maxEdge)) };
}

function sampleBilinearHomography(
  source: RestoreImage,
  outToSrcPx: Homography,
  outWidth: number,
  outHeight: number,
  unitInput: boolean,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const out = new Uint8Array(outWidth * outHeight * 4);
  const { width: sw, height: sh, data: src } = source;
  const maxX = sw - 1;
  const maxY = sh - 1;
  const point = { x: 0, y: 0 };
  const progressStep = Math.max(64, Math.floor(outHeight / 20));
  for (let y = 0; y < outHeight; y += 1) {
    if (onProgress && y % progressStep === 0) onProgress(y / outHeight);
    point.y = unitInput ? (y + 0.5) / outHeight : y + 0.5;
    for (let x = 0; x < outWidth; x += 1) {
      point.x = unitInput ? (x + 0.5) / outWidth : x + 0.5;
      const mapped = applyHomography(outToSrcPx, point);
      const dst = (y * outWidth + x) * 4;
      if (!mapped) continue;
      const sx = Math.max(0, Math.min(maxX, mapped.x - 0.5));
      const sy = Math.max(0, Math.min(maxY, mapped.y - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      out[dst] = Math.round(src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11);
      out[dst + 1] = Math.round(src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11);
      out[dst + 2] = Math.round(src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11);
      out[dst + 3] = Math.round(src[i00 + 3]! * w00 + src[i10 + 3]! * w10 + src[i01 + 3]! * w01 + src[i11 + 3]! * w11);
    }
  }
  onProgress?.(1);
  return out;
}

/** Extract the rectified print interior alone into `(outWidth, outHeight)` (preserving natural aspect ratio for analysis/caches). */
export function extractRectifiedPrint(
  source: RestoreImage,
  corners: QuadCorners,
  outWidth: number,
  outHeight: number,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const homography = homographyFromUnitSquare(scaleQuad(corners, source.width, source.height));
  if (!homography) {
    const out = new Uint8Array(outWidth * outHeight * 4);
    out.set(source.data.subarray(0, out.length));
    return out;
  }
  return sampleBilinearHomography(source, homography, outWidth, outHeight, true, onProgress);
}

/**
 * Warp `source` by interpolating the detected print quad from its photographed position (strength=0)
 * to its centered aspect-preserving upright rectangle (strength=1) into `(outWidth, outHeight)`.
 */
export function warpPrintQuad(
  source: RestoreImage,
  angle: AngledPrintParams,
  strength: number,
  outWidth = source.width,
  outHeight = source.height,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const s = Math.max(0, Math.min(1, strength));
  if (s <= 0.001 && outWidth === source.width && outHeight === source.height) {
    onProgress?.(1);
    return new Uint8Array(source.data);
  }
  const printToSrc = homographyFromUnitSquare(scaleQuad(angle.corners, source.width, source.height));
  const outToPrint = pixelToPrintHomography(angle, outWidth, outHeight, s);
  if (!printToSrc || !outToPrint) {
    const out = new Uint8Array(outWidth * outHeight * 4);
    out.set(source.data.subarray(0, out.length));
    return out;
  }
  const outToSrc = multiplyHomography(printToSrc, outToPrint);
  return sampleBilinearHomography(source, outToSrc, outWidth, outHeight, false, onProgress);
}
