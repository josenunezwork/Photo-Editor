import { useSyncExternalStore } from 'react';

import { layerContentCorners, textLayerFrameCorners } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { readyShapeDrawings } from '@/lib/vector/readyShapeDrawings';
import type { ReadyShapeGrip } from '@/lib/vector/readyShapes';
import { hitCornerGrip } from '@/lib/vector/rectCorners';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import type { EditorState } from '@/state/editorStore';

import {
  hitTransformHandle, quadCentroid, transformRotateHandles, TRANSFORM_HIT_RADIUS,
  type LocalPoint, type TransformCorners, type TransformHandle,
} from './geometry/rectTransform';
import { activeUnlockedRasterLayer } from './hooks/toolPressBlock';

/** The active shape under the Shape tool, or the active words under Text: the thing just made, still in the hand. */
export interface MadeFrame {
  readonly corners: TransformCorners;
  readonly layer: Layer;
  /** What the frame offers. Words are scaled evenly or turned; stretching them one way is left to Free Transform. */
  readonly marks: FrameMarks;
}

export interface FrameMarks {
  readonly corners: boolean;
  /** The sides that stretch. */
  readonly sides: readonly number[];
  /** The mark in the middle that moves the shape. */
  readonly middle: boolean;
  /** A ready shape's own handles, on the photo: a bubble's tail, a star's points. */
  readonly shapeGrips?: readonly ReadyShapeGrip[];
}

const ALL_SIDES = [0, 1, 2, 3] as const;
export const TRANSFORM_MARKS: FrameMarks = { corners: true, sides: ALL_SIDES, middle: false };
/** Under this on screen a side has no room for two corners, as on a level line: only the ends are left. */
const THIN_PX = 20;
/** A shape this small moves from anywhere inside; a larger one from its middle, so another can be drawn on top of it. */
const SMALL_PX = 72;
const MIDDLE_REACH_PX = 28;

const sideLength = (corners: TransformCorners, side: number): number => {
  const a = corners[side]!, b = corners[(side + 1) % 4]!;
  return Math.hypot(b.x - a.x, b.y - a.y);
};

/** A shape layer whose frame was dismissed by picking another shape kind, with the kind that re-attaches it. */
export interface DetachedShapeFrame {
  readonly layerId: string;
  readonly kind: string;
}

let detachedShape: DetachedShapeFrame | null = null;
const detachListeners = new Set<() => void>();

function notifyDetach(): void {
  for (const listener of [...detachListeners]) listener();
}

export function detachShapeFrame(layerId: string, kind: string): void {
  if (detachedShape?.layerId === layerId && detachedShape.kind === kind) return;
  detachedShape = { layerId, kind };
  notifyDetach();
}

export function clearDetachedShapeFrame(): void {
  if (!detachedShape) return;
  detachedShape = null;
  notifyDetach();
}

/** Another kind is for the next drag, so the shape in its frame steps aside. `from`, picked again, brings the frame back. */
export function changeShapeKind(framed: Layer | null, from: string, to: string): void {
  if (framed && to !== from) detachShapeFrame(framed.id, from);
  else if (detachedShape?.kind === to) clearDetachedShapeFrame();
}

/** The editor store does not hold which frame was let go, so whoever draws or reads the frame asks here too. */
export function useDetachedShapeFrame(): DetachedShapeFrame | null {
  return useSyncExternalStore(
    (listener) => { detachListeners.add(listener); return () => { detachListeners.delete(listener); }; },
    () => detachedShape,
  );
}

function layerInHand(document: EditorDocument | null, activeTool: ToolId, selectedLayerIds: readonly string[]): Layer | null {
  if (!document || (activeTool !== 'shape' && activeTool !== 'text') || selectedLayerIds.length > 1) return null;
  const layer = activeUnlockedRasterLayer(document);
  if (activeTool === 'shape' && layer && detachedShape?.layerId === layer.id) return null;
  return layer && (activeTool === 'shape' ? layer.vector : layer.text) && layerHasVisibleAncestry(document, layer) ? layer : null;
}

