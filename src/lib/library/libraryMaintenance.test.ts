import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The cleanup parsers live in `agent-project-lazy/`, which install precache excludes. */
const SERIES_PERSISTENCE = '@/lib/automation/agent/creativePartner/series/seriesPersistence';
function unreachableOnDemandChunk(): never {
  throw new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:4239/agent-project-lazy/agent-project-D3f4ult.js');
}
const draftRow = (overrides: Record<string, unknown> = {}) => ({ storageVersion: 1, id: 'draft', projectId: 'project',
  updatedAt: 1, retiredAt: null, payload: { version: 'unqualified-fixture', note: 'Inert compatibility fixture.' }, ...overrides });

/** Raw sidecar access: every typed reader lives behind the unreachable chunk. */
function withSeriesDrafts<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('gimpshop-automation-jobs');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('seriesDrafts', mode);
      const request = work(tx.objectStore('seriesDrafts'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.doUnmock('./libraryMaintenance'); vi.doUnmock('./projectDocuments'); vi.doUnmock(SERIES_PERSISTENCE); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('deferred Library maintenance residency', () => {
  it('does not import maintenance on an empty Hub or a project with no tile inventory', async () => {
    const imported = vi.fn(() => { throw new Error('Deferred maintenance must remain unloaded'); });
    vi.doMock('./libraryMaintenance', imported);
    const library = await import('./libraryDb');
    for (const populated of [false, true]) {
      if (populated) await library.saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
      expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
      expect(await library.reconcileTileIntegrity([])).toEqual({ referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 });
      expect(await library.claimTileDeletion('empty-hub')).toBeNull();
    }
    expect(imported).not.toHaveBeenCalled();
  });

  it('loads maintenance when actual project references need reconciliation', async () => {
    const imported = vi.fn(async () => vi.importActual<typeof import('./libraryMaintenance')>('./libraryMaintenance'));
    vi.doMock('./libraryMaintenance', imported);
    const library = await import('./libraryDb');
    await library.saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 2, height: 2,
      layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'missing' }, addedAt: 1 }] });
    expect(imported).not.toHaveBeenCalled();
    expect(await library.reconcileTileIntegrity([])).toMatchObject({ referencedTileIds: ['missing'], missingReferencedTileIds: ['missing'], orphanTileIds: [] });
    expect(imported).toHaveBeenCalledOnce();
    expect(await library.claimTileDeletion('maintenance')).toBeNull();
    expect(imported).toHaveBeenCalledOnce();
  });

  it('does not delete project metadata when the deferred module cannot load', async () => {
    vi.doMock('./libraryMaintenance', () => { throw new Error('Chunk unavailable'); });
    const library = await import('./libraryDb');
    const project = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] };
    await library.saveProject(project);
    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toThrow();
    expect(await library.loadProjectStrict(project.id)).toEqual(project);
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
  });

  it('commits metadata and journals tile cleanup when the direct snapshot implementation import fails', async () => {
    vi.doMock('./projectDocuments', () => { throw new Error('Snapshot implementation unavailable'); });
    const library = await import('./libraryDb');
    const project = {
      id: 'project', name: 'Project', createdAt: 1, updatedAt: 1,
      documents: [{
        id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1,
        thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId: 'library/photo' }, addedAt: 1,
      }],
    };
    await library.saveProject(project);

    await expect(library.deleteProjectWithTileIntegrity(project.id, 10)).resolves.toEqual(project);

    await expect(library.loadProjectStrict(project.id)).resolves.toBeNull();
    await expect(library.loadTileMaintenanceRecords()).resolves.toEqual([
      expect.objectContaining({ tileDocumentId: 'library/photo', reason: 'project-delete' }),
    ]);
  });
});

it('deletes a project’s destinations and delivery rows with it, and no other project’s', async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const library = await import('./libraryDb');
  const { projectDeliveryStore } = await import('./deliverables/deliveryStore');
  const { DESTINATION_STARTERS } = await import('./deliverables/destination');
  const store = projectDeliveryStore();
  const row = (projectId: string) => ({ v: 1 as const, projectId, projectCreatedAt: 1, id: 'shop', name: 'Shop', recipe: DESTINATION_STARTERS.shop, createdAt: 1, updatedAt: 1 });
  await library.saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  await store.saveDestination(row('project'));
  await store.saveDestination(row('other'));
  await library.deleteProjectWithTileIntegrity('project', 10);
  expect((await store.read({ projectId: 'project', projectCreatedAt: 1 })).destinations).toEqual([]);
  expect((await store.read({ projectId: 'other', projectCreatedAt: 1 })).destinations).toHaveLength(1);
});

