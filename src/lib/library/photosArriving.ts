import type { LibraryDocumentRef } from './types';

/** An import a person started and that has not ended. While one runs, nothing in its project is a finished step to undo. */
export interface PhotosArriving {
  readonly projectId: string;
  /** The photos this import has put in the project so far. */
  readonly refs: readonly LibraryDocumentRef[];
  /** Ends it at the next photo. `takeOut` gets the photos that arrived, once nothing more can, and before the import counts them. */
  stop(takeOut?: (refs: readonly LibraryDocumentRef[]) => Promise<void>): void;
}

const running = new Set<PhotosArriving>();

/** The import running into this project, or into any. */
export function photosArriving(projectId?: string): PhotosArriving | undefined {
  return [...running].find(entry => projectId === undefined || entry.projectId === projectId);
}

let foldersRead = 0;
/** Whether a folder for the Projects list is still being read: the last thing the person did, though no photo has arrived yet. */
export const isFolderBeingRead = (): boolean => foldersRead > 0;
/** Call what it returns when the import begins or will not. A second call does nothing. */
export function beginFolderReading(): () => void {
  let over = false;
  foldersRead += 1;
  return () => {
    if (!over) foldersRead -= 1;
    over = true;
  };
}

/** For `ingestFilesToProject` alone. `finish` is called once, when no photo can arrive any more, and says whether the photos were taken out. */
export function beginPhotosArriving(projectId: string, asked?: AbortSignal) {
  const controller = new AbortController();
  const refs: LibraryDocumentRef[] = [];
  let takeOut: Parameters<PhotosArriving['stop']>[0];
  let over = false;
  const entry: PhotosArriving = {
    projectId, refs,
    stop: remove => {
      // Pressed on a notice that outlived its import: the photos can go at once.
      if (over) { void remove?.(refs); return; }
      takeOut ??= remove;
      controller.abort();
    },
  };
  const abort = () => controller.abort();
  if (asked?.aborted) abort(); else asked?.addEventListener('abort', abort);
  running.add(entry);
  return {
    signal: controller.signal,
    arrived: (landed: readonly LibraryDocumentRef[]) => { refs.push(...landed); },
    finish: async (): Promise<boolean> => {
      over = true;
      asked?.removeEventListener('abort', abort);
      try { await takeOut?.(refs); } finally { running.delete(entry); }
      return takeOut !== undefined;
    },
  };
}
