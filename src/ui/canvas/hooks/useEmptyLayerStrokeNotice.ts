import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import { activeLayerOf } from '@/model/Layer';
import type { PointShape } from '@/model/Selection';
import type { ToolId } from '@/model/toolRegistry';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

import type { FinishedStroke } from './emptyLayerStroke';
import type { SelectionLimitNotice, WatchedStroke } from './useSelectionLimitNotice';

/** How often a release looks whether a large photo's stroke has reached History. */
const LANDING_POLL_MS = 30;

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
 * Here the stroke is only written down; `emptyLayerStroke` judges it, and loads after one that changed nothing.
 */
export function useEmptyLayerStrokeNotice(
  showToast: ShowNotification,
  compositorRef: MutableRefObject<Compositor | null>,
  selectionLimit?: Pick<SelectionLimitNotice, 'press' | 'move' | 'release'>,
): EmptyLayerStrokeNotice {
  const portsRef = useRef({ selectionLimit, showToast });
  portsRef.current = { selectionLimit, showToast };
  const aliveRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  return useMemo(() => {
    let watch = null as (FinishedStroke & { readonly points: PointShape[] }) | null;
    /** `${documentId}:${layerId}` keys already told while still empty. */
    const toldLayers = new Set<string>();
    /** The end of the last watched stroke, where a Shift-click line starts. */
    let lineStart = null as PointShape | null;

    const land = (ended: FinishedStroke) => {
      if (!aliveRef.current) return;
      if (hasPendingRasterCommit()) {
        setTimeout(land, LANDING_POLL_MS, ended);
        return;
      }
      const key = `${ended.document.id}:${ended.layerId}`;
      if (useEditorStore.getState().history !== ended.history) toldLayers.delete(key);
      else if (!toldLayers.has(key)) {
        void import('./emptyLayerStroke').then(({ tellEmptyLayer }) => {
          if (aliveRef.current) tellEmptyLayer(ended, toldLayers, compositorRef.current, portsRef.current.showToast);
        }).catch(() => undefined);
      }
    };

    return {
      press: (stroke, tool, point, diameter, strong) => {
        portsRef.current.selectionLimit?.press(stroke, point, diameter, strong);
        watch = null;
        if (!stroke || !strong || !TOOL_CANVAS[tool].changesPixels || TOOL_CANVAS[tool].paintsOnEmptyLayer) return;
        const { activeEditTarget, document, history } = useEditorStore.getState();
        const layer = activeLayerOf(document);
        if (!document || !layer) return;
        watch = {
          stroke, document, history, layerId: layer.id, radius: diameter / 2,
          onMask: activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id && layer.hasMask === true,
          points: [stroke.straightSegment && lineStart ? lineStart : point, point],
        };
      },
      move: (pointerId, point) => {
        portsRef.current.selectionLimit?.move(pointerId, point);
        if (watch?.stroke.pointerId === pointerId && !watch.stroke.straightSegment) watch.points.push(point);
      },
      release: (pointerId, finished) => {
        portsRef.current.selectionLimit?.release(pointerId, finished);
        const ended = watch;
        if (ended?.stroke.pointerId !== pointerId) return;
        watch = null;
        lineStart = ended.points.at(-1)!;
        if (finished) land(ended);
      },
    };
  }, [compositorRef]);
}
