import type { LibraryDocumentRef } from '@/lib/library/types';

export interface PhotoFilmLaunch {
  readonly project?: {
    readonly id: string;
    readonly createdAt: number;
    readonly name: string;
    readonly allPhotos: readonly LibraryDocumentRef[];
  };
  readonly chosen?: readonly LibraryDocumentRef[];
  readonly reopenSaved?: boolean;
}

/** File ▸ Export Before and After…, or Make a Film… from the File menu ({}) or a project (chosen photos, or its saved film). */
export type FilmWindowRequest = 'before-after' | PhotoFilmLaunch;

const listeners = new Set<(request: FilmWindowRequest) => void>();

/** Opens a window that `useMovingPictureDialog` hosts, which loads only then. */
export function openFilmWindow(request: FilmWindowRequest): void {
  for (const listener of listeners) listener(request);
}

export function subscribeFilmWindows(listener: (request: FilmWindowRequest) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
