import { layerContentCorners } from '@/lib/layer/layerContentBounds';
import { layerContentFittedTo, layerContentMovedTo, layerContentRotatedTo, layerContentSize, layerContentSizedTo, layerWithContentCorners } from '@/lib/layer/layerContentGeometry';
import { photoFrameHolding, withFrameContentsAlong } from '@/lib/layer/photoFrame';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import {
  alignedLayerOffset,
  anchoredLayerOffset,
  centeredLayerOffset,
  filledLayerRect,
  fittedLayerRect,
  layerAlignTargetBounds,
  layerAnchorLabel,
  LAYER_ALIGN_LABELS,
  LAYER_CENTER_LABELS,
  LAYER_FILL_LABELS,
  LAYER_FIT_LABELS,
  SELECTION_LAYER_ALIGN_LABELS,
  type LayerAlignBounds,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
  type LayerFitTarget,
} from '@/lib/layer/layerAlign';
import { contentPlacedOffset } from '@/lib/layer/layerContentPlacement';
import { layerMovedToOffset, layerQuadFittedTo } from '@/lib/layer/layerQuad';
import { markTextMovedByHand } from '@/lib/text/readableInk';
import { updateLayer, type Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { DEG_TO_RAD, layerRotateCommandLabel } from '@/state/layerStateHelpers';

export interface LayerPlacementSliceState {
  document: Document | null;
}

export interface LayerPlacementSlice {
  setLayerOffset: (layerId: string, offset: Point) => void;
  setLayerPosition: (layerId: string, axis: keyof Point, value: number) => void;
  alignLayer: (layerId: string | undefined, kind: LayerAlignKind, target?: LayerAlignTarget) => void;
  snapLayerToAnchor: (layerId: string | undefined, anchor: LayerAnchor, target?: LayerAlignTarget) => void;
  centerLayer: (layerId?: string, target?: LayerAlignTarget) => void;
  resetLayerTransform: (layerId?: string) => void;
  fitLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  fillLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  rotateLayerByDegrees: (layerId: string | undefined, degrees: number) => void;
  setLayerSize: (layerId: string, size: Size) => void;
  setLayerPlacement: (layerId: string, position: Point, size?: Size, label?: string) => void;
  setLayerCorner: (layerId: string, index: number, point: Point) => void;
  setLayerRotation: (layerId: string, rotation: number) => void;
}

export interface LayerPlacementSlicePorts<State extends LayerPlacementSliceState> {
  get: () => State;
  /**
   * The store's history-commit core, narrowed to the label + pure document map shape
   * every placement action uses (guideSlice's precedent). No action passes a
   * resource hook, a backup list or coalescing options, so the port is two parameters.
   */
  commitDocumentChange(label: string, buildNext: (document: Document) => Document): void;
}

export function createLayerPlacementSlice<State extends LayerPlacementSliceState>(ports: LayerPlacementSlicePorts<State>): LayerPlacementSlice {
  const { get, commitDocumentChange } = ports;

  const commitTransform = (label: string, layerId: string, transform: (layer: Layer) => Layer) => {
    const document = get().document;
    const layer = findLayerById(document?.layers, layerId);
    if (!document || !layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer)) return;
    const next = transform(layer);
    if (next === layer) return;
    if (layer.text && (next.offset.x !== layer.offset.x || next.offset.y !== layer.offset.y)) markTextMovedByHand(layer.id, layer.offset);
    commitDocumentChange(label, (current) => current === document ? withFrameContentsAlong(current, updateLayer(current, layerId, () => next), layerId) : current);
  };

  // Align, anchor and center differ only in the offset they compute; the target is read inside the
  // map so it moves whichever layer is active when History applies the command.
  const commitOffsetWithin = (label: string, layerId: string | undefined, target: LayerAlignTarget,
    offsetFor: (layer: Layer, bounds: LayerAlignBounds) => Point) => {
    commitDocumentChange(label, (document) => {
      const targetId = layerId ?? document.activeLayerId ?? undefined;
      const named = findLayerById(document.layers, targetId) ?? null;
      // A photo is placed by the frame it is seen through.
      const layer = photoFrameHolding(document.layers, named) ?? named;
      const bounds = layerAlignTargetBounds(document, target);

      if (!layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer) || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
        return document;
      }

      const nextOffset = offsetFor(layer, bounds);
      if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
        return document;
      }

      if (layer.text) markTextMovedByHand(layer.id, layer.offset);
      return withFrameContentsAlong(document, updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset)), layer.id);
    });
  };

  // Fit and Fill differ only in whether the layer covers the bounds or sits inside them.
  const commitScaleWithin = (layerId: string | undefined, target: LayerFitTarget, fill: boolean) => {
    const label = fill ? LAYER_FILL_LABELS[target] : LAYER_FIT_LABELS[target];
    const document = get().document;
    const targetId = layerId ?? document?.activeLayerId ?? undefined;
    const layer = findLayerById(document?.layers, targetId) ?? null;
    const bounds = document ? layerAlignTargetBounds(document, target) : null;

    if (!document || !layer || layer.type !== 'raster' || layer.text || layerHasLockedAncestry(document, layer) || !bounds) {
      return;
    }

    const fitted = layerContentFittedTo(layer, bounds, fill);
    if (fitted) {
      if (fitted !== layer) commitDocumentChange(label, (current) => updateLayer(current, layer.id, () => fitted));
      return;
    }

    if (layer.quad) {
      const next = layerQuadFittedTo(layer, bounds, fill);
      if (next !== layer) commitDocumentChange(label, (current) => updateLayer(current, layer.id, () => next));
      return;
    }

    const rect = fill ? filledLayerRect(layer, bounds) : fittedLayerRect(layer, bounds);

    if (!rect) {
      return;
    }

    // Rotated rects carry trig fractions, so a repeat click compares within float noise.
    const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    if (
      same(layer.offset.x, rect.offset.x) &&
      same(layer.offset.y, rect.offset.y) &&
      same(layer.size.w, rect.size.w) &&
      same(layer.size.h, rect.size.h)
    ) {
      return;
    }

    commitDocumentChange(label, (current) => updateLayer(current, layer.id, (candidate) => ({
      ...layerMovedToOffset(candidate, rect.offset),
      size: rect.size,
    })));
  };

  return {
    setLayerOffset: (layerId, offset) => {
      if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
        return;
      }

      const nextOffset = {
        x: Math.round(offset.x),
        y: Math.round(offset.y),
      };

      commitTransform('Move layer', layerId, (layer) => layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y
        ? layer : layerMovedToOffset(layer, nextOffset));
    },
    setLayerPosition: (layerId, axis, value) => {
      if (!Number.isFinite(value)) return;
      commitTransform('Move layer', layerId, (layer) => layerContentMovedTo(layer, axis, value));
    },
    alignLayer: (layerId, kind, target = 'canvas') => {
      const label = target === 'selection' ? SELECTION_LAYER_ALIGN_LABELS[kind] : LAYER_ALIGN_LABELS[kind];
      commitOffsetWithin(label, layerId, target, (layer, bounds) => contentPlacedOffset(layer, alignedLayerOffset, bounds, kind));
    },
    snapLayerToAnchor: (layerId, anchor, target = 'canvas') => {
      commitOffsetWithin(layerAnchorLabel(anchor, target), layerId, target, (layer, bounds) => contentPlacedOffset(layer, anchoredLayerOffset, bounds, anchor));
    },
    centerLayer: (layerId, target = 'canvas') => {
      commitOffsetWithin(LAYER_CENTER_LABELS[target], layerId, target,
        (layer, bounds) => contentPlacedOffset(layer, centeredLayerOffset, bounds, undefined));
    },
    resetLayerTransform: (layerId) => {
      commitDocumentChange('Reset layer transform', (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer)) {
          return document;
        }

        const sourceSize = layerSourceSize(layer);

        if (
          layer.quad === undefined &&
          layer.offset.x === 0 &&
          layer.offset.y === 0 &&
          Math.abs(layer.rotation) < 1e-6 &&
          layer.size.w === sourceSize.w &&
          layer.size.h === sourceSize.h
        ) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => {
          // Reset clears the perspective quad too (ADR 0012): it is part of the
          // layer's transform, and leaving it would make Reset a partial no-op.
          const { quad: _quad, ...rest } = current;

          return {
            ...layerMovedToOffset(rest, { x: 0, y: 0 }),
            rotation: 0,
            size: { ...layerSourceSize(current) },
          };
        });
      });
    },
    fitLayerToBounds: (layerId, target = 'canvas') => commitScaleWithin(layerId, target, false),
    fillLayerToBounds: (layerId, target = 'canvas') => commitScaleWithin(layerId, target, true),
    rotateLayerByDegrees: (layerId, degrees) => {
      if (!Number.isFinite(degrees) || Math.abs(degrees) < 1e-6) {
        return;
      }

      const delta = degrees * DEG_TO_RAD;
      commitDocumentChange(layerRotateCommandLabel(degrees), (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || layer.type !== 'raster' || layerHasLockedAncestry(document, layer)) {
          return document;
        }

        const currentRotation = Number.isFinite(layer.rotation) ? layer.rotation : 0;
        return updateLayer(document, layer.id, (current) => layerContentRotatedTo(current, currentRotation + delta));
      });
    },
    setLayerSize: (layerId, size) => {
      if (!Number.isFinite(size.w) || !Number.isFinite(size.h) || size.w < 1 || size.h < 1) return;
      commitTransform('Resize layer', layerId, (layer) => {
        const current = layerContentSize(layer);
        if (Math.abs(current.w - size.w) < 1e-6 && Math.abs(current.h - size.h) < 1e-6) return layer;
        return layerContentSizedTo(layer, size);
      });
    },
    setLayerPlacement: (layerId, position, size, label = 'Place layer') => {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
      if (size && (!Number.isFinite(size.w) || !Number.isFinite(size.h) || size.w < 1 || size.h < 1)) return;
      commitTransform(label, layerId, (layer) => {
        const current = layerContentSize(layer);
        const sized = size && (Math.abs(current.w - size.w) >= 1e-6 || Math.abs(current.h - size.h) >= 1e-6)
          ? layerContentSizedTo(layer, size)
          : layer;
        return layerContentMovedTo(layerContentMovedTo(sized, 'x', position.x), 'y', position.y);
      });
    },
    setLayerCorner: (layerId, index, point) => {
      if (!Number.isInteger(index) || index < 0 || index > 3 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      commitTransform('Distort layer', layerId, (layer) => {
        const corners = layerContentCorners(layer);
        const old = corners[index]!;
        if (old.x === point.x && old.y === point.y) return layer;
        corners[index] = { x: point.x, y: point.y };
        return layerWithContentCorners(layer, corners) ?? layer;
      });
    },
    setLayerRotation: (layerId, rotation) => {
      if (!Number.isFinite(rotation)) {
        return;
      }

      commitTransform('Rotate layer', layerId, (layer) => Math.abs(layer.rotation - rotation) < 1e-6
        ? layer : layerContentRotatedTo(layer, rotation));
    },
  };
}
