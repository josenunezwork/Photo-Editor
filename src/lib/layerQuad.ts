import type { Layer, LayerQuad } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

import {
  homographyFromRect,
  invertHomography,
  isRenderableQuad,
  type Homography,
  type QuadCorners,
} from './homography';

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

  const candidate: LayerQuad = {
    corners: corners.map((corner) => ({ x: corner.x, y: corner.y })) as unknown as readonly [Point, Point, Point, Point],
  };

  // A quad the solver cannot invert is as unusable as a malformed one.
  return quadTransform({ size, quad: candidate }) ? candidate : undefined;
}

/**
 * Drops quads a layer must not carry — unsupported layer type, or corners the
 * solver cannot use. This only ever *removes*; a valid quad keeps its object
 * identity, and so does the whole array when nothing needed dropping.
 */
export function normalizeLayerQuads(layers: readonly Layer[]): readonly Layer[] {
  let changed = false;
  const next = layers.map((layer) => {
    if (layer.quad === undefined || layer.quad === null) {
      if (layer.quad === null) {
        changed = true;
        const { quad: _null, ...rest } = layer;
        return rest as Layer;
      }

      return layer;
    }

    if (layerTypeSupportsQuad(layer.type) && quadTransform(layer) !== null) {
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
  if (!isRenderableQuad(corners)) {
    return null;
  }

  return { corners: corners.map((corner) => ({ x: corner.x, y: corner.y })) as unknown as readonly [Point, Point, Point, Point] };
}

/** Translates every corner by the same delta; translation commutes with the warp. */
export function translateLayerQuad(quad: LayerQuad, dx: number, dy: number): LayerQuad {
  return {
    corners: quad.corners.map((corner) => ({ x: corner.x + dx, y: corner.y + dy })) as unknown as readonly [Point, Point, Point, Point],
  };
}

/**
 * Moves a layer to a new offset, carrying any quad along by the same delta.
 *
 * Every offset-writing command (move, nudge, align, center, anchor, fit, fill,
 * the agent `set-position`) routes through here so that a quad layer responds to
 * repositioning instead of silently ignoring it. The raw-box math that produced
 * `offset` is untouched — ADR 0012 keeps those operations AABB-naive — and any
 * *size* change the caller also applies is deliberately not carried into the
 * quad, because the quad supersedes size.
 */
export function layerMovedToOffset<T extends { offset: Point; quad?: LayerQuad }>(layer: T, offset: Point): T {
  const moved = { ...layer, offset };

  return layer.quad
    ? { ...moved, quad: translateLayerQuad(layer.quad, offset.x - layer.offset.x, offset.y - layer.offset.y) }
    : moved;
}

/** Replaces one corner, returning null when the result would be degenerate. */
export function withQuadCorner(quad: LayerQuad, index: number, point: Point): LayerQuad | null {
  if (!Number.isInteger(index) || index < 0 || index > 3) {
    return null;
  }

  const corners = quad.corners.map((corner, position) => (position === index ? { x: point.x, y: point.y } : corner));

  return layerQuadFromCorners(corners);
}
