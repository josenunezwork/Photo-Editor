import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadTileMaintenanceRecords,
  mutateProjectTileReferences,
  readProjectIncarnationV1,
  reserveTileProvisioning,
  saveProject,
  setTileReferenceFullScanForTests,
  type FreshTileAttachment,
  type ProjectMutationResult,
} from './libraryDb';
import { tileMaintenanceId } from './tileIntegrity';
import type { LibraryDocumentRef, LibraryProject } from './types';

const PROJECT_COUNT = 50;
const TARGET = 'project-00';
const STORES = ['projects', 'documentThumbnails', 'projectFileHandles', 'imageMethods'] as const;
const NOW = 5_000;

type Settlement = NonNullable<Parameters<typeof mutateProjectTileReferences>[8]>;
type Lifecycle = NonNullable<Parameters<typeof mutateProjectTileReferences>[5]>;

function ref(id: string, tileDocumentId: string, versions: readonly string[] = []): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 1600,
    height: 1000,
    layerCount: 1,
    thumbnail: `data:image/png;base64,${btoa(`thumbnail of ${id}`)}`,
    source: { kind: 'snapshot', tileDocumentId },
    addedAt: 1_500,
    ...(versions.length ? {
      versions: versions.map((tile, index) => ({ id: `${id}-v${index.toString()}`, tileDocumentId: tile, savedAt: 1_600 + index, estimatedBytes: 10, revisionAtSave: 0 })),
    } : {}),
  };
}

/**
 * The target project archives one tile another project also holds (`shared`)
 * and one nobody else holds (`solo`). A reservation waits for the new head, and
 * a malformed maintenance row sits on a tile the target keeps.
 */
async function seed(): Promise<{ fence: number; incarnation: string }> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  let uuid = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    uuid += 1;
    return `00000000-0000-4000-8000-${uuid.toString(16).padStart(12, '0')}`;
  });
  for (let index = 0; index < PROJECT_COUNT; index += 1) {
    // One id sorts before the maintenance keys, as an id that starts with a digit or a capital does.
    const id = `${index === PROJECT_COUNT - 1 ? 'Project' : 'project'}-${index.toString().padStart(2, '0')}`;
    const documents = id === TARGET
      ? [ref('photo', 'head', ['shared', 'solo']), ref('other', 'other-head')]
      : [ref(`${id}-a`, index === 1 ? 'shared' : `${id}-tile-a`), ref(`${id}-b`, `${id}-tile-b`, [`${id}-tile-old`])];
    await saveProject({ id, name: `Project ${index.toString()}`, createdAt: 1_000 + index, updatedAt: 2_000, documents });
  }
  await reserveTileProvisioning('output', 100);
  await rawPut('projects', { id: tileMaintenanceId('head'), recordType: 'tile-maintenance', version: 99 });
  const incarnation = await readProjectIncarnationV1(TARGET);
  if (!incarnation) throw new Error('The target project has no identity record.');
  const reservation = (await loadTileMaintenanceRecords()).find((record) => record.tileDocumentId === 'output');
  if (!reservation) throw new Error('The reservation was not written.');
  return { fence: reservation.fence, incarnation };
}

function withDatabase<T>(work: (db: IDBDatabase) => IDBTransaction, read: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onsuccess = () => {
      const db = open.result;
      const tx = work(db);
      tx.oncomplete = () => { db.close(); resolve(read()); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('raw transaction failed')); };
    };
    open.onerror = () => reject(open.error ?? new Error('raw open failed'));
  });
}

function rawPut(store: string, value: unknown): Promise<void> {
  return withDatabase((db) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value as never);
    return tx;
  }, () => undefined);
}

/** Every record of every store a tile-reference mutation may write, with image bytes made comparable. */
function dump(): Promise<Record<string, unknown[]>> {
  const requests = new Map<string, IDBRequest<unknown[]>>();
  return withDatabase((db) => {
    const tx = db.transaction([...STORES], 'readonly');
    for (const store of STORES) requests.set(store, tx.objectStore(store).getAll());
    return tx;
  }, () => Object.fromEntries([...requests].map(([store, request]) => [store, request.result.map((row) => {
    const bytes = (row as { bytes?: unknown }).bytes;
    return bytes instanceof ArrayBuffer ? { ...(row as object), bytes: [...new Uint8Array(bytes)] } : row;
  })])));
}

