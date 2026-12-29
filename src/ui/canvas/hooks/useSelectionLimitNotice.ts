import { useMemo, useRef, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { ToolId } from '@/model/toolRegistry';
import { selectionBoundsInWindow, type PointShape, type Selection } from '@/model/Selection';
import { hasPendingRasterCommit, useEditorStore, type EditorState } from '@/state/editorStore';
import { mirrorPoints, type RadialSymmetryOptions, type SymmetryMode } from '@/tools/paint/symmetry';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';

/** How often a release looks whether a large photo's stroke has reached History. */
const LANDING_POLL_MS = 30;

/** False at 0% Opacity, Exposure, Rate or Strength, where Deselect would not help: the tool speaks for itself there. */
export function strokeHasStrength(tool: ToolId, options: EditorState['toolOptions']): boolean {
  if (tool === 'liquify') return options.liquifyStrength > 0;
  const rate = tool === 'dodgeBurn' ? options.dodgeBurnExposure : tool === 'sponge' ? options.spongeRate
    : tool === 'blurSharpen' ? options.blurSharpenRate : tool === 'smudge' ? options.smudgeRate : 100;
  return rate > 0 && options.brushOpacity > 0;
}

/** True when any selected pixel lies under a round dab. Document pixels. */
export function dabReachesSelection(selection: Selection, center: PointShape, radius: number): boolean {
  const { bounds, data, width, height } = selection;
  // A dab under a pixel wide still paints the pixel it is in.
  const reach = Math.max(1, radius);
  if (!bounds || center.x + reach < bounds.x || center.y + reach < bounds.y
    || center.x - reach >= bounds.x + bounds.w || center.y - reach >= bounds.y + bounds.h) return false;
  const top = Math.max(0, Math.floor(center.y - reach));
  const bottom = Math.min(height, Math.ceil(center.y + reach));
  for (let y = top; y < bottom; y += 1) {
    const dy = Math.max(0, Math.abs(y + 0.5 - center.y) - 0.5);
    const half = Math.sqrt(Math.max(0, reach * reach - dy * dy));
    if (selectionBoundsInWindow(width, data, Math.floor(center.x - half), Math.ceil(center.x + half), y, y + 1)) return true;
  }
  return false;
}

/** The stroke sessions' common ground, and the symmetry only Brush, Pencil and Eraser strokes carry. */
export interface WatchedStroke {
  readonly pointerId: number;
  readonly straightSegment?: boolean;
  readonly symmetryMode?: SymmetryMode;
  readonly radialSymmetry?: RadialSymmetryOptions;
}

/** One stroke as it was drawn, from its press on. Document pixels. */
export interface Watch {
  readonly stroke: WatchedStroke;
  readonly document: Document;
  readonly selection: Selection | null;
  readonly history: unknown;
  readonly target: EditorState['activeEditTarget'];
  /** The tool only changes pixels that are there, so on an empty layer the stroke does nothing. */
  readonly needsPixels: boolean;
  readonly points: PointShape[];
  readonly radius: number;
  readonly strong: boolean;
  last: PointShape;
  /** Some of the stroke was over the photo, so without the selection it would have painted. */
  overPhoto: boolean;
  reached: boolean;
}

export interface SelectionLimitNotice {
  /** After a press: `stroke` is the paint session it started, if any. */
  readonly press: (stroke: WatchedStroke | null, point: PointShape, diameter: number, strong: boolean) => void;
  /** `point` is where the stroke went, which Shift can hold on a line the pointer has left. */
  readonly move: (pointerId: number, point: PointShape) => void;
  /** After a release: says the selection is why, once the finished stroke has changed no pixel and never met it. */
  readonly release: (pointerId: number, finished: boolean) => void;
  /** A fill: `blocked` when only the selection kept it from painting. */
  readonly fill: (document: Document, blocked: boolean) => void;
}

/**
 * Says that a selection limits painting when a stroke or fill falls wholly outside it, which otherwise looks
 * like a dead tool. Once per selection, until some paint lands: the next strokes are quiet.
 * A stroke that changed nothing for want of pixels goes to `emptyLayerStroke`, which loads with the first one.
 */
export function useSelectionLimitNotice(showToast: ShowNotification, compositorRef: RefObject<Compositor | null>): SelectionLimitNotice {
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  return useMemo(() => {
    let watch = null as Watch | null;
    let toldAbout = null as string | null;
    let judge = null as Promise<typeof import('./emptyLayerStroke')> | null;
    /** The end of the last stroke, where a Shift-click line starts. */
    let lineStart = null as PointShape | null;

    const settle = (document: Document, blocked: boolean) => {
      const selection = document.selection;
      if (!selection || !blocked) {
        toldAbout = null;
        return;
      }
      if (toldAbout === selection.id) return;
      toldAbout = selection.id;
      showToastRef.current(paintStrokeCopy.selectionLimitsPainting, 'info', {
        label: paintStrokeCopy.deselect,
        run: () => {
          const live = useEditorStore.getState();
          if (live.document?.id === document.id && live.document.selection) live.selectNone();
        },
      }, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey: 'selection-limit', untilNextEdit: true });
    };

    const extend = (current: Watch, to: PointShape) => {
      const from = current.last;
      current.last = to;
      if (current.needsPixels) current.points.push(to);
      const { document, radius, selection, stroke } = current;
      if (current.reached || !selection) return;
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)));
      const axis = { cx: document.width / 2, cy: document.height / 2 };
      for (let step = 1; step <= steps && !current.reached; step += 1) {
        const x = from.x + (to.x - from.x) * step / steps;
        const y = from.y + (to.y - from.y) * step / steps;
        current.overPhoto ||= x > -radius && y > -radius && x < document.width + radius && y < document.height + radius;
        current.reached = [{ x, y }, ...mirrorPoints({ x, y }, stroke.symmetryMode ?? 'off', axis, stroke.radialSymmetry)]
          .some((point) => dabReachesSelection(selection, point, radius));
      }
    };

    return {
      press: (stroke, point, diameter, strong) => {
        watch = null;
        const { activeEditTarget: target, activeTool, document, history } = useEditorStore.getState();
        if (!stroke || !document) return;
        const start = stroke.straightSegment && lineStart ? lineStart : point;
        watch = {
          stroke, document, selection: document.selection, history, radius: diameter / 2, strong, target,
          needsPixels: TOOL_CANVAS[activeTool].changesPixels && !TOOL_CANVAS[activeTool].paintsOnEmptyLayer,
          points: [start], last: start, overPhoto: false, reached: false,
        };
        extend(watch, start);
        extend(watch, point);
      },
      move: (pointerId, point) => {
        // A Shift-click line has both its ends at the press; later movement paints nothing.
        if (watch?.stroke.pointerId === pointerId && !watch.stroke.straightSegment) extend(watch, point);
      },
      release: (pointerId, finished) => {
        const ended = watch;
        if (ended?.stroke.pointerId !== pointerId) return;
        watch = null;
        lineStart = ended.last;
        const mayBeLimited = ended.reached || ended.overPhoto;
        if (!finished || !ended.strong || !(mayBeLimited || ended.needsPixels)) return;
        // The pixels decide: a large photo's stroke reaches History a little after the release.
        const land = () => {
          if (hasPendingRasterCommit()) {
            setTimeout(land, LANDING_POLL_MS);
            return;
          }
          const live = useEditorStore.getState();
          if (live.document?.id !== ended.document.id) return;
          const isUnchanged = live.history === ended.history;
          if (mayBeLimited) settle(ended.document, !ended.reached && isUnchanged);
          // The judge, once it is here, also hears of strokes that landed: it then forgets that it told the layer.
          if (!ended.needsPixels || !(isUnchanged || judge)) return;
          judge ??= import('./emptyLayerStroke');
          void judge.then(({ judgeStroke }) => { judgeStroke(ended, compositorRef.current, showToastRef.current); }).catch(() => { judge = null; });
        };
        land();
      },
      fill: settle,
    };
  }, [compositorRef]);
}
