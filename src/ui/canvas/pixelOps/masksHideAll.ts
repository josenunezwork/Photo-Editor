import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import type { RectShape } from '@/model/Selection';

import { readSeenDocument } from './seenPixels';

/**
 * Whether masks, its own or those of its groups, hide all that the layer holds in `rect` where `selected` answers above 0.
 * False without a mask, and where the canvas cannot read just now. Apart from `seenPixels`, which loads at start-up.
 */
export function masksHideAll(document: Document, layerId: string, rect: RectShape, selected: (x: number, y: number) => number): boolean {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer])), line = new Set<string>();
  for (let id: string | null = layerId; id !== null && !line.has(id); id = byId.get(id)?.parentId ?? null) line.add(id);
  if (![...line].some((id) => byId.get(id)?.hasMask && byId.get(id)?.maskEnabled)) return false;
  // Alone and without its shadow; how strongly it shows is no matter of the masks.
  const layers = document.layers.map((layer) => (line.has(layer.id)
    ? { ...layer, opacity: 1, clipToBelow: false, styles: [], blendIf: undefined } : { ...layer, visible: false }));
  const read = readSeenDocument({ ...document, layers, selection: null, revision: nextTransientRenderRevision(0) }, rect);
  if (!read || read.width !== rect.w || read.height !== rect.h) return false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (read.data[(y * rect.w + x) * 4 + 3]! > 0 && selected(rect.x + x, rect.y + y) > 0) return false;
  }
  return true;
}
