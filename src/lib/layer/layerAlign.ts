import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { quadCorners, quadTransform } from '@/lib/layer/layerQuad';
import { layerDocumentBounds, layerRectToSourceRect } from '@/lib/layer/layerTransform';

export type LayerAlignTarget = 'canvas' | 'selection';
export type LayerAlignKind = 'left' | 'horizontal-center' | 'right' | 'top' | 'vertical-center' | 'bottom';
export type LayerAnchor =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';
export type LayerFitTarget = LayerAlignTarget;
const LAYER_ANCHOR_META: Record<LayerAnchor, { horizontal: 'left' | 'center' | 'right'; label: string; vertical: 'top' | 'center' | 'bottom' }> = {
  'bottom-center': { horizontal: 'center', label: 'bottom center', vertical: 'bottom' },
  'bottom-left': { horizontal: 'left', label: 'bottom left', vertical: 'bottom' },
  'bottom-right': { horizontal: 'right', label: 'bottom right', vertical: 'bottom' },
  center: { horizontal: 'center', label: 'center', vertical: 'center' },
  'center-left': { horizontal: 'left', label: 'center left', vertical: 'center' },
  'center-right': { horizontal: 'right', label: 'center right', vertical: 'center' },
  'top-center': { horizontal: 'center', label: 'top center', vertical: 'top' },
  'top-left': { horizontal: 'left', label: 'top left', vertical: 'top' },
  'top-right': { horizontal: 'right', label: 'top right', vertical: 'top' },
};
export const LAYER_ALIGN_LABELS: Record<LayerAlignKind, string> = {
  bottom: 'Align layer bottom',
  'horizontal-center': 'Align layer horizontal center',
  left: 'Align layer left',
  right: 'Align layer right',
  top: 'Align layer top',
  'vertical-center': 'Align layer vertical center',
};
export const SELECTION_LAYER_ALIGN_LABELS: Record<LayerAlignKind, string> = {
  bottom: 'Align layer to selection bottom',
  'horizontal-center': 'Align layer to selection horizontal center',
  left: 'Align layer to selection left',
  right: 'Align layer to selection right',
  top: 'Align layer to selection top',
  'vertical-center': 'Align layer to selection vertical center',
};
export const LAYER_CENTER_LABELS: Record<LayerAlignTarget, string> = {
  canvas: 'Center layer in canvas',
  selection: 'Center layer in selection',
};
export function layerAnchorLabel(anchor: LayerAnchor, target: LayerAlignTarget): string {
  return 'Snap layer to ' + (target === 'selection' ? 'selection ' : 'canvas ') + LAYER_ANCHOR_META[anchor].label;
}
export const LAYER_FIT_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Fit layer to canvas',
  selection: 'Fit layer to selection',
};
export const LAYER_FILL_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Fill layer to canvas',
  selection: 'Fill layer to selection',
};
export const LAYER_CROP_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Crop layer to canvas',
  selection: 'Crop layer to selection',
};

export interface LayerAlignBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function layerAlignTargetBounds(document: Document, target: LayerAlignTarget): LayerAlignBounds | null {
  if (target === 'selection') {
    return document.selection?.bounds ?? null;
  }

  return { x: 0, y: 0, w: document.width, h: document.height };
}

type AxisPlacement = 'start' | 'center' | 'end';

/** Where a span of `size` starts when placed at `placement` within [start, start + extent). */
function placeOnAxis(placement: AxisPlacement, start: number, extent: number, size: number): number {
  return placement === 'start'
    ? start
    : placement === 'center'
      ? start + (extent - size) / 2
      : start + extent - size;
}

const ANCHOR_AXIS_PLACEMENT = { left: 'start', top: 'start', center: 'center', right: 'end', bottom: 'end' } as const;
const ALIGN_X_PLACEMENT: Partial<Record<LayerAlignKind, AxisPlacement>> = { left: 'start', 'horizontal-center': 'center', right: 'end' };
const ALIGN_Y_PLACEMENT: Partial<Record<LayerAlignKind, AxisPlacement>> = { top: 'start', 'vertical-center': 'center', bottom: 'end' };

function placedLayerOffset(layer: Layer, bounds: LayerAlignBounds, x: AxisPlacement | undefined, y: AxisPlacement | undefined): Point {
  if (quadTransform(layer) === null && Math.abs(layer.rotation) <= 1e-12) {
    // Only a placed axis is rounded; an axis the caller did not name keeps its exact offset.
    return {
      x: x ? Math.round(placeOnAxis(x, bounds.x, bounds.w, layer.size.w)) : layer.offset.x,
      y: y ? Math.round(placeOnAxis(y, bounds.y, bounds.h, layer.size.h)) : layer.offset.y,
    };
  }

  // Rotated and quad layers align by their visible document bounds; keeping the exact delta places
  // rotated edges flush, and the epsilon guard prevents a repeated click from recording a float-drift step.
  const visible = layerDocumentBounds(layer);
  const dx = x ? placeOnAxis(x, bounds.x, bounds.w, visible.w) - visible.x : 0;
  const dy = y ? placeOnAxis(y, bounds.y, bounds.h, visible.h) - visible.y : 0;
  return {
    x: Math.abs(dx) < 1e-9 ? layer.offset.x : layer.offset.x + dx,
    y: Math.abs(dy) < 1e-9 ? layer.offset.y : layer.offset.y + dy,
  };
}

