import type { Compositor } from '@/engine/Compositor';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { Point } from '@/model/types';
import { pixelBoxIsKnown } from '@/ui/canvas/keptPixelBounds';

import { moveOutlines } from './gestureGeometry';

const shown = new WeakMap<Compositor, Map<string, Point[][]>>();
const measuring = new WeakMap<Compositor, Set<string>>();

/**
 * The outlines a frame draws round the things named. Where the visible pixels of a layer lie is asked of the graphics
 * card, which answers a large photo only after all its other work; so a frame never asks. It shows what it showed there
 * before, has the box measured once the card is idle, and `redraw` then brings the frame that shows it.
 */
export function shownOutlines(renderer: Compositor, document: Document, layerIds: readonly string[], redraw: () => void): Point[][] {
  const last = shown.get(renderer) ?? new Map<string, Point[][]>(), busy = measuring.get(renderer) ?? new Set<string>();
  shown.set(renderer, last);
  measuring.set(renderer, busy);
  return layerIds.flatMap((id) => {
    const key = `${document.id}:${id}`, ids = getLayerAndDescendantIds(document, id);
    const unknown = document.layers.filter((layer) => ids.has(layer.id) && !layer.text && !layer.vector && !pixelBoxIsKnown(renderer, layer));
    if (unknown.length === 0) {
      const outlines = moveOutlines(document, [id]);
      if (last.size > 200) last.clear();
      last.set(key, outlines);
      return outlines;
    }
    for (const layer of unknown) {
      if (busy.has(layer.id)) continue;
      busy.add(layer.id);
      void renderer.whenGpuIdle().then(() => { renderer.readLayerPixelBounds(layer); }).catch(() => undefined)
        // A box the card refused is asked for again by the next frame there is a reason for, not by one of its own.
        .finally(() => { busy.delete(layer.id); if (pixelBoxIsKnown(renderer, layer)) redraw(); });
    }
    return last.get(key) ?? [];
  });
}