export function madeFrame(document: EditorDocument | null, activeTool: ToolId, selectedLayerIds: readonly string[], zoom: number): MadeFrame | null {
  const layer = layerInHand(document, activeTool, selectedLayerIds);
  if (!layer) return null;
  if (activeTool === 'text') return { corners: textLayerFrameCorners(layer), layer, marks: { corners: true, sides: [], middle: false } };
  const corners = layerContentCorners(layer);
  const across = sideLength(corners, 0) * zoom, down = sideLength(corners, 1) * zoom;
  const thin = Math.min(across, down) < THIN_PX && Math.max(across, down) >= THIN_PX * 2;
  const shapeGrips = layer.vector?.shapes.length === 1 && layer.vector.shapes[0]!.ready
    ? readyShapeDrawings()?.readyShapeGrips(layer, layer.vector, zoom) ?? [] : [];
  return {
    corners, layer,
    marks: {
      ...(thin ? { corners: false, sides: across < down ? [0, 2] : [1, 3], middle: false }
        : { corners: true, sides: ALL_SIDES, middle: Math.min(across, down) >= SMALL_PX }),
      ...(shapeGrips.length > 0 ? { shapeGrips } : {}),
    },
  };
}

/** The layer in the frame, for the keys and the options row. Quick Mask and a mask edit act on something else. */
export function framedLayer({ activeEditTarget, activeTool, document, quickMaskActive, selectedLayerIds }: Pick<EditorState,
  'activeEditTarget' | 'activeTool' | 'document' | 'quickMaskActive' | 'selectedLayerIds'>): Layer | null {
  return quickMaskActive || activeEditTarget?.kind === 'mask' ? null : layerInHand(document, activeTool, selectedLayerIds);
}

/** The ready shape's own handle here. It lies inside the frame, so it goes before the frame's marks. */
export function hitShapeGrip({ marks }: MadeFrame, point: LocalPoint, zoom: number): ReadyShapeGrip | null {
  return hitCornerGrip(marks.shapeGrips ?? [], point, 7 / zoom);
}

/** What a press here takes hold of; null leaves the press to the tool, which draws or types. */
export function hitMadeFrame(made: MadeFrame, point: LocalPoint, zoom: number, altKey: boolean): TransformHandle | null {
  if (hitShapeGrip(made, point, zoom)) return null;
  const { corners, layer, marks } = made;
  const hit = hitTransformHandle(corners, point, zoom);
  if (hit.kind === 'rotate') {
    const turns = transformRotateHandles(corners, zoom);
    const drawn = turns.findIndex((mark, index) => (marks.corners || index % 2 === 0)
      && Math.hypot(point.x - mark.x, point.y - mark.y) * zoom <= TRANSFORM_HIT_RADIUS.rotate);
    return drawn < 0 ? null : { kind: 'rotate', index: drawn };
  }
  if (!marks.corners) {
    // A line is narrower than its handles, so whichever end is close takes the press and the rest of it moves the line.
    const end = marks.sides.find((side) => {
      const a = corners[side]!, b = corners[(side + 1) % 4]!;
      return Math.hypot(point.x - (a.x + b.x) / 2, point.y - (a.y + b.y) / 2) * zoom <= TRANSFORM_HIT_RADIUS.corner;
    });
    return end === undefined ? { kind: 'body', index: 0 } : { kind: 'edge', index: end };
  }
  if (hit.kind === 'edge' && !marks.sides.includes(hit.index)) return { kind: 'body', index: 0 };
  if (hit.kind !== 'body') return hit;
  // Inside words a press is a caret; inside a shape Option still draws a new one from the middle out.
  if (layer.text || altKey) return null;
  if (!marks.middle) return hit;
  const middle = quadCentroid(corners);
  return Math.hypot(point.x - middle.x, point.y - middle.y) * zoom <= MIDDLE_REACH_PX ? hit : null;
}

/** The words whose frame holds this point. A press beside the letters but inside their box types there, not on new text. */
export function madeTextAt(document: EditorDocument, selectedLayerIds: readonly string[], point: LocalPoint, zoom: number): Layer | null {
  const made = madeFrame(document, 'text', selectedLayerIds, zoom);
  return made && hitTransformHandle(made.corners, point, zoom).kind === 'body' ? made.layer : null;
}
