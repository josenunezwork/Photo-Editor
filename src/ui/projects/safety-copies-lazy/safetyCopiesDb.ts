import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import type { SeenFiles } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

/** What this device remembers of the folder. Its row in `localStores.ts` erases it with the workspace; the folder itself stays. */
const DATABASE = 'gimpshop-safety-copies';
const FOLDER = 'folder';
const PROJECTS = 'projects';
/** Beside the folder in its store: this browser's own id, and the files that were read there. */
const DEVICE = 'device';
const SEEN = 'seen';
const FAILED = 'What is known of the safety copies could not be read.';

export interface RememberedFolder {
  /** New with every choice of another folder. What a window still does for an earlier choice is not remembered. */
  readonly pick: string;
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
    if (forgetProjects) {
      await idbRequestResult(tx.objectStore(PROJECTS).clear(), FAILED);
      await idbRequestResult(tx.objectStore(FOLDER).delete(SEEN), FAILED);
    }
    await idbRequestResult(tx.objectStore(FOLDER).put(folder, FOLDER), FAILED);
  });

const folderIn = async (tx: IDBTransaction): Promise<RememberedFolder | null> =>
  await idbRequestResult<RememberedFolder | undefined>(tx.objectStore(FOLDER).get(FOLDER), FAILED) ?? null;

/** Notes the end of a whole round, and nothing else: another window may have changed or turned off the folder since. */
export const saveCopiedAt = (pick: string, copiedAt: number): Promise<RememberedFolder | null> => database.transact(FOLDER, 'readwrite', async tx => {
  const folder = await folderIn(tx);
  if (!folder?.on || folder.pick !== pick) return folder;
  const next = { ...folder, copiedAt };
  await idbRequestResult(tx.objectStore(FOLDER).put(next, FOLDER), FAILED);
  return next;
});

export const loadCopiedProjects = (): Promise<CopiedProject[]> => database.transact(PROJECTS, 'readonly', tx =>
  idbRequestResult<CopiedProject[]>(tx.objectStore(PROJECTS).getAll(), FAILED));

/** False when the person has chosen another folder meanwhile. */
export const saveCopiedProject = (project: CopiedProject, pick: string): Promise<boolean> => database.transact([FOLDER, PROJECTS], 'readwrite', async tx => {
  if ((await folderIn(tx))?.pick !== pick) return false;
  await idbRequestResult(tx.objectStore(PROJECTS).put(project), FAILED);
  return true;
});

export const loadSeenFiles = (): Promise<SeenFiles> => database.transact(FOLDER, 'readonly', async tx =>
  await idbRequestResult<SeenFiles | undefined>(tx.objectStore(FOLDER).get(SEEN), FAILED) ?? new Map());

export const saveSeenFiles = (seen: SeenFiles, pick: string): Promise<void> => database.transact(FOLDER, 'readwrite', async tx => {
  if ((await folderIn(tx))?.pick === pick) await idbRequestResult(tx.objectStore(FOLDER).put(seen, SEEN), FAILED);
});

/** Names this browser in the files it writes, so devices that share a folder never write over each other. */
export const loadDeviceId = (): Promise<string> => database.transact(FOLDER, 'readwrite', async tx => {
  const known = await idbRequestResult<string | undefined>(tx.objectStore(FOLDER).get(DEVICE), FAILED);
  if (known !== undefined) return known;
  const id = crypto.randomUUID().slice(0, 13);
  await idbRequestResult(tx.objectStore(FOLDER).put(id, DEVICE), FAILED);
  return id;
});
