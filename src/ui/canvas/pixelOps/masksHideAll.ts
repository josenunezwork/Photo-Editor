import type { ReadbackPixels } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import type { RectShape } from '@/model/Selection';

import { readSeenDocument, readSeenDocumentAsync } from './seenPixels';

function maskedDocumentForLayer(document: Document, layerId: string): Document | null {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer])), line = new Set<string>();
  for (let id: string | null = layerId; id !== null && !line.has(id); id = byId.get(id)?.parentId ?? null) line.add(id);
  if (![...line].some((id) => byId.get(id)?.hasMask && byId.get(id)?.maskEnabled)) return null;
  // Alone and without its shadow; how strongly it shows is no matter of the masks.
  const layers = document.layers.map((layer) => (line.has(layer.id)
    ? { ...layer, opacity: 1, clipToBelow: false, styles: [], blendIf: undefined } : { ...layer, visible: false }));
  return { ...document, layers, selection: null, revision: nextTransientRenderRevision(0) };
}

function readHidesSelected(read: ReadbackPixels | null, rect: RectShape, selected: (x: number, y: number) => number): boolean {
  if (!read || read.width !== rect.w || read.height !== rect.h) return false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (read.data[(y * rect.w + x) * 4 + 3]! > 0 && selected(rect.x + x, rect.y + y) > 0) return false;
  }
  return true;
}

/**
 * Whether masks, its own or those of its groups, hide all that the layer holds in `rect` where `selected` answers above 0.
 * False without a mask, and where the canvas cannot read just now. Apart from `seenPixels`, which loads at start-up.
 */
export function masksHideAll(document: Document, layerId: string, rect: RectShape, selected: (x: number, y: number) => number): boolean {
  const masked = maskedDocumentForLayer(document, layerId);
  return masked ? readHidesSelected(readSeenDocument(masked, rect), rect, selected) : false;
}

/** Async sister of {@link masksHideAll}: uses the lent PBO composite reader when available. */
export async function masksHideAllAsync(
  document: Document, layerId: string, rect: RectShape, selected: (x: number, y: number) => number, signal?: AbortSignal,
): Promise<boolean> {
  const masked = maskedDocumentForLayer(document, layerId);
  if (!masked || signal?.aborted) return false;
  const read = await readSeenDocumentAsync(masked, rect, signal);
  return !signal?.aborted && readHidesSelected(read, rect, selected);
}
