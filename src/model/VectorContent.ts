/**
 * Live vector geometry carried alongside a raster layer's pixels, mirroring
 * `TextContent`: the layer stays a `type: 'raster'` layer (the `LayerType`
 * union is unchanged and the compositor never learns about vectors), and the
 * sidecar is CPU-rasterized to the layer texture on every committed edit.
 *
 * All coordinates are **layer-local source-space pixels** — the same space
 * `TextContent.x/y` uses — so the layer transform, including ADR 0012's
 * perspective quad, applies to vector layers untouched.
 */

/** A single path anchor. An absent (or null) handle means a corner point on that side. */
export interface VectorAnchor {
  x: number;
  y: number;
  /** Incoming bezier control point (governs the segment that ends at this anchor). */
  hIn?: { x: number; y: number } | null;
  /** Outgoing bezier control point (governs the segment that starts at this anchor). */
  hOut?: { x: number; y: number } | null;
}

export interface VectorSubpath {
  closed: boolean;
  anchors: VectorAnchor[];
}

export interface VectorPath {
  subpaths: VectorSubpath[];
}

export interface VectorFill {
  /** `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
  enabled: boolean;
}

export interface VectorStroke {
  /** `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
  /** Center-aligned stroke width in source-space px; `>= 0`. */
  width: number;
  enabled: boolean;
}

export interface VectorShape {
  id: string;
  path: VectorPath;
  fill: VectorFill;
  stroke: VectorStroke;
}

/** Shapes paint in array order: index 0 is drawn first, so later entries sit on top. */
export interface VectorContent {
  shapes: VectorShape[];
}

export type VectorShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon';

/** Bezier circle constant: the handle length, as a fraction of the radius, of a quarter arc. */
export const VECTOR_ELLIPSE_KAPPA = 0.5522847498307936;

export const VECTOR_POLYGON_MIN_SIDES = 3;
export const VECTOR_POLYGON_MAX_SIDES = 12;
export const VECTOR_POLYGON_DEFAULT_SIDES = 5;

/** Fresh default fill (accent blue, opaque, on). */
export function createVectorFill(overrides: Partial<VectorFill> = {}): VectorFill {
  return { color: '#3b82f6', alpha: 1, enabled: true, ...overrides };
}

/** Fresh default stroke (light chrome, 2 px, off — fill-only is the common shape default). */
export function createVectorStroke(overrides: Partial<VectorStroke> = {}): VectorStroke {
  return { color: '#ececf0', alpha: 1, width: 2, enabled: false, ...overrides };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * `#rgb`/`#rrggbb` (with or without the leading `#`, any case) normalized to
 * lowercase `#rrggbb`. Anything else is rejected rather than repaired — a
 * malformed color would otherwise silently become black on the canvas.
 */
function normalizedHexColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const raw = value.trim().replace(/^#/, '');

  if (/^[\da-f]{3}$/i.test(raw)) {
    return '#' + raw.split('').map((digit) => digit + digit).join('').toLowerCase();
  }

  return /^[\da-f]{6}$/i.test(raw) ? '#' + raw.toLowerCase() : null;
}

function cloneHandle(handle: { x: number; y: number } | null | undefined): { x: number; y: number } | undefined {
  return handle ? { x: handle.x, y: handle.y } : undefined;
}

function cloneAnchor(anchor: VectorAnchor): VectorAnchor {
  const hIn = cloneHandle(anchor.hIn);
  const hOut = cloneHandle(anchor.hOut);

  return {
    x: anchor.x,
    y: anchor.y,
    ...(hIn ? { hIn } : {}),
    ...(hOut ? { hOut } : {}),
  };
}

/**
 * Deep copy. Null handles collapse to absent so a clone and a validated parse
 * of the same content are structurally identical (both mean "corner point").
 */
export function cloneVectorContent(content: VectorContent): VectorContent {
  return {
    shapes: content.shapes.map((shape) => ({
      id: shape.id,
      path: {
        subpaths: shape.path.subpaths.map((subpath) => ({
          closed: subpath.closed,
          anchors: subpath.anchors.map(cloneAnchor),
        })),
      },
      fill: { ...shape.fill },
      stroke: { ...shape.stroke },
    })),
  };
}

function parseHandle(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value)) {
    return null;
  }

  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);

  return x === null || y === null ? null : { x, y };
}

