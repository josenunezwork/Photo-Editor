import { hexToRgba, linearToSrgbChannel, rgbaToHex, srgbToLinearChannel } from '@/lib/color';
import {
  VECTOR_STROKE_DEFAULT_ALIGN,
  VECTOR_STROKE_DEFAULT_CAP,
  VECTOR_STROKE_DEFAULT_JOIN,
  VECTOR_STROKE_DEFAULT_MITER_LIMIT,
  type VectorContent,
  type VectorGradient,
  type VectorPath,
  type VectorShape,
  type VectorStroke,
} from '@/model/VectorContent';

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

/**
 * Axis-aligned bounds of a path's **flattened** geometry, or null when the path
 * has no points at all. Flattened rather than anchor-derived because a bezier
 * bulges past its anchors, and a gradient resolved against a box the shape
 * overflows would clip its own ramp.
 */
export function vectorPathBounds(path: VectorPath, maxError = DEFAULT_FLATTEN_MAX_ERROR): {
  x: number;
  y: number;
  w: number;
  h: number;
} | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const subpath of flattenVectorPath(path, maxError)) {
    for (const point of subpath.points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        continue;
      }

      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }

  return minX > maxX ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Total area enclosed by the path's **closed** subpaths, in source-space px²,
 * as the sum of each one's absolute shoelace area.
 *
 * Absolute per subpath, not signed across them: two separately wound closed
 * subpaths both paint under the nonzero rule, and a signed sum would cancel
 * them to zero and report "no interior" for a shape that plainly has one. The
 * overlap of a donut is double-counted in exchange, which this caller does not
 * care about — it asks whether an interior exists, not how big it is.
 */
export function pathEnclosedArea(path: VectorPath, maxError = DEFAULT_FLATTEN_MAX_ERROR): number {
  let total = 0;

  for (const subpath of flattenVectorPath(path, maxError)) {
    if (!subpath.closed || subpath.points.length < 3) {
      continue;
    }

    let twice = 0;

    for (let index = 0; index < subpath.points.length; index += 1) {
      const from = subpath.points[index];
      const to = subpath.points[(index + 1) % subpath.points.length];

      if (from && to) {
        twice += from.x * to.y - to.x * from.y;
      }
    }

    total += Math.abs(twice) / 2;
  }

  return Number.isFinite(total) ? total : 0;
}

/**
 * Below this many px² a path is treated as enclosing nothing. It is a floor on
 * *measured* area, not a shape-kind guess: a two-anchor closed segment and a
 * zero-height rect both score 0, a 1×1 rect scores 1.
 */
const MIN_ENCLOSED_AREA = 1e-6;

/**
 * Whether the path has an interior for an inside/outside stroke to be aligned
 * against. A line, an open pen path, and a collapsed closed subpath do not —
 * the double-width-and-mask construction would paint nothing (`inside`) or a
 * stroke of twice the requested weight (`outside`), so those fall back to a
 * centred stroke.
 */
export function pathEnclosesArea(path: VectorPath, maxError = DEFAULT_FLATTEN_MAX_ERROR): boolean {
  return pathEnclosedArea(path, maxError) > MIN_ENCLOSED_AREA;
}

/** One emitted ramp entry: `#rrggbb` plus its own 0..1 alpha. */
export interface VectorGradientRampStop {
  offset: number;
  color: string;
  alpha: number;
}

/**
 * Uniform samples emitted per gradient. Canvas still lerps in **sRGB** between
 * two adjacent emitted stops, so a residual survives: the chord error of
 * `linear_to_srgb` over one interval, plus the 8-bit quantization of the stops
 * themselves. Measured across `#000000 → #ffffff` — the worst case, because the
 * transfer curve is steepest next to black — the largest error anywhere on the
 * ramp is 4.8 of 255 at 64 samples (plainly visible banding), 1.7 at 128, and
 * 0.49 at 256. 256 is simply the first power of two that lands below a single
 * 8-bit level; `sampleVectorGradientRamp` is measured against exactly those
 * figures in its own suite, so this is a bound that was checked, not taste.
 */
