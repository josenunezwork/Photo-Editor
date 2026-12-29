/** Deleting a project for good, run for real against in-memory databases and private files: its rows go, every other row stays as it was. */
import { IDBFactory, IDBKeyRange, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteBatchResultPreviewsForJob } from '@/lib/automation/project/jobs/batchResultPreviews';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createFakeOpfs, type FakeOpfs } from '@/test/fakeOpfs';
import { removeUnusedImportedOriginals } from './importedOriginals';
import {
  deleteProjectWithTileIntegrity, loadProject, openCreativeExampleDatabaseV1, reconcileTileIntegrity, removeProjectDocumentWithTileIntegrity,
  removeProjectDocumentsWithTileIntegrity, saveProject,
} from './libraryDb';
import { deleteProjectConsistency } from './projectConsistencyDatabase';
import { deleteProjectPrep } from './projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { recordProjectDeliveryHeads } from './projectDeliveryLedger';
import { forgetProjectRowsForTests } from './projectRows';
import { askPhotoConversationKey, deleteAskPhotoConversations, writeAskPhotoConversation } from './askPhotoConversations';

/** The step between the committed deletion and the clean-up. A test can leave it hanging, as a closed tab does. */
const tab = vi.hoisted(() => ({ closed: false }));
vi.mock('./projectDocuments', async importOriginal => ({ ...await importOriginal<object>(),
  withProjectSnapshotDeletionQueue: (work: (deleteNow: () => Promise<void>) => Promise<unknown>) =>
    work(() => tab.closed ? new Promise(() => {}) : Promise.resolve()) }));

const ORIGINALS = 'gimpshop-imported-originals';
/** As an import names its copies. */
const original = (tag: string) => `${tag.padEnd(8, '0').replace(/[^0-9a-f]/g, '1')}-0000-4000-8000-000000000000.jpg`;
const SHARED = original('5');
const A = { id: 'a', createdAt: 1_000 };
/** The same id made at another time, and an id that starts with A's. */
const A_AGAIN = { id: 'a', createdAt: 5_000_000_000_000 };
const B = { id: 'ab', createdAt: 1_000 };
type Key = typeof A;
type Rows = Record<string, unknown[]>;

let opfs: FakeOpfs;
let session: Storage;

