/**
 * Which stored pictures (tile documents) each project uses: one row per project with an index by picture id, written in
 * the transaction that writes the project's row. "Does another project use this picture?" then costs one lookup, not a
 * read of every project. A project without a list (saved before version 12, or a row put back by hand) is found by its
 * key, read once and listed. The full check at each start compares every list with its project (`relistProjectPictures`).
 */
import { idbRequestResult } from '@/lib/platform/indexedDb';
import { TILE_MAINTENANCE_ID_PREFIX, tileMaintenanceId } from './tileIntegrity';

export const PROJECT_PICTURES_STORE = 'projectPictures';
const PICTURE_INDEX = 'byPicture';
const FAILED = 'Failed to read which project uses a picture.';

interface ProjectPictureList { readonly id: string; readonly pictures: readonly string[] }

export function createProjectPictureStore(db: IDBDatabase): void {
  db.createObjectStore(PROJECT_PICTURES_STORE, { keyPath: 'id' }).createIndex(PICTURE_INDEX, 'pictures', { multiEntry: true });
}

const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, FAILED);
const listsOf = (tx: IDBTransaction) => tx.objectStore(PROJECT_PICTURES_STORE);

/** Stores the project's list when it differs from the stored one: a rename or a mark writes nothing here. */
export function listProjectPictures(tx: IDBTransaction, projectId: string, pictures: ReadonlySet<string>): void {
  const lists = listsOf(tx);
  const request = lists.get(projectId) as IDBRequest<ProjectPictureList | undefined>;
  request.onsuccess = () => {
    const stored = request.result?.pictures;
    if (!stored || stored.length !== pictures.size || !stored.every(id => pictures.has(id))) lists.put({ id: projectId, pictures: [...pictures] });
  };
}

export function deleteProjectPictureList(tx: IDBTransaction, projectId: string): void {
  listsOf(tx).delete(projectId);
}

/** The keys of the projects store that are not reservations or companion rows (their keys are arrays, which sort last). */
async function projectKeys(projects: IDBObjectStore): Promise<string[]> {
  const [before, after] = await Promise.all([
    ask(projects.getAllKeys(IDBKeyRange.bound('', TILE_MAINTENANCE_ID_PREFIX, false, true))),
    ask(projects.getAllKeys(IDBKeyRange.bound(`${TILE_MAINTENANCE_ID_PREFIX}\uffff`, [], true, true))),
  ]);
  return [...before, ...after].filter(key => typeof key === 'string');
}

/** What one transaction needs to know about pictures, asked by key. */
export interface PicturesInQuestion {
  /** The reservation and deletion rows stored for them, as stored. */
  readonly reservations: readonly unknown[];
  /** Those a project other than `exceptProjectId` uses. */
  readonly usedElsewhere: Set<string>;
  /** Left out for new pictures. */
  readonly projectIds?: readonly string[];
}

/** The browser storage in which every project was seen to have its list. Whatever writes a project writes its list with it, so
 *  an import asks this once, not for each photo. Only new pictures go by it: nothing is given up for deletion on memory. */
const allListed = new WeakSet<IDBFactory>();

export async function readPicturesInQuestion(
  tx: IDBTransaction,
  projects: IDBObjectStore,
  pictures: ReadonlySet<string>,
  exceptProjectId: string | undefined,
  picturesOfRow: (row: unknown) => ReadonlySet<string>,
  newPictures: boolean,
): Promise<PicturesInQuestion> {
  const lists = listsOf(tx);
  let projectIds: readonly string[] | undefined;
  if (!newPictures || !allListed.has(globalThis.indexedDB)) {
    const [ids, listed] = await Promise.all([projectKeys(projects), ask(lists.getAllKeys())]);
    projectIds = ids;
    const known = new Set(listed);
    const unlisted = ids.filter(id => !known.has(id));
    for (const id of unlisted) {
      const used = picturesOfRow(await ask<unknown>(projects.get(id)));
      if (tx.mode === 'readwrite') await ask(lists.put({ id, pictures: [...used] }));
    }
    if (!unlisted.length) allListed.add(globalThis.indexedDB);
  }
  const usedElsewhere = new Set<string>();
  const byPicture = lists.index(PICTURE_INDEX);
  const rows = await Promise.all([...pictures].map(async picture => {
    const [reservation, owners] = await Promise.all([ask<unknown>(projects.get(tileMaintenanceId(picture))), ask(byPicture.getAllKeys(picture, 2))]);
    if (owners.some(owner => owner !== exceptProjectId)) usedElsewhere.add(picture);
    return reservation;
  }));
  return { reservations: rows.filter(row => row !== undefined), usedElsewhere, projectIds };
}

/** The start's check: every list against the rows just read. A list that differs is rewritten, one without a project goes. */
export function relistProjectPictures(tx: IDBTransaction, rows: ReadonlyMap<string, ReadonlySet<string>>): void {
  const lists = listsOf(tx);
  const request = lists.getAllKeys();
  request.onsuccess = () => {
    for (const key of request.result) if (!rows.has(key as string)) lists.delete(key);
    for (const [id, pictures] of rows) listProjectPictures(tx, id, pictures);
  };
}
