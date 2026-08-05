import type { Point } from './types';

/**
 * Vector sidecar content for a raster-family layer (the `TextContent` pattern:
 * a live-editable description that is CPU-rasterized into the layer texture on
 * every edit, so the compositor never learns about vectors).
 *
 * All coordinates are **layer-local source pixels**, exactly like `TextContent.x/y`,
 * so the layer transform — including Lane D's perspective quad — applies untouched.
 *
 * Bezier handles (`hIn`/`hOut`) are **absolute layer-local control points**, not
 * deltas from the anchor: that is the form `CanvasRenderingContext2D.bezierCurveTo`
 * and the canvas overlay both consume, so no conversion sits between the model and
 * either renderer. An absent/null handle means "corner point on this side".
 */
export interface VectorAnchor {
  x: number;
  y: number;
  hIn?: Point | null;
  hOut?: Point | null;
}

export interface VectorSubpath {
  closed: boolean;
  anchors: VectorAnchor[];
}

export interface VectorPath {
  subpaths: VectorSubpath[];
}

export interface VectorFill {
  /** Normalized `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
  enabled: boolean;
}

export interface VectorStroke {
  /** Normalized `#rrggbb`. */
  color: string;
  /** 0..1. */
  alpha: number;
  /** Layer-local pixels, >= 0. */
  width: number;
  enabled: boolean;
}

export interface VectorShape {
  id: string;
  path: VectorPath;
  fill: VectorFill;
  stroke: VectorStroke;
}

export interface VectorContent {
  shapes: VectorShape[];
}

/** Primitive shapes the Shape tool can drop from a single drag rectangle. */
export type VectorShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon';

export interface VectorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const VECTOR_SHAPE_KINDS: readonly VectorShapeKind[] = ['rect', 'ellipse', 'line', 'polygon'];
export const MIN_VECTOR_POLYGON_SIDES = 3;
export const MAX_VECTOR_POLYGON_SIDES = 12;
export const DEFAULT_VECTOR_FILL: VectorFill = { color: '#ffffff', alpha: 1, enabled: true };
export const DEFAULT_VECTOR_STROKE: VectorStroke = { color: '#000000', alpha: 1, width: 0, enabled: false };

/** Circle-to-bezier control-point ratio (4/3 · tan(π/8)). */
const KAPPA = 0.5522847498307936;
const LONG_HEX = /^#[0-9a-f]{6}$/;
const SHORT_HEX = /^#[0-9a-f]{3}$/;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function normalizeVectorColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }

  const trimmed = value.trim().toLowerCase();

  if (LONG_HEX.test(trimmed)) {
    return trimmed;
  }

  if (SHORT_HEX.test(trimmed)) {
    return '#' + trimmed.slice(1).split('').map((digit) => digit + digit).join('');
  }

  return fallback;
}

export function isVectorShapeKind(value: unknown): value is VectorShapeKind {
  return typeof value === 'string' && (VECTOR_SHAPE_KINDS as readonly string[]).includes(value);
}

export function clampVectorPolygonSides(value: unknown): number {
  const sides = Math.round(finite(value, MIN_VECTOR_POLYGON_SIDES));
  return Math.min(MAX_VECTOR_POLYGON_SIDES, Math.max(MIN_VECTOR_POLYGON_SIDES, sides));
}

function clonePoint(point: Point | null | undefined): Point | null {
  return point ? { x: point.x, y: point.y } : null;
}

function cloneAnchor(anchor: VectorAnchor): VectorAnchor {
  const hIn = clonePoint(anchor.hIn);
  const hOut = clonePoint(anchor.hOut);

  return {
    x: anchor.x,
    y: anchor.y,
    ...(hIn ? { hIn } : {}),
    ...(hOut ? { hOut } : {}),
  };
}

export function cloneVectorPath(path: VectorPath): VectorPath {
  return {
    subpaths: path.subpaths.map((subpath) => ({
      closed: subpath.closed,
      anchors: subpath.anchors.map(cloneAnchor),
    })),
  };
}

