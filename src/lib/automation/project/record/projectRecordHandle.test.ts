import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { RECORD_REMOVAL_PENDING_KEY } from './deleteProjectRecord';
import { projectRecord, resetProjectRecordHandleForTests } from './projectRecordHandle';

afterEach(() => { resetProjectRecordHandleForTests(); vi.unstubAllGlobals(); });

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; }, clear: () => values.clear(), getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null, removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); },
  };
}

async function evidenceCount(database: AutomationJobsDatabase): Promise<number> {
  return database.transactProjectRecord(['resultEvidence'], 'readonly', tx => new Promise<number>((resolve, reject) => {
    const request = tx.objectStore('resultEvidence').count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

it('makes one handle and drains queued removals the first time it is made', async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  const database = new AutomationJobsDatabase({ databaseName: 'record-handle', indexedDb: new IDBFactory() });
  await database.list();
  const project = { projectId: 'gone', projectCreatedAt: 1 };
  await database.transactProjectRecord(['resultEvidence'], 'readwrite', async tx => {
    tx.objectStore('resultEvidence').put({ ...project, refId: 'r', resultId: 'method:j:0', stage: 'draft', jobId: 'j', ordinal: 0 });
  });
  storage.setItem(RECORD_REMOVAL_PENDING_KEY, JSON.stringify([project, { projectId: 7 }]));

  const handle = projectRecord(database);
  expect(projectRecord(database)).toBe(handle);
  await vi.waitFor(async () => expect(await evidenceCount(database)).toBe(0));
  await vi.waitFor(() => expect(storage.getItem(RECORD_REMOVAL_PENDING_KEY)).toBeNull());
});
