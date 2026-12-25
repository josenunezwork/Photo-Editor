import { applyHomography, homographyFromRect } from '@/lib/homography';
import { quadCorners } from '@/lib/layer/layerQuad';
import { placedCopySize } from '@/lib/layer/placedCopySize';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { buildLayerSequence } from '@/model/LayerClipping';

import { tileRectsForDirtyRect } from './gl/rawTextureTileSnapshot';
import { gaussianHalfUnbounded } from './ops/curveMath';
import { needsEffectRoom } from './shapeEffectRoom';
import { effectStackIsPointwise, effectStackSpatialPadPx, gaussianReachPx } from './ops/opSpatialClass';

/**
 * Pure planning for incremental compositing (docs/adr/0016-incremental-compositing.md).
 *
 * No GL, no DOM: the Compositor records region edits through `unionDirtyState`
 * and consumes a computed `IncrementalCompositePlan`; every construct this
 * module cannot prove correct returns `{ mode: 'full' }` with a closed bail
 * reason, so zero visual change holds by construction (bail-to-full is the
 * correctness escape hatch everywhere).
 */

export interface RegionRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One drawable edit in layer-local SOURCE pixels (texture space). */
export interface DrawableRegionEdit {
  readonly layerId: string;
  readonly kind: 'layer' | 'mask';
  readonly rect: RegionRect;
}

/** Union-of-edits value held by the Compositor between composites. */
export interface DocDirtyState {
  readonly edits: readonly DrawableRegionEdit[];
}

export type IncrementalBailReason =
  | 'layer-missing'
  | 'own-spatial-unbounded'
  | 'styles-active'
  | 'ancestor-group-effects'
  | 'backdrop-spatial-adjustment'
  | 'area-over-threshold'
  | 'unsupported-construct';

export type IncrementalCompositePlan =
  | { readonly mode: 'full'; readonly reason: IncrementalBailReason }
  | { readonly mode: 'region'; readonly docRect: RegionRect };

/** A snapped region covering more than this fraction of the document bails to full. */
export const INCREMENTAL_FULL_BAIL_RATIO = 0.5;

/** More distinct pending edits than this between two composites bails to full. */
export const MAX_TRACKED_REGION_EDITS = 16;