export function cloneVectorContent(content: VectorContent): VectorContent {
  return {
    shapes: content.shapes.map((shape) => ({
      id: shape.id,
      path: cloneVectorPath(shape.path),
      fill: { ...shape.fill },
      stroke: { ...shape.stroke },
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePoint(value: unknown): Point | null {
  if (!isRecord(value)) {
    return null;
  }

  const x = value.x;
  const y = value.y;

  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
    return null;
  }

  return { x, y };
}

function parseAnchor(value: unknown): VectorAnchor | null {
  const point = parsePoint(value);

  if (!point || !isRecord(value)) {
    return null;
  }

  const hIn = parsePoint(value.hIn);
  const hOut = parsePoint(value.hOut);

  return {
    x: point.x,
    y: point.y,
    ...(hIn ? { hIn } : {}),
    ...(hOut ? { hOut } : {}),
  };
}

function parseSubpath(value: unknown): VectorSubpath | null {
  if (!isRecord(value) || !Array.isArray(value.anchors)) {
    return null;
  }

  const anchors: VectorAnchor[] = [];

  for (const entry of value.anchors) {
    const anchor = parseAnchor(entry);

    if (anchor) {
      anchors.push(anchor);
    }
  }

  if (anchors.length === 0) {
    return null;
  }

  return { closed: value.closed === true, anchors };
}

export function parseVectorPath(value: unknown): VectorPath | null {
  if (!isRecord(value) || !Array.isArray(value.subpaths)) {
    return null;
  }

  const subpaths: VectorSubpath[] = [];

  for (const entry of value.subpaths) {
    const subpath = parseSubpath(entry);

    if (subpath) {
      subpaths.push(subpath);
    }
  }

  return subpaths.length > 0 ? { subpaths } : null;
}

function parseFill(value: unknown): VectorFill {
  if (!isRecord(value)) {
    return { ...DEFAULT_VECTOR_FILL };
  }

  return {
    color: normalizeVectorColor(value.color, DEFAULT_VECTOR_FILL.color),
    alpha: clamp01(finite(value.alpha, DEFAULT_VECTOR_FILL.alpha)),
    enabled: value.enabled !== false,
  };
}

function parseStroke(value: unknown): VectorStroke {
  if (!isRecord(value)) {
    return { ...DEFAULT_VECTOR_STROKE };
  }

  return {
    color: normalizeVectorColor(value.color, DEFAULT_VECTOR_STROKE.color),
    alpha: clamp01(finite(value.alpha, DEFAULT_VECTOR_STROKE.alpha)),
    width: Math.max(0, finite(value.width, DEFAULT_VECTOR_STROKE.width)),
    enabled: value.enabled === true,
  };
}

/**
 * Parse-with-defaults for hand-authored / interchange payloads. Returns `null`
 * when nothing usable is present so callers can treat the layer as plain raster.
 */
export function validateVectorContent(value: unknown): VectorContent | null {
  if (!isRecord(value) || !Array.isArray(value.shapes)) {
    return null;
  }

  const shapes: VectorShape[] = [];

  for (const entry of value.shapes) {
    if (!isRecord(entry)) {
      continue;
    }

    const path = parseVectorPath(entry.path);

    if (!path) {
      continue;
    }

    shapes.push({
      id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : 'shape-' + shapes.length.toString(),
      path,
      fill: parseFill(entry.fill),
      stroke: parseStroke(entry.stroke),
    });
  }

  return shapes.length > 0 ? { shapes } : null;
}

function normalizedRect(rect: VectorRect): VectorRect {
  const x = finite(rect.x, 0);
  const y = finite(rect.y, 0);
  const w = finite(rect.w, 0);
  const h = finite(rect.h, 0);

  return {
    x: w < 0 ? x + w : x,
    y: h < 0 ? y + h : y,
    w: Math.abs(w),
    h: Math.abs(h),
  };
}

function corner(x: number, y: number): VectorAnchor {
  return { x, y };
}

/** The primitive geometry the Shape tool produces from one drag rectangle. */
export function shapePathFromRect(kind: VectorShapeKind, rect: VectorRect, sides?: number): VectorPath {
  const { x, y, w, h } = normalizedRect(rect);

  if (kind === 'line') {
    return {
      subpaths: [{
        closed: false,
        anchors: [corner(x, y), corner(x + w, y + h)],
      }],
    };
  }

  if (kind === 'ellipse') {
    const rx = w / 2;
    const ry = h / 2;
    const cx = x + rx;
    const cy = y + ry;
    const ox = rx * KAPPA;
    const oy = ry * KAPPA;

    return {
      subpaths: [{
        closed: true,
        anchors: [
          { x: cx, y: cy - ry, hIn: { x: cx - ox, y: cy - ry }, hOut: { x: cx + ox, y: cy - ry } },
          { x: cx + rx, y: cy, hIn: { x: cx + rx, y: cy - oy }, hOut: { x: cx + rx, y: cy + oy } },
          { x: cx, y: cy + ry, hIn: { x: cx + ox, y: cy + ry }, hOut: { x: cx - ox, y: cy + ry } },
          { x: cx - rx, y: cy, hIn: { x: cx - rx, y: cy + oy }, hOut: { x: cx - rx, y: cy - oy } },
        ],
      }],
    };
  }

  if (kind === 'polygon') {
    const count = clampVectorPolygonSides(sides);
    const rx = w / 2;
    const ry = h / 2;
    const cx = x + rx;
    const cy = y + ry;
    const anchors: VectorAnchor[] = [];

    for (let index = 0; index < count; index += 1) {
      // Start at 12 o'clock so a triangle points up, like every other editor.
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      anchors.push(corner(cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)));
    }

    return { subpaths: [{ closed: true, anchors }] };
  }

  return {
    subpaths: [{
      closed: true,
      anchors: [corner(x, y), corner(x + w, y), corner(x + w, y + h), corner(x, y + h)],
    }],
  };
}

/** True when every shape carries a single open subpath — the "drawn with the Pen tool" shape. */
export function isVectorPathContent(content: VectorContent): boolean {
  return content.shapes.every((shape) => shape.path.subpaths.every((subpath) => !subpath.closed));
}

export function countVectorAnchors(content: VectorContent): number {
  return content.shapes.reduce(
    (total, shape) => total + shape.path.subpaths.reduce((sum, subpath) => sum + subpath.anchors.length, 0),
    0,
  );
}