interface Outcome {
  readonly result: ProjectMutationResult | { readonly threw: string };
  readonly before: Record<string, unknown[]>;
  readonly after: Record<string, unknown[]>;
  readonly projectScans: number;
  readonly refusals: number;
}

type Mutation = (seeded: { fence: number; incarnation: string }, refused: () => void) => Promise<ProjectMutationResult>;

/** Runs `mutation` on a freshly seeded database, reading one row (`fullScan` false) or every row. */
async function run(fullScan: boolean, mutation: Mutation): Promise<Outcome> {
  const seeded = await seed();
  const before = await dump();
  let projectScans = 0;
  let refusals = 0;
  const getAll = IDBObjectStore.prototype.getAll;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function scan(this: IDBObjectStore, ...args) {
    if (this.name === 'projects') projectScans += 1;
    return getAll.apply(this, args);
  });
  setTileReferenceFullScanForTests(fullScan);
  let result: Outcome['result'];
  try {
    result = await mutation(seeded, () => { refusals += 1; });
  } catch (error) {
    result = { threw: error instanceof Error ? error.message : String(error) };
  } finally {
    setTileReferenceFullScanForTests(false);
    spy.mockRestore();
  }
  return { result, before, after: await dump(), projectScans, refusals };
}

/** The same mutation through both reads, each on its own identically seeded database. */
async function both(mutation: Mutation): Promise<{ oneRow: Outcome; allRows: Outcome }> {
  const allRows = await run(true, mutation);
  const oneRow = await run(false, mutation);
  expect(oneRow.before).toEqual(allRows.before);
  expect(allRows.projectScans).toBeGreaterThan(0);
  return { oneRow, allRows };
}

function editPhoto(project: LibraryProject, edit: (photo: LibraryDocumentRef) => LibraryDocumentRef): LibraryProject {
  return { ...project, updatedAt: NOW, documents: project.documents.map((doc) => (doc.id === 'photo' ? edit(doc) : doc)) };
}

/** Keep: the reserved tile becomes the head and the old head joins the versions. Nothing is dropped. */
function keep(project: LibraryProject): LibraryProject {
  return editPhoto(project, (photo) => ({
    ...photo,
    source: { kind: 'snapshot', tileDocumentId: 'output' },
    versions: [...(photo.versions ?? []), { id: 'kept', tileDocumentId: 'head', savedAt: NOW, estimatedBytes: 10, revisionAtSave: 0 }],
  }));
}

function dropVersion(tileDocumentId: string): (project: LibraryProject) => LibraryProject {
  return (project) => editPhoto(project, (photo) => ({ ...photo, versions: photo.versions?.filter((version) => version.tileDocumentId !== tileDocumentId) }));
}

function storedRow(outcome: Outcome, id: unknown): unknown {
  return outcome.after.projects!.find((row) => (row as { id: unknown }).id === id);
}

const attach = (fence: number): FreshTileAttachment[] => [{ tileDocumentId: 'output', fence }];

