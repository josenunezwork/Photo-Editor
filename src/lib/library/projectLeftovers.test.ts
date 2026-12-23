/** Deleting a project for good, run for real against in-memory databases and private files: its rows go, every other row stays as it was. */
import { IDBFactory, IDBKeyRange, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteBatchResultPreviewsForJob } from '@/lib/automation/project/jobs/batchResultPreviews';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createFakeOpfs, type FakeOpfs } from '@/test/fakeOpfs';
import { removeUnusedImportedOriginals } from './importedOriginals';
import {
  deleteProjectWithTileIntegrity, loadProject, openCreativeExampleDatabaseV1, reconcileTileIntegrity, removeProjectDocumentWithTileIntegrity, saveProject,
} from './libraryDb';
import { deleteProjectConsistency } from './projectConsistencyDatabase';
import { deleteProjectPrep } from './projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from './types';

/** The step between the committed deletion and the clean-up. A test can leave it hanging, as a closed tab does. */
const tab = vi.hoisted(() => ({ closed: false }));
vi.mock('./projectDocuments', async importOriginal => ({ ...await importOriginal<object>(),
  withProjectSnapshotDeletionQueue: (work: (deleteNow: () => Promise<void>) => Promise<unknown>) =>
    work(() => tab.closed ? new Promise(() => {}) : Promise.resolve()) }));

const PENDING = 'gimpshop.projectRemovalPending.v1';
const ORIGINALS = 'gimpshop-imported-originals';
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
  };
}

function keysOf({ id, createdAt }: Key): string[] {
  const scoped = JSON.stringify([id, createdAt]);
  return [`gimpshop.projectMethodGroupDecisions:${scoped}`, `gimpshop.projectMethodGroupDecisionReasons:${scoped}`,
    `gimpshop.projectMethodFixes.v1:${id}:${createdAt}`, `gimpshop:ask-project-conversation:v1:${id}:${createdAt}`];
}
const idKeysOf = (id: string) => [`gimpshop.hotFolder.v1:${id}`, `gimpshop.projectContextPreselect.v1:${JSON.stringify([id])}`,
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

/** Every row, file and key outside the Library, except the clean-up's own queue. */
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
    Array.from({ length: storage.length }, (_, index) => storage.key(index)!).filter(key => key !== PENDING).map(key => [key, storage.getItem(key)])).sort());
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
  for (const [key, tag] of projects) {
    await put(rowsOf(key, tag, key === A_AGAIN ? A_AGAIN.createdAt : 2_000));
    for (const name of keysOf(key)) localStorage.setItem(name, 'x');
    if (key !== A_AGAIN) for (const name of idKeysOf(key.id)) localStorage.setItem(name, 'x');
    opfs.write(ORIGINALS, `${tag}.jpg`);
  }
  await put(total(projects.length * 200));
  opfs.write(ORIGINALS, 'shared.jpg');
  const row = ([key]: readonly [Key, string]) => ({ projectId: key.id, projectCreatedAt: key.createdAt });
  localStorage.setItem('gimpshop.projectExportActivity.v1', JSON.stringify({ v: 1, receipts: projects.map(row) }));
  localStorage.setItem('gimpshop.projectDeliveryLedger.v1', JSON.stringify({ v: 1, projects: projects.map(row) }));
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
  await saveProject(library(A, photo('p', 'a.jpg'), photo('q', 'shared.jpg')));
  const kept = await saveProject(library(B, photo('p', 'b.jpg'), photo('q', 'shared.jpg')));

  await deleteProjectWithTileIntegrity(A.id);

  expect(await loadProject(A.id)).toBeNull();
  expect(await loadProject(B.id)).toEqual(kept);
  expect(await everything()).toEqual(expected);
  expect(localStorage.getItem(PENDING)).toBeNull();
});

