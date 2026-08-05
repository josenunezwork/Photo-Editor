import type { VectorContent, VectorPath, VectorShape } from '@/model/VectorContent';

/** One flattened subpath: a polyline approximation of its bezier geometry. */
export interface FlattenedSubpath {
  points: Array<{ x: number; y: number }>;
  closed: boolean;
}

/** Default adaptive-subdivision tolerance, in source-space px. */
export const DEFAULT_FLATTEN_MAX_ERROR = 0.25;

/**
 * Recursion cap for adaptive subdivision. A quarter-arc of a 4000 px-radius
 * ellipse reaches a 0.25 px tolerance by depth 7; the cap only bounds pathological
 * (self-overlapping, near-cusp) control polygons, where 4096 segments per
 * bezier is already far past any visible difference.
 */
const MAX_SUBDIVISION_DEPTH = 12;

interface Point {
  x: number;
  y: number;
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Largest perpendicular distance from either control point to the chord
 * `p0 → p3`. A cubic lies inside the convex hull of its four control points, so
 * the curve's deviation from that chord is at most 3/4 of this value: testing
 * it against `maxError` directly keeps the polyline comfortably inside the
 * requested tolerance rather than exactly at it.
 */
function controlDeviation(p0: Point, c1: Point, c2: Point, p3: Point): number {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const chord = Math.hypot(dx, dy);

  if (chord < 1e-9) {
    // Degenerate chord (a loop returning to its start): fall back to the raw
    // control-point offsets, which still shrink under subdivision.
    return Math.max(Math.hypot(c1.x - p0.x, c1.y - p0.y), Math.hypot(c2.x - p0.x, c2.y - p0.y));
  }

  const d1 = Math.abs((c1.x - p0.x) * dy - (c1.y - p0.y) * dx) / chord;
  const d2 = Math.abs((c2.x - p0.x) * dy - (c2.y - p0.y) * dx) / chord;

  return Math.max(d1, d2);
}

function appendCubic(
  out: Point[],
  p0: Point,
  c1: Point,
  c2: Point,
  p3: Point,
  maxError: number,
  depth: number,
): void {
  if (depth >= MAX_SUBDIVISION_DEPTH || controlDeviation(p0, c1, c2, p3) <= maxError) {
    out.push({ x: p3.x, y: p3.y });
    return;
  }

  // de Casteljau split at t = 0.5.
  const p01 = midpoint(p0, c1);
  const p12 = midpoint(c1, c2);
  const p23 = midpoint(c2, p3);
  const p012 = midpoint(p01, p12);
  const p123 = midpoint(p12, p23);
  const mid = midpoint(p012, p123);

  appendCubic(out, p0, p01, p012, mid, maxError, depth + 1);
  appendCubic(out, mid, p123, p23, p3, maxError, depth + 1);
}

/**
 * Flatten every subpath of a path to a polyline whose maximum deviation from
 * the true bezier geometry is at most `maxError` source-space px.
 *
 * Straight segments (both adjoining handles absent) are emitted as a single
 * edge. A closed subpath's returned `points` do **not** repeat the first point:
 * the closing edge is implied by `closed: true`, which is what both
 * `rasterizePolygon` and canvas2d's `closePath` expect.
 */
export function flattenVectorPath(path: VectorPath, maxError = DEFAULT_FLATTEN_MAX_ERROR): FlattenedSubpath[] {
  const tolerance = Number.isFinite(maxError) && maxError > 0 ? maxError : DEFAULT_FLATTEN_MAX_ERROR;
  const result: FlattenedSubpath[] = [];

  for (const subpath of path.subpaths) {
    const anchors = subpath.anchors;

    if (anchors.length === 0) {
      continue;
    }

    const first = anchors[0];

    if (!first) {
      continue;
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
      const c1 = from.hOut ?? null;
      const c2 = to.hIn ?? null;

      if (c1 || c2) {
        appendCubic(points, start, c1 ?? start, c2 ?? end, end, tolerance, 0);
      } else {
        points.push(end);
      }
    }

    // The closing segment lands back on the first anchor; drop that duplicate.
    if (subpath.closed && points.length > 1) {
      points.pop();
    }

    result.push({ points, closed: subpath.closed });
  }

  return result;
}

/**
 * Drop polyline points closer than `minDistance` to the previously kept point.
 * Adaptive flattening emits many near-coincident points on low-curvature runs;
 * selection rasterization pays per vertex, so thinning first is what keeps
 * path→selection off the O(W·H·N) cliff.
 */
export function decimatePolyline(
  points: ReadonlyArray<{ x: number; y: number }>,
  minDistance = 0.75,
): Array<{ x: number; y: number }> {
  const threshold = Number.isFinite(minDistance) && minDistance > 0 ? minDistance : 0.75;
  const out: Array<{ x: number; y: number }> = [];
  let last: { x: number; y: number } | null = null;

  for (const point of points) {
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= threshold) {
      out.push({ x: point.x, y: point.y });
      last = point;
    }
  }

