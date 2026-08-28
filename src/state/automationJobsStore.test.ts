import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase, type AutomationJobListResult, type AutomationJobPlan } from '@/lib/automation/project/jobs/index';

import { createAutomationJobsStore } from './automationJobsStore';

const TEST_PLAN: AutomationJobPlan = {
  schemaVersion: 1,
  kind: 'generic-v1',
  recipeId: 'export-web',
  recipeVersion: '1',
  recipeSnapshot: {
    id: 'export-web',
    name: 'Export Web',
    description: 'Test recipe snapshot.',
    loop: 'proofing-handoff',
    tags: ['test'],
    steps: [{ type: 'operator-note', note: 'Run the export.' }],
  },
  target: { kind: 'active-document', documentId: null },
  parameters: {},
  attachments: [],
  steps: [{ id: 'export', label: 'Export', sideEffect: 'external' }],
};

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason?: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function listOnlyDatabase(list: () => Promise<AutomationJobListResult>): AutomationJobsDatabase {
  return {
    list,
    recoverStaleRunning: vi.fn().mockResolvedValue(undefined),
    garbageCollect: vi.fn().mockResolvedValue(undefined),
  } as unknown as AutomationJobsDatabase;
}

async function snapshotForRefreshTest(): Promise<AutomationJobListResult> {
  const database = new AutomationJobsDatabase({ databaseName: `automation-jobs-store-snapshot-${crypto.randomUUID()}`, indexedDb: new IDBFactory(), now: () => 100 });
  await database.submit({ id: 'job-snapshot', dedupeKey: 'snapshot', plan: TEST_PLAN });
  return database.list();
}

