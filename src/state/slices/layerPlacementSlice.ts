import { layerDocumentCorners } from '@/lib/layer/layerTransform';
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
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
  type LayerFitTarget,
} from '@/lib/layer/layerAlign';
import { layerMovedToOffset, layerRotatedTo, layerSizedTo, layerTransformSize, layerQuadFromCorners, layerQuadFittedTo } from '@/lib/layer/layerQuad';
import { updateLayer, type Document } from '@/model/Document';
import { findLayerById, layerSourceSize } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { DEG_TO_RAD, layerRotateCommandLabel } from '@/state/layerStateHelpers';

export interface LayerPlacementSliceState {
  document: Document | null;
}

export interface LayerPlacementSlice {
  setLayerOffset: (layerId: string, offset: Point) => void;
  alignLayer: (layerId: string | undefined, kind: LayerAlignKind, target?: LayerAlignTarget) => void;
  snapLayerToAnchor: (layerId: string | undefined, anchor: LayerAnchor, target?: LayerAlignTarget) => void;
  centerLayer: (layerId?: string, target?: LayerAlignTarget) => void;
  resetLayerTransform: (layerId?: string) => void;
  fitLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  fillLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  rotateLayerByDegrees: (layerId: string | undefined, degrees: number) => void;
  setLayerSize: (layerId: string, size: Size) => void;
  setLayerCorner: (layerId: string, index: number, point: Point) => void;
  setLayerRotation: (layerId: string, rotation: number) => void;
}

export interface LayerPlacementSlicePorts<State extends LayerPlacementSliceState> {
  get: () => State;
  /**
   * The store's history-commit core, narrowed to the label + pure document map shape
   * every placement action uses (guideSlice's precedent). None of the nine passes a
   * resource hook, a backup list or coalescing options, so the port is two parameters.
   */
  commitDocumentChange(label: string, buildNext: (document: Document) => Document): void;
}