/** Moves only the axis `kind` names; the other axis keeps the layer's offset. */
export function alignedLayerOffset(layer: Layer, bounds: LayerAlignBounds, kind: LayerAlignKind): Point {
  return placedLayerOffset(layer, bounds, ALIGN_X_PLACEMENT[kind], ALIGN_Y_PLACEMENT[kind]);
}

export function centeredLayerOffset(layer: Layer, bounds: LayerAlignBounds): Point {
  return placedLayerOffset(layer, bounds, 'center', 'center');
}

export function anchoredLayerOffset(layer: Layer, bounds: LayerAlignBounds, anchor: LayerAnchor): Point {
  const meta = LAYER_ANCHOR_META[anchor];
  return placedLayerOffset(layer, bounds, ANCHOR_AXIS_PLACEMENT[meta.horizontal], ANCHOR_AXIS_PLACEMENT[meta.vertical]);
}

/** Scales the layer box by `pick` of the two axis ratios and centers it in `bounds`. */
function scaledCenteredRect(
  layer: Layer,
  bounds: LayerAlignBounds,
  pick: (a: number, b: number) => number,
): { offset: Point; size: { w: number; h: number } } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  if (Math.abs(layer.rotation) > 1e-12) {
    // A rotated layer is judged by the box the person sees. Rotation pivots on the layer centre, so
    // centring the unrotated rect centres the visible box; sizes stay exact so no corner clips by rounding.
    const visible = layerDocumentBounds(layer);
    const turnedScale = visible.w > 0 && visible.h > 0 ? pick(bounds.w / visible.w, bounds.h / visible.h) : Number.NaN;

    if (!Number.isFinite(turnedScale) || turnedScale <= 0) {
      return null;
    }

    const turned = { w: layer.size.w * turnedScale, h: layer.size.h * turnedScale };
    return {
      offset: {
        x: placeOnAxis('center', bounds.x, bounds.w, turned.w),
        y: placeOnAxis('center', bounds.y, bounds.h, turned.h),
      },
      size: turned,
    };
  }

  const scale = pick(bounds.w / layer.size.w, bounds.h / layer.size.h);

  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const size = {
    w: Math.max(1, Math.round(layer.size.w * scale)),
    h: Math.max(1, Math.round(layer.size.h * scale)),
  };

  return {
    offset: {
      x: Math.round(placeOnAxis('center', bounds.x, bounds.w, size.w)),
      y: Math.round(placeOnAxis('center', bounds.y, bounds.h, size.h)),
    },
    size,
  };
}

/** The whole layer inside `bounds` (contain). */
export function fittedLayerRect(layer: Layer, bounds: LayerAlignBounds): { offset: Point; size: { w: number; h: number } } | null {
  return scaledCenteredRect(layer, bounds, Math.min);
}

/** `bounds` covered by the layer (cover). */
export function filledLayerRect(layer: Layer, bounds: LayerAlignBounds): { offset: Point; size: { w: number; h: number } } | null {
  return scaledCenteredRect(layer, bounds, Math.max);
}

/** Why a layer command would leave the layer unchanged. */
export interface LayerCommandBlock {
  reason: string;
  /** The layer is already as the command would leave it, so asking again is not a failure. */
  alreadySatisfied: boolean;
}

export const LAYER_STACK_END_REASON = {
  top: 'Already at the top of this stack',
  bottom: 'Already at the bottom of this stack',
} as const;

/**
 * Why stepping a layer selection up (1) or down (-1), or moving it to that end, would leave every
 * normalized structural root unchanged, or null when at least one selected sibling can move that way.
 */