export const VECTOR_GRADIENT_RAMP_SAMPLES = 256;

interface LinearStop {
  offset: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

/**
 * Resolve a gradient to a dense sRGB stop list whose colours were mixed in
 * **linear light**, which is this engine's working space (`colorProfile.ts`,
 * and `LayerStyleRenderer`'s gradient overlay already mixes there).
 *
 * The point is that canvas's own `CanvasGradient` interpolates in premultiplied
 * sRGB: handing it two stops gives the classic muddy midpoint. Handing it this
 * ramp does not. Alpha is *not* gamma-encoded, so it lerps directly.
 *
 * Outside the authored range — and across a hard stop, where two stops share an
 * offset — the nearest authored colour holds flat rather than extrapolating.
 */
export function sampleVectorGradientRamp(
  gradient: VectorGradient,
  samples: number = VECTOR_GRADIENT_RAMP_SAMPLES,
): VectorGradientRampStop[] {
  const count = Number.isFinite(samples) && samples >= 1 ? Math.floor(samples) : VECTOR_GRADIENT_RAMP_SAMPLES;
  const linear: LinearStop[] = gradient.stops.map((stop) => {
    const rgba = hexToRgba(stop.color);

    return {
      offset: stop.offset,
      r: srgbToLinearChannel(rgba.r),
      g: srgbToLinearChannel(rgba.g),
      b: srgbToLinearChannel(rgba.b),
      alpha: stop.alpha,
    };
  });

  if (linear.length === 0) {
    return [];
  }

  const ramp: VectorGradientRampStop[] = [];

  for (let index = 0; index <= count; index += 1) {
    const t = index / count;
    // Offsets are non-decreasing (the parser refuses anything else), so the
    // last stop at or before `t` is found by a forward scan that stops early.
    let lowIndex = 0;

    for (let scan = 1; scan < linear.length; scan += 1) {
      const candidate = linear[scan];

      if (!candidate || candidate.offset > t) {
        break;
      }

      lowIndex = scan;
    }

    const low = linear[lowIndex];

    if (!low) {
      continue;
    }

    const high = linear[lowIndex + 1] ?? low;
    const span = high.offset - low.offset;
    // A zero span is a hard stop or the tail of the ramp; a negative local `t`
    // is a sample before the first authored stop. Both hold the low colour.
    const local = span > 0 ? clamp01((t - low.offset) / span) : 0;
    const mix = (from: number, to: number) => from + (to - from) * local;

    ramp.push({
      offset: t,
      color: rgbaToHex({
        r: linearToSrgbChannel(mix(low.r, high.r)),
        g: linearToSrgbChannel(mix(low.g, high.g)),
        b: linearToSrgbChannel(mix(low.b, high.b)),
        a: 1,
      }),
      alpha: clamp01(mix(low.alpha, high.alpha)),
    });
  }

  return ramp;
}

function cssRgba(hex: string, alpha: number): string {
  const rgba = hexToRgba(hex);
  const byte = (value: number) => Math.round(clamp01(value) * 255);

  return 'rgba(' + byte(rgba.r) + ', ' + byte(rgba.g) + ', ' + byte(rgba.b) + ', ' + clamp01(alpha) + ')';
}

/**
 * Build the canvas paint for a gradient fill, resolved against the shape's
 * flattened bounding box, or null when the box is too degenerate for the
 * gradient to have an axis at all — in which case the caller paints the fill's
 * declared solid `color`, which is exactly what that field is for.
 */
function gradientPaint(
  ctx: CanvasRenderingContext2D,
  gradient: VectorGradient,
  path: VectorPath,
): CanvasGradient | null {
  const bounds = vectorPathBounds(path);

  if (!bounds) {
    return null;
  }

  const centerX = bounds.x + bounds.w / 2;
  const centerY = bounds.y + bounds.h / 2;
  let paint: CanvasGradient;

  if (gradient.kind === 'linear') {
    const radians = (gradient.angleDeg * Math.PI) / 180;
    const dx = Math.cos(radians);
    const dy = Math.sin(radians);
    // The box's own extent along the gradient direction, so offsets 0 and 1
    // land on its extreme corners at every angle instead of only at 0 and 90.
    const extent = Math.abs(bounds.w * dx) + Math.abs(bounds.h * dy);

    if (!(extent > 0)) {
      return null;
    }

    paint = ctx.createLinearGradient(
      centerX - (dx * extent) / 2,
      centerY - (dy * extent) / 2,
      centerX + (dx * extent) / 2,
      centerY + (dy * extent) / 2,
    );
  } else {
    const radius = (gradient.radiusScale * Math.max(bounds.w, bounds.h)) / 2;

    if (!(radius > 0)) {
      return null;
    }

    paint = ctx.createRadialGradient(
      bounds.x + gradient.centerX * bounds.w,
      bounds.y + gradient.centerY * bounds.h,
      0,
      bounds.x + gradient.centerX * bounds.w,
      bounds.y + gradient.centerY * bounds.h,
      radius,
    );
  }

  for (const stop of sampleVectorGradientRamp(gradient)) {
    paint.addColorStop(stop.offset, cssRgba(stop.color, stop.alpha));
  }

  return paint;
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

/**
 * Push the stroke's paint and its cap/join/miter/dash state onto a context.
 * Dash is set on **every** call, cleared when absent, so a dashed shape cannot
 * leak its pattern into the next shape painted on the same canvas.
 */
function applyStrokeState(ctx: CanvasRenderingContext2D, stroke: VectorStroke): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineCap = stroke.cap ?? VECTOR_STROKE_DEFAULT_CAP;
  ctx.lineJoin = stroke.join ?? VECTOR_STROKE_DEFAULT_JOIN;
  ctx.miterLimit = stroke.miterLimit ?? VECTOR_STROKE_DEFAULT_MITER_LIMIT;
  ctx.setLineDash(stroke.dash ? [...stroke.dash.pattern] : []);
  ctx.lineDashOffset = stroke.dash ? stroke.dash.offset : 0;
}

function createRenderCanvas(width: number, height: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  return canvas.getContext('2d') ? canvas : null;
}

/**
 * Paint an inside- or outside-aligned stroke.
 *
 * An inside-aligned stroke of width *w* is, by definition, the points within
 * *w* of the boundary that lie **inside** the shape — which is exactly
 * `centre-stroke(2w) ∩ interior`, so clipping to the path and stroking at
 * double width is exact, not an approximation.
 *
 * `outside` is the complement, `centre-stroke(2w) − interior`. Canvas clipping
 * only ever intersects, and the nonzero complement is not expressible as one
 * even-odd clip (a donut's complement is not `rect XOR path`), so the
 * double-width stroke goes to a scratch canvas and the interior is punched out
 * with `destination-out`. That is exact for any subpath arrangement. It is
 * masking within one layer's own rasterization, inside the same canvas2d
 * escape hatch this module already is — no layer compositing leaves WebGL2.
 *
 * **The one honest caveat**, since it is a real difference from offsetting the
 * path: the mask edge here coincides *exactly* with one edge of the stroke — the
 * outer edge for `inside`, the inner edge for `outside` — because both are the
 * path itself. Canvas antialiases the clip and the `destination-out` fill as
 * well as the stroke, so along that one edge the partial pixels carry the
 * product of two antialiased coverages instead of one, and read slightly
 * lighter than a true offset outline would. Fully covered and fully uncovered
 * pixels are unaffected, so the stroke's position and weight are exact; only
 * the softness of that single edge is not. Offsetting the path properly needs
 * curve offsetting with cusp and self-intersection handling — the same
 * machinery boolean path ops need, which this lane did not ship.
 */
function paintAlignedStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  path: Path2D,
  align: 'inside' | 'outside',
  width: number,
  height: number,
): boolean {
  if (align === 'inside') {
    ctx.save();
    ctx.clip(path, 'nonzero');
    ctx.globalAlpha = clamp01(stroke.alpha);
    applyStrokeState(ctx, stroke);
    ctx.lineWidth = stroke.width * 2;
    ctx.stroke(path);
    ctx.restore();

    return true;
  }

  const scratch = createRenderCanvas(width, height);
  const scratchCtx = scratch?.getContext('2d') ?? null;

  // No scratch buffer means no way to build the complement. Reporting that
  // upward gives the caller a centred stroke — visibly the wrong alignment, but
  // the right weight in the right place — rather than a silently missing one.
  if (!scratch || !scratchCtx) {
    return false;
  }

  // Full alpha in the scratch buffer so `destination-out` removes the interior
  // cleanly; the stroke's own alpha is applied once, on the way back in.
  applyStrokeState(scratchCtx, stroke);
  scratchCtx.lineWidth = stroke.width * 2;
  scratchCtx.stroke(path);
  scratchCtx.globalCompositeOperation = 'destination-out';
  scratchCtx.fill(path, 'nonzero');
  scratchCtx.globalCompositeOperation = 'source-over';

  ctx.globalAlpha = clamp01(stroke.alpha);
  ctx.drawImage(scratch, 0, 0);

  return true;
}

