/**
 * Fixed first-use access to the durable project-document implementation.
 *
 * The implementation remains install-precached so snapshot save, restore, and
 * reconciliation work after an offline install. Keeping this tiny facade on
 * the eager graph only defers parsing the tile implementation until Library
 * work actually needs it. A failed module evaluation clears the cache so an
 * explicit retry can recover without reloading the application.
 */

export type ProjectDocumentsModule = typeof import('./projectDocuments');

/**
 * Editable-capture logical budget before offering a flattened snapshot.
 * Streaming encodes one layer at a time, so large photos can remain editable.
 */
export const MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 640 * 1024 * 1024;

export function createProjectDocumentLoader(
  importModule: () => Promise<ProjectDocumentsModule>,
): () => Promise<ProjectDocumentsModule> {
  let projectDocumentsPromise: Promise<ProjectDocumentsModule> | undefined;
  return () => {
    if (projectDocumentsPromise) return projectDocumentsPromise;

    const loading = importModule();
    projectDocumentsPromise = loading.catch((error) => {
      projectDocumentsPromise = undefined;
      throw error;
    });
    return projectDocumentsPromise;
  };
}

export const loadProjectDocuments = createProjectDocumentLoader(() => import('./projectDocuments'));