describe('createAutomationJobsStore', () => {
  it('hydrates from the durable database and mirrors durable mutations without persist middleware', async () => {
    const database = new AutomationJobsDatabase({ databaseName: 'automation-jobs-store', indexedDb: new IDBFactory(), now: () => 100 });
    await database.submit({ id: 'job-existing', dedupeKey: 'existing', plan: TEST_PLAN });
    const store = createAutomationJobsStore(database);

    expect(store.getState()).toMatchObject({ hydrationState: 'idle', jobs: [], error: null });
    await store.getState().hydrate();
    expect(store.getState()).toMatchObject({ hydrationState: 'ready', corruptCount: 0 });
    expect(store.getState().jobs.map((job) => job.id)).toEqual(['job-existing']);

    const submitted = await store.getState().submit({ id: 'job-new', dedupeKey: 'new', plan: TEST_PLAN });
    expect(submitted.status).toBe('created');
    expect(store.getState().jobs.map((job) => job.id).sort()).toEqual(['job-existing', 'job-new']);
  });

  it('mirrors a durable queued not-before change and its explicit clearing', async () => {
    const database = new AutomationJobsDatabase({ databaseName: 'automation-jobs-store-not-before', indexedDb: new IDBFactory(), now: () => 100 });
    await database.submit({ id: 'job-scheduled', dedupeKey: 'scheduled', plan: TEST_PLAN });
    const store = createAutomationJobsStore(database);
    await store.getState().hydrate();

    await expect(store.getState().setNotBefore('job-scheduled', 200)).resolves.toMatchObject({ status: 'updated' });
    expect(store.getState().jobs[0]?.notBeforeAt).toBe(200);

    await expect(store.getState().setNotBefore('job-scheduled', null)).resolves.toMatchObject({ status: 'updated' });
    expect(Object.prototype.hasOwnProperty.call(store.getState().jobs[0] ?? {}, 'notBeforeAt')).toBe(false);
  });

  it('hydrates observationally and shares concurrent hydration work without recovery or garbage collection', async () => {
    const listing = deferred<AutomationJobListResult>();
    const recoverStaleRunning = vi.fn().mockResolvedValue(undefined);
    const garbageCollect = vi.fn().mockResolvedValue(undefined);
    const database = {
      list: vi.fn().mockReturnValue(listing.promise),
      recoverStaleRunning,
      garbageCollect,
    } as unknown as AutomationJobsDatabase;
    const store = createAutomationJobsStore(database);

    const first = store.getState().hydrate();
    const second = store.getState().hydrate();
    expect(store.getState().hydrationState).toBe('loading');
    expect(database.list).toHaveBeenCalledTimes(1);
    expect(recoverStaleRunning).not.toHaveBeenCalled();
    expect(garbageCollect).not.toHaveBeenCalled();

    listing.resolve(await snapshotForRefreshTest());
    await Promise.all([first, second]);
    expect(store.getState().hydrationState).toBe('ready');
    expect(database.list).toHaveBeenCalledTimes(1);
    expect(recoverStaleRunning).not.toHaveBeenCalled();
    expect(garbageCollect).not.toHaveBeenCalled();
  });

  it('enters an error state when IndexedDB is unavailable', async () => {
    const database = new AutomationJobsDatabase({ indexedDb: undefined, openDatabase: () => { throw new Error('storage unavailable'); } });
    const store = createAutomationJobsStore(database);
    await store.getState().hydrate();
    expect(store.getState()).toMatchObject({ hydrationState: 'error', error: 'storage unavailable' });
  });

  it('uses a renderable generic error for empty, whitespace, and unknown initial-list failures', async () => {
    const failures: readonly unknown[] = [new Error(''), new Error('  \n\t  '), 'not an Error'];

    for (const failure of failures) {
      const store = createAutomationJobsStore(listOnlyDatabase(vi.fn().mockRejectedValue(failure)));

      await store.getState().hydrate();

      expect(store.getState()).toMatchObject({
        hydrationState: 'error',
        error: 'Automation jobs could not be loaded.',
      });
    }
  });

  it('keeps the newest refresh snapshot when overlapping lists resolve out of order', async () => {
    const first = deferred<AutomationJobListResult>();
    const second = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise));
    const store = createAutomationJobsStore(database);
    const older = await snapshotForRefreshTest();
    const newer: AutomationJobListResult = {
      ...older,
      jobs: older.jobs.map((job) => ({ ...job, updatedAt: job.updatedAt + 1_000 })),
      corruptCount: 2,
    };

    const olderRefresh = store.getState().refresh();
    const newerRefresh = store.getState().refresh();
    second.resolve(newer);
    await newerRefresh;
    first.resolve(older);
    await olderRefresh;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', corruptCount: 2, error: null });
    expect(store.getState().jobs).toEqual(newer.jobs);
  });

  it('does not let an obsolete refresh rejection replace newer ready data or its error state', async () => {
    const first = deferred<AutomationJobListResult>();
    const second = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise));
    const store = createAutomationJobsStore(database);
    const newest = await snapshotForRefreshTest();

    const olderRefresh = store.getState().refresh();
    const newerRefresh = store.getState().refresh();
    second.resolve({ ...newest, corruptCount: 1 });
    await newerRefresh;
    first.reject(new Error('stale list failure'));
    await expect(olderRefresh).rejects.toThrow('stale list failure');

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', corruptCount: 1, error: null });
    expect(store.getState().jobs).toEqual(newest.jobs);
  });

  it('keeps a newer empty refresh authoritative when an older hydrate resolves later', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);
    const older = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    refreshList.resolve({ jobs: [], corruptCount: 0 });
    await refresh;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', jobs: [], corruptCount: 0, error: null, refreshError: null });
    hydrateList.resolve(older);
    await hydration;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', jobs: [], corruptCount: 0, error: null, refreshError: null });
  });

  it('waits for a newer refresh instead of publishing an older hydrate snapshot first', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);
    const older = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    hydrateList.resolve(older);
    await hydration;

    expect(store.getState()).toMatchObject({ hydrationState: 'loading', jobs: [], corruptCount: 0, error: null });
    refreshList.resolve({ jobs: [], corruptCount: 0 });
    await refresh;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', jobs: [], corruptCount: 0, error: null, refreshError: null });
  });

  it('does not let an obsolete hydrate rejection replace a newer empty refresh', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    refreshList.resolve({ jobs: [], corruptCount: 0 });
    await refresh;
    hydrateList.reject(new Error('obsolete hydrate failure'));
    await hydration;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', jobs: [], corruptCount: 0, error: null, refreshError: null });
  });

  it('does not resurrect stale jobs after an authoritative empty snapshot later fails to refresh', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const emptyRefresh = deferred<AutomationJobListResult>();
    const failedRefresh = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn()
      .mockReturnValueOnce(hydrateList.promise)
      .mockReturnValueOnce(emptyRefresh.promise)
      .mockReturnValueOnce(failedRefresh.promise));
    const store = createAutomationJobsStore(database);
    const older = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    emptyRefresh.resolve({ jobs: [], corruptCount: 0 });
    await refresh;
    hydrateList.resolve(older);
    await hydration;

    const laterRefresh = store.getState().refresh();
    failedRefresh.reject(new Error('latest empty refresh failed'));
    await expect(laterRefresh).rejects.toThrow('latest empty refresh failed');

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', jobs: [], corruptCount: 0, error: null, refreshError: 'latest empty refresh failed' });
  });

  it('reconciles a mutation made during hydration with a fresh complete list', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const mutationRefresh = deferred<AutomationJobListResult>();
    const older = await snapshotForRefreshTest();
    const created = { ...older.jobs[0], id: 'job-created', dedupeKey: 'created', updatedAt: older.jobs[0].updatedAt + 1 };
    const fresh: AutomationJobListResult = { jobs: [...older.jobs, created], corruptCount: 0 };
    const database = {
      list: vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(mutationRefresh.promise),
      submit: vi.fn().mockResolvedValue({ status: 'created', job: created }),
    } as unknown as AutomationJobsDatabase;
    const store = createAutomationJobsStore(database);

    const hydration = store.getState().hydrate();
    await store.getState().submit({ id: 'job-created', dedupeKey: 'created', plan: TEST_PLAN });
    expect(database.list).toHaveBeenCalledTimes(2);
    hydrateList.resolve(older);
    let hydrationSettled = false;
    void hydration.then(() => { hydrationSettled = true; });
    await Promise.resolve();
    expect(hydrationSettled).toBe(false);
    mutationRefresh.resolve(fresh);
    await hydration;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', error: null, refreshError: null });
    expect(store.getState().jobs).toEqual(fresh.jobs);
  });

  it('settles ready from a same-turn fallback while hydration cleanup is still pending', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);
    const snapshot = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    hydrateList.resolve(snapshot);
    refreshList.reject(new Error('newer refresh failed'));
    await hydration;
    await expect(refresh).rejects.toThrow('newer refresh failed');

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', error: null, refreshError: 'newer refresh failed' });
    expect(store.getState().jobs).toEqual(snapshot.jobs);
  });

  it('uses a later stale success as fallback after the current refresh has failed', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);
    const snapshot = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    refreshList.reject(new Error('current refresh failed'));
    await expect(refresh).rejects.toThrow('current refresh failed');
    expect(store.getState()).toMatchObject({ hydrationState: 'error', error: 'current refresh failed' });
    hydrateList.resolve(snapshot);
    await hydration;

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', error: null, refreshError: 'current refresh failed' });
    expect(store.getState().jobs).toEqual(snapshot.jobs);
  });

  it('keeps the latest initial failure deterministic when every overlapping list fails', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    refreshList.reject(new Error('latest initial failure'));
    hydrateList.reject(new Error('obsolete initial failure'));
    await hydration;
    await expect(refresh).rejects.toThrow('latest initial failure');

    expect(store.getState()).toMatchObject({ hydrationState: 'error', jobs: [], error: 'latest initial failure', refreshError: null });
  });

  it('restores a valid hydrate snapshot when a newer overlapping refresh fails', async () => {
    const hydrateList = deferred<AutomationJobListResult>();
    const refreshList = deferred<AutomationJobListResult>();
    const database = listOnlyDatabase(vi.fn().mockReturnValueOnce(hydrateList.promise).mockReturnValueOnce(refreshList.promise));
    const store = createAutomationJobsStore(database);
    const snapshot = await snapshotForRefreshTest();

    const hydration = store.getState().hydrate();
    const refresh = store.getState().refresh();
    hydrateList.resolve(snapshot);
    await hydration;
    refreshList.reject(new Error('newer refresh failed'));
    await expect(refresh).rejects.toThrow('newer refresh failed');

    expect(store.getState()).toMatchObject({ hydrationState: 'ready', error: null, refreshError: 'newer refresh failed' });
    expect(store.getState().jobs).toEqual(snapshot.jobs);
  });

  it('keeps a usable snapshot visible when a later refresh fails', async () => {
    const existing = await snapshotForRefreshTest();
    const database = listOnlyDatabase(vi.fn()
      .mockResolvedValueOnce(existing)
      .mockRejectedValueOnce(new Error('latest list failure')));
    const store = createAutomationJobsStore(database);
    await store.getState().refresh();

    await expect(store.getState().refresh()).rejects.toThrow('latest list failure');
    expect(store.getState()).toMatchObject({ hydrationState: 'ready', corruptCount: 0, error: null, refreshError: 'latest list failure' });
    expect(store.getState().jobs).toEqual(existing.jobs);
  });

  it('clears a failed mutation health warning when a later current refresh authoritatively applies', async () => {
    const snapshot = await snapshotForRefreshTest();
    const database = {
      list: vi.fn().mockResolvedValue(snapshot),
      submit: vi.fn().mockRejectedValue(new Error('control write failed')),
    } as unknown as AutomationJobsDatabase;
    const store = createAutomationJobsStore(database);

    await expect(store.getState().submit({ id: 'job-new', dedupeKey: 'new', plan: TEST_PLAN })).rejects.toThrow('control write failed');
    expect(store.getState().mutationError).toBe('control write failed');

    await store.getState().refresh();

    expect(store.getState()).toMatchObject({
      hydrationState: 'ready',
      jobs: snapshot.jobs,
      mutationError: null,
      refreshError: null,
    });
  });

  it('does not let a snapshot started before a newer mutation failure clear mutation health', async () => {
    const listing = deferred<AutomationJobListResult>();
    const snapshot = await snapshotForRefreshTest();
    const database = {
      list: vi.fn().mockReturnValue(listing.promise),
      submit: vi.fn().mockRejectedValue(new Error('newer control write failed')),
    } as unknown as AutomationJobsDatabase;
    const store = createAutomationJobsStore(database);

    const refresh = store.getState().refresh();
    await expect(store.getState().submit({ id: 'job-new', dedupeKey: 'new', plan: TEST_PLAN })).rejects.toThrow('newer control write failed');
    listing.resolve(snapshot);
    await refresh;

    expect(store.getState()).toMatchObject({
      hydrationState: 'ready',
      jobs: snapshot.jobs,
      mutationError: 'newer control write failed',
      refreshError: null,
    });
  });

  it('preserves mutation health when the later refresh fails', async () => {
    const database = {
      list: vi.fn().mockRejectedValue(new Error('refresh failed')),
      submit: vi.fn().mockRejectedValue(new Error('control write failed')),
    } as unknown as AutomationJobsDatabase;
    const store = createAutomationJobsStore(database);

    await expect(store.getState().submit({ id: 'job-new', dedupeKey: 'new', plan: TEST_PLAN })).rejects.toThrow('control write failed');
    await expect(store.getState().refresh()).rejects.toThrow('refresh failed');

    expect(store.getState()).toMatchObject({
      hydrationState: 'error',
      error: 'refresh failed',
      mutationError: 'control write failed',
    });
  });
});