describe('offline project deletion with an unreachable cleanup chunk', () => {
  async function offlineLibrary() {
    vi.doMock(SERIES_PERSISTENCE, unreachableOnDemandChunk);
    const library = await import('./libraryDb');
    const jobs = await import('@/lib/automation/project/jobs/database');
    const project = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] };
    await library.saveProject(project);
    await jobs.automationJobsDatabase.list();
    await withSeriesDrafts('readwrite', store => store.put(draftRow()));
    return { library, project };
  }

  it('commits the delete and journals a retryable cleanup the online retry completes', async () => {
    const { library, project } = await offlineLibrary();

    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toMatchObject({
      name: 'ProjectDeletionCleanupPendingError', project: { id: project.id }, operationId: expect.any(String),
    });

    expect(await library.loadProjectStrict(project.id)).toBeNull();
    expect(await library.loadProjectsStrict()).toEqual([]);
    // Hydration reads this projection; it must stay readable without the chunk.
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([{ operationId: expect.any(String), projectId: project.id }]);
    // Still offline: the retry refuses on its own terms rather than handing a
    // deferred descriptor to the deleter as if it were a capture receipt.
    expect(await library.retryPendingProjectSeriesCleanupV1()).toMatchObject({ completed: 0, pending: 1,
      failures: [{ operationId: expect.any(String), cause: new Error('The series cleanup module is still unavailable.') }] });
    expect(await withSeriesDrafts('readonly', store => store.get('draft'))).toBeDefined();

    vi.doUnmock(SERIES_PERSISTENCE);
    expect(await library.retryPendingProjectSeriesCleanupV1()).toEqual({ completed: 1, pending: 0, failures: [] });
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
    expect(await withSeriesDrafts('readonly', store => store.get('draft'))).toBeUndefined();
  });

  it('binds the deferred cleanup to the deleted incarnation and spares a recreated project', async () => {
    const { library, project } = await offlineLibrary();
    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toThrow('needs a retry');

    await library.saveProject({ ...project, name: 'Recreated' });
    const recreated = await library.readProjectIncarnationV1(project.id);
    expect(recreated).not.toBeNull();
    await withSeriesDrafts('readwrite', store => store.put(draftRow({ projectIncarnation: recreated, incarnation: 'row-incarnation' })));

    vi.doUnmock(SERIES_PERSISTENCE);
    expect(await library.retryPendingProjectSeriesCleanupV1()).toEqual({ completed: 1, pending: 0, failures: [] });
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
    expect(await withSeriesDrafts('readonly', store => store.get('draft'))).toMatchObject({ projectIncarnation: recreated });
    expect((await library.loadProjectStrict(project.id))?.name).toBe('Recreated');
  });

  it('refuses a deferred journal row whose descriptor does not own its key', async () => {
    const { library, project } = await offlineLibrary();
    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toThrow('needs a retry');
    const [pending] = await library.loadPendingProjectSeriesCleanupV1();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put({ id: ['series-cleanup-v1', pending!.operationId],
        capture: { version: 'series-draft-cleanup-deferred-v1', projectId: project.id,
          projectIncarnation: 'some-incarnation', operationId: 'forged-operation' } });
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    });

    vi.doUnmock(SERIES_PERSISTENCE);
    expect(await library.retryPendingProjectSeriesCleanupV1()).toMatchObject({ completed: 0, pending: 1,
      failures: [{ operationId: pending!.operationId, cause: new Error('The retained series cleanup record is malformed.') }] });
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([{ operationId: pending!.operationId, projectId: null }]);
    expect(await withSeriesDrafts('readonly', store => store.get('draft'))).toBeDefined();
  });

  it('keeps the bounded journal fail-closed: a full journal still refuses the offline delete', async () => {
    const { library, project } = await offlineLibrary();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      for (let index = 0; index < 100; index++) tx.objectStore('projects').put({ id: ['series-cleanup-v1', String(index)] });
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    });
    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toThrow('Retry pending');
    expect(await library.loadProjectStrict(project.id)).toEqual(project);
  });
});