  const head = out[0];
  const tail = out[out.length - 1];

  if (out.length > 3 && head && tail && Math.hypot(tail.x - head.x, tail.y - head.y) < threshold) {
    out.pop();
  }

  return out;
}

function shapeToPath2D(path: VectorPath): Path2D {
  const path2d = new Path2D();

  for (const subpath of path.subpaths) {
    const anchors = subpath.anchors;
    const first = anchors[0];

    if (!first) {
      continue;
    }

    path2d.moveTo(first.x, first.y);
    const segmentCount = subpath.closed ? anchors.length : anchors.length - 1;

    for (let index = 0; index < segmentCount; index += 1) {
      const from = anchors[index];
      const to = anchors[(index + 1) % anchors.length];

      if (!from || !to) {
        continue;
      }

      const c1 = from.hOut ?? null;
      const c2 = to.hIn ?? null;

      if (c1 || c2) {
        path2d.bezierCurveTo(
          c1?.x ?? from.x,
          c1?.y ?? from.y,
          c2?.x ?? to.x,
          c2?.y ?? to.y,
          to.x,
          to.y,
        );
      } else {
        path2d.lineTo(to.x, to.y);
      }
    }

    if (subpath.closed) {
      path2d.closePath();
    }
  }

  return path2d;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function paintShape(ctx: CanvasRenderingContext2D, shape: VectorShape): void {
  const path = shapeToPath2D(shape.path);

  if (shape.fill.enabled && shape.fill.alpha > 0) {
    ctx.globalAlpha = clamp01(shape.fill.alpha);
    ctx.fillStyle = shape.fill.color;
    ctx.fill(path, 'nonzero');
  }

  if (shape.stroke.enabled && shape.stroke.alpha > 0 && shape.stroke.width > 0) {
    ctx.globalAlpha = clamp01(shape.stroke.alpha);
    ctx.strokeStyle = shape.stroke.color;
    ctx.lineWidth = shape.stroke.width;
    ctx.stroke(path);
  }
}

/**
 * Render a vector layer's content to straight-alpha sRGB RGBA pixels
 * (source-sized), via an offscreen canvas2d `Path2D` — the same rasterization-only
 * escape hatch `renderTextToPixels` uses. The result is uploaded to the layer
 * texture; the WebGL2 compositor is untouched, and canvas2d never composites.
 *
 * Shapes paint in array order. Fill uses the nonzero winding rule; stroke is
 * center-aligned with round joins and caps.
 */
export function renderVectorToPixels(content: VectorContent, width: number, height: number): Uint8ClampedArray {
  const canvasWidth = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
  const canvasHeight = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));

  // Node-side unit tests exercise the model/flattening halves without a DOM;
  // a browser always has both a document and a 2d context.
  if (typeof document === 'undefined') {
    return new Uint8ClampedArray(canvasWidth * canvasHeight * 4);
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return new Uint8ClampedArray(canvasWidth * canvasHeight * 4);
  }

  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const shape of content.shapes) {
    paintShape(ctx, shape);
  }

  ctx.globalAlpha = 1;
  const data = ctx.getImageData(0, 0, canvasWidth, canvasHeight).data;

  return new Uint8ClampedArray(data.buffer.slice(0));
}
