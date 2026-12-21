import type { MaskProperties } from './maskProperties';
import type { Layer, LayerQuad } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

import {
  homographyFromRect,
  invertHomography,
  isRenderableQuad,
  type Homography,
  type QuadCorners,
} from '@/lib/homography';

/**
 * Model-side rules for the optional layer quad (`docs/adr/0012-layer-quad-transform.md`).
 *
 * Two invariants live here and nowhere else:
 *  - a quad exists only on raster-family layers, because groups and adjustment
 *    layers are drawn with `layerIsDocument = true` and ignore their transform
 *    fields entirely;
 *  - a degenerate quad is *dropped*, never repaired — a malformed persisted value
 *    must fall back to the layer's retained offset/size/rotation, never render NaN.
 */

/** The geometry a quad needs to resolve: its source rect plus the corners. */
export interface QuadGeometry {
  size: Size;
  quad?: LayerQuad | null;
}

interface ResolvedQuadTransform {
  forward: Homography;
  inverse: Homography;
  width: number;
  height: number;
}

const transformCache = new WeakMap<LayerQuad, ResolvedQuadTransform>();

/** Copies four corners into a fresh tuple; the one place the tuple cast lives. */
function corners4(source: readonly Point[], map: (corner: Point) => Point): LayerQuad['corners'] {
  return [map(source[0] as Point), map(source[1] as Point), map(source[2] as Point), map(source[3] as Point)];
}

function samePoint(corner: Point): Point {
  return { x: corner.x, y: corner.y };
}

/** Quads are a raster-family transform; group/adjustment layers never carry one. */
export function layerTypeSupportsQuad(type: Layer['type']): boolean {
  return type === 'raster';
}

/** The quad's corners when it is present and actually renderable, else null. */
export function quadCorners(geometry: QuadGeometry | null | undefined): QuadCorners | null {
  const corners = geometry?.quad?.corners;
  return corners && isRenderableQuad(corners) ? corners : null;
}

/**
 * Forward (layer display px → document px) and inverse transforms for a quad
 * layer, or null when the layer has no usable quad. Memoized on the quad object
 * so per-draw and per-hit-test callers do not re-solve the same 4-point system.
 */
export function quadTransform(geometry: QuadGeometry | null | undefined): ResolvedQuadTransform | null {
  const quad = geometry?.quad;
  const corners = quadCorners(geometry);

  if (!quad || !corners) {
    return null;
  }

  const width = geometry?.size.w ?? 0;
  const height = geometry?.size.h ?? 0;
  const cached = transformCache.get(quad);

  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }

  const forward = homographyFromRect(width, height, corners);
  const inverse = forward ? invertHomography(forward) : null;

  if (!forward || !inverse) {
    return null;
  }

  const resolved: ResolvedQuadTransform = { forward, inverse, width, height };
  transformCache.set(quad, resolved);

  return resolved;
}

/**
 * Validates an untrusted quad (persisted archive, hand-authored document) against
 * the layer it claims to belong to. Returns undefined — meaning "no quad" — for
 * anything unusable, so the layer renders by its retained affine transform.
 */
export function normalizeLayerQuad(value: unknown, layerType: Layer['type'], size: Size): LayerQuad | undefined {
  if (value === null || value === undefined || !layerTypeSupportsQuad(layerType)) {
    return undefined;
  }

  const corners = (value as { corners?: unknown }).corners;

  if (!isRenderableQuad(corners)) {
    return undefined;
  }

  const candidate: LayerQuad = { corners: corners4(corners, samePoint) };

  // A quad the solver cannot invert is as unusable as a malformed one.
  return quadTransform({ size, quad: candidate }) ? candidate : undefined;
}

/**
 * Drops quads a layer must not carry — unsupported layer type, or corners the
 * solver cannot use. This only ever *removes*; a valid quad keeps its object
 * identity, and so does the whole array when nothing needed dropping.
 */
export function normalizeLayerQuads(layers: Layer[]): Layer[] {
  let changed = false;
  const next = layers.map((layer) => {
    if (layer.quad === undefined) {
      return layer;
    }

    if (layer.quad !== null && layerTypeSupportsQuad(layer.type) && quadTransform(layer) !== null) {
      return layer;
    }

    changed = true;
    const { quad: _dropped, ...rest } = layer;

    return rest as Layer;
  });

  return changed ? next : layers;
}

/** Builds a quad object from four corners, or null when they are not renderable. */
export function layerQuadFromCorners(corners: readonly Point[]): LayerQuad | null {
  return isRenderableQuad(corners) ? { corners: corners4(corners, samePoint) } : null;
}

/** Translates every corner by the same delta; translation commutes with the warp. */
export function translateLayerQuad(quad: LayerQuad, dx: number, dy: number): LayerQuad {
  return { corners: corners4(quad.corners, (corner) => ({ x: corner.x + dx, y: corner.y + dy })) };
}

