import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { layerRectToSourceRect } from '@/lib/layer/layerTransform';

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

export function alignedLayerOffset(layer: Layer, bounds: LayerAlignBounds, kind: LayerAlignKind): Point {
  const x = kind === 'left'
    ? bounds.x
    : kind === 'horizontal-center'
      ? bounds.x + (bounds.w - layer.size.w) / 2
      : kind === 'right'
        ? bounds.x + bounds.w - layer.size.w
        : layer.offset.x;
  const y = kind === 'top'
    ? bounds.y
    : kind === 'vertical-center'
      ? bounds.y + (bounds.h - layer.size.h) / 2
      : kind === 'bottom'
        ? bounds.y + bounds.h - layer.size.h
        : layer.offset.y;

  return {
    x: Math.round(x),
    y: Math.round(y),
  };
}

export function centeredLayerOffset(layer: Layer, bounds: LayerAlignBounds): Point {
  return {
    x: Math.round(bounds.x + (bounds.w - layer.size.w) / 2),
    y: Math.round(bounds.y + (bounds.h - layer.size.h) / 2),
  };
}

export function anchoredLayerOffset(layer: Layer, bounds: LayerAlignBounds, anchor: LayerAnchor): Point {
  const meta = LAYER_ANCHOR_META[anchor];
  const x = meta.horizontal === 'left'
    ? bounds.x
    : meta.horizontal === 'center'
      ? bounds.x + (bounds.w - layer.size.w) / 2
      : bounds.x + bounds.w - layer.size.w;
  const y = meta.vertical === 'top'
    ? bounds.y
    : meta.vertical === 'center'
      ? bounds.y + (bounds.h - layer.size.h) / 2
      : bounds.y + bounds.h - layer.size.h;

  return {
    x: Math.round(x),
    y: Math.round(y),
  };
}

export function fittedLayerRect(layer: Layer, bounds: LayerAlignBounds): { offset: Point; size: { w: number; h: number } } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const scale = Math.min(bounds.w / layer.size.w, bounds.h / layer.size.h);

  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const size = {
    w: Math.max(1, Math.round(layer.size.w * scale)),
    h: Math.max(1, Math.round(layer.size.h * scale)),
  };

  return {
    offset: {
      x: Math.round(bounds.x + (bounds.w - size.w) / 2),
      y: Math.round(bounds.y + (bounds.h - size.h) / 2),
    },
    size,
  };
}

export function filledLayerRect(
  layer: Layer,
  bounds: LayerAlignBounds,
): { offset: Point; size: { w: number; h: number } } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const scale = Math.max(bounds.w / layer.size.w, bounds.h / layer.size.h);

  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const size = {
    w: Math.max(1, Math.round(layer.size.w * scale)),
    h: Math.max(1, Math.round(layer.size.h * scale)),
  };

  return {
    offset: {
      x: Math.round(bounds.x + (bounds.w - size.w) / 2),
      y: Math.round(bounds.y + (bounds.h - size.h) / 2),
    },
    size,
  };
}

export function croppedLayerRect(
  layer: Layer,
  bounds: LayerAlignBounds,
): { offset: Point; size: { w: number; h: number }; sourceSize: Size; sourceRect: LayerAlignBounds } | null {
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
