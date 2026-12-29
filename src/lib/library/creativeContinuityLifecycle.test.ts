import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { deleteCreativeExampleV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { clearCreativeExampleDataV1, deleteCreativeAssignmentDataV1, deleteProjectWithTileIntegrity,
  ProjectDeletionCleanupPendingError, loadPendingProjectSeriesCleanupV1, readProjectIncarnationV1, retryPendingProjectSeriesCleanupV1,
  loadProjectStrict, loadProjectsStrict, reconcileTileIntegrity, mutateProject, runCreativeExampleTransactionV1, saveProject } from './libraryDb';

const projectId = 'project';
const brief = { objective: 'Natural light', keep: ['Texture'], avoid: [], successChecks: [], updatedAt: 1 };
const row = (id: string, assignmentId: string | null = null, exampleId: string | null = null) => ({
  id: JSON.stringify(['context', projectId, id]), projectId, assignmentId, exampleId, revision: 1, payload: { note: id },
});
const snapshot = () => runCreativeExampleTransactionV1('readonly', (_projects, examples, _store, continuity) => ({ examples, continuity }));
const seed = (...rows: ReturnType<typeof row>[]) => runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _values, store) => { for (const value of rows) store.put(value); });
async function withSeriesStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  await automationJobsDatabase.inspectSeriesDraftStorageV1();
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
const series = (id: string) => ({ id, projectId, storageVersion: 1, retiredAt: null, updatedAt: 1, payload: { version: 'future-inert' } });

