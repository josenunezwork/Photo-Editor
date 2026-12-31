/** Erase, run for real against in-memory databases and private files: everything listed as erased goes, everything kept stays. */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SHORT_NAME } from '@/lib/brand';
import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
import { loadProjectsStrict, loadTileMaintenanceRecords, openCreativeExampleDatabaseV1, removeProjectDocumentsWithTileIntegrity, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { localStoresOf } from '@/lib/platform/localStores';
import { createFakeOpfs, type FakeOpfs } from '@/test/fakeOpfs';

const ORIGINALS = 'gimpshop-imported-originals';
const OWNER = { mine: 'o-11111111-1111-4111-8111-111111111111', other: 'o-22222222-2222-4222-8222-222222222222' };
const KEPT_DATABASES = ['gimpshop-library', 'gimpshop-library-tiles', 'gimpshop-project-films', 'gimpshop-shown-outlines'];
const TABLES = ['recentAssets', 'providerKeys', 'creativeExamples', 'creativeContinuity'] as const;

let opfs: FakeOpfs;
let session: Storage;
let held: { name: string; clientId: string }[];

const fileHandle = (name: string) => ({ kind: 'file', name }) as unknown as FileSystemFileHandle;
const photo = (id: string, original: string): LibraryDocumentRef => ({
  id, title: id, width: 4, height: 2, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: fileHandle(original) },
});
const project = (id: string, documents: LibraryDocumentRef[], extra: Partial<LibraryProject> = {}): LibraryProject =>
  ({ id, name: id, createdAt: 10, updatedAt: 20, documents, ...extra });

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; }, clear: () => values.clear(), getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null, removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); },
  };
}

async function seedDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('rows').put('private', 1); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
const databases = async () => (await indexedDB.databases()).map(({ name }) => name!).sort();
/** The seeded rows left in each table; Erase itself leaves an empty marker row that fences older work. */
async function tableRows(): Promise<number[]> {
  const db = await openCreativeExampleDatabaseV1();
  try {
    return await Promise.all(TABLES.map(name => new Promise<number>((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).count('seed');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })));
  } finally { db.close(); }
}

/** One of everything the app stores, by the registry, plus another app's data on the same origin. */
async function fillBrowser(): Promise<void> {
  await saveProject(project('small', [photo('p1', 'used.jpg')]));
  await saveProject(project('deleted', [photo('p1', 'used-by-recently-deleted.jpg')], { deletedAt: 30 }));
  // Past 128 handles the library moves them out of the project's row into a second store.
  await saveProject(project('large', Array.from({ length: 130 }, (_, index) => photo(`p${index}`, `large-${index}.jpg`))));
  const db = await openCreativeExampleDatabaseV1();
  const tx = db.transaction(TABLES, 'readwrite');
  for (const name of TABLES) tx.objectStore(name).put({ id: 'seed', handle: fileHandle('recent.jpg') });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  db.close();
  for (const { name, family } of localStoresOf('indexeddb')) {
    if (name !== 'gimpshop-library') (await seedDatabase(family ? name + OWNER.mine : name)).close();
  }
  (await seedDatabase('another-app')).close();
  for (const { name } of localStoresOf('opfs')) if (name !== ORIGINALS) opfs.write(name, `${OWNER.mine}--one.bin`);
  for (const name of ['used.jpg', 'used-by-recently-deleted.jpg', 'large-0.jpg', 'large-129.jpg', 'unused.jpg', 'recent.jpg']) opfs.write(ORIGINALS, name);
  opfs.write('another-app', 'file.bin');
  for (const storage of [localStorage, session]) for (const key of ['gimpshop:a', 'gimpshop.b', 'gimpshop-c', 'another-app']) storage.setItem(key, 'x');
}
const KEPT_FILES = ['another-app/file.bin', ...['large-0.jpg', 'large-129.jpg', 'used-by-recently-deleted.jpg', 'used.jpg'].map(name => `${ORIGINALS}/${name}`)];

