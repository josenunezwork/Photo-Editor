import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import type { SeenFiles } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { isRecord } from '@/lib/guards';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

/** What this device remembers of the folder. Its row in `localStores.ts` erases it with the workspace; the folder itself stays. */
const DATABASE = 'gimpshop-safety-copies';
const FOLDER = 'folder';
const PROJECTS = 'projects';
/** Beside the folder in its store: this browser's own id, and the files that were read there. */
const DEVICE = 'device';
const SEEN = 'seen';
const STARTED = 'started';
const FAILED = 'What is known of the safety copies could not be read.';

export interface RememberedFolder {
  /** New with every choice of another folder. What a window still does for an earlier choice is not remembered. */
  readonly pick: string;
  readonly handle: FileSystemDirectoryHandle;
  /** False after Turn Off: the handle stays, so the same folder goes on where it stopped. */
  readonly on: boolean;
  readonly copiedAt: number | null;
}

const areTexts = (...values: readonly unknown[]): boolean => values.every(value => typeof value === 'string');

const isRememberedFolder = (value: unknown): value is RememberedFolder => isRecord(value) && areTexts(value.pick)
  && isRecord(value.handle) && value.handle.kind === 'directory' && typeof value.on === 'boolean' && (value.copiedAt === null || typeof value.copiedAt === 'number');

const isCopiedProject = (value: unknown): value is CopiedProject => isRecord(value) && areTexts(value.projectId, value.writeId, value.stamp)
  && (value.copyId === null || areTexts(value.copyId))
  && (value.nextWriteId === undefined || areTexts(value.nextWriteId))
  && (value.cameFrom === undefined || (isRecord(value.cameFrom) && areTexts(value.cameFrom.copyId, value.cameFrom.writeId)))
  && (value.past === undefined || (Array.isArray(value.past) && areTexts(...value.past as unknown[])))
  && isRecord(value.photos) && Object.values(value.photos).every(photo => isRecord(photo) && areTexts(photo.file, photo.key, photo.entry) && typeof photo.bytes === 'number')
  && Array.isArray(value.uncopied) && value.uncopied.every(photo => isRecord(photo) && areTexts(photo.id, photo.title, photo.why, photo.copy))
  && (value.replaced === undefined || (Array.isArray(value.replaced) && areTexts(...value.replaced as unknown[])));

const database = createIndexedDbEnvelope({
  databaseName: DATABASE,
  version: 1,
  upgrade: db => { db.createObjectStore(FOLDER); db.createObjectStore(PROJECTS, { keyPath: 'projectId' }); },
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
});

/** `damaged`: a folder was chosen, and what is stored of it is of no use. Only the person can choose it again. */
export const loadRememberedFolder = async (): Promise<RememberedFolder | 'damaged' | null> => {
  const folder: unknown = await database.transact(FOLDER, 'readonly', tx => idbRequestResult<unknown>(tx.objectStore(FOLDER).get(FOLDER), FAILED));
  return folder === undefined ? null : isRememberedFolder(folder) ? folder : 'damaged';
};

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

/** One entry the browser cannot read fails the reading of all, so then each is read by itself. */
async function readProjectEntries(): Promise<[IDBValidKey, unknown][]> {
  const read = <T>(request: (projects: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    database.transact(PROJECTS, 'readonly', tx => idbRequestResult(request(tx.objectStore(PROJECTS)), FAILED));
  try {
    return (await read<{ projectId: IDBValidKey }[]>(projects => projects.getAll())).map(row => [row.projectId, row]);
  } catch {
    const keys = await read(projects => projects.getAllKeys());
    return Promise.all(keys.map(async (key): Promise<[IDBValidKey, unknown]> => [key, await read<unknown>(projects => projects.get(key)).catch(() => null)]));
  }
}

/** `damaged` names the projects whose entry is of no use. Their copies in the folder say the same, so they are read from there. */
export async function loadCopyRecords(): Promise<{ readonly known: CopiedProject[]; readonly damaged: ReadonlySet<unknown> }> {
  const entries = await readProjectEntries();
  return {
    known: entries.flatMap(([, row]) => isCopiedProject(row) ? [row] : []),
    damaged: new Set(entries.flatMap(([key, row]) => isCopiedProject(row) ? [] : [key])),
  };
}

export const loadCopiedProjects = async (): Promise<CopiedProject[]> => (await loadCopyRecords()).known;

/** False when the person has chosen another folder meanwhile. */
export const saveCopiedProject = (project: CopiedProject, pick: string): Promise<boolean> => database.transact([FOLDER, PROJECTS], 'readwrite', async tx => {
  if ((await folderIn(tx))?.pick !== pick) return false;
  await idbRequestResult(tx.objectStore(PROJECTS).put(project), FAILED);
  return true;
});

export const loadSeenFiles = (): Promise<SeenFiles> => database.transact(FOLDER, 'readonly', async tx => {
  const seen = await idbRequestResult<unknown>(tx.objectStore(FOLDER).get(SEEN), FAILED);
  return seen instanceof Map ? seen as SeenFiles : new Map();
});

export const saveSeenFiles = (seen: SeenFiles, pick: string): Promise<void> => database.transact(FOLDER, 'readwrite', async tx => {
  if ((await folderIn(tx))?.pick === pick) await idbRequestResult(tx.objectStore(FOLDER).put(seen, SEEN), FAILED);
});

/** Names this browser in the files it writes, so devices that share a folder never write over each other. */
export const loadDeviceId = (): Promise<string> => database.transact(FOLDER, 'readwrite', async tx => {
  const known = await idbRequestResult<unknown>(tx.objectStore(FOLDER).get(DEVICE), FAILED);
  if (typeof known === 'string' && known !== '') return known;
  const id = crypto.randomUUID().slice(0, 13);
  await idbRequestResult(tx.objectStore(FOLDER).put(id, DEVICE), FAILED);
  return id;
});

/** The photo each entry of the copy becomes here, and the file it had: `[id here, file]` by the id in the copy. */
export type StartedPhotos = Readonly<Record<string, readonly [string, string]>>;
export interface StartedProject { readonly copyId: string; readonly photos: StartedPhotos }

/**
 * Projects whose bringing back began and did not end, because the app was closed or the computer stopped: from which copy
 * each came, and which photo is which. With it the same copy goes on in the same project. Kept here and not in
 * `localStorage`, which loses its last seconds when the browser is killed.
 */
const startedIn = async (tx: IDBTransaction): Promise<Record<string, StartedProject>> => {
  const stored = await idbRequestResult<unknown>(tx.objectStore(FOLDER).get(STARTED), FAILED);
  return isRecord(stored) ? Object.fromEntries(Object.entries(stored).filter((row): row is [string, StartedProject] =>
    isRecord(row[1]) && areTexts(row[1].copyId) && isRecord(row[1].photos)
    && Object.values(row[1].photos).every(photo => Array.isArray(photo) && photo.length === 2 && areTexts(...photo as unknown[])))) : {};
};

export const rememberStarted = (projectId: string, started: StartedProject): Promise<void> => database.transact(FOLDER, 'readwrite', async tx => {
  await idbRequestResult(tx.objectStore(FOLDER).put({ ...await startedIn(tx), [projectId]: started }, STARTED), FAILED);
});

export const forgetStarted = (projectId: string): Promise<void> => database.transact(FOLDER, 'readwrite', async tx => {
  const { [projectId]: _done, ...left } = await startedIn(tx);
  await idbRequestResult(tx.objectStore(FOLDER).put(left, STARTED), FAILED);
});

export const loadStarted = (): Promise<Record<string, StartedProject>> => database.transact(FOLDER, 'readonly', startedIn);
