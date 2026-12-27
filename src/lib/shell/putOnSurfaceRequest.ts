import { useSyncExternalStore } from 'react';

import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** The picture or text layer waiting to be placed on a surface in the photo below. */
export interface PutOnSurfaceRequest { readonly documentId: string; readonly layerId: string }

let request: PutOnSurfaceRequest | null = null;
let open = false;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Small startup bridge between Layer ▸ Put on a Surface and its on-demand sheet and worker. */
export function requestPutOnSurface(next: PutOnSurfaceRequest | null): void { request = next; notify(); }
export const usePutOnSurfaceRequest = (): PutOnSurfaceRequest | null => useSyncExternalStore(subscribe, () => request);
export function publishPutOnSurfaceOpen(next: boolean): void { if (open !== next) { open = next; notify(); } }
export const usePutOnSurfaceOpen = (): boolean => useSyncExternalStore(subscribe, () => open);

/** Why the selected layer cannot be placed on a surface, or undefined when it can. */
export function putOnSurfaceRefusal(document: Document | null, layer: Layer | null): string | undefined {
  if (!document || !layer || layer.type !== 'raster') return 'Select a picture or text layer first';
  if (layer.clipToBelow) return 'Release the clipping mask first';
  if (layerHasLockedAncestry(document, layer)) return 'Unlock the layer first';
  if (!layerHasVisibleAncestry(document, layer)) return 'Show the layer first';
  const below = document.layers.slice(0, document.layers.indexOf(layer))
    .some((other) => other.type !== 'group' && other.type !== 'adjustment' && layerHasVisibleAncestry(document, other));
  return below ? undefined : 'Place a picture or add text over the photo first';
}
