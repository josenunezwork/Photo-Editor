import { afterEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { runProjectMethodJob } from './projectMethodExecutor';
import { keepProjectMethodResults } from './projectMethodKeep';
import { PROJECT_METHOD_RELEASED_REASON } from './projectMethodStorage';
import type { AutomationJobRecord } from './types';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const TOTAL_ID = 'method-candidate-storage-total-v1';
type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;

function rawStore<T>(s: Setup, name: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(name, mode);
      const request = run(tx.objectStore(name));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

const storedTotal = async (s: Setup) =>
  (await rawStore<{ bytes: number } | undefined>(s, AUTOMATION_METHOD_CANDIDATES_STORE, 'readonly', store => store.get(TOTAL_ID)))?.bytes;
const candidateIds = async (s: Setup) =>
  (await rawStore<IDBValidKey[]>(s, AUTOMATION_METHOD_CANDIDATES_STORE, 'readonly', store => store.getAllKeys())).filter(key => key !== TOTAL_ID);

/** Runs the three-photo Look to the end, so every photo holds a prepared result. */
async function finishedRun(s: Setup) {
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource },
    async () => s.project, { assertActive() {} });
  const items = (await s.database.listItems('method-job')).items;
  expect(items.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
  return items;
}

/** Stands in for a tab that closed mid-run or a run a person paused: the same ledger, another status. */
async function setStatus(s: Setup, status: AutomationJobRecord['status']) {
  const job = (await s.database.load('method-job')).job!;
  const terminal = status === 'succeeded' || status === 'failed' || status === 'cancelled';
  await rawStore(s, AUTOMATION_JOBS_STORE, 'readwrite', store => store.put({ ...job, status, lease: null,
    outcome: terminal ? { ...job.outcome!, status } : null }));
  expect((await s.database.load('method-job')).job?.status).toBe(status);
}

it('frees an interrupted run’s un-kept results, keeps a kept photo, and lowers the total by exactly the freed bytes', async () => {
  const s = await methodJobTestSetup();
  const items = await finishedRun(s);
  expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['kept']);
  await setStatus(s, 'interrupted');
  const before = (await storedTotal(s))!;
  const freedBytes = items[1]!.methodResult!.storageBytes + items[2]!.methodResult!.storageBytes;
  expect(freedBytes).toBeGreaterThan(0);

  // The button's size comes from a dry run, which must write nothing.
  const measured = await s.database.releaseStoppedRunCandidates('project', { dryRun: true });
  expect(measured).toEqual({ runs: 1, results: 2, bytes: freedBytes });
  expect(await storedTotal(s)).toBe(before);
  expect(await candidateIds(s)).toHaveLength(3);

  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual(measured);
  expect(await storedTotal(s)).toBe(before - freedBytes);
  expect(await candidateIds(s)).toEqual([items[0]!.methodResult!.candidateId]);
  const after = (await s.database.listItems('method-job')).items;
  expect(after[0]).toMatchObject({ status: 'succeeded', methodKeep: { state: 'kept' } });
  for (const item of after.slice(1)) {
    expect(item).toMatchObject({ status: 'skipped', skipReason: PROJECT_METHOD_RELEASED_REASON });
    expect(item.needsCheck).toBeUndefined();
    expect(item.methodResult).toBeUndefined();
  }
  expect((await s.database.load('method-job')).job?.batchSummary).toMatchObject({
    processed: 1, skipped: 2, completed: 3, candidateStorageBytes: items[0]!.methodResult!.storageBytes,
  });
  // A second press finds nothing left to free.
  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual({ runs: 0, results: 0, bytes: 0 });
});

it('never frees a paused run, a run a tab still holds, another project’s run or a finished run nobody re-prepared', async () => {
  const s = await methodJobTestSetup();
  await finishedRun(s);
  const total = await storedTotal(s);
  const nothing = { runs: 0, results: 0, bytes: 0 };
  // Finished and not superseded: its ready results are what Review offers to keep.
  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual(nothing);
  expect(await s.database.releaseStoppedRunCandidates('another-project')).toEqual(nothing);
  await setStatus(s, 'paused');
  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual(nothing);
  await setStatus(s, 'interrupted');
  // Another tab took the stopped run back: it holds the lease, so its results are not this tab's to free.
  const stopped = (await s.database.load('method-job')).job!;
  expect((await s.database.resumeOrphanedRun('method-job', stopped.updatedAt, 'test')).status).toBe('updated');
  expect((await s.database.claim('method-job', 'other-tab', 100_000)).status).toBe('claimed');
  expect((await s.database.load('method-job')).job?.lease).toBeTruthy();
  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual(nothing);
  expect(await storedTotal(s)).toBe(total);
  expect(await candidateIds(s)).toHaveLength(3);
});

it('frees a cancelled run the same way as an interrupted one', async () => {
  const s = await methodJobTestSetup();
  const items = await finishedRun(s);
  await setStatus(s, 'paused');
  expect((await s.database.requestControl('method-job', 'cancel', 'test')).status).toBe('updated');
  expect((await s.database.load('method-job')).job?.status).toBe('cancelled');
  const bytes = items.reduce((sum, item) => sum + item.methodResult!.storageBytes, 0);
  expect(await s.database.releaseStoppedRunCandidates('project')).toEqual({ runs: 1, results: 3, bytes });
  expect(await candidateIds(s)).toEqual([]);
});