export function createLayerPlacementSlice<State extends LayerPlacementSliceState>(ports: LayerPlacementSlicePorts<State>): LayerPlacementSlice {
  const { get, commitDocumentChange } = ports;

  return {
    setLayerOffset: (layerId, offset) => {
      if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
        return;
      }

      const nextOffset = {
        x: Math.round(offset.x),
        y: Math.round(offset.y),
      };

      commitDocumentChange('Move layer', (document) => {
        const layer = findLayerById(document.layers, layerId);

        if (!layer || layer.type !== 'raster' || layer.locked || layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layerId, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    alignLayer: (layerId, kind, target = 'canvas') => {
      const label = target === 'selection' ? SELECTION_LAYER_ALIGN_LABELS[kind] : LAYER_ALIGN_LABELS[kind];

      commitDocumentChange(label, (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = alignedLayerOffset(layer, bounds, kind);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    snapLayerToAnchor: (layerId, anchor, target = 'canvas') => {
      commitDocumentChange(layerAnchorLabel(anchor, target), (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = anchoredLayerOffset(layer, bounds, anchor);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    centerLayer: (layerId, target = 'canvas') => {
      commitDocumentChange(LAYER_CENTER_LABELS[target], (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = centeredLayerOffset(layer, bounds);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    resetLayerTransform: (layerId) => {
      commitDocumentChange('Reset layer transform', (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || layer.type !== 'raster' || layer.locked) {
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
            ...rest,
            offset: { x: 0, y: 0 },
            rotation: 0,
            size: { ...layerSourceSize(current) },
          };
        });
      });
    },
    fitLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = findLayerById(document?.layers, targetId) ?? null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !layer || layer.type !== 'raster' || layer.text || layer.locked || !bounds) {
        return;
      }

      if (layer.quad) {
        const next = layerQuadFittedTo(layer, bounds, false);
        if (next !== layer) commitDocumentChange(LAYER_FIT_LABELS[target], (current) => updateLayer(current, layer.id, () => next));
        return;
      }

      const fitted = fittedLayerRect(layer, bounds);

      if (!fitted) {
        return;
      }

      if (
        layer.offset.x === fitted.offset.x &&
        layer.offset.y === fitted.offset.y &&
        layer.size.w === fitted.size.w &&
        layer.size.h === fitted.size.h
      ) {
        return;
      }

      commitDocumentChange(LAYER_FIT_LABELS[target], (current) => updateLayer(current, layer.id, (candidate) => ({
        ...layerMovedToOffset(candidate, fitted.offset),
        size: fitted.size,
      })));
    },
    fillLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = findLayerById(document?.layers, targetId) ?? null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !layer || layer.type !== 'raster' || layer.text || layer.locked || !bounds) {
        return;
      }

      if (layer.quad) {
        const next = layerQuadFittedTo(layer, bounds, true);
        if (next !== layer) commitDocumentChange(LAYER_FILL_LABELS[target], (current) => updateLayer(current, layer.id, () => next));
        return;
      }

      const filled = filledLayerRect(layer, bounds);

      if (!filled) {
        return;
      }

      if (
        layer.offset.x === filled.offset.x &&
        layer.offset.y === filled.offset.y &&
        layer.size.w === filled.size.w &&
        layer.size.h === filled.size.h
      ) {
        return;
      }

      commitDocumentChange(LAYER_FILL_LABELS[target], (current) => updateLayer(current, layer.id, (candidate) => ({
        ...layerMovedToOffset(candidate, filled.offset),
        size: filled.size,
      })));
    },
    rotateLayerByDegrees: (layerId, degrees) => {
      if (!Number.isFinite(degrees) || Math.abs(degrees) < 1e-6) {
        return;
      }

      const delta = degrees * DEG_TO_RAD;
      commitDocumentChange(layerRotateCommandLabel(degrees), (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = findLayerById(document.layers, targetId) ?? null;

        if (!layer || layer.type !== 'raster' || layer.locked) {
          return document;
        }

        const currentRotation = Number.isFinite(layer.rotation) ? layer.rotation : 0;
        return updateLayer(document, layer.id, (current) => layerRotatedTo(current, currentRotation + delta));
      });
    },
    setLayerSize: (layerId, size) => {
      if (!Number.isFinite(size.w) || !Number.isFinite(size.h) || size.w < 1 || size.h < 1) return;
      commitDocumentChange('Resize layer', (document) => {
        const layer = findLayerById(document.layers, layerId);
        if (!layer || layer.type !== 'raster' || layer.locked) return document;
        const current = layerTransformSize(layer);
        if (Math.abs(current.w - size.w) < 1e-6 && Math.abs(current.h - size.h) < 1e-6) return document;
        const next = layerSizedTo(layer, size);
        return next === layer ? document : updateLayer(document, layerId, () => next);
      });
    },
    setLayerCorner: (layerId, index, point) => {
      if (!Number.isInteger(index) || index < 0 || index > 3 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      commitDocumentChange('Distort layer', (document) => {
        const layer = findLayerById(document.layers, layerId);
        if (!layer || layer.type !== 'raster' || layer.locked) return document;
        const corners = layerDocumentCorners(layer);
        const old = corners[index]!;
        if (old.x === point.x && old.y === point.y) return document;
        const quad = layerQuadFromCorners(corners.map((corner, i) => i === index ? point : corner));
        return quad ? updateLayer(document, layerId, (current) => ({ ...current, quad })) : document;
      });
    },
    setLayerRotation: (layerId, rotation) => {
      if (!Number.isFinite(rotation)) {
        return;
      }

      commitDocumentChange('Rotate layer', (document) => {
        const layer = findLayerById(document.layers, layerId);

        if (!layer || layer.type !== 'raster' || layer.locked || Math.abs(layer.rotation - rotation) < 1e-6) {
          return document;
        }

        return updateLayer(document, layerId, (current) => layerRotatedTo(current, rotation));
      });
    },
  };
}
