import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTOMATION_JOBS_DB_NAME, AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  RECORD_REMOVAL_PENDING_KEY, deleteProjectRecord, drainPendingRecordRemovals, readPendingRecordRemovals, removeProjectRecordOrQueue,
} from './deleteProjectRecord';
import { createProjectRecordDb, type ProjectRecordDbPort } from './projectRecordDb';
import { resetProjectRecordHandleForTests } from './projectRecordHandle';
import type { ProjectKeyV1 } from './recordPrimitives';

const STORES = ['projectRecord', 'rememberedFixes', 'photoFeatures', 'photoLatest', 'resultEvidence', 'runBindings'] as const;
const A: ProjectKeyV1 = { projectId: 'project-a', projectCreatedAt: 1_000 };
/** Same id as A, made later: a different project that must keep its rows. */
const A_AGAIN: ProjectKeyV1 = { projectId: 'project-a', projectCreatedAt: 2_000 };
const B: ProjectKeyV1 = { projectId: 'project-b', projectCreatedAt: 1_000 };

/** One raw row in each of the six stores. Removal reads keys only, so rows need only their key parts. */
function rowsOf(p: ProjectKeyV1, tag: string): [typeof STORES[number], Record<string, unknown>][] {
  const k = { projectId: p.projectId, projectCreatedAt: p.projectCreatedAt };
  return [
    ['projectRecord', { ...k, seq: 1, type: 'fix-proposed', refId: 'ref-1' }],
    ['projectRecord', { ...k, seq: 2, type: 'result-kept', refId: 'ref-1' }],
    ['rememberedFixes', { ...k, id: 'fix-1' }],
    ['photoFeatures', { ...k, refId: 'ref-1' }],
    ['photoLatest', { ...k, refId: 'ref-1', lookMethodId: 'look-1' }],
    ['resultEvidence', { ...k, refId: 'ref-1', resultId: `method:job-${tag}:0`, stage: 'draft', jobId: `job-${tag}`, ordinal: 0 }],
    ['runBindings', { ...k, jobId: `job-${tag}` }],
  ];
}

async function seed(database: AutomationJobsDatabase, rows: readonly [string, Record<string, unknown>][]): Promise<void> {
  await database.transactProjectRecord([...STORES], 'readwrite', async tx => {
    for (const [store, row] of rows) tx.objectStore(store).put(row);
  });
}

async function count(database: AutomationJobsDatabase, p: ProjectKeyV1): Promise<Record<string, number>> {
  return database.transactProjectRecord([...STORES, 'recordMeta'], 'readonly', async tx => {
    const out: Record<string, number> = {};
    for (const store of STORES) {
      const all = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const request = tx.objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
        request.onerror = () => reject(request.error);
      });
      out[store] = all.filter(r => r.projectId === p.projectId && r.projectCreatedAt === p.projectCreatedAt).length;
    }
    return out;
  });
}

const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; }, clear: () => values.clear(), getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null, removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); },
  };
}

