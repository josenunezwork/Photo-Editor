/**
 * The IndexedDB database holding a project's saved photo film (`projectFilmStore`),
 * kept tiny so deletion (`projectLeftovers`) never pulls in film UI or encoders.
 */
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

export const PROJECT_FILM_DATABASE = 'gimpshop-project-films';
export const PROJECT_FILM_STORE = 'films';
export const PROJECT_FILM_FAILED = 'Saved film storage is unavailable.';

export interface ProjectFilmKey {
  readonly id: string;
  readonly createdAt: number;
}

export const projectFilmDatabase = createIndexedDbEnvelope({
  databaseName: PROJECT_FILM_DATABASE,
  version: 1,
  messages: {
    unavailable: PROJECT_FILM_FAILED,
    openFailed: PROJECT_FILM_FAILED,
    blocked: PROJECT_FILM_FAILED,
    timeout: PROJECT_FILM_FAILED,
    transactionAborted: PROJECT_FILM_FAILED,
    transactionFailed: PROJECT_FILM_FAILED,
  },
  upgrade(db) {
    db.createObjectStore(PROJECT_FILM_STORE, { keyPath: ['projectId', 'projectCreatedAt'] });
  },
});

export const projectFilmRequest = <T>(value: IDBRequest<T>) => idbRequestResult(value, PROJECT_FILM_FAILED);

/** Fast check for whether a project currently has a saved film, kept tiny so opening a project never loads the film UI chunk. */
export async function hasProjectFilm(project: ProjectFilmKey): Promise<boolean> {
  try {
    const row = await projectFilmDatabase.transact(
      PROJECT_FILM_STORE,
      'readonly',
      (tx) => projectFilmRequest(tx.objectStore(PROJECT_FILM_STORE).get([project.id, project.createdAt]) as IDBRequest<unknown>),
    );
    return typeof row === 'object'
      && row !== null
      && (row as { readonly v?: unknown }).v === 1
      && Array.isArray((row as { readonly items?: unknown }).items)
      && (row as { readonly items: readonly unknown[] }).items.length > 0;
  } catch {
    return false;
  }
}

const savedListeners = new Set<(project: ProjectFilmKey) => void>();

/** Tells an open project page that this project now has a saved film. */
export function projectFilmWasSaved(project: ProjectFilmKey): void {
  for (const listener of savedListeners) listener(project);
}

export function subscribeProjectFilmSaved(listener: (project: ProjectFilmKey) => void): () => void {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

/** Deletes the saved film belonging to a project when that project is removed for good. */
export async function deleteProjectFilm(project: ProjectFilmKey): Promise<void> {
  await projectFilmDatabase.transact(PROJECT_FILM_STORE, 'readwrite', async (tx) => {
    tx.objectStore(PROJECT_FILM_STORE).delete([project.id, project.createdAt]);
  });
}