function parseAnchor(value: unknown): VectorAnchor | null {
  if (!isRecord(value)) {
    return null;
  }

  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);

  if (x === null || y === null) {
    return null;
  }

  const anchor: VectorAnchor = { x, y };

  if (value.hIn !== undefined && value.hIn !== null) {
    const hIn = parseHandle(value.hIn);

    if (!hIn) {
      return null;
    }

    anchor.hIn = hIn;
  }

  if (value.hOut !== undefined && value.hOut !== null) {
    const hOut = parseHandle(value.hOut);

    if (!hOut) {
      return null;
    }

    anchor.hOut = hOut;
  }

  return anchor;
}

function parseSubpath(value: unknown): VectorSubpath | null {
  if (!isRecord(value) || typeof value.closed !== 'boolean' || !Array.isArray(value.anchors)) {
    return null;
  }

  const anchors: VectorAnchor[] = [];

  for (const entry of value.anchors) {
    const anchor = parseAnchor(entry);

    if (!anchor) {
      return null;
    }

    anchors.push(anchor);
  }

  return { closed: value.closed, anchors };
}

function parsePath(value: unknown): VectorPath | null {
  if (!isRecord(value) || !Array.isArray(value.subpaths)) {
    return null;
  }

  const subpaths: VectorSubpath[] = [];

  for (const entry of value.subpaths) {
    const subpath = parseSubpath(entry);

    if (!subpath) {
      return null;
    }

    subpaths.push(subpath);
  }

  return { subpaths };
}

function parseFill(value: unknown): VectorFill | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    return null;
  }

  const color = normalizedHexColor(value.color);
  const alpha = finiteNumber(value.alpha);

  return color === null || alpha === null ? null : { color, alpha: clamp01(alpha), enabled: value.enabled };
}

function parseStroke(value: unknown): VectorStroke | null {
  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    return null;
  }

  const color = normalizedHexColor(value.color);
  const alpha = finiteNumber(value.alpha);
  const width = finiteNumber(value.width);

  return color === null || alpha === null || width === null
    ? null
    : { color, alpha: clamp01(alpha), width: Math.max(0, width), enabled: value.enabled };
}

function parseShape(value: unknown): VectorShape | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.trim().length === 0) {
    return null;
  }

  const path = parsePath(value.path);
  const fill = parseFill(value.fill);
  const stroke = parseStroke(value.stroke);

  return path && fill && stroke ? { id: value.id, path, fill, stroke } : null;
}

/**
 * Strict structural validation for untrusted vector content — persisted
 * manifests, automation payloads, and anything crossing the store boundary.
 *
 * Returns a fresh, normalized `VectorContent`, or `null` when *any* part is
 * malformed: no field is repaired or defaulted, because a half-understood path
 * would rasterize to something the author never drew. `null` is the
 * parse-with-default signal (`validateVectorContent(x) ?? undefined` drops the
 * sidecar), matching the additive-quad precedent of "dropped, never repaired".
 *
 * Normalization that *is* applied: hex colors are canonicalized to lowercase
 * `#rrggbb`, alpha clamps to 0..1, stroke width clamps to `>= 0`, and null
 * handles collapse to absent. Non-finite numbers (NaN/Infinity) are rejected,
 * never clamped. Empty `shapes`/`subpaths`/`anchors` arrays are legal: an empty
 * document is a real editing state, it simply rasterizes to nothing.
 */
export function validateVectorContent(value: unknown): VectorContent | null {
  if (!isRecord(value) || !Array.isArray(value.shapes)) {
    return null;
  }

  const shapes: VectorShape[] = [];

  for (const entry of value.shapes) {
    const shape = parseShape(entry);

    if (!shape) {
      return null;
    }

    shapes.push(shape);
  }

  return { shapes };
}

