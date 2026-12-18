import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE,
  AUTOMATION_JOB_EVENTS_STORE,
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_JOBS_DB_VERSION,
  AUTOMATION_JOBS_STORE,
  AUTOMATION_METHOD_CANDIDATES_STORE,
  AUTOMATION_METHOD_PUBLICATIONS_STORE,
  AUTOMATION_SERIES_DRAFTS_STORE,
  AutomationJobsDatabase,
  type AutomationProjectRecordStoreName,
} from './database';
import type { AutomationJobSubmission } from './types';

// The seven stores a v7 ledger has, built the way the current upgrade builds them.
const OLD_STORES: Readonly<Record<string, { keyPath: string | string[]; indexes: readonly [string, string | string[], boolean][] }>> = {
  [AUTOMATION_JOBS_STORE]: { keyPath: 'id', indexes: [['byDedupeKey', 'dedupeKey', true], ['byUpdatedAt', 'updatedAt', false], ['byStatus', 'status', false]] },
  [AUTOMATION_JOB_EVENTS_STORE]: { keyPath: ['jobId', 'sequence'], indexes: [['byJobId', 'jobId', false]] },
  [AUTOMATION_JOB_ITEMS_STORE]: { keyPath: ['jobId', 'ordinal'], indexes: [['byJobId', 'jobId', false], ['byStatus', ['jobId', 'status'], false]] },
  [AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE]: { keyPath: 'jobId', indexes: [['byCheckpointDigest', 'checkpointDigest', true], ['byUpdatedAt', 'updatedAt', false]] },
  [AUTOMATION_METHOD_PUBLICATIONS_STORE]: { keyPath: 'id', indexes: [['byOperationId', 'operationId', true]] },
  [AUTOMATION_METHOD_CANDIDATES_STORE]: { keyPath: 'id', indexes: [['byJobId', 'jobId', false]] },
  [AUTOMATION_SERIES_DRAFTS_STORE]: { keyPath: 'id', indexes: [['byProjectId', 'projectId', false], ['byUpdatedAt', 'updatedAt', false]] },
};

const OLD_ROWS: Readonly<Record<string, unknown>> = {
  [AUTOMATION_JOBS_STORE]: { id: 'legacy', dedupeKey: 'legacy', updatedAt: 1, status: 'interrupted', extra: { kept: [1, 2] } },
  [AUTOMATION_JOB_EVENTS_STORE]: { jobId: 'legacy', sequence: 1, payload: { type: 'info', message: 'Retained.' } },
  [AUTOMATION_JOB_ITEMS_STORE]: { jobId: 'legacy', ordinal: 0, status: 'pending', libraryReviewJournal: { state: 'uncertain' } },
  [AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE]: { jobId: 'legacy', checkpointDigest: 'retained-digest', updatedAt: 2 },
  [AUTOMATION_METHOD_PUBLICATIONS_STORE]: { id: 'publication', operationId: 'operation' },
  [AUTOMATION_METHOD_CANDIDATES_STORE]: { id: 'method:legacy:0', jobId: 'legacy', bytes: 10 },
  [AUTOMATION_SERIES_DRAFTS_STORE]: { id: 'draft', projectId: 'project', updatedAt: 3 },
};

/** Section 5 of the ADR draft: every new store's key path and indexes. */
const NEW_STORES: Readonly<Record<AutomationProjectRecordStoreName, { keyPath: string | string[]; indexes: Readonly<Record<string, string[]>> }>> = {
  projectRecord: { keyPath: ['projectId', 'projectCreatedAt', 'seq'], indexes: {
    byType: ['projectId', 'projectCreatedAt', 'type', 'seq'], byPhoto: ['projectId', 'projectCreatedAt', 'refId', 'seq'] } },
  rememberedFixes: { keyPath: ['projectId', 'projectCreatedAt', 'id'], indexes: {} },
  photoFeatures: { keyPath: ['projectId', 'projectCreatedAt', 'refId'], indexes: {} },
  photoLatest: { keyPath: ['projectId', 'projectCreatedAt', 'refId', 'lookMethodId'], indexes: {} },
  resultEvidence: { keyPath: ['projectId', 'projectCreatedAt', 'refId', 'resultId', 'stage'], indexes: { byJob: ['jobId', 'ordinal', 'stage'] } },
  runBindings: { keyPath: 'jobId', indexes: { byProject: ['projectId', 'projectCreatedAt'] } },
  recordMeta: { keyPath: 'key', indexes: {} },
};

