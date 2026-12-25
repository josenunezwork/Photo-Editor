import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { deleteVectorAnchor } from '@/lib/vector/vectorPathEdit';
import { continuedPenDraft, continuedVectorContent, insertVectorAnchor, penOnPath, type PenContinuation, type PenOnPath } from '@/lib/vector/penOnPath';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorPath } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { VECTOR_GRAB_RADIUS_SCREEN_PX } from '@/ui/canvas/overlay/hoveredHandle';
import type { PenInteraction } from './interactionTypes';

/** How near the outline a Pen press puts a point in it. */
const PEN_LINE_REACH_SCREEN_PX = 4;

/** The active layer's own path under the Pen, and what a press there does; null where a press starts a new path. */
export function penPathTarget(document: Document | null, point: Point, zoom: number): { readonly layer: Layer; readonly onPath: PenOnPath } | null {
  const layer = activeLayerOf(document);
  if (!document || !layer?.vector || layerHasLockedAncestry(document, layer) || !layerHasVisibleAncestry(document, layer)) return null;
  const onPath = penOnPath(layer, point, VECTOR_GRAB_RADIUS_SCREEN_PX / zoom, PEN_LINE_REACH_SCREEN_PX / zoom);
  return onPath && { layer, onPath };
}

export const PEN_HOVER_CURSOR: Readonly<Record<PenOnPath['kind'], string>> = {
  add: 'cursor-select-add', remove: 'cursor-select-subtract', continue: 'cursor-path-end',
};

type PenPress = { readonly kind: 'edited' | 'blocked' } | { readonly kind: 'draft'; readonly draft: NonNullable<ReturnType<typeof continuedPenDraft>> };

/** A Pen press with no path in hand: works on the path under it, or null where it starts a new one. */
export function pressPenOnPath(document: Document | null, point: Point, zoom: number): PenPress | null {
  const target = penPathTarget(document, point, zoom);
  if (!target?.layer.vector) return null;
  const { layer, layer: { vector }, onPath } = target;
  if (onPath.kind === 'continue') {
    const draft = continuedPenDraft(layer, onPath.ref);
    return draft ? { kind: 'draft', draft } : { kind: 'edited' };
  }
  const next = onPath.kind === 'add' ? insertVectorAnchor(vector, onPath.ref, onPath.t) : deleteVectorAnchor(vector, onPath.ref);
  if (!next) return { kind: 'blocked' };
  useEditorStore.getState().updateVectorContent(layer.id, next, onPath.kind === 'add' ? 'Add anchor' : 'Delete anchor');
  return { kind: 'edited' };
}

/** Puts a path that was gone on with back into its layer. Refused leaves the layer as it was; gone means the path is no longer there. */
export function writeContinuedPath(continues: PenContinuation, session: PenInteraction, path: VectorPath | null): 'written' | 'refused' | 'gone' {
  const live = () => useEditorStore.getState().document?.layers.find((layer) => layer.id === continues.layerId) ?? null;
  const before = live()?.vector;
  const next = continuedVectorContent(live(), continues, path, session.anchors);
  if (!next) return 'gone';
  if (next === before) return 'written';
  useEditorStore.getState().updateVectorContent(continues.layerId, next, session.closed ? 'Close path' : 'Continue path');
  return live()?.vector === before ? 'refused' : 'written';
}