function paintShape(ctx: CanvasRenderingContext2D, shape: VectorShape, width: number, height: number): void {
  const path = shapeToPath2D(shape.path);

  if (shape.fill.enabled && shape.fill.alpha > 0) {
    ctx.globalAlpha = clamp01(shape.fill.alpha);
    // The declared solid is the fallback, never a silent preference: it paints
    // only when no gradient was authored or the box has no axis to run along.
    ctx.fillStyle = (shape.fill.gradient ? gradientPaint(ctx, shape.fill.gradient, shape.path) : null) ?? shape.fill.color;
    ctx.fill(path, 'nonzero');
  }

  if (!shape.stroke.enabled || shape.stroke.alpha <= 0 || shape.stroke.width <= 0) {
    return;
  }

  const align = shape.stroke.align ?? VECTOR_STROKE_DEFAULT_ALIGN;

  // Alignment needs an interior to be aligned against, so the renderer measures
  // for one rather than guessing from the shape kind. A path that encloses no
  // area strokes centred, which is the only weight that stays correct.
  if (align !== 'center' && pathEnclosesArea(shape.path) && paintAlignedStroke(ctx, shape.stroke, path, align, width, height)) {
    return;
  }

  ctx.globalAlpha = clamp01(shape.stroke.alpha);
  applyStrokeState(ctx, shape.stroke);
  ctx.lineWidth = shape.stroke.width;
  ctx.stroke(path);
}