/** Stores each older version had, as the three existing upgrade tests in `database.test.ts` build them. */
const STORES_AT: Readonly<Record<number, readonly string[]>> = {
  1: [AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE],
  4: [AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE],
  6: Object.keys(OLD_STORES),
  7: Object.keys(OLD_STORES),
};

function openRaw(factory: IDBFactory, name: string, version = AUTOMATION_JOBS_DB_VERSION, onUpgrade?: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => onUpgrade?.();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

function getAll(db: IDBDatabase, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Builds a ledger at `version` with that version's stores and one row in each. */
function seedLegacy(factory: IDBFactory, name: string, version: number): Promise<void> {
  const stores = STORES_AT[version]!;
  return new Promise<void>((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => {
      for (const storeName of stores) {
        const shape = OLD_STORES[storeName]!;
        const store = request.result.createObjectStore(storeName, { keyPath: shape.keyPath });
        for (const [index, keyPath, unique] of shape.indexes) store.createIndex(index, keyPath, { unique });
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction([...stores], 'readwrite');
      for (const storeName of stores) tx.objectStore(storeName).put(OLD_ROWS[storeName]);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
}

function indexNamesOf(db: IDBDatabase, store: string): string[] {
  return Array.from(db.transaction(store).objectStore(store).indexNames).sort();
}

async function expectOldRowsKept(factory: IDBFactory, name: string, version: number): Promise<void> {
  await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
  const db = await openRaw(factory, name, 8);
  try {
    expect(db.version).toBe(8);
    for (const store of STORES_AT[version]!) {
      expect(await getAll(db, store)).toEqual([OLD_ROWS[store]]);
      expect(indexNamesOf(db, store)).toEqual(OLD_STORES[store]!.indexes.map(([index]) => index).sort());
      const shape = OLD_STORES[store]!;
      const objectStore = db.transaction(store).objectStore(store);
      expect(objectStore.keyPath).toEqual(shape.keyPath);
      for (const [index, keyPath, unique] of shape.indexes) {
        expect(objectStore.index(index).keyPath).toEqual(keyPath);
        expect(objectStore.index(index).unique).toBe(unique);
      }
    }
  } finally { db.close(); }
}

function submission(id: string): AutomationJobSubmission {
  return {
    id, dedupeKey: id, plan: {
      schemaVersion: 1, kind: 'generic-v1', recipeId: 'export-web', recipeVersion: '1.0.0',
      recipeSnapshot: { id: 'export-web', name: 'Export Web', description: 'Test recipe snapshot.', loop: 'proofing-handoff', tags: ['test'],
        steps: [{ type: 'operator-note', note: 'Run the export.' }] },
      target: { kind: 'attachments' }, parameters: { format: 'webp', quality: 85 },
      attachments: [{ kind: 'file-handle', id: 'input-1', name: 'hero.psd', mimeType: 'image/vnd.adobe.photoshop', byteLength: 1234, lastModified: 10, relativePath: null }],
      steps: [{ id: 'export', label: 'Export for web', sideEffect: 'external' }],
    },
  };
}

describe('automation jobs database v8: the project record stores', () => {
  let factory: IDBFactory;
  let name: string;
  let counter = 0;
  beforeEach(() => {
    factory = new IDBFactory();
    counter += 1;
    name = `jobs-v8-${counter}`;
  });

  it('keeps every v7 row and index when it upgrades to v8', async () => {
    await seedLegacy(factory, name, 7);
    await expectOldRowsKept(factory, name, 7);
  });

  it('has exactly the seven old and seven new stores, with the key paths and indexes of the ADR', async () => {
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
    const db = await openRaw(factory, name);
    try {
      expect(Array.from(db.objectStoreNames).sort()).toEqual([...Object.keys(OLD_STORES), ...Object.keys(NEW_STORES)].sort());
      for (const [storeName, shape] of Object.entries(NEW_STORES)) {
        const store = db.transaction(storeName).objectStore(storeName);
        expect(store.keyPath).toEqual(shape.keyPath);
        expect(store.autoIncrement).toBe(false);
        expect(Array.from(store.indexNames).sort()).toEqual(Object.keys(shape.indexes).sort());
        for (const [index, keyPath] of Object.entries(shape.indexes)) {
          expect(store.index(index).keyPath).toEqual(keyPath);
          expect(store.index(index).unique).toBe(false);
        }
      }
    } finally { db.close(); }
  });

  it.each([1, 4, 6])('keeps every row of a v%i ledger when it upgrades to v8', async version => {
    await seedLegacy(factory, name, version);
    await expectOldRowsKept(factory, name, version);
  });

  it('refuses an older build after the upgrade, and its write changes nothing', async () => {
    await seedLegacy(factory, name, 7);
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
    await expect(openRaw(factory, name, 7)).rejects.toMatchObject({ name: 'VersionError' });
    const older = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, openDatabase: databaseName => factory.open(databaseName, 7) });
    await expect(older.submit(submission('stale-writer'))).rejects.toMatchObject({ name: 'VersionError' });
    const db = await openRaw(factory, name);
    try {
      expect(await getAll(db, AUTOMATION_JOBS_STORE)).toEqual([OLD_ROWS[AUTOMATION_JOBS_STORE]]);
    } finally { db.close(); }
  });

  it('creates all fourteen stores empty on a fresh database', async () => {
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
    const db = await openRaw(factory, name);
    try {
      expect(db.objectStoreNames.length).toBe(14);
      for (const store of Array.from(db.objectStoreNames)) expect(await getAll(db, store)).toEqual([]);
    } finally { db.close(); }
  });

  it('does nothing the second time it opens at v8', async () => {
    await seedLegacy(factory, name, 7);
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
    const first = await openRaw(factory, name);
    const stores = Array.from(first.objectStoreNames);
    first.close();
    let upgraded = false;
    const again = await openRaw(factory, name, 8, () => { upgraded = true; });
    try {
      expect(upgraded).toBe(false);
      expect(Array.from(again.objectStoreNames)).toEqual(stores);
      expect(await getAll(again, AUTOMATION_JOBS_STORE)).toEqual([OLD_ROWS[AUTOMATION_JOBS_STORE]]);
    } finally { again.close(); }
  });

  it('runs the upgrade again over an existing v8 database, as the next bump will, and keeps every row', async () => {
    await seedLegacy(factory, name, 7);
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }).list();
    const v8 = await openRaw(factory, name);
    const stores = Array.from(v8.objectStoreNames);
    const meta = { key: 'install', v: 1, installId: 'c'.repeat(32), createdAt: 1 };
    await new Promise<void>((resolve, reject) => {
      const tx = v8.transaction('recordMeta', 'readwrite');
      tx.objectStore('recordMeta').put(meta);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    v8.close();
    await new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, openDatabase: databaseName => factory.open(databaseName, 9) }).list();
    const v9 = await openRaw(factory, name, 9);
    try {
      expect(v9.version).toBe(9);
      expect(Array.from(v9.objectStoreNames)).toEqual(stores);
      for (const store of STORES_AT[7]!) expect(await getAll(v9, store)).toEqual([OLD_ROWS[store]]);
      expect(await getAll(v9, 'recordMeta')).toEqual([meta]);
    } finally { v9.close(); }
  });

  it('opens a project record transaction only over project record stores', () => {
    const database = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory });
    const run = async () => 0;
    expect(() => database.transactProjectRecord(['jobs' as AutomationProjectRecordStoreName], 'readonly', run)).toThrow(TypeError);
    expect(() => database.transactProjectRecord(['projectRecord', 'jobs' as AutomationProjectRecordStoreName], 'readonly', run)).toThrow(TypeError);
    expect(() => database.transactProjectRecord([], 'readonly', run)).toThrow(TypeError);
  });

  it('is version 8', () => {
    expect(AUTOMATION_JOBS_DB_VERSION).toBe(8);
  });
});
