import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

/** What this device remembers of the folder. Its row in `localStores.ts` erases it with the workspace; the folder itself stays. */
const DATABASE = 'gimpshop-safety-copies';
const FOLDER = 'folder';
const PROJECTS = 'projects';
const FAILED = 'What is known of the safety copies could not be read.';

export interface RememberedFolder {
  readonly handle: FileSystemDirectoryHandle;
  /** False after Turn Off: the handle stays, so the same folder goes on where it stopped. */
  readonly on: boolean;
  readonly copiedAt: number | null;
}

const database = createIndexedDbEnvelope({
  databaseName: DATABASE,
  version: 1,
  upgrade: db => { db.createObjectStore(FOLDER); db.createObjectStore(PROJECTS, { keyPath: 'projectId' }); },
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
});

export const loadRememberedFolder = (): Promise<RememberedFolder | null> => database.transact(FOLDER, 'readonly', async tx =>
  await idbRequestResult<RememberedFolder | undefined>(tx.objectStore(FOLDER).get(FOLDER), FAILED) ?? null);

/** With `forgetProjects`, for another folder: nothing has been copied there yet. */
export const saveRememberedFolder = (folder: RememberedFolder, forgetProjects = false): Promise<void> =>
  database.transact([FOLDER, PROJECTS], 'readwrite', async tx => {
    if (forgetProjects) await idbRequestResult(tx.objectStore(PROJECTS).clear(), FAILED);
    await idbRequestResult(tx.objectStore(FOLDER).put(folder, FOLDER), FAILED);
  });

export const loadCopiedProjects = (): Promise<CopiedProject[]> => database.transact(PROJECTS, 'readonly', tx =>
  idbRequestResult<CopiedProject[]>(tx.objectStore(PROJECTS).getAll(), FAILED));

export const saveCopiedProject = (project: CopiedProject): Promise<void> => database.transact(PROJECTS, 'readwrite', async tx => {
  await idbRequestResult(tx.objectStore(PROJECTS).put(project), FAILED);
});