/**
 * Moves a layer to a new offset, carrying any quad along by the same delta.
 *
 * Move, nudge, align, center, anchor and the agent's set-position carry the
 * quad by the offset delta. Size and rotation do not affect that translation:
 * quad resizing and Fit/Fill use the explicit geometry helpers below.
 */
export function layerMovedToOffset<T extends { offset: Point; quad?: LayerQuad; hasMask?: boolean; maskLinked?: boolean; maskProperties?: MaskProperties }>(layer: T, offset: Point): T {
  const dx = offset.x - layer.offset.x;
  const dy = offset.y - layer.offset.y;
  const prior = layer.maskProperties?.offset ?? { x: 0, y: 0 };
  const moved = { ...layer, offset, ...(layer.hasMask && layer.maskLinked === false ? {
    maskProperties: { ...layer.maskProperties, offset: { x: prior.x - dx, y: prior.y - dy } },
  } : {}) };

  return layer.quad
    ? { ...moved, quad: translateLayerQuad(layer.quad, dx, dy) }
    : moved;
}

/** True when a layer without a quad is drawn rotated, so its visible box differs from its offset and size. */
function turnedWithoutQuad(layer: QuadGeometry & { rotation?: number }): boolean {
  return !quadTransform(layer) && Number.isFinite(layer.rotation) && Math.abs(layer.rotation ?? 0) > 1e-12;
}

/** The position fields anchor a quad or a rotated layer by its visible left and top edges. */
export function layerTransformPosition(layer: QuadGeometry & { offset: Point; rotation?: number }): Point {
  if (turnedWithoutQuad(layer)) {
    // Inline rotated-box math: layerTransform imports this module, so it cannot be imported here.
    const rotation = layer.rotation ?? 0;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    return {
      x: layer.offset.x + (layer.size.w - (cos * layer.size.w + sin * layer.size.h)) / 2,
      y: layer.offset.y + (layer.size.h - (sin * layer.size.w + cos * layer.size.h)) / 2,
    };
  }
  const corners = quadTransform(layer) ? layer.quad?.corners : undefined;
  if (!corners) return layer.offset;
  return {
    x: Math.min(...corners.map((point) => point.x)),
    y: Math.min(...corners.map((point) => point.y)),
  };
}

/** The width and height of the box `layerTransformPosition` anchors: what a quad or a rotated layer covers on screen. */
export function layerVisibleBoxSize(layer: QuadGeometry & { rotation?: number }): Size {
  if (turnedWithoutQuad(layer)) {
    const rotation = layer.rotation ?? 0;
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    return { w: cos * layer.size.w + sin * layer.size.h, h: sin * layer.size.w + cos * layer.size.h };
  }
  const corners = quadTransform(layer) ? layer.quad?.corners : undefined;
  if (!corners) return layer.size;
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function layerMovedToPosition(layer: Layer, axis: keyof Point, value: number): Layer {
  const hasQuad = quadTransform(layer) !== null;
  if (turnedWithoutQuad(layer)) {
    // Exact delta so the visible edge lands on the typed value; trig noise below 1e-9 is no move.
    const delta = value - layerTransformPosition(layer)[axis];
    return Math.abs(delta) < 1e-9 ? layer : layerMovedToOffset(layer, { ...layer.offset, [axis]: layer.offset[axis] + delta });
  }
  const offset = hasQuad
    ? { ...layer.offset, [axis]: layer.offset[axis] + (value - layerTransformPosition(layer)[axis]) }
    : { x: axis === 'x' ? Math.round(value) : layer.offset.x, y: axis === 'y' ? Math.round(value) : layer.offset.y };
  if (layer.offset.x === offset.x && layer.offset.y === offset.y) return layer;
  const moved = layerMovedToOffset(layer, offset);
  return hasQuad && !quadTransform(moved) ? layer : moved;
}

/** Replaces one corner, returning null when the result would be degenerate. */
export function withQuadCorner(quad: LayerQuad, index: number, point: Point): LayerQuad | null {
  if (!Number.isInteger(index) || index < 0 || index > 3) {
    return null;
  }

  const corners = quad.corners.map((corner, position) => (position === index ? { x: point.x, y: point.y } : corner));

  return layerQuadFromCorners(corners);
}

/** Rotation must carry the authoritative quad as well as the displayed angle. */
type RotatableLayer = { rotation: number; quad?: LayerQuad; hasMask?: boolean; maskLinked?: boolean; maskProperties?: MaskProperties };

/**
 * A linked mask's offset is a document-space shift from the layer's centre, so
 * turning the layer by `delta` turns that shift too; the mask then stays on the
 * same part of the layer. An unlinked mask keeps its offset.
 */
function linkedMaskTurned<T extends RotatableLayer>(layer: T, delta: number): Pick<T, 'maskProperties'> | Record<string, never> {
  const offset = layer.maskProperties?.offset;
  if (!layer.hasMask || layer.maskLinked === false || !offset || (offset.x === 0 && offset.y === 0)) return {};
  const c = Math.cos(delta);
  const s = Math.sin(delta);
  return { maskProperties: { ...layer.maskProperties, offset: { x: c * offset.x - s * offset.y, y: s * offset.x + c * offset.y } } } as Pick<T, 'maskProperties'>;
}

export function layerRotatedTo<T extends RotatableLayer>(layer: T, rotation: number): T {
  const delta = rotation - layer.rotation;
  const mask = linkedMaskTurned(layer, delta);
  if (!layer.quad) return { ...layer, rotation, ...mask };
  const corners = layer.quad.corners;
  const center = corners.reduce((sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }), { x: 0, y: 0 });
  const c = Math.cos(delta);
  const s = Math.sin(delta);
  return { ...layer, rotation, ...mask, quad: { corners: corners4(corners, (p) => ({
    x: center.x + c * (p.x - center.x) - s * (p.y - center.y),
    y: center.y + s * (p.x - center.x) + c * (p.y - center.y),
  })) } };
}

