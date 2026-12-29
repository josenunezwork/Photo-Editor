import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claimTileDeletion, loadTileMaintenanceRecords, loadProject, openCreativeExampleDatabaseV1, pushProjectDocumentVersion, reconcileTileIntegrity,
  removeProjectDocument, reserveTileProvisioning, saveProject } from './libraryDb';
import { PROJECT_PICTURES_STORE } from './projectPictureLists';
import type { LibraryDocumentRef, LibraryProject } from './types';

const photo = (id: string, picture: string): LibraryDocumentRef => ({ id, title: id, kind: 'raster', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: picture } }) as LibraryDocumentRef;
const project = (id: string, ...documents: LibraryDocumentRef[]): LibraryProject => ({ id, name: id, createdAt: 1, updatedAt: 1, documents });

async function lists<T>(work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openCreativeExampleDatabaseV1();
  try {
    return await new Promise((resolve, reject) => {
      const request = work(db.transaction(PROJECT_PICTURES_STORE, 'readwrite').objectStore(PROJECT_PICTURES_STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error!);
    });
  } finally { db.close(); }
}

/** The same storage, met by a page that has read nothing yet. */
function nextPage() {
  const here = globalThis.indexedDB;
  vi.stubGlobal('indexedDB', { open: here.open.bind(here), deleteDatabase: here.deleteDatabase.bind(here) });
}

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reserves, saves and removes a picture without reading the other projects', async () => {
  for (let index = 0; index < 12; index += 1) await saveProject(project(`p${index}`, photo('a', `picture-${index}`), photo('b', `second-${index}`)));
  const wholeReads: string[] = [];
  const getAll = IDBObjectStore.prototype.getAll;
  vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...query) {
    if (this.name === 'projects' && query[0] === undefined) wholeReads.push(new Error().stack ?? '');
    return getAll.apply(this, query);
  });
  await reserveTileProvisioning('fresh');
  await pushProjectDocumentVersion('p3', 'a', { tileDocumentId: 'fresh', estimatedBytes: 1, thumbnail: null, width: 1, height: 1, layerCount: 1, revision: 2 }, 'v1', 5);
  await removeProjectDocument('p3', 'b', 6);
  expect(wholeReads).toEqual([]);
  expect((await loadProject('p3'))?.documents.map(ref => ref.source)).toEqual([{ kind: 'snapshot', tileDocumentId: 'fresh' }]);
  expect((await loadTileMaintenanceRecords()).map(row => row.tileDocumentId)).toEqual(['second-3']);
});

it('looks once whether every project has its list, not once for each photo', async () => {
  for (let index = 0; index < 3; index += 1) await saveProject(project(`p${index}`, photo('a', `picture-${index}`)));
  nextPage();
  const getAllKeys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys');
  await reserveTileProvisioning('first');
  expect(getAllKeys).toHaveBeenCalled();
  getAllKeys.mockClear();
  for (let index = 0; index < 5; index += 1) await reserveTileProvisioning(`photo-${index}`);
  expect(getAllKeys).not.toHaveBeenCalled();
  await expect(reserveTileProvisioning('picture-2')).rejects.toThrow('already referenced');
});

it('protects the picture of a project saved before the lists existed', async () => {
  await saveProject(project('old', photo('a', 'shared')));
  await saveProject(project('copy', photo('a', 'shared'), photo('b', 'own')));
  await lists(store => store.clear());
  nextPage();
  await expect(reserveTileProvisioning('shared')).rejects.toThrow('already referenced');
  await lists(store => store.clear());
  await removeProjectDocument('copy', 'a', 2);
  expect(await loadTileMaintenanceRecords()).toEqual([]);
  nextPage();
  await expect(reserveTileProvisioning('own')).rejects.toThrow('already referenced');
});

it('puts a wrong list right at the start’s check, before anything is deleted', async () => {
  await saveProject(project('one', photo('a', 'mine')));
  await lists(store => store.put({ id: 'one', pictures: ['other'] }));
  await lists(store => store.put({ id: 'gone', pictures: ['left'] }));
  await reconcileTileIntegrity(['mine', 'left'], 10);
  expect(await lists(store => store.getAll())).toEqual([{ id: 'one', pictures: ['mine'] }]);
  await reconcileTileIntegrity(['mine', 'left'], 10 + 48 * 3_600_000);
  expect((await claimTileDeletion('worker', 20 + 48 * 3_600_000))?.tileDocumentId).toBe('left');
  expect(await claimTileDeletion('worker', 30 + 48 * 3_600_000)).toBeNull();
});