it('keeps a step that failed queued, and finishes it at the next Library check', async () => {
  const expected = await withoutA([[B, 'b']]);
  await fill([[A, 'a'], [B, 'b']]);
  await saveProject(library(A, photo('p', 'a.jpg')));
  await saveProject(library(B, photo('p', 'b.jpg')));
  opfs.locked.add(`${ORIGINALS}/a.jpg`);
  const remove = FakeObjectStore.prototype.delete;
  const refused = vi.spyOn(FakeObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name === 'methodCandidates') throw new Error('Refused.');
    return remove.call(this as never, key as never) as never;
  });

  await deleteProjectWithTileIntegrity(A.id);
  // The run's rows go together or not at all, so what still has to go can be found again.
  const jobs = (await everything()).databases['gimpshop-automation-jobs/jobs'];
  expect(jobs).toHaveLength(4);
  expect(JSON.parse(localStorage.getItem(PENDING)!)).toMatchObject([{ projectId: 'a', originals: ['a.jpg'] }]);

  refused.mockRestore();
  opfs.locked.clear();
  await reconcileTileIntegrity([]);
  await vi.waitFor(() => expect(localStorage.getItem(PENDING)).toBeNull());
  expect(await everything()).toEqual(expected);
});

it('finishes after the tab closed between the deletion and its clean-up, even with no project left', async () => {
  const expected = await withoutA([]);
  await fill([[A, 'a']]);
  await saveProject(library(A, photo('p', 'a.jpg')));
  tab.closed = true;
  void deleteProjectWithTileIntegrity(A.id);
  await vi.waitFor(async () => expect(await loadProject(A.id)).toBeNull());
  expect(opfs.files()).toContain(`${ORIGINALS}/a.jpg`);

  vi.resetModules();
  tab.closed = false;
  await (await import('./libraryDb')).reconcileTileIntegrity([]);
  await vi.waitFor(() => expect(localStorage.getItem(PENDING)).toBeNull());
  expect(await everything()).toEqual(expected);
});

it('touches nothing of a project that is back in the Library, or that this version cannot read', async () => {
  await fill([[A, 'a']]);
  const before = await everything();
  const removal = JSON.stringify([{ projectId: 'a', projectCreatedAt: A.createdAt, deletedAt: 3_000, originals: ['a.jpg'] }]);
  const check = async () => { await reconcileTileIntegrity([]); await new Promise(resolve => setTimeout(resolve, 100)); };

  const db = await openCreativeExampleDatabaseV1();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put({ id: 'a', made: 'by a newer version' });
  await new Promise(resolve => { tx.oncomplete = resolve; });
  db.close();
  localStorage.setItem(PENDING, removal);
  await check();
  expect(await everything()).toEqual(before);
  expect(localStorage.getItem(PENDING)).toBe(removal);

  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  freshDevice();
  await fill([[A, 'a']]);
  // Restored without naming the original: its clean-up must still not run.
  await saveProject(library(A));
  localStorage.setItem(PENDING, removal);
  await check();
  expect(await everything()).toEqual(before);
  expect(localStorage.getItem(PENDING)).toBeNull();
});

it('removing one photo takes its original, unless another project uses it or the Library cannot be read', async () => {
  for (const name of ['a.jpg', 'shared.jpg', 'other.jpg']) opfs.write(ORIGINALS, name);
  await saveProject(library(A, photo('p', 'a.jpg'), photo('q', 'shared.jpg')));
  await saveProject(library(B, photo('p', 'shared.jpg')));
  await expect(removeUnusedImportedOriginals(() => Promise.reject(new Error('Unreadable.')), ['other.jpg'])).rejects.toThrow('Unreadable.');
  await removeProjectDocumentWithTileIntegrity(A.id, 'p', 2);
  await removeProjectDocumentWithTileIntegrity(A.id, 'q', 3);
  expect(opfs.files()).toEqual([`${ORIGINALS}/other.jpg`, `${ORIGINALS}/shared.jpg`]);
});
