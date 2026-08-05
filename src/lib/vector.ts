import type { Point } from '@/model/types';
import type { VectorContent, VectorPath, VectorSubpath } from '@/model/VectorContent';

/**
 * Vector rasterizer + bezier flattener (the `src/lib/text.ts` precedent).
 *
 * Rasterization uses an offscreen canvas2d `Path2D`, which the guardrail allows:
 * the ban is on canvas2d **compositing**, not on producing pixel bytes that are
 * then uploaded to a WebGL2 layer texture.
 */

/** Tolerated deviation, in layer-local pixels, of a flattened bezier from the curve. */
export const DEFAULT_FLATTEN_MAX_ERROR = 0.25;
/** Minimum spacing kept by `decimatePolyline` before a polygon reaches the rasterizer. */
export const DEFAULT_DECIMATE_MIN_DISTANCE = 0.75;
const MAX_FLATTEN_DEPTH = 16;

export interface FlattenedSubpath {
  points: Point[];
  closed: boolean;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Max distance from either control point to the chord — the standard flatness proxy. */
function cubicFlatness(p0: Point, p1: Point, p2: Point, p3: Point): number {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const d1 = Math.abs((p1.x - p3.x) * dy - (p1.y - p3.y) * dx);
  const d2 = Math.abs((p2.x - p3.x) * dy - (p2.y - p3.y) * dx);
  const denominator = dx * dx + dy * dy;

  if (denominator <= 1e-12) {
    return Math.max(
      Math.hypot(p1.x - p0.x, p1.y - p0.y),
      Math.hypot(p2.x - p0.x, p2.y - p0.y),
    );
  }

  const sum = d1 + d2;
  return (sum * sum) / denominator;
}

function subdivideCubic(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  maxError: number,
  depth: number,
  out: Point[],
): void {
  if (depth >= MAX_FLATTEN_DEPTH || cubicFlatness(p0, p1, p2, p3) <= maxError * maxError * 16) {
    out.push({ x: p3.x, y: p3.y });
    return;
  }

  const p01 = midpoint(p0, p1);
  const p12 = midpoint(p1, p2);
  const p23 = midpoint(p2, p3);
  const p012 = midpoint(p01, p12);
  const p123 = midpoint(p12, p23);
  const mid = midpoint(p012, p123);

  subdivideCubic(p0, p01, p012, mid, maxError, depth + 1, out);
  subdivideCubic(mid, p123, p23, p3, maxError, depth + 1, out);
}

function flattenSubpath(subpath: VectorSubpath, maxError: number): FlattenedSubpath | null {
  const anchors = subpath.anchors;

  if (anchors.length === 0) {
    return null;
  }

  const first = anchors[0];

  if (!first) {
    return null;
  }

  const points: Point[] = [{ x: first.x, y: first.y }];
  const segmentCount = subpath.closed ? anchors.length : anchors.length - 1;

  for (let index = 0; index < segmentCount; index += 1) {
    const from = anchors[index];
    const to = anchors[(index + 1) % anchors.length];

    if (!from || !to) {
      continue;
    }

    const start = { x: from.x, y: from.y };
    const end = { x: to.x, y: to.y };
    const control1 = from.hOut ?? null;
    const control2 = to.hIn ?? null;

    if (!control1 && !control2) {
      points.push(end);
      continue;
    }

    subdivideCubic(start, control1 ?? start, control2 ?? end, end, maxError, 0, points);
  }

  return { points, closed: subpath.closed };
}

/**
 * Adaptive bezier subdivision to a polyline per subpath. `maxError` is the
 * tolerated deviation in layer-local pixels; callers that feed `rasterizePolygon`
 * should decimate afterwards (Lane C's O(W·H·N) warning).
 */
export function flattenVectorPath(path: VectorPath, maxError: number = DEFAULT_FLATTEN_MAX_ERROR): FlattenedSubpath[] {
  const tolerance = Number.isFinite(maxError) && maxError > 0 ? maxError : DEFAULT_FLATTEN_MAX_ERROR;
  const result: FlattenedSubpath[] = [];

  for (const subpath of path.subpaths) {
    const flattened = flattenSubpath(subpath, tolerance);

    if (flattened && flattened.points.length >= 2) {
      result.push(flattened);
    }
  }

  return result;
}

/**
 * Drop points closer together than `minDistance`, keeping the first and last.
 * Flattening is deliberately dense; `rasterizePolygon` is O(W·H·N), so the
 * polyline is thinned before it gets there (Lane C's warning).
 */
export function decimatePolyline(points: readonly Point[], minDistance: number = DEFAULT_DECIMATE_MIN_DISTANCE): Point[] {
  if (points.length <= 2) {
    return points.map((point) => ({ x: point.x, y: point.y }));
  }

  const threshold = Number.isFinite(minDistance) && minDistance > 0 ? minDistance : DEFAULT_DECIMATE_MIN_DISTANCE;
  const first = points[0];

  if (!first) {
    return [];
  }

  const kept: Point[] = [{ x: first.x, y: first.y }];
  let anchor = first;

  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index];