/**
 * Render a vector layer's content to straight-alpha sRGB RGBA pixels
 * (source-sized), via an offscreen canvas2d `Path2D` — the same rasterization-only
 * escape hatch `renderTextToPixels` uses. The result is uploaded to the layer
 * texture; the WebGL2 compositor is untouched, and canvas2d never composites.
 *
 * Shapes paint in array order. Fill uses the nonzero winding rule and may carry
 * a gradient mixed in linear light; stroke honours its own alignment, caps,
 * joins, miter limit, and dash pattern, defaulting to the centred round-capped
 * round-joined solid this module has always drawn.
 */
export function renderVectorToPixels(content: VectorContent, width: number, height: number): Uint8ClampedArray {
  const canvasWidth = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
  const canvasHeight = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));

  // Node-side unit tests exercise the model/flattening halves without a DOM;
  // a browser always has both a document and a 2d context.
  if (typeof document === 'undefined') {
    return new Uint8ClampedArray(canvasWidth * canvasHeight * 4);
  }

  const canvas = createRenderCanvas(canvasWidth, canvasHeight);
  const ctx = canvas?.getContext('2d') ?? null;

  if (!canvas || !ctx) {
    return new Uint8ClampedArray(canvasWidth * canvasHeight * 4);
  }

  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.lineJoin = VECTOR_STROKE_DEFAULT_JOIN;
  ctx.lineCap = VECTOR_STROKE_DEFAULT_CAP;

  for (const shape of content.shapes) {
    paintShape(ctx, shape, canvasWidth, canvasHeight);
  }

  ctx.globalAlpha = 1;
  const data = ctx.getImageData(0, 0, canvasWidth, canvasHeight).data;

  return new Uint8ClampedArray(data.buffer.slice(0));
}
