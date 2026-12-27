import { useSyncExternalStore } from 'react';

import { NOTHING_BELOW, putBehindRefusal } from '@/lib/shell/putBehindRequest';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** The picture or text layer waiting to be placed on a surface in the photo below. */
export interface PutOnSurfaceRequest { readonly documentId: string; readonly layerId: string }

let request: PutOnSurfaceRequest | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Small startup bridge between Layer ▸ Put on a Surface and its on-demand sheet and worker. */
export function requestPutOnSurface(next: PutOnSurfaceRequest | null): void { request = next; notify(); }
export const usePutOnSurfaceRequest = (): PutOnSurfaceRequest | null => useSyncExternalStore(subscribe, () => request);

/** Why the selected layer cannot be placed on a surface, or undefined when it can. */
export function putOnSurfaceRefusal(document: Document | null, layer: Layer | null): string | undefined {
  if (!document || !layer || layer.type !== 'raster') return 'Select a picture or text layer first';
  const refusal = putBehindRefusal(document, layer);
  return refusal === NOTHING_BELOW ? 'Place a picture or add text over the photo first' : refusal;
}