beforeEach(() => {
  opfs = createFakeOpfs();
  session = memoryStorage();
  held = [];
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('window', { localStorage, sessionStorage: session });
  vi.stubGlobal('navigator', {
    storage: { getDirectory: opfs.getDirectory },
    locks: {
      async request(name: string, ...rest: unknown[]) {
        const lock = { name, clientId: 'this-window' };
        held.push(lock);
        try { return await (rest.at(-1) as (lock: unknown) => unknown)(lock); } finally { held.splice(held.indexOf(lock), 1); }
      },
      query: async () => ({ held: [...held], pending: [] }),
    },
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Erase local workspace', () => {
  it('removes every erased store and keeps saved projects, the originals they use and other apps’ data', async () => {
    await fillBrowser();
    const saved = await loadProjectsStrict();
    expect(await tableRows()).toEqual(TABLES.map(() => 1));
    held.push({ name: `gimpshop-photo-pages-session:${OWNER.mine}`, clientId: 'this-window' });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });

    expect(await databases()).toEqual(['another-app', ...KEPT_DATABASES]);
    expect(await tableRows()).toEqual(TABLES.map(() => 0));
    expect(await loadProjectsStrict()).toEqual(saved);
    expect(saved).toHaveLength(3);
    expect(opfs.files()).toEqual(KEPT_FILES);
    for (const storage of [localStorage, session]) {
      expect(Array.from({ length: storage.length }, (_, index) => storage.key(index))).toEqual(['another-app']);
    }
  });

  it('erases what a later version keeps of the settings, so that its next start puts nothing erased back', async () => {
    (await seedDatabase('gimpshop-local-storage-copy')).close();
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(await databases()).not.toContain('gimpshop-local-storage-copy');
  });

  it('deletes the pixels of photos taken out of a project by Undo, and is not complete while one is left', async () => {
    const { IndexedDbTileStore } = await import('@/lib/platform/tileStore');
    const deleted = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments').mockRejectedValueOnce(new Error('Busy.')).mockResolvedValue(undefined);
    await saveProject(project('p', [{ ...photo('out', 'x.jpg'), source: { kind: 'snapshot', tileDocumentId: 'tile-out' } }]));
    await removeProjectDocumentsWithTileIntegrity('p', ['out'], 30, Date.now(), undefined, 86_400_000);

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['photos taken out of projects'] });
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(deleted).toHaveBeenCalledTimes(2);
    expect(deleted).toHaveBeenLastCalledWith(['tile-out']);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('names a database another tab holds open, a file in use and a table that refused, and erases the rest', async () => {
    await fillBrowser();
    const blocking = await seedDatabase('gimpshop-automation-jobs');
    opfs.locked.add(`batch-export-zips/${OWNER.mine}--one.bin`);
    const { IDBObjectStore } = await import('fake-indexeddb');
    const clear = IDBObjectStore.prototype.clear;
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
      if (this.name === 'providerKeys') throw new Error('Refused.');
      return clear.call(this as never) as never;
    });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({
      complete: false, remaining: ['AI provider keys', 'runs and activity', 'unfinished export files'],
    });
    blocking.close();
    expect(opfs.files()).toEqual([...KEPT_FILES, `batch-export-zips/${OWNER.mine}--one.bin`].sort());
  });

  it('keeps every original, and says so, when the saved projects cannot be read', async () => {
    await fillBrowser();
    const before = opfs.files().filter(name => name.startsWith(ORIGINALS));
    const { IDBObjectStore } = await import('fake-indexeddb');
    const getAll = IDBObjectStore.prototype.getAll;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'projectFileHandles') throw new Error('Unreadable.');
      return getAll.apply(this as never, args as never) as never;
    });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['imported original photos'] });
    expect(opfs.files().filter(name => name.startsWith(ORIGINALS))).toEqual(before);
  });

  it('is never complete while another window is open, tells it to stop storing, and what it then tries to store stays gone', async () => {
    const { announceOpenWindow } = await import('@/lib/platform/openWindows');
    const { PROCESS_RESOURCE_NAMES, scopedResourceName } = await import('@/lib/platform/resourceScope');
    held.push({ name: scopedResourceName(PROCESS_RESOURCE_NAMES.openWindow), clientId: 'other-window' });
    announceOpenWindow();
    const heard = vi.fn();
    const peer = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.workspaceErase));
    peer.onmessage = heard;
    await fillBrowser();

    await expect(eraseLocalWorkspaceData()).resolves.toMatchObject({ complete: false, remaining: expect.arrayContaining([`work in other open ${APP_SHORT_NAME} tabs`]) as string[] });
    expect(heard).toHaveBeenCalledTimes(1);
    peer.close();

    // The other window, once told.
    class Storage {
      getItem(key: string) { return localStorage.getItem(key); }
      setItem(key: string, value: string) { localStorage.setItem(key, value); }
    }
    vi.stubGlobal('Storage', Storage);
    vi.stubGlobal('window', new EventTarget());
    (await import('@/lib/platform/workspaceErasedElsewhere')).stopStoringWork();
    expect(() => indexedDB.open('gimpshop-recovery', 1)).toThrow('erased in another tab');
    expect(() => indexedDB.open('gimpshop-automation-jobs')).toThrow('erased in another tab');
    const { saveBrandKit } = await import('@/lib/library/brandKitStore');
    const told = new Storage();
    expect(saveBrandKit({ name: 'Made after the erase', swatches: ['#112233'] }, told as never)).toEqual({ status: 'write-failed' });
    expect(told.getItem('gimpshop.brandKits.v1')).toBeNull();
    // Signing in again keeps its own key, which is not the app's.
    told.setItem('sb-project-auth-token', 'session');
    expect(told.getItem('sb-project-auth-token')).toBe('session');
    // Saving to a project, and the pixels of what is on its screen, go on.
    await expect(loadProjectsStrict()).resolves.toHaveLength(3);
    (await seedDatabase('gimpshop-undo-spill')).close();
  });

  it('leaves nothing in the diary but that everything was erased, and still reports complete', async () => {
    const { startStorageDiary } = await import('@/lib/platform/storageDiary');
    class Kept { get length() { return values.length; } key(at: number) { return values.key(at); } getItem(key: string) { return values.getItem(key); } setItem(key: string, value: string) { values.setItem(key, value); } removeItem(key: string) { values.removeItem(key); } }
    const values = memoryStorage();
    vi.stubGlobal('localStorage', new Kept());
    vi.stubGlobal('window', { localStorage, sessionStorage: session });
    const events = new EventTarget();
    vi.stubGlobal('addEventListener', events.addEventListener.bind(events)); vi.stubGlobal('dispatchEvent', events.dispatchEvent.bind(events));
    const copy = await startStorageDiary({ storage: localStorage, indexedDb: indexedDB, restMs: 0, onFull: () => undefined, onRefused: () => undefined });
    try {
      localStorage.setItem('gimpshop:favoriteLooks', '["private"]');
      await copy.settled();
      await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
      const left = await new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open('gimpshop-local-storage-copy');
        request.onerror = () => reject(request.error as Error);
        request.onsuccess = () => { const all = request.result.transaction('changes').objectStore('changes').getAll(); all.onsuccess = () => { request.result.close(); resolve(all.result); }; };
      });
      expect(left).toEqual([{ number: expect.any(Number) as number, at: expect.any(Number) as number, key: null, before: null, text: null }]);
      expect(localStorage.length).toBe(0);
    } finally { copy.stop(); }
  });

  it('is never complete while a tab from an older version runs a batch', async () => {
    const { PROCESS_RESOURCE_NAMES, scopedResourceName } = await import('@/lib/platform/resourceScope');
    held.push({ name: scopedResourceName(PROCESS_RESOURCE_NAMES.automationExecution), clientId: 'other-window' });
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: [`work in other open ${APP_SHORT_NAME} tabs`] });
  });

  it('keeps and reports an original written a moment ago, whose project may not name it yet', async () => {
    opfs.write(ORIGINALS, 'arriving.jpg', Date.now());
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['imported original photos'] });
    expect(opfs.files()).toEqual([`${ORIGINALS}/arriving.jpg`]);
  });

  it('leaves the pages and undo records of another open window, and reports them', async () => {
    const pages = 'gimpshop-resource-pages-';
    for (const owner of Object.values(OWNER)) (await seedDatabase(pages + owner)).close();
    (await seedDatabase('gimpshop-undo-spill')).close();
    // An unowned page may be the first one of a window whose lock was still being granted.
    for (const name of [`${OWNER.mine}--a.bin`, `${OWNER.other}--b.bin`, 'unowned.bin']) opfs.write('gimpshop-photo-pages', name);
    held.push({ name: `gimpshop-photo-pages-session:${OWNER.other}`, clientId: 'other-window' });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['open photos', 'undo history', `work in other open ${APP_SHORT_NAME} tabs`] });
    expect((await databases()).filter(name => !KEPT_DATABASES.includes(name))).toEqual(['gimpshop-local-storage-copy', pages + OWNER.other, 'gimpshop-undo-spill']);
    expect(opfs.files()).toEqual([`gimpshop-photo-pages/${OWNER.other}--b.bin`, 'gimpshop-photo-pages/unowned.bin']);
  });

  it('never reports complete when the browser cannot list its databases or its keys', async () => {
    const listing = vi.spyOn(indexedDB, 'databases').mockRejectedValue(new Error('Refused.'));
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['open photos'] });
    listing.mockRestore();
    vi.stubGlobal('window', { get localStorage() { throw new Error('blocked'); }, sessionStorage: session });
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false, remaining: ['preferences and Ask conversations'] });
  });
});
