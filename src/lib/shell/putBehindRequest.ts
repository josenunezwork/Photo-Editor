import { useSyncExternalStore } from 'react';

import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** The layer that waits for a press on what it should stand behind. */
export interface PutBehindRequest { readonly documentId: string; readonly layerId: string }

let request: PutBehindRequest | null = null;
const listeners = new Set<() => void>();

/** Where Put Behind's rows and the surface that takes the press meet. The surface loads on first use; this file is small because the menus load it. */
export function requestPutBehind(next: PutBehindRequest | null): void {
  request = next;
  for (const listener of [...listeners]) listener();
}

export function usePutBehindRequest(): PutBehindRequest | null {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => request);
}

export const NOTHING_BELOW = 'Nothing lies below this layer';

/** Why a layer cannot be put behind something in the photo, or undefined when it can. */
export function putBehindRefusal(document: Document | null, layer: Layer | null): string | undefined {
  if (!document || !layer) return 'Select a layer first';
  if (layer.type === 'adjustment') return 'An adjustment has nothing to put behind';
  if (layer.clipToBelow) return 'Release the clipping mask first';
  if (layerHasLockedAncestry(document, layer)) return 'Unlock the layer first';
  if (!layerHasVisibleAncestry(document, layer)) return 'Show the layer first';
  const at = document.layers.indexOf(layer);
  const below = document.layers.slice(0, at).some((other) => other.type !== 'group' && other.type !== 'adjustment' && layerHasVisibleAncestry(document, other));
  return below ? undefined : NOTHING_BELOW;
}