export function layerSetMoveEndRefusal(
  layers: readonly Layer[],
  selectedLayers: readonly Layer[],
  direction: -1 | 1,
): LayerCommandBlock | null {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const selectedIds = new Set(selectedLayers.map((layer) => layer.id).filter((id) => byId.has(id)));
  if (selectedIds.size === 0) return null;

  const hasSelectedAncestor = (layer: Layer): boolean => {
    const visited = new Set<string>([layer.id]);
    let parentId = layer.parentId;
    while (parentId && !visited.has(parentId)) {
      if (selectedIds.has(parentId)) return true;
      visited.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };

  const rootsByParent = new Map<string | null, Set<string>>();
  for (const layer of layers) {
    if (!selectedIds.has(layer.id) || hasSelectedAncestor(layer)) continue;
    let group = rootsByParent.get(layer.parentId);
    if (!group) {
      group = new Set<string>();
      rootsByParent.set(layer.parentId, group);
    }
    group.add(layer.id);
  }

  for (const [parentId, rootIds] of rootsByParent) {
    const siblings = layers.filter((candidate) => candidate.parentId === parentId);
    if (direction > 0) {
      for (let i = 0; i < siblings.length - 1; i += 1) {
        if (rootIds.has(siblings[i]!.id) && !rootIds.has(siblings[i + 1]!.id)) return null;
      }
    } else {
      for (let i = 1; i < siblings.length; i += 1) {
        if (rootIds.has(siblings[i]!.id) && !rootIds.has(siblings[i - 1]!.id)) return null;
      }
    }
  }

  return { reason: LAYER_STACK_END_REASON[direction > 0 ? 'top' : 'bottom'], alreadySatisfied: true };
}

/**
 * The crop intersects the stored unrotated box with the bounds, so a rotated or
 * perspective layer would lose the wrong pixels and jump.
 */
function cropShapeRefusal(layer: Layer): string | null {
  if (quadCorners(layer)) return "Layers with perspective can't be cropped; reset the layer transform first";
  // Quarter turns add up without wrapping, so four of them leave an upright layer stored at a full turn.
  return Math.abs(Math.sin(layer.rotation / 2)) > 1e-9 ? "Rotated layers can't be cropped; reset the rotation first" : null;
}

/**
 * Why Crop Layer would leave this unlocked pixel layer unchanged, or null when it would crop. The store action and
 * every surface that offers the command read this one answer, so a row cannot be offered that then does nothing.
 * Missing bounds (no selection) are not named here: each surface already has its own words for that.
 */
export function croppedLayerRefusal(layer: Layer, bounds: LayerAlignBounds | null, target: LayerFitTarget): LayerCommandBlock | null {
  if (layer.vector) return { reason: "Shape layers can't be cropped; rasterize first", alreadySatisfied: false };
  const shapeRefusal = cropShapeRefusal(layer);
  if (shapeRefusal) return { reason: shapeRefusal, alreadySatisfied: false };
  if (!bounds) return null;

  const cropped = croppedLayerRect(layer, bounds);
  if (!cropped) return { reason: 'The layer is outside the ' + target, alreadySatisfied: false };

  const { offset, size, sourceSize, sourceRect } = cropped;
  const unchanged = layer.offset.x === offset.x && layer.offset.y === offset.y
    && layer.size.w === size.w && layer.size.h === size.h
    && layer.sourceSize.w === sourceSize.w && layer.sourceSize.h === sourceSize.h
    && Math.abs(sourceRect.x) < 1e-6 && Math.abs(sourceRect.y) < 1e-6
    && Math.abs(sourceRect.w - layer.sourceSize.w) < 1e-6 && Math.abs(sourceRect.h - layer.sourceSize.h) < 1e-6;
  // A selection is judged by its bounding box, so a layer can be inside that and still cross a round selection's edge.
  if (unchanged) return { reason: 'The layer is already inside the ' + (target === 'selection' ? "selection's bounds" : 'canvas'), alreadySatisfied: true };
  // Cropping makes pixels clear, which is what this lock forbids.
  return layer.transparencyLocked ? { reason: 'Unlock the layer’s transparent pixels first', alreadySatisfied: false } : null;
}

export function croppedLayerRect(
  layer: Layer,
  bounds: LayerAlignBounds,
): { offset: Point; size: { w: number; h: number }; sourceSize: Size; sourceRect: LayerAlignBounds } | null {
  if (cropShapeRefusal(layer)) {
    return null;
  }

  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const layerLeft = layer.offset.x;
  const layerTop = layer.offset.y;
  const layerRight = layerLeft + layer.size.w;
  const layerBottom = layerTop + layer.size.h;
  const boundsRight = bounds.x + bounds.w;
  const boundsBottom = bounds.y + bounds.h;

  if (![layerLeft, layerTop, layerRight, layerBottom, bounds.x, bounds.y, boundsRight, boundsBottom].every(Number.isFinite)) {
    return null;
  }

  const cropLeft = Math.max(layerLeft, bounds.x);
  const cropTop = Math.max(layerTop, bounds.y);
  const cropRight = Math.min(layerRight, boundsRight);
  const cropBottom = Math.min(layerBottom, boundsBottom);
  const cropWidth = cropRight - cropLeft;
  const cropHeight = cropBottom - cropTop;

  if (cropWidth <= 0 || cropHeight <= 0) {
    return null;
  }

  const sourceRect = layerRectToSourceRect(layer, {
    x: cropLeft - layerLeft,
    y: cropTop - layerTop,
    w: cropWidth,
    h: cropHeight,
  });
  const sourceSize = {
    w: Math.max(1, Math.round(sourceRect.w)),
    h: Math.max(1, Math.round(sourceRect.h)),
  };

  return {
    offset: {
      x: Math.round(cropLeft),
      y: Math.round(cropTop),
    },
    size: {
      w: Math.max(1, Math.round(cropWidth)),
      h: Math.max(1, Math.round(cropHeight)),
    },
    sourceSize,
    sourceRect,
  };
}
