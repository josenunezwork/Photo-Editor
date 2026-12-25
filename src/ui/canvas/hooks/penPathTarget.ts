import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { penOnPath, type PenOnPath } from '@/lib/vector/penOnPath';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { VECTOR_GRAB_RADIUS_SCREEN_PX } from '@/ui/canvas/overlay/hoveredHandle';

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