/** The average opposing edges define the two resize axes after distortion. */
export function layerTransformSize(layer: { size: Size; quad?: LayerQuad }): Size {
  if (!layer.quad) return layer.size;
  const p = layer.quad.corners;
  return {
    w: Math.hypot(p[1].x - p[0].x + p[2].x - p[3].x, p[1].y - p[0].y + p[2].y - p[3].y) / 2,
    h: Math.hypot(p[3].x - p[0].x + p[2].x - p[1].x, p[3].y - p[0].y + p[2].y - p[1].y) / 2,
  };
}

/** Scale in the quad's edge basis, retaining its perspective and source pixels. */
export function layerSizedTo<T extends { offset: Point; size: Size; rotation: number; quad?: LayerQuad }>(layer: T, size: Size): T {
  if (!layer.quad) return { ...layer, size };
  const old = layerTransformSize(layer);
  const p = layer.quad.corners;
  const center = p.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 });
  const ux = (p[1].x - p[0].x + p[2].x - p[3].x) / 2;
  const uy = (p[1].y - p[0].y + p[2].y - p[3].y) / 2;
  const vx = (p[3].x - p[0].x + p[2].x - p[1].x) / 2;
  const vy = (p[3].y - p[0].y + p[2].y - p[1].y) / 2;
  const det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-9) return layer;
  const corners = corners4(p, (point) => {
    const x = point.x - center.x;
    const y = point.y - center.y;
    const a = (x * vy - y * vx) / det * size.w / old.w;
    const b = (y * ux - x * uy) / det * size.h / old.h;
    return { x: center.x + a * ux + b * vx, y: center.y + a * uy + b * vy };
  });
  return layerQuadFromCorners(corners) ? { ...layer, quad: { corners } } : layer;
}

/** Fit/fill uses the visible quad bounds because the retained box is superseded. */
export function layerQuadFittedTo<T extends { offset: Point; quad?: LayerQuad; hasMask?: boolean; maskLinked?: boolean; maskProperties?: MaskProperties }>(
  layer: T,
  bounds: { x: number; y: number; w: number; h: number },
  fill: boolean,
): T {
  if (!layer.quad || bounds.w <= 0 || bounds.h <= 0) return layer;
  const p = layer.quad.corners;
  const left = Math.min(...p.map((point) => point.x));
  const top = Math.min(...p.map((point) => point.y));
  const width = Math.max(...p.map((point) => point.x)) - left;
  const height = Math.max(...p.map((point) => point.y)) - top;
  const factor = (fill ? Math.max : Math.min)(bounds.w / width, bounds.h / height);
  if (!Number.isFinite(factor) || factor <= 0) return layer;
  const x = bounds.x + (bounds.w - width * factor) / 2;
  const y = bounds.y + (bounds.h - height * factor) / 2;
  const corners = corners4(p, (point) => ({ x: x + (point.x - left) * factor, y: y + (point.y - top) * factor }));
  if (corners.every((point, index) => Math.abs(point.x - p[index]!.x) < 1e-6 && Math.abs(point.y - p[index]!.y) < 1e-6)) return layer;
  if (!layerQuadFromCorners(corners)) return layer;
  const dx = x - layer.offset.x;
  const dy = y - layer.offset.y;
  const prior = layer.maskProperties?.offset ?? { x: 0, y: 0 };
  return {
    ...layer,
    offset: { x, y },
    quad: { corners },
    ...(layer.hasMask && layer.maskLinked === false ? {
      maskProperties: { ...layer.maskProperties, offset: { x: prior.x - dx, y: prior.y - dy } },
    } : {}),
  };
}