    if (!point) {
      continue;
    }

    if (Math.hypot(point.x - anchor.x, point.y - anchor.y) >= threshold) {
      kept.push({ x: point.x, y: point.y });
      anchor = point;
    }
  }

  const last = points[points.length - 1];

  if (last) {
    kept.push({ x: last.x, y: last.y });
  }

  return kept;
}

function appendSubpath(target: Path2D, subpath: VectorSubpath): void {
  const anchors = subpath.anchors;
  const first = anchors[0];

  if (!first) {
    return;
  }

  target.moveTo(first.x, first.y);

  const segmentCount = subpath.closed ? anchors.length : anchors.length - 1;

  for (let index = 0; index < segmentCount; index += 1) {
    const from = anchors[index];
    const to = anchors[(index + 1) % anchors.length];

    if (!from || !to) {
      continue;
    }

    const control1 = from.hOut ?? null;
    const control2 = to.hIn ?? null;

    if (!control1 && !control2) {
      target.lineTo(to.x, to.y);
      continue;
    }

    target.bezierCurveTo(
      control1?.x ?? from.x,
      control1?.y ?? from.y,
      control2?.x ?? to.x,
      control2?.y ?? to.y,
      to.x,
      to.y,
    );
  }

  if (subpath.closed) {
    target.closePath();
  }
}

export function vectorPathToPath2D(path: VectorPath): Path2D {
  const path2d = new Path2D();

  for (const subpath of path.subpaths) {
    appendSubpath(path2d, subpath);
  }

  return path2d;
}

/**
 * Render vector content to straight-alpha sRGB RGBA bytes (source-sized), via canvas2d.
 * The result is uploaded to the layer texture, exactly like `renderTextToPixels`.
 */
export function renderVectorToPixels(content: VectorContent, width: number, height: number): Uint8ClampedArray {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return new Uint8ClampedArray(w * h * 4);
  }

  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const shape of content.shapes) {
    const path2d = vectorPathToPath2D(shape.path);

    if (shape.fill.enabled && shape.fill.alpha > 0) {
      ctx.globalAlpha = clamp01(shape.fill.alpha);
      ctx.fillStyle = shape.fill.color;
      ctx.fill(path2d, 'nonzero');
    }

    if (shape.stroke.enabled && shape.stroke.width > 0 && shape.stroke.alpha > 0) {
      ctx.globalAlpha = clamp01(shape.stroke.alpha);
      ctx.strokeStyle = shape.stroke.color;
      ctx.lineWidth = shape.stroke.width;
      ctx.stroke(path2d);
    }
  }

  ctx.globalAlpha = 1;
  return ctx.getImageData(0, 0, w, h).data;
}

/** Axis-aligned layer-local bounds of the flattened content, or null when empty. */
export function vectorContentBounds(content: VectorContent): { x: number; y: number; w: number; h: number } | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const shape of content.shapes) {
    for (const subpath of flattenVectorPath(shape.path)) {
      for (const point of subpath.points) {
        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);
        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
