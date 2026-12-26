import { isRecord } from '@/lib/guards';
import { idbRequestResult } from '@/lib/platform/indexedDb';

import { onDemandLibrary, type ImageMethodRowFamily } from './libraryDb';
import { withoutProjectStorageRevision } from './libraryRecordGuards';
import { PROJECT_FILE_HANDLES_STORE, restoreProjectFileHandles } from './projectFileHandles';
import type { LibraryProject } from './types';

/** Project identity, forget fence and method writes share a transaction with project deletion. */
export async function runImageMethodTransaction<T>(projectId: string, mode: IDBTransactionMode,
  work: (incarnation: string | null, rows: readonly unknown[], store: IDBObjectStore, project: Readonly<LibraryProject> | null) => T,
  ...families: readonly ImageMethodRowFamily[]): Promise<T> {
  const { db, imageMethodKeyOwner, incarnationKey, isStorageRevision, readableProject, requireIdb, stores } = onDemandLibrary;
  requireIdb('access project image methods');
  const wanted = families.length ? families : ['recipe'];
  return db.transact([stores.projects, PROJECT_FILE_HANDLES_STORE, stores.imageMethods], mode, async tx => {
    const store = tx.objectStore(stores.imageMethods);
    const projects = tx.objectStore(stores.projects);
    const [project, identity, keys] = await Promise.all([
      idbRequestResult(projects.get(projectId), 'Failed to read the image method project.'),
      idbRequestResult(projects.get(incarnationKey(projectId)), 'Failed to read the image method project identity.'),
      idbRequestResult(store.getAllKeys(), 'Failed to read project image method keys.'),
    ]);
    // Saved looks are rows of their own, so a project with unreadable photos keeps the use of them.
    const readable = readableProject(project);
    // Ownership comes from the key parser so even a malformed method belonging to this project is checked.
    const [durableProject, rows] = await Promise.all([
      readable ? restoreProjectFileHandles(tx, withoutProjectStorageRevision(readable)) : null,
      Promise.all(keys.filter(key => {
        const owner = imageMethodKeyOwner(key);
        return owner?.projectId === projectId && wanted.includes(owner.family);
      }).map(key => idbRequestResult<unknown>(store.get(key), 'Failed to read a project image method.'))),
    ]);
    const incarnation = durableProject && isRecord(identity) && typeof identity.incarnation === 'string' && isStorageRevision(identity.incarnation) ? identity.incarnation : null;
    return work(incarnation, rows.filter(isRecord), store, durableProject);
  });
}
