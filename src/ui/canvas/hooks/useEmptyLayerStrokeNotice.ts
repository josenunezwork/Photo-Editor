import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { activeLayerOf, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { PointShape, Selection } from '@/model/Selection';
import type { ToolId } from '@/model/toolRegistry';
import { hasPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { mirrorPoints } from '@/tools/paint/symmetry';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

import { emptyLayerRefusal } from './paintRefusal';
import { dabReachesSelection, type SelectionLimitNotice, type WatchedStroke } from './useSelectionLimitNotice';

/** How often a release looks whether a large photo's stroke has reached History. */
const LANDING_POLL_MS = 30;

/**
 * True when `layer` is confirmed to hold zero visible pixels. Returns false on
 * a cut-out piece, a non-raster layer, a lost graphics context, or any read the
 * graphics card could not complete — never blaming an empty layer without proof.
 */
export function isRasterLayerEmpty(
  layer: Layer,
  bridge: LayerResourceBridge | null,
  compositor: Pick<Compositor, 'isContextLost' | 'layerPixelBoundsAreKnown'> | null,
): boolean {
  if (layer.type !== 'raster' || layer.text || layer.vector || layer.smartObject) return false;
  if (compositor?.isContextLost?.() === true) return false;
  if (bridge?.readLayerPixelBounds) {
    const bounds = bridge.readLayerPixelBounds(layer);
    if (bounds !== null) return false;
    return compositor?.layerPixelBoundsAreKnown ? compositor.layerPixelBoundsAreKnown(layer) : true;
  }
  const histogram = bridge?.captureHistogram?.(layer);
  return histogram !== null && histogram !== undefined && histogram.sampleCount === 0;
}

/** True when a round dab in document pixels overlaps the layer's source rectangle. */
function pointReachesLayer(layer: Layer, point: PointShape, radius: number): boolean {
  const local = tryDocumentToSourcePoint(layer, point);
  if (!local || !Number.isFinite(local.x) || !Number.isFinite(local.y)) return false;
  const { w, h } = layerSourceSize(layer);
  const rx = Math.max(1, radius * (w / Math.max(1, layer.size.w)));
  const ry = Math.max(1, radius * (h / Math.max(1, layer.size.h)));
  return local.x > -rx && local.y > -ry && local.x < w + rx && local.y < h + ry;
}

interface Watch {
  readonly stroke: WatchedStroke;
  readonly document: Document;
  readonly layerId: string;
  readonly selection: Selection | null;
  readonly history: unknown;
  readonly radius: number;
  last: PointShape;
  overLayer: boolean;
  reachedSelection: boolean;
}

export interface EmptyLayerStrokeNotice {
  /** After a press: watches tools that only change existing pixels on a raster layer. */
  readonly press: (stroke: WatchedStroke | null, tool: ToolId, point: PointShape, diameter: number, strong: boolean) => void;
  /** `point` is where the stroke went, which Shift can hold on a line the pointer has left. */
  readonly move: (pointerId: number, point: PointShape) => void;
  /** After a release: says once per layer why a no-op stroke on an empty layer changed nothing. */
  readonly release: (pointerId: number, finished: boolean) => void;
}

/**
 * Tells a person why Smudge, Eraser, Dodge/Burn, Sponge, Blur/Sharpen, History Brush
 * or Liquify changed nothing after a stroke on an empty layer, once per layer. A stroke
 * on a layer that already has pixels (such as beside a cut-out piece) stays quiet.
 */
export function useEmptyLayerStrokeNotice(
  showToast: ShowNotification,
  compositorRef: MutableRefObject<Compositor | null>,
  selectionLimit?: Pick<SelectionLimitNotice, 'press' | 'move' | 'release'>,
): EmptyLayerStrokeNotice {
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const selectionLimitRef = useRef(selectionLimit);
  selectionLimitRef.current = selectionLimit;
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposedRef = useRef(false);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, []);

  return useMemo(() => {
    let watch = null as Watch | null;
    /** `${documentId}:${layerId}` keys already told while still empty. */
    const toldLayers = new Set<string>();
    /** The end of the last watched stroke, where a Shift-click line starts. */
    let lineStart = null as PointShape | null;

    const extend = (current: Watch, layer: Layer, to: PointShape) => {
      const from = current.last;
      current.last = to;
      if (current.overLayer && current.reachedSelection) return;
      const { document, radius, selection, stroke } = current;
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)));
      const axis = { cx: document.width / 2, cy: document.height / 2 };
      for (let step = 1; step <= steps && !(current.overLayer && current.reachedSelection); step += 1) {
        const x = from.x + (to.x - from.x) * step / steps;
        const y = from.y + (to.y - from.y) * step / steps;
        const points = [{ x, y }, ...mirrorPoints({ x, y }, stroke.symmetryMode ?? 'off', axis, stroke.radialSymmetry)];
        if (!current.overLayer) current.overLayer = points.some((p) => pointReachesLayer(layer, p, radius));
        if (selection && !current.reachedSelection) {
          current.reachedSelection = points.some((p) => dabReachesSelection(selection, p, radius));
        }
      }
    };

    return {
      press: (stroke, tool, point, diameter, strong) => {
        selectionLimitRef.current?.press(stroke, point, diameter, strong);
        watch = null;
        if (!stroke || !strong || !TOOL_CANVAS[tool].changesPixels || TOOL_CANVAS[tool].paintsOnEmptyLayer) return;
        const { activeEditTarget, document, history } = useEditorStore.getState();
        const layer = activeLayerOf(document);
        if (!document || !layer || layer.type !== 'raster' || layer.text || layer.vector || layer.smartObject) return;
        if (activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id && layer.hasMask) return;
        const start = stroke.straightSegment && lineStart ? lineStart : point;
        watch = {
          stroke,
          document,
          layerId: layer.id,
          selection: document.selection,
          history,
          radius: diameter / 2,
          last: start,
          overLayer: false,
          reachedSelection: document.selection === null,
        };
        extend(watch, layer, start);
        extend(watch, layer, point);
      },
      move: (pointerId, point) => {
        selectionLimitRef.current?.move(pointerId, point);
        if (watch?.stroke.pointerId !== pointerId || watch.stroke.straightSegment) return;
        const layer = findLayerById(watch.document.layers, watch.layerId);
        if (layer) extend(watch, layer, point);
      },
      release: (pointerId, finished) => {
        selectionLimitRef.current?.release(pointerId, finished);
        const ended = watch;
        if (ended?.stroke.pointerId !== pointerId) return;
        watch = null;
        lineStart = ended.last;
        if (!finished || !ended.overLayer || !ended.reachedSelection) return;

        const land = () => {
          pendingTimerRef.current = null;
          if (disposedRef.current) return;
          if (hasPendingRasterCommit()) {
            pendingTimerRef.current = setTimeout(land, LANDING_POLL_MS);
            return;
          }
          const live = useEditorStore.getState();
          if (!live.document || live.document.id !== ended.document.id) return;
          const key = `${ended.document.id}:${ended.layerId}`;
          if (live.history !== ended.history) {
            toldLayers.delete(key);
            return;
          }
          if (live.document.activeLayerId !== ended.layerId || toldLayers.has(key)) return;
          const liveLayer = findLayerById(live.document.layers, ended.layerId);
          if (!liveLayer) return;
          const compositor = compositorRef.current;
          if (!isRasterLayerEmpty(liveLayer, live.resourceBridge, compositor)) return;
          toldLayers.add(key);
          const notice = emptyLayerRefusal(
            live.document,
            liveLayer,
            (candidate) => isRasterLayerEmpty(candidate, live.resourceBridge, compositor),
          );
          showToastRef.current(notice.message, 'info', notice.action, undefined, {
            ...operationNotificationPolicy(live.document.id, 'info'),
            replaceKey: 'empty-layer-stroke',
            untilNextEdit: true,
          });
        };
        land();
      },
    };
  }, [compositorRef]);
}