function normalizedRect(rect: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } | null {
  const x = finiteNumber(rect.x);
  const y = finiteNumber(rect.y);
  const w = finiteNumber(rect.w);
  const h = finiteNumber(rect.h);

  if (x === null || y === null || w === null || h === null) {
    return null;
  }

  return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) };
}

function polygonSides(sides: number | undefined): number {
  const value = finiteNumber(sides);

  if (value === null) {
    return VECTOR_POLYGON_DEFAULT_SIDES;
  }

  return Math.min(VECTOR_POLYGON_MAX_SIDES, Math.max(VECTOR_POLYGON_MIN_SIDES, Math.round(value)));
}

function cornerSubpath(points: ReadonlyArray<{ x: number; y: number }>, closed: boolean): VectorPath {
  return { subpaths: [{ closed, anchors: points.map((point) => ({ x: point.x, y: point.y })) }] };
}

function ellipsePath(rect: { x: number; y: number; w: number; h: number }): VectorPath {
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const kx = rx * VECTOR_ELLIPSE_KAPPA;
  const ky = ry * VECTOR_ELLIPSE_KAPPA;

  // Four cubic quarter-arcs, clockwise in screen space (y down) from the right
  // quadrant point. Each anchor's handles are tangent to the ellipse, so the
  // maximum radial error of the approximation is ~0.0273 % of the radius.
  return {
    subpaths: [{
      closed: true,
      anchors: [
        { x: cx + rx, y: cy, hIn: { x: cx + rx, y: cy - ky }, hOut: { x: cx + rx, y: cy + ky } },
        { x: cx, y: cy + ry, hIn: { x: cx + kx, y: cy + ry }, hOut: { x: cx - kx, y: cy + ry } },
        { x: cx - rx, y: cy, hIn: { x: cx - rx, y: cy + ky }, hOut: { x: cx - rx, y: cy - ky } },
        { x: cx, y: cy - ry, hIn: { x: cx - kx, y: cy - ry }, hOut: { x: cx + kx, y: cy - ry } },
      ],
    }],
  };
}

function polygonPath(rect: { x: number; y: number; w: number; h: number }, sides: number): VectorPath {
  const rx = rect.w / 2;
  const ry = rect.h / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const points: Array<{ x: number; y: number }> = [];

  // Vertex 0 sits at the top (-90°); the rest walk clockwise around the
  // ellipse inscribed in the rect, so a non-square rect yields a stretched
  // polygon rather than a circle clipped to the rect.
  for (let index = 0; index < sides; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / sides;
    points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
  }

  return cornerSubpath(points, true);
}

/**
 * Build the path for a drag-created shape.
 *
 * `rect` is a drag rect in layer-local source-space px; negative width/height
 * are normalized (a drag up-left produces the same shape as a drag down-right)
 * for every kind **except** `line`, whose direction is the whole point: a line
 * is the open 2-anchor subpath `(x, y) → (x + w, y + h)`.
 *
 * `sides` applies to `polygon` only and is rounded and clamped to 3..12.
 * A non-finite rect yields an empty path rather than NaN geometry.
 */
export function shapePathFromRect(
  kind: VectorShapeKind,
  rect: { x: number; y: number; w: number; h: number },
  sides?: number,
): VectorPath {
  if (kind === 'line') {
    const x = finiteNumber(rect.x);
    const y = finiteNumber(rect.y);
    const w = finiteNumber(rect.w);
    const h = finiteNumber(rect.h);

    return x === null || y === null || w === null || h === null
      ? { subpaths: [] }
      : cornerSubpath([{ x, y }, { x: x + w, y: y + h }], false);
  }

  const normalized = normalizedRect(rect);

  if (!normalized) {
    return { subpaths: [] };
  }

  if (kind === 'ellipse') {
    return ellipsePath(normalized);
  }

  if (kind === 'polygon') {
    return polygonPath(normalized, polygonSides(sides));
  }

  return cornerSubpath([
    { x: normalized.x, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y + normalized.h },
    { x: normalized.x, y: normalized.y + normalized.h },
  ], true);
}