let preview: Blob;
let example: CreativeProjectExampleV1;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })));
  preview = pngFixture();
  example = { version: 'creative-project-example-v1', id: 'example', projectId, assignmentId: null,
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: await sha256Blob(preview), createdAt: 1 };
  await saveProject({ id: projectId, name: 'Saved project', createdAt: 1, updatedAt: 1, documents: [], brief });
  await saveCreativeExampleV1(example, preview);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('CP12 compatible cleanup without positive context influence', () => {
  it('erases both companion stores, preserves the saved brief and rotates content-free epochs', async () => {
    await seed(row('direction'));
    expect(await clearCreativeExampleDataV1()).toBe(true);
    const first = await snapshot();
    expect(first.examples).toEqual([{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }]);
    expect(first.continuity).toEqual([{ id: 'lifecycle', epoch: expect.any(String) }]);
    expect((await loadProjectStrict(projectId))?.brief).toEqual(brief);
    expect(await clearCreativeExampleDataV1()).toBe(true);
    const second = await snapshot();
    expect(second.examples).not.toEqual(first.examples);
    expect(second.continuity).not.toEqual(first.continuity);
  });

  it('does not report Erase complete or partially clear examples when sidecar cleanup aborts', async () => {
    await seed(row('direction'));
    const before = await snapshot();
    const clear = IDBObjectStore.prototype.clear;
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
      const request = clear.call(this);
      if (this.name === 'creativeContinuity') this.transaction.abort();
      return request;
    });
    expect(await clearCreativeExampleDataV1()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it('deletes example-owned context but preserves independent written context with a missing reference', async () => {
    const direction = row('direction', null, 'example');
    const instruction = { ...row('instruction'), payload: { note: 'Natural light', reference: 'example' } };
    await seed(direction, instruction);
    expect(await deleteCreativeExampleV1(projectId, 'example')).toMatchObject({ code: 'deleted' });
    expect((await snapshot()).continuity).toEqual([instruction]);
    expect((await snapshot()).examples).toEqual([{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }]);
  });

  it('deletes project-owned sidecars by canonical primary key despite a damaged project index field', async () => {
    await seed({ ...row('direction'), projectId: 'wrong-index' });
    await deleteProjectWithTileIntegrity(projectId);
    expect(await loadProjectStrict(projectId)).toBeNull();
    expect((await snapshot()).continuity).toEqual([]);
  });

  it('does not import the series parser when an empty Hub has no cleanup markers', async () => {
    const parserModule = vi.fn(() => { throw new Error('Unexpected Agent module import'); });
    vi.doMock('@/lib/automation/agent/creativePartner/series/seriesPersistence', parserModule);
    try {
      // Resolve the mock before exercising the import-free path so registration and cleanup cannot race.
      const { loadPendingProjectSeriesCleanupV1: loadEmptyHubCleanup } = await import('./libraryDb');
      expect(await loadEmptyHubCleanup()).toEqual([]);
      vi.stubGlobal('indexedDB', new IDBFactory());
      expect(await loadEmptyHubCleanup()).toEqual([]);
      expect(parserModule).not.toHaveBeenCalled();
    } finally { vi.doUnmock('@/lib/automation/agent/creativePartner/series/seriesPersistence'); }
  });

  it('actual project deletion removes populated Jobs series and drains its durable cleanup receipt', async () => {
    await withSeriesStore('readwrite', store => store.put(series('series')));
    expect(await deleteProjectWithTileIntegrity(projectId)).toMatchObject({ id: projectId });
    expect(await withSeriesStore('readonly', store => store.get('series'))).toBeUndefined();
    expect(await retryPendingProjectSeriesCleanupV1()).toEqual({ completed: 0, pending: 0, failures: [] });
  });

  it('reports committed deletion with retryable cleanup and preserves a recreated project incarnation', async () => {
    await withSeriesStore('readwrite', store => store.put(series('series')));
    const before = await readProjectIncarnationV1(projectId);
    const cleanup = vi.spyOn(automationJobsDatabase, 'deleteCapturedSeriesDraftsV1').mockRejectedValueOnce(new Error('Cleanup unavailable'));
    await expect(deleteProjectWithTileIntegrity(projectId)).rejects.toMatchObject({
      name: 'ProjectDeletionCleanupPendingError', project: { id: projectId }, operationId: expect.any(String),
    });
    expect(await loadProjectStrict(projectId)).toBeNull();
    expect(await loadPendingProjectSeriesCleanupV1()).toEqual([{ projectId, operationId: expect.any(String) }]);
    expect(await retryPendingProjectSeriesCleanupV1([])).toEqual({ completed: 0, pending: 0, failures: [] });
    expect(await withSeriesStore('readonly', store => store.get('series'))).toBeDefined();
    await saveProject({ id: projectId, name: 'Recreated', createdAt: 1, updatedAt: 1, documents: [] });
    const after = await readProjectIncarnationV1(projectId);
    expect(after).not.toBe(before);
    await withSeriesStore('readwrite', store => store.put({ ...series('series'), projectIncarnation: after, incarnation: crypto.randomUUID() }));
    cleanup.mockRestore();
    expect(await retryPendingProjectSeriesCleanupV1()).toEqual({ completed: 1, pending: 0, failures: [] });
    expect(await loadPendingProjectSeriesCleanupV1()).toEqual([]);
    expect(await withSeriesStore('readonly', store => store.get('series'))).toMatchObject({ projectIncarnation: after });
    expect((await loadProjectStrict(projectId))?.name).toBe('Recreated');
  });

  it('retains a failed retry receipt and never hides its failure', async () => {
    await withSeriesStore('readwrite', store => store.put(series('series')));
    const cleanup = vi.spyOn(automationJobsDatabase, 'deleteCapturedSeriesDraftsV1').mockRejectedValue(new Error('Cleanup unavailable'));
    await expect(deleteProjectWithTileIntegrity(projectId)).rejects.toBeInstanceOf(ProjectDeletionCleanupPendingError);
    expect(await retryPendingProjectSeriesCleanupV1()).toMatchObject({ completed: 0, pending: 1,
      failures: [{ operationId: expect.any(String), cause: expect.any(Error) }] });
    cleanup.mockRestore();
    expect(await retryPendingProjectSeriesCleanupV1()).toMatchObject({ completed: 1, pending: 0 });
    expect(await withSeriesStore('readonly', store => store.get('series'))).toBeUndefined();
  });

  it('refuses deletion when the bounded retry journal is full and retains the project', async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('gimpshop-library'); request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      for (let index = 0; index < 100; index++) tx.objectStore('projects').put({ id: ['series-cleanup-v1', String(index)] });
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    });
    await expect(deleteProjectWithTileIntegrity(projectId)).rejects.toThrow('Retry pending');
    expect((await loadProjectStrict(projectId))?.brief).toEqual(brief);
    expect(await loadPendingProjectSeriesCleanupV1()).toHaveLength(100);
    expect(await loadProjectsStrict()).toHaveLength(1);
    expect(await reconcileTileIntegrity([])).toMatchObject({ corruptMaintenanceRecords: 0, referencedTileIds: [] });
  });

  it('does not delete a recreated project when identity changes during Jobs capture', async () => {
    await withSeriesStore('readwrite', store => store.put(series('series')));
    const cancel = vi.spyOn(automationJobsDatabase, 'cancelSeriesDraftCleanupV1');
    const capture = automationJobsDatabase.captureSeriesDraftCleanupV1.bind(automationJobsDatabase);
    vi.spyOn(automationJobsDatabase, 'captureSeriesDraftCleanupV1').mockImplementationOnce(async (id, incarnation) => {
      const receipt = await capture(id, incarnation);
      // Simulate another tab completing Delete and recreating an identical project.
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open('gimpshop-library'); request.onsuccess = () => resolve(request.result);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put({ id: ['project-incarnation-v1', projectId], incarnation: crypto.randomUUID() });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
      });
      return receipt;
    });
    await expect(deleteProjectWithTileIntegrity(projectId)).rejects.toThrow('changed identity');
    expect(cancel).toHaveBeenCalledOnce();
    expect(await withSeriesStore('readonly', store => store.get('series'))).toBeDefined();
    expect((await loadProjectStrict(projectId))?.brief).toEqual(brief);
  });

  it('removes Assignment-owned evidence while retaining explicitly project-owned context', async () => {
    const retained = row('direction');
    await seed(retained, row('comparison', 'assignment'));
    await deleteCreativeAssignmentDataV1('assignment');
    expect((await snapshot()).continuity).toEqual([retained]);
    expect((await snapshot()).examples).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: JSON.stringify(['assignment-deleted', 'assignment']) }),
      expect.objectContaining({ id: 'lifecycle' }),
    ]));
  });

  it('orders a synchronous read-tail action before an overlapping project write and observes that write afterward', async () => {
    const order: string[] = [];
    let pending: ReturnType<typeof mutateProject> | undefined;
    await runCreativeExampleTransactionV1('readonly', (projects) => {
      expect(projects.find(project => project.id === projectId)?.brief).toEqual(brief);
      pending = mutateProject(projectId, (project) => {
        order.push('durable-brief-write');
        return { ...project, brief: { ...brief, objective: 'Cool light', updatedAt: 2 } };
      }, 'not-the-person');
      order.push('synchronous-final-action');
    });
    await pending;
    expect(order).toEqual(['synchronous-final-action', 'durable-brief-write']);
    expect((await loadProjectStrict(projectId))?.brief?.objective).toBe('Cool light');
  });
});
