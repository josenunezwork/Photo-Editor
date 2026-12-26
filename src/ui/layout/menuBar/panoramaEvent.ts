import type { LibraryDocumentRef } from '@/lib/library/types';

export const OPEN_PANORAMA_EVENT = 'gimpshop:open-panorama';

/** Joins the chosen photos of a project: the menu bar holds the window. */
export function joinProjectPhotosIntoPanorama(photos: readonly LibraryDocumentRef[]): void {
  window.dispatchEvent(new CustomEvent(OPEN_PANORAMA_EVENT, { detail: photos }));
}