describe('mutateProjectTileReferences reads one project row', () => {
  afterEach(() => {
    setTileReferenceFullScanForTests(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps a photo among 50 projects without scanning the projects store, and stores what the full scan stores', async () => {
    const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
      TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence),
    ));

    expect(oneRow.projectScans).toBe(0);
    expect(oneRow.result).toMatchObject({ status: 'changed' });
    expect(oneRow.result).toEqual(allRows.result);
    expect(storedRow(oneRow, TARGET)).toEqual(storedRow(allRows, TARGET));
    expect(oneRow.after).toEqual(allRows.after);
    expect(oneRow.after).not.toEqual(oneRow.before);
    expect(storedRow(oneRow, TARGET)).toMatchObject({ documents: [{ source: { tileDocumentId: 'output' } }, { id: 'other' }] });
    // The reservation and the malformed row on the archived head are both cleared.
    expect(storedRow(oneRow, tileMaintenanceId('output'))).toBeUndefined();
    expect(storedRow(oneRow, tileMaintenanceId('head'))).toBeUndefined();
  });

  it('refuses a Keep whose reservation moved, exactly as the full scan does', async () => {
    const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
      TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence + 1),
    ));

    expect(oneRow.projectScans).toBe(0);
    expect(oneRow.result).toMatchObject({ status: 'no-op' });
    expect(oneRow.result).toEqual(allRows.result);
    expect(oneRow.after).toEqual(oneRow.before);
    expect(allRows.after).toEqual(allRows.before);
  });

  it('keeps a dropped tile another project still holds', async () => {
    const { oneRow, allRows } = await both(() => mutateProjectTileReferences(TARGET, dropVersion('shared'), 'version-eviction', NOW));

    expect(oneRow.result).toMatchObject({ status: 'changed' });
    expect(oneRow.result).toEqual(allRows.result);
    expect(oneRow.after).toEqual(allRows.after);
    expect(storedRow(oneRow, tileMaintenanceId('shared'))).toBeUndefined();
    expect(oneRow.projectScans).toBe(1);
  });

  it('releases a dropped tile no other project holds', async () => {
    const { oneRow, allRows } = await both(() => mutateProjectTileReferences(TARGET, dropVersion('solo'), 'version-eviction', NOW));

    expect(oneRow.result).toMatchObject({ status: 'changed' });
    expect(oneRow.result).toEqual(allRows.result);
    expect(oneRow.after).toEqual(allRows.after);
    expect(storedRow(oneRow, tileMaintenanceId('solo'))).toMatchObject({ tileDocumentId: 'solo', phase: 'candidate', reason: 'version-eviction' });
  });

  it('leaves the row untouched when the transaction aborts after the row was put', async () => {
    const settlement = { jobId: 'job', ordinal: 0, projectCreatedAt: -1, documentRefId: 'photo' } as unknown as Settlement;
    const settled: boolean[] = [];
    const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
      TARGET, keep, 'version-eviction', NOW, undefined, undefined, (committed) => { settled.push(committed); }, attach(fence), settlement,
    ));

    expect(oneRow.projectScans).toBe(0);
    expect(oneRow.result).toEqual({ threw: 'Project method journal scope changed.' });
    expect(oneRow.result).toEqual(allRows.result);
    expect(oneRow.after).toEqual(oneRow.before);
    expect(allRows.after).toEqual(allRows.before);
    expect(settled).toEqual([false, false]);
  });

  it('writes the method journal row in the same transaction as the kept row', async () => {
    const settlement = { jobId: 'job', ordinal: 0, projectCreatedAt: 1_000, documentRefId: 'photo' } as unknown as Settlement;
    const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
      TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence), settlement,
    ));

    expect(oneRow.projectScans).toBe(0);
    expect(oneRow.result).toMatchObject({ status: 'changed' });
    expect(oneRow.after).toEqual(allRows.after);
    expect(oneRow.after.imageMethods).toHaveLength(1);
  });

  it('honours the project identity fence from the one identity record', async () => {
    const lifecycle = (expectedIncarnation: string, refused: () => void): Lifecycle => ({ expectedIncarnation, refused });
    const current = await both(({ incarnation }, refused) => mutateProjectTileReferences(
      TARGET, dropVersion('solo'), 'version-eviction', NOW, undefined, lifecycle(incarnation, refused),
    ));
    expect(current.oneRow.result).toMatchObject({ status: 'changed' });
    expect(current.oneRow.after).toEqual(current.allRows.after);
    expect(current.oneRow.refusals).toBe(0);

    const moved = await both((_seeded, refused) => mutateProjectTileReferences(
      TARGET, keep, 'version-eviction', NOW, undefined, lifecycle('11111111-1111-4111-8111-111111111111', refused),
    ));
    expect(moved.oneRow.projectScans).toBe(0);
    expect(moved.oneRow.result).toMatchObject({ status: 'no-op' });
    expect(moved.oneRow.result).toEqual(moved.allRows.result);
    expect(moved.oneRow.after).toEqual(moved.oneRow.before);
    expect([moved.oneRow.refusals, moved.allRows.refusals]).toEqual([1, 1]);
  });

  it('reports a project that is not stored, and a transform that changes nothing, without writing', async () => {
    const missing = await both(() => mutateProjectTileReferences('absent', keep, 'version-eviction', NOW));
    expect(missing.oneRow.result).toEqual({ status: 'missing' });
    expect(missing.oneRow.result).toEqual(missing.allRows.result);

    const unchanged = await both(() => mutateProjectTileReferences(TARGET, () => null, 'version-eviction', NOW));
    expect(unchanged.oneRow.projectScans).toBe(0);
    expect(unchanged.oneRow.result).toMatchObject({ status: 'no-op' });
    expect(unchanged.oneRow.result).toEqual(unchanged.allRows.result);
    expect(unchanged.oneRow.after).toEqual(unchanged.oneRow.before);
  });
});
