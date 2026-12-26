import { isRecord } from '@/lib/guards';
import { idbRequestResult } from '@/lib/platform/indexedDb';
import { onDemandLibrary, type ProjectStorageIdentity } from './libraryDb';
import { hasProjectFileHandleBundle } from './projectFileHandles';
import type { LibraryProject } from './types';

/**
 * Reads the project's current durable state for a single operation. The index
 * check and fallback row read share a snapshot, so deletion or a write from
 * another connection cannot leave a cached project looking current.
 */
export function createCurrentProjectReader(projectId: string) {
  const { committedProjectRevisions, db, isStorageRevision, loadedProjectRow, readableProject, requireIdb, stores, writesSettled } = onDemandLibrary;
  let previous: { identity: ProjectStorageIdentity; project: LibraryProject } | undefined;
  const read = async () => {
    requireIdb('read the Library project');
    await writesSettled();
    return db.transact(stores.projectRows, 'readonly', async tx => {
      const store = tx.objectStore(stores.projects);
      const cached = previous;
      if (cached) {
        const { revision, fileHandlesRevision } = cached.identity;
        const [key, handlesMatch] = await Promise.all([
          idbRequestResult(store.index(stores.projectRevisionIndex).getKey([projectId, revision]), 'Failed to check the Library project revision.'),
          fileHandlesRevision === undefined || hasProjectFileHandleBundle(tx, projectId, fileHandlesRevision),
        ]);
        if (key === projectId && handlesMatch) return cached.project;
      }

      const value: unknown = await idbRequestResult(store.get(projectId), 'Library store operation failed.');
      const row = readableProject(value);
      const project = row ? await loadedProjectRow(tx, row) : null;
      const revision = isRecord(value) ? value.storageRevision : undefined;
      const fileHandlesRevision = isRecord(value) && typeof value.fileHandlesRevision === 'string' ? value.fileHandlesRevision : undefined;
      previous = project && typeof revision === 'string' && isStorageRevision(revision) ? { identity: { revision, fileHandlesRevision }, project } : undefined;
      return project;
    });
  };
  return Object.assign(read, {
    acceptCommitted(project: LibraryProject): void {
      const identity = committedProjectRevisions.get(project);
      // The writer hands back its exact postimage only after commit. A peer can
      // still overtake it, so even this value must pass the index check.
      if (project.id === projectId && identity) previous = { identity, project };
    },
  });
}
