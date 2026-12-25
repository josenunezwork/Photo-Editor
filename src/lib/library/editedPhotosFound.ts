import type { IngestSource } from './bulkIngest';

/** Files an import left out because the project already holds their photo, with edits on it. */
export interface EditedPhotosFound {
  readonly projectId: string;
  readonly sources: readonly IngestSource[];
}

type Listener = (found: EditedPhotosFound) => void;
const listeners = new Set<Listener>();

/** Hears of such files as an import ends, to offer them as copies. Kept apart from the import, which loads later. */
export function onEditedPhotosFound(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function tellEditedPhotosFound(found: EditedPhotosFound): void {
  for (const listener of [...listeners]) listener(found);
}