describe('deleteProjectRecord', () => {
  let database: AutomationJobsDatabase;
  let n = 0;
  beforeEach(async () => {
    n += 1;
    database = new AutomationJobsDatabase({ databaseName: `record-removal-${n}`, indexedDb: new IDBFactory() });
    await database.list();
  });

  it('removes every row of one project from all six stores and leaves every other project and the install id', async () => {
    await seed(database, [...rowsOf(A, 'a'), ...rowsOf(A_AGAIN, 'a2'), ...rowsOf(B, 'b')]);
    const record = createProjectRecordDb(database, { now: () => 1, keyRange: IDBKeyRange });
    const install = await record.readOrCreateInstallId();
    expect(total(await count(database, A))).toBe(7);

    await deleteProjectRecord(database, A, IDBKeyRange);

    expect(await count(database, A)).toEqual(Object.fromEntries(STORES.map(s => [s, 0])));
    for (const other of [A_AGAIN, B]) expect(total(await count(database, other))).toBe(7);
    expect(await record.readOrCreateInstallId()).toEqual(install);
  });

  it('retries a failed removal once, queues it after a second failure, and the next handle drains it', async () => {
    await seed(database, rowsOf(A, 'a'));
    const storage = memoryStorage();
    let calls = 0;
    const flaky = (failures: number): ProjectRecordDbPort => ({
      transactProjectRecord: (stores, mode, work) => (++calls <= failures ? Promise.reject(new Error('busy')) : database.transactProjectRecord(stores, mode, work)),
    });

    expect(await removeProjectRecordOrQueue(flaky(1), A, { keyRange: IDBKeyRange, storage })).toBe('removed');
    expect(calls).toBe(2);
    expect(total(await count(database, A))).toBe(0);

    await seed(database, rowsOf(A, 'a'));
    calls = 0;
    expect(await removeProjectRecordOrQueue(flaky(2), A, { keyRange: IDBKeyRange, storage })).toBe('queued');
    expect(readPendingRecordRemovals(storage)).toEqual([A]);
    expect(total(await count(database, A))).toBe(7);

    expect(await drainPendingRecordRemovals(database, { keyRange: IDBKeyRange, storage })).toBe(1);
    expect(storage.getItem(RECORD_REMOVAL_PENDING_KEY)).toBeNull();
    expect(total(await count(database, A))).toBe(0);
  });

  it('is covered by local erase, which removes the whole jobs database', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('indexedDB', {
      deleteDatabase: (name: string) => {
        deleted.push(name);
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.(new Event('success')));
        return request;
      },
    });
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());
    vi.doMock('@/lib/library/libraryDb', () => ({
      clearRecentAssets: async () => true, clearCreativeExampleDataV1: async () => true,
      clearProjectSyncConsentsV1: async () => ({ complete: true, changedProjects: [] }),
    }));
    vi.doMock('@/lib/library/providerKeyStore', () => ({ clearProviderKeys: async () => true }));
    try {
      const { eraseLocalWorkspaceData } = await import('@/lib/hosted/localPrivacy');
      await eraseLocalWorkspaceData();
      expect(deleted).toContain(AUTOMATION_JOBS_DB_NAME);
    } finally {
      vi.doUnmock('@/lib/library/libraryDb');
      vi.doUnmock('@/lib/library/providerKeyStore');
      vi.unstubAllGlobals();
    }
  });
});

describe('record removal with the project lifecycle', () => {
  afterEach(() => { resetProjectRecordHandleForTests(); vi.unstubAllGlobals(); });

  it('keeps the record through a soft delete and a restore, and removes it at the permanent delete', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    vi.resetModules();
    const { useLibraryStore } = await import('@/state/libraryStore');
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    useLibraryStore.setState({ projects: [], lastDeletedProjectId: null, lastArchivedProjectId: null, hubProjectId: null });
    const store = useLibraryStore.getState();
    const created = await store.createProject('Record');
    const key = { projectId: created.id, projectCreatedAt: created.createdAt };
    await automationJobsDatabase.list();
    await seed(automationJobsDatabase, rowsOf(key, 'x'));

    await store.deleteProject(created.id);
    expect(total(await count(automationJobsDatabase, key))).toBe(7);
    await store.restoreDeletedProject(created.id);
    expect(total(await count(automationJobsDatabase, key))).toBe(7);

    await store.deleteProject(created.id);
    const trashed = useLibraryStore.getState().projects.find(p => p.id === created.id);
    await store.permanentlyDeleteProject(created.id, trashed?.deletedAt);
    expect(total(await count(automationJobsDatabase, key))).toBe(0);
  });

  it('queues the removal when the record code cannot load at the permanent delete, and the next removal drains it', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.resetModules();
    vi.doMock('@/lib/automation/project/record/deleteProjectRecord', () => { throw new Error('The chunk did not load.'); });
    try {
      const { useLibraryStore } = await import('@/state/libraryStore');
      const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
      useLibraryStore.setState({ projects: [], lastDeletedProjectId: null, lastArchivedProjectId: null, hubProjectId: null });
      const store = useLibraryStore.getState();
      const created = await store.createProject('Record');
      const key = { projectId: created.id, projectCreatedAt: created.createdAt };
      await automationJobsDatabase.list();
      await seed(automationJobsDatabase, rowsOf(key, 'x'));
      await store.deleteProject(created.id);
      const trashed = useLibraryStore.getState().projects.find(p => p.id === created.id);
      await store.permanentlyDeleteProject(created.id, trashed?.deletedAt);
      expect(readPendingRecordRemovals(storage)).toEqual([key]);
      expect(total(await count(automationJobsDatabase, key))).toBe(7);

      // The next permanent delete that can load the code removes its own project and drains the list.
      expect(await removeProjectRecordOrQueue(automationJobsDatabase, B, { keyRange: IDBKeyRange, storage })).toBe('removed');
      expect(readPendingRecordRemovals(storage)).toEqual([]);
      expect(total(await count(automationJobsDatabase, key))).toBe(0);
    } finally {
      vi.doUnmock('@/lib/automation/project/record/deleteProjectRecord');
    }
  });
});
