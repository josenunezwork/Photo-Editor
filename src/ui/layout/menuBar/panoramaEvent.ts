import type { LibraryDocumentRef } from '@/lib/library/types';

export const OPEN_PANORAMA_EVENT = 'gimpshop:open-panorama';

/** Opens File ▸ Join into a Panorama… preloaded with selected project photos. */
export function openPanoramaWithProjectPhotos(refs: readonly LibraryDocumentRef[]): void {
  window.dispatchEvent(new CustomEvent<{ readonly refs: readonly LibraryDocumentRef[] }>(OPEN_PANORAMA_EVENT, {
    detail: { refs },
  }));
}