interface Aabb {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function freezeRect(rect: RegionRect): RegionRect {
  return Object.freeze({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
}

function freezeEdit(edit: DrawableRegionEdit): DrawableRegionEdit {
  return Object.freeze({ layerId: edit.layerId, kind: edit.kind, rect: freezeRect(edit.rect) });
}

function unionRects(a: RegionRect, b: RegionRect): RegionRect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Records one drawable region edit, merging with an existing edit of the same
 * (layerId, kind) so a continuous stroke stays a single growing rect. Outputs
 * are frozen; the caller replaces its held state with the return value.
 */
export function unionDirtyState(state: DocDirtyState | null, edit: DrawableRegionEdit): DocDirtyState {
  const edits: DrawableRegionEdit[] = [];
  let merged = false;

  for (const existing of state?.edits ?? []) {
    if (existing.layerId === edit.layerId && existing.kind === edit.kind) {
      edits.push(freezeEdit({ layerId: edit.layerId, kind: edit.kind, rect: unionRects(existing.rect, edit.rect) }));
      merged = true;
    } else {
      edits.push(existing);
    }
  }

  if (!merged) {
    edits.push(freezeEdit(edit));
  }

  return Object.freeze({ edits: Object.freeze(edits) });
}

function fullPlan(reason: IncrementalBailReason): IncrementalCompositePlan {
  return Object.freeze({ mode: 'full', reason });
}

function finiteRect(rect: RegionRect): boolean {
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.w) && Number.isFinite(rect.h);
}

/** Integer source-space AABB of the edit rect clamped to the source, or null when degenerate. */
function clampRectToSource(rect: RegionRect, source: { w: number; h: number }): Aabb | null {
  if (!finiteRect(rect)) {
    return null;
  }

  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(source.w, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(source.h, Math.ceil(rect.y + rect.h));

  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

function extendAabb(aabb: Aabb | null, x: number, y: number): Aabb {
  if (!aabb) {
    return { x0: x, y0: y, x1: x, y1: y };
  }

  aabb.x0 = Math.min(aabb.x0, x);
  aabb.y0 = Math.min(aabb.y0, y);
  aabb.x1 = Math.max(aabb.x1, x);
  aabb.y1 = Math.max(aabb.y1, y);
  return aabb;
}

/**
 * Forward-maps a source-space AABB to a document-space AABB through the layer
 * transform, mirroring `blendCompositeFragmentShader`'s inverse mapping:
 * source px -> display px (size / sourceSize scale) -> rotate about the display
 * centre -> document px; or the quad homography (the `selectionClip`
 * normalization: source-pixel rect -> document). A renderable quad is strictly
 * convex, so w > 0 at all four corners implies w > 0 across the rect (w is
 * affine in x,y) and the rect's image lies inside its mapped corners' hull.
 * Returns null on any degenerate/non-finite geometry (caller bails).
 */
function mapSourceRectToDocAabb(layer: Layer, rect: Aabb): Aabb | null {
  const source = layerSourceSize(layer);

  if (!(source.w > 0) || !(source.h > 0)) {
    return null;
  }

  const points = [
    { x: rect.x0, y: rect.y0 },
    { x: rect.x1, y: rect.y0 },
    { x: rect.x1, y: rect.y1 },
    { x: rect.x0, y: rect.y1 },
  ];
  const corners = quadCorners(layer);
  let aabb: Aabb | null = null;

  if (corners) {
    const forward = homographyFromRect(source.w, source.h, corners);

    if (!forward) {
      return null;
    }

    for (const point of points) {
      const mapped = applyHomography(forward, point);

      if (!mapped) {
        return null;
      }

      aabb = extendAabb(aabb, mapped.x, mapped.y);
    }

    return aabb;
  }

  const size = layer.size;

  if (!(size.w > 0) || !(size.h > 0)
    || !Number.isFinite(layer.offset.x) || !Number.isFinite(layer.offset.y)
    || !Number.isFinite(layer.rotation)) {
    return null;
  }

  const scaleX = size.w / source.w;
  const scaleY = size.h / source.h;
  const halfW = size.w / 2;
  const halfH = size.h / 2;
  const centerX = layer.offset.x + halfW;
  const centerY = layer.offset.y + halfH;
  const cos = Math.cos(layer.rotation);
  const sin = Math.sin(layer.rotation);

  for (const point of points) {
    const dx = point.x * scaleX - halfW;
    const dy = point.y * scaleY - halfH;
    const docX = cos * dx - sin * dy + centerX;
    const docY = sin * dx + cos * dy + centerY;

    if (!Number.isFinite(docX) || !Number.isFinite(docY)) {
      return null;
    }

    aabb = extendAabb(aabb, docX, docY);
  }

  return aabb;
}

/**
 * Admission scan over the drawn graph in `buildLayerSequence` order.
 *
 * Deliberately BROADER than "constructs that can see the edit" (recorded as a
 * spec deviation): during a scissored replay the out-of-region texels of the
 * read accumulator hold the previous FINAL composite (or stale ping-pong
 * content), never "the backdrop at this node's stack position", and a cold
 * effect-LRU entry can force ANY isolated group's effects to recompute from a
 * region-only accumulator and cache the poisoned result. So:
 * - any drawn group with an enabled effect bails ('ancestor-group-effects');
 * - any drawn adjustment layer with a non-pointwise op bails
 *   ('backdrop-spatial-adjustment').
 */
function scanDrawnLayer(layer: Layer, document: Document): IncrementalBailReason | null {
  if (layer.type === 'adjustment') {
    const enabled = layer.effects.filter((effect) => effect.enabled);

    if (enabled.length === 0) {
      return null; // drawAdjustmentLayer draws nothing
    }

    return effectStackIsPointwise(enabled) ? null : 'backdrop-spatial-adjustment';
  }

  if (layer.type === 'group') {
    if (layer.effects.some((effect) => effect.enabled)) {
      return 'ancestor-group-effects';
    }

    const children = document.layers.filter((child) => child.parentId === layer.id);
    return scanLayers(children, document);
  }

  // A raster layer's styles are made from the layer alone, whole, and only laid over the replayed part.
  return null;
}

function scanLayers(layers: Layer[], document: Document): IncrementalBailReason | null {
  for (const entry of buildLayerSequence(layers)) {
    const carrier = entry.kind === 'layer' ? entry.layer : entry.base;

    if (!carrier.visible || carrier.opacity <= 0) {
      continue; // renderLayerSequence skips the whole entry
    }

    if (entry.kind === 'clipping-run') {
      const baseReason = scanDrawnLayer(entry.base, document);

      if (baseReason) {
        return baseReason;
      }

      for (const clipped of entry.clipped) {
        if (!clipped.visible || clipped.opacity <= 0) {
          continue; // drawClippingRun's drawLayerEntry re-checks per member
        }

        const reason = scanDrawnLayer(clipped, document);

        if (reason) {
          return reason;
        }
      }
    } else {
      const reason = scanDrawnLayer(entry.layer, document);

      if (reason) {
        return reason;
      }
    }
  }

  return null;
}

/** Whether every layer draws a part of the photo as it draws all of it, whatever the backdrop holds beyond that part. */
export function replaysInPart(document: Document): boolean {
  return scanLayers(document.layers.filter((layer) => layer.parentId === null), document) === null;
}

/**
 * Decides whether the pending drawable edits admit a scissored region replay,
 * and if so over which tile-snapped document rect. See ADR 0016 §2 for the
 * step ordering (source-space pads BEFORE the doc mapping — effects run in
 * layer texture space, so pads must scale through the transform).
 */
export function planIncrementalComposite(
  document: Document,
  edits: readonly DrawableRegionEdit[],
): IncrementalCompositePlan {
  if (edits.length === 0 || edits.length > MAX_TRACKED_REGION_EDITS) {
    return fullPlan('unsupported-construct');
  }

  // Transient preview documents render with negative revisions (-1 is the
  // invalidate() sentinel); only canonical non-negative revisions admit.
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) {
    return fullPlan('unsupported-construct');
  }

  if (!Number.isInteger(document.width) || !Number.isInteger(document.height)
    || document.width <= 0 || document.height <= 0) {
    return fullPlan('unsupported-construct');
  }

  const layersById = new Map(document.layers.map((layer) => [layer.id, layer]));
  let union: Aabb | null = null;

  for (const edit of edits) {
    const layer = layersById.get(edit.layerId);

    if (!layer) {
      return fullPlan('layer-missing');
    }

    if (layer.type !== 'raster') {
      // Group masks and adjustment drawables are out of the v1 admission set.
      return fullPlan('unsupported-construct');
    }

    const source = layerSourceSize(layer);

    if (!(source.w > 0) || !(source.h > 0)) {
      return fullPlan('unsupported-construct');
    }

    const rect = clampRectToSource(edit.rect, source);

    if (!rect) {
      continue; // degenerate rect: contributes nothing
    }

    // Its effects are drawn on the photo's area, past the layer the edit is counted in.
    if (needsEffectRoom(layer, source, { w: document.width, h: document.height })) return fullPlan('own-spatial-unbounded');

    // Its styles reach past the edited pixels.
    if (layer.styles?.some((style) => style.enabled)) return fullPlan('styles-active');

    let pad = 0;
    if (edit.kind === 'layer') {
      const effectPad = effectStackSpatialPadPx(layer.effects, source);
      if (effectPad === null) return fullPlan('own-spatial-unbounded');
      pad = effectPad;
    } else if (layer.hasMask && layer.maskEnabled) {
      const { offset, feather = 0 } = layer.maskProperties ?? {};
      // The layer transform alone cannot locate a displaced mask edit.
      if (offset && (offset.x !== 0 || offset.y !== 0)) return fullPlan('unsupported-construct');
      if (feather > 0) {
        // Cover both Gaussian implementations and the processed-mask pass's linear sampling.
        pad = Math.max(gaussianReachPx(feather, feather, source), gaussianHalfUnbounded(feather)) + 1;
      }
    }

    // + 1 source texel of LINEAR-filter bleed; CLAMP_TO_EDGE folds influence
    // beyond the source bounds onto edge texels, which stay inside the clamp.
    // A layer drawn smaller than its pixels spreads each one over the averaging filter: three pixels of its copy,
    // and one more where that copy is read between pixels.
    const copy = placedCopySize(layer, source.w, source.h);
    const expandX = pad + 1 + (copy && copy.width < source.w ? Math.ceil(4 * source.w / copy.width) : 0);
    const expandY = pad + 1 + (copy && copy.height < source.h ? Math.ceil(4 * source.h / copy.height) : 0);
    const expanded: Aabb = {
      x0: Math.max(0, rect.x0 - expandX),
      y0: Math.max(0, rect.y0 - expandY),
      x1: Math.min(source.w, rect.x1 + expandX),
      y1: Math.min(source.h, rect.y1 + expandY),
    };
    const mapped = mapSourceRectToDocAabb(layer, expanded);

    if (!mapped) {
      return fullPlan('unsupported-construct');
    }

    union = union
      ? {
          x0: Math.min(union.x0, mapped.x0),
          y0: Math.min(union.y0, mapped.y0),
          x1: Math.max(union.x1, mapped.x1),
          y1: Math.max(union.y1, mapped.y1),
        }
      : mapped;
  }

  if (!union) {
    return fullPlan('unsupported-construct');
  }

  const roots = document.layers.filter((layer) => layer.parentId === null);
  const scanReason = scanLayers(roots, document);

  if (scanReason) {
    return fullPlan(scanReason);
  }

  // + 1 document px of rasterization slack, then snap to the shared 256-px
  // raster-history grid (constraint: single-sourced tile geometry).
  const dirty = {
    x: Math.floor(union.x0) - 1,
    y: Math.floor(union.y0) - 1,
    w: Math.ceil(union.x1) - Math.floor(union.x0) + 2,
    h: Math.ceil(union.y1) - Math.floor(union.y0) + 2,
  };
  const tiles = tileRectsForDirtyRect(dirty, document.width, document.height);

  if (tiles.length === 0) {
    return fullPlan('unsupported-construct'); // edit maps entirely off-document
  }

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;

  for (const tile of tiles) {
    x0 = Math.min(x0, tile.x);
    y0 = Math.min(y0, tile.y);
    x1 = Math.max(x1, tile.x + tile.width);
    y1 = Math.max(y1, tile.y + tile.height);
  }

  const docRect: RegionRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };

  if (docRect.w * docRect.h > INCREMENTAL_FULL_BAIL_RATIO * document.width * document.height) {
    return fullPlan('area-over-threshold');
  }

  return Object.freeze({ mode: 'region', docRect: freezeRect(docRect) });
}