function photo(id: string, original: string): LibraryDocumentRef {
  return { id, title: id, width: 4, height: 2, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${original}` },
    originalHandle: { kind: 'file', name: original } as unknown as FileSystemFileHandle };
}
const library = (key: Key, ...documents: LibraryDocumentRef[]): LibraryProject => ({ ...key, name: `${key.id}-${key.createdAt}`, updatedAt: 1, documents });

/** What one project leaves in each database, keyed by database and store. The second run is an older kind that does not name the creation time. */
function rowsOf({ id: projectId, createdAt: projectCreatedAt }: Key, tag: string, startedAt: number): Record<string, Rows> {
  const run = { projectId, projectCreatedAt };
  const jobs = [`job-${tag}`, `legacy-${tag}`];
  const each = (row: (jobId: string) => object) => jobs.map(row);
  return {
    'gimpshop-automation-jobs': {
      jobs: [
        { id: jobs[0], dedupeKey: jobs[0], updatedAt: 1, status: 'running', createdAt: startedAt, plan: { target: { kind: 'project', projectId }, projectMethod: run } },
        { id: jobs[1], dedupeKey: jobs[1], updatedAt: 1, status: 'done', createdAt: startedAt, plan: { target: { kind: 'project', projectId } } },
      ],
      events: each(jobId => ({ jobId, sequence: 0 })),
      jobItems: each(jobId => ({ jobId, ordinal: 0, status: 'done', methodResult: { storageBytes: 100 } })),
      interactiveRunCheckpoints: each(jobId => ({ jobId, checkpointDigest: jobId, updatedAt: 1 })),
      methodCandidates: each(jobId => ({ id: `candidate-${jobId}`, jobId, pixels: new Uint8Array([1, 2]) })),
      methodPublications: each(jobId => ({ id: `publication-${jobId}`, operationId: jobId, jobId })),
    },
    'gimpshop-batch-result-previews': { targetPreviews: each(jobId => ({ id: `${jobId}:0`, jobId, updatedAt: 1 })) },
    'gimpshop-project-prep': {
      photoPrep: [{ prepKey: `prep-${tag}`, projectId, projectCreatedAt, docId: 'p' }],
      eviction: [{ prepKey: `prep-${tag}`, projectId, projectCreatedAt, docId: 'p', accessedAt: 1, bytes: 50 }],
    },
    'gimpshop-project-consistency': {
      photos: [{ projectId, projectCreatedAt, refId: 'p', measuredAt: 1 }], settings: [{ projectId, projectCreatedAt }],
    },
    'gimpshop-project-similar-shots': {
      features: [{ projectId, projectCreatedAt, photoId: 'p', thumbnailKey: 'rev-1', featureVersion: 2, savedAt: 1 }],
    },
  };
}

function keysOf({ id, createdAt }: Key): string[] {
  const scoped = JSON.stringify([id, createdAt]);
  return [`gimpshop.projectMethodReview.holds.v1:${id}:${createdAt}`, `gimpshop.projectMethodGroupDecisions:${scoped}`, `gimpshop.projectMethodGroupDecisionReasons:${scoped}`,
    `gimpshop.projectMethodFixes.v1:${id}:${createdAt}`, `gimpshop:ask-project-conversation:v1:${id}:${createdAt}`];
}
const idKeysOf = (id: string) => [`gimpshop.hotFolder.v1:${id}`, ...['', 'SeeThrough', 'Ordinary'].map(kind => `gimpshop.projectPhotoExport${kind}.v1:${id}`), `gimpshop.projectContextPreselect.v1:${JSON.stringify([id])}`,
  ...['projectContextForget', 'projectContextNotes', 'photoSceneLog', 'projectMethodReviewLedger'].map(name => `gimpshop.${name}.v1:${JSON.stringify([id, 'look'])}`)];

function open(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function put(databases: Record<string, Rows>): Promise<void> {
  for (const [name, stores] of Object.entries(databases)) {
    const db = await open(name);
    const tx = db.transaction(Object.keys(stores), 'readwrite');
    for (const [store, rows] of Object.entries(stores)) for (const row of rows) tx.objectStore(store).put(row);
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    db.close();
  }
}

/** The clean-up's journal, kept beside the projects. */
async function journal(): Promise<unknown[]> {
  const db = await openCreativeExampleDatabaseV1();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('projects').objectStore('projects').getAll(IDBKeyRange.bound(['project-removal-v1'], ['project-removal-v1', []]));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
async function putInLibrary(row: unknown): Promise<void> {
  const db = await openCreativeExampleDatabaseV1();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put(row);
  await new Promise(resolve => { tx.oncomplete = resolve; });
  db.close();
}

/** Every row, file and key outside the Library. */
async function everything() {
  const databases: Record<string, unknown[]> = {};
  for (const { name } of await indexedDB.databases()) {
    if (name!.startsWith('gimpshop-library')) continue;
    const db = await open(name!);
    for (const store of db.objectStoreNames) {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (rows.length) databases[`${name}/${store}`] = rows;
    }
    db.close();
  }
  const keys = Object.fromEntries([localStorage, session].flatMap(storage =>
    Array.from({ length: storage.length }, (_, index) => storage.key(index)!).map(key => [key, storage.getItem(key)])).sort());
  return { databases, files: opfs.files(), keys };
}

const total = (bytes: number) => ({ 'gimpshop-automation-jobs': { methodCandidates: [{ id: 'method-candidate-storage-total-v1', bytes }] },
  'gimpshop-project-prep': { eviction: [{ prepKey: 'totalBytes', bytes: bytes / 4 }] } });

/** Fills the device for these projects, so a run with A left out is exactly what a deletion of A must leave. */
async function fill(projects: readonly (readonly [Key, string])[]): Promise<void> {
  await automationJobsDatabase.list();
  await deleteBatchResultPreviewsForJob('none');
  await deleteProjectPrep('none', 0);
  await deleteProjectConsistency({ id: 'none', createdAt: 0 });
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('gimpshop-project-similar-shots', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('features')) {
        req.result.createObjectStore('features', { keyPath: ['projectId', 'projectCreatedAt', 'photoId'] });
      }
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  });
  for (const [key, tag] of projects) {
    await put(rowsOf(key, tag, key === A_AGAIN ? A_AGAIN.createdAt : 2_000));
    for (const name of keysOf(key)) localStorage.setItem(name, 'x');
    if (key !== A_AGAIN) for (const name of idKeysOf(key.id)) localStorage.setItem(name, 'x');
    opfs.write(ORIGINALS, original(tag));
  }
  await put(total(projects.length * 200));
  opfs.write(ORIGINALS, SHARED);
  const row = ([key]: readonly [Key, string]) => ({ projectId: key.id, projectCreatedAt: key.createdAt });
  localStorage.setItem('gimpshop.projectExportActivity.v1', JSON.stringify({ v: 1, receipts: projects.map(row) }));
  localStorage.setItem('gimpshop.projectDeliveryLedger.v1', JSON.stringify({ v: 1, projects: projects.map(row) }));
  // Not said yet on this device, whatever an earlier one had.
  for (const each of projects) await deleteAskPhotoConversations(row(each));
  for (const [key] of projects) expect(await writeAskPhotoConversation(askPhotoConversationKey(key.id, key.createdAt, 'p'), [{ id: 'r', role: 'user', text: 'Warmer' }])).toBe(true);
  forgetProjectRowsForTests();
  for (const [key] of projects) expect(await recordProjectDeliveryHeads({ projectId: key.id, projectCreatedAt: key.createdAt, receiptId: 'r', at: 1, heads: new Map([['p', 'mark']]), delivered: ['p'] })).toBe(true);
  localStorage.setItem('gimpshop.runStoppedByQuit.v1', JSON.stringify(projects.map(([, tag]) => `job-${tag}`)));
  localStorage.setItem('gimpshop.runSchedule.v1', JSON.stringify(projects.filter(([key]) => key !== A_AGAIN).map(([key]) => ({ projectId: key.id }))));
}

function freshDevice(): void {
  opfs = createFakeOpfs();
  const values = new Map<string, string>();
  session = { get length() { return values.size; }, clear: () => values.clear(), getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null, removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); } };
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('navigator', { storage: { getDirectory: opfs.getDirectory } });
}

/** The device as it would be had A never been on it. */
async function withoutA(others: readonly (readonly [Key, string])[]) {
  freshDevice();
  await fill(others);
  const expected = await everything();
  freshDevice();
  return expected;
}

beforeEach(() => { vi.stubGlobal('IDBKeyRange', IDBKeyRange); tab.closed = false; freshDevice(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('removes everything of the deleted project and leaves the rest of the device exactly as it was', async () => {
  const others = [[A_AGAIN, 'again'], [B, 'b']] as const;
  const expected = await withoutA(others);
  await fill([[A, 'a'], ...others]);
  await saveProject(library(A, photo('p', original('a')), photo('q', SHARED)));
  const kept = await saveProject(library(B, photo('p', original('b')), photo('q', SHARED)));

  await deleteProjectWithTileIntegrity(A.id);

  expect(await loadProject(A.id)).toBeNull();
  expect(await loadProject(B.id)).toEqual(kept);
  expect(await everything()).toEqual(expected);
  expect(await journal()).toEqual([]);
});

it('keeps a step that failed queued, and finishes it at the next Library check', async () => {
  const expected = await withoutA([[B, 'b']]);
  await fill([[A, 'a'], [B, 'b']]);
  await saveProject(library(A, photo('p', original('a'))));
  await saveProject(library(B, photo('p', original('b'))));
  opfs.locked.add(`${ORIGINALS}/${original('a')}`);
  const remove = FakeObjectStore.prototype.delete;
  const refused = vi.spyOn(FakeObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name === 'methodCandidates') throw new Error('Refused.');
    return remove.call(this as never, key as never) as never;
  });

  await deleteProjectWithTileIntegrity(A.id);
  // The run's rows go together or not at all, so what still has to go can be found again.
  const jobs = (await everything()).databases['gimpshop-automation-jobs/jobs'];
  expect(jobs).toHaveLength(4);
  expect(await journal()).toMatchObject([{ id: ['project-removal-v1', 'a', 1_000], originals: [original('a')] }]);

  refused.mockRestore();
  opfs.locked.clear();
  await reconcileTileIntegrity([]);
  await vi.waitFor(async () => expect(await journal()).toEqual([]));
  expect(await everything()).toEqual(expected);
});

it('still knows a deleted project’s runs when only a key could not be written', async () => {
  const expected = await withoutA([[B, 'b']]);
  await fill([[A, 'a'], [B, 'b']]);
  await saveProject(library(A, photo('p', original('a'))));
  await saveProject(library(B));
  const setItem = localStorage.setItem.bind(localStorage);
  const refused = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === 'gimpshop.runStoppedByQuit.v1') throw new Error('Refused.');
    setItem(key, value);
  });
  await deleteProjectWithTileIntegrity(A.id);
  expect(localStorage.getItem('gimpshop.runStoppedByQuit.v1')).toContain('job-a');
  refused.mockRestore();
  await reconcileTileIntegrity([]);
  await vi.waitFor(async () => expect(await journal()).toEqual([]));
  expect(await everything()).toEqual(expected);
});

it('leaves what names a project by id alone when another project has that id now', async () => {
  await fill([[A, 'a'], [A_AGAIN, 'again']]);
  await saveProject(library(A_AGAIN));
  await putInLibrary({ id: ['project-removal-v1', 'a', A.createdAt], deletedAt: 3_000, originals: [] });
  await reconcileTileIntegrity([]);
  await vi.waitFor(async () => expect(await journal()).toEqual([]));
  const { databases, keys } = await everything();
  expect(databases['gimpshop-automation-jobs/jobs']).toMatchObject([{ id: 'job-again' }, { id: 'legacy-again' }]);
  expect(Object.keys(keys)).toEqual(expect.arrayContaining([...idKeysOf('a'), ...keysOf(A_AGAIN)]));
  expect(keysOf(A).filter(key => key in keys)).toEqual([]);
});

/** Stops everything the moment the clean-up reaches `step`, as a closed tab does: nothing more is stored until a reload. */
function closeTabAt(step: string): () => void {
  let dead = false;
  const reach = (at: string) => { if (dead || at === step) { dead = true; throw new Error('The tab is gone.'); } };
  const remove = FakeObjectStore.prototype.delete;
  vi.spyOn(FakeObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    reach(Array.isArray(key) && key[0] === 'project-removal-v1' ? 'journal' : this.name);
    return remove.call(this as never, key as never) as never;
  });
  const openDatabase = indexedDB.open.bind(indexedDB);
  vi.spyOn(indexedDB, 'open').mockImplementation((...args) => { reach('open'); return openDatabase(...args); });
  const removeItem = localStorage.removeItem.bind(localStorage);
  vi.spyOn(localStorage, 'removeItem').mockImplementation(key => { reach('keys'); removeItem(key); });
  if (step === 'originals') opfs.onRemove = () => reach('originals');
  return () => { vi.restoreAllMocks(); opfs.onRemove = undefined; };
}

it.each(['drain', 'targetPreviews', 'jobs', 'methodCandidates', 'originals', 'keys', 'journal'])(
  'finishes after a reload when the tab closed at the step "%s", even with no project left', async step => {
    const expected = await withoutA([]);
    await fill([[A, 'a']]);
    await saveProject(library(A, photo('p', original('a'))));
    tab.closed = step === 'drain';
    const reload = closeTabAt(step);
    const deletion = deleteProjectWithTileIntegrity(A.id).catch(() => null);
    await (tab.closed ? new Promise(resolve => setTimeout(resolve, 200)) : deletion);
    reload();
    tab.closed = false;
    expect(await loadProject(A.id)).toBeNull();
    expect(await journal()).toHaveLength(1);

    vi.resetModules();
    await (await import('./libraryDb')).reconcileTileIntegrity([]);
    await vi.waitFor(async () => expect(await journal()).toEqual([]));
    expect(await everything()).toEqual(expected);
  });

it('touches nothing of a project that is back in the Library, or that this version cannot read', async () => {
  await fill([[A, 'a']]);
  const before = await everything();
  const removal = { id: ['project-removal-v1', 'a', A.createdAt], deletedAt: 3_000, originals: [original('a')] };
  const check = async () => { await reconcileTileIntegrity([]); await new Promise(resolve => setTimeout(resolve, 100)); };

  await putInLibrary({ id: 'a', name: 'By a newer version', documents: 'elsewhere' });
  await putInLibrary(removal);
  await check();
  expect(await everything()).toEqual(before);
  expect(await journal()).toEqual([removal]);

  freshDevice();
  await fill([[A, 'a']]);
  // Restored without naming the original: its clean-up must still not run.
  await saveProject(library(A));
  await putInLibrary(removal);
  await check();
  expect(await everything()).toEqual(before);
  expect(await journal()).toEqual([]);
});

it('keeps the original of a removed photo until its project is deleted for good, and never one that another project uses', async () => {
  for (const name of [original('a'), SHARED, original('c')]) opfs.write(ORIGINALS, name);
  await saveProject(library(A, photo('p', original('a')), photo('q', SHARED), photo('r', original('c'))));
  await saveProject(library(B, photo('p', SHARED)));
  await removeProjectDocumentWithTileIntegrity(A.id, 'p', 2);
  await removeProjectDocumentsWithTileIntegrity(A.id, ['q', 'r'], 3);
  const all = [original('a'), SHARED, original('c')].map(name => `${ORIGINALS}/${name}`).sort();
  expect(opfs.files()).toEqual(all);

  await expect(removeUnusedImportedOriginals(() => Promise.reject(new Error('Unreadable.')), [original('a')])).rejects.toThrow('Unreadable.');
  expect(opfs.files()).toEqual(all);
  await deleteProjectWithTileIntegrity(A.id);
  expect(opfs.files()).toEqual([`${ORIGINALS}/${SHARED}`]);
});
