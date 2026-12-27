import type { LibraryDocumentRef } from '@/lib/library/types';

export interface PhotoFilmProjectContext {
  readonly id: string;
  readonly createdAt: number;
  readonly name: string;
  readonly allPhotos: readonly LibraryDocumentRef[];
}

export interface PhotoFilmLaunch {
  readonly project?: PhotoFilmProjectContext;
  readonly chosen?: readonly LibraryDocumentRef[];
  readonly reopenSaved?: boolean;
}

export const OPEN_PHOTO_FILM_EVENT = 'gimpshop:open-photo-film';
export const PROJECT_FILM_SAVED_EVENT = 'gimpshop:project-film-saved';

/** Opens Make a Film… from File menu or from a project (with chosen photos or a saved film). */
export function openPhotoFilm(launch: PhotoFilmLaunch = {}): void {
  window.dispatchEvent(new CustomEvent<PhotoFilmLaunch>(OPEN_PHOTO_FILM_EVENT, { detail: launch }));
}

/** Notifies an open project view that a saved film is now stored for this project. */
export function notifyProjectFilmSaved(projectId: string, projectCreatedAt: number): void {
  window.dispatchEvent(new CustomEvent(PROJECT_FILM_SAVED_EVENT, { detail: { projectId, projectCreatedAt } }));
}
