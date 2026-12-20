import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AutomationJobsDatabase } from './database';
import {
  PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE,
  classifyProjectMethodStorage,
  projectMethodStorageReclaimReport,
  type ProjectMethodStorageReclaimDatabase,
  type ProjectMethodStorageReclaimItem,
  type ProjectMethodStorageReclaimJob,
} from './projectMethodStorageReclaim';
import { PROJECT_METHOD_JOB_KIND, type ProjectMethodKeepJournal, type ProjectMethodSourceHead } from './projectMethodTypes';
import type { AutomationJobStatus } from './types';

const HEAD_ONE: ProjectMethodSourceHead = { headTileDocumentId: 'tile-1', revisionAtAdd: 1, versionCount: 0 };
const HEAD_TWO: ProjectMethodSourceHead = { headTileDocumentId: 'tile-2', revisionAtAdd: 2, versionCount: 1 };

interface Row { readonly photo: string; readonly bytes: number; readonly keep?: ProjectMethodKeepJournal['state']; readonly head?: ProjectMethodSourceHead }

function job(id: string, status: AutomationJobStatus, projectId: string, projectCreatedAt: number, createdAt: number, rows: readonly Row[],
  lease = false): { job: ProjectMethodStorageReclaimJob; items: ProjectMethodStorageReclaimItem[] } {
  const targets = rows.map(row => ({ documentRefId: row.photo, ...HEAD_ONE, sourceJson: '{}' }));
  const record = {
    id, createdAt, status, ...(lease ? { lease: { ownerId: 'tab', epoch: 1, expiresAt: 1 } } : {}),
    plan: { kind: PROJECT_METHOD_JOB_KIND, target: { kind: 'project', projectId }, projectMethod: { projectCreatedAt, targets } },
  } as unknown as ProjectMethodStorageReclaimJob;
  const items = rows.map((row, ordinal): ProjectMethodStorageReclaimItem => ({
    ordinal, documentRefId: row.photo,
    methodResult: { candidateId: `${id}:${ordinal}`, payloadDigest: 'a'.repeat(64), storageBytes: row.bytes, executionJson: '{}',
      ...(row.head ? { sourceHead: row.head } : {}) },
    ...(row.keep ? { methodKeep: { operationId: `op-${id}-${ordinal}`, state: row.keep } as ProjectMethodKeepJournal } : {}),
  }));
  return { job: record, items };
}

function mixedFixture() {
  const sets = [
    job('deleted-project', 'succeeded', 'gone', 10, 50, [{ photo: 'a', bytes: 100 }, { photo: 'b', bytes: 200, keep: 'kept' }]),
    // Same id as a live project, but the job belongs to the incarnation that was deleted.
    job('recreated-project', 'succeeded', 'reborn', 5, 60, [{ photo: 'a', bytes: 400 }]),
    job('cancelled', 'cancelled', 'live', 10, 70, [
      { photo: 'a', bytes: 1_000 }, { photo: 'b', bytes: 2_000, keep: 'kept' }, { photo: 'c', bytes: 4_000, keep: 'intent' }]),
    job('failed', 'failed', 'live', 10, 80, [{ photo: 'a', bytes: 8_000 }]),
    job('older', 'succeeded', 'live', 10, 100, [
      { photo: 'a', bytes: 10_000 }, { photo: 'b', bytes: 20_000, keep: 'kept' },
      { photo: 'c', bytes: 40_000, keep: 'undo-intent' }, { photo: 'd', bytes: 80_000 }, { photo: 'e', bytes: 160_000, keep: 'undone' }]),
    job('newer', 'succeeded', 'live', 10, 200, [
      { photo: 'a', bytes: 1_000_000 }, { photo: 'd', bytes: 2_000_000, head: HEAD_TWO }, { photo: 'e', bytes: 4_000_000 }]),
    job('paused', 'paused', 'gone', 10, 300, [{ photo: 'a', bytes: 7, keep: 'kept' }, { photo: 'b', bytes: 9 }]),
  ];
  return {
    jobs: sets.map(set => set.job),
    itemsByJob: new Map(sets.map(set => [set.job.id, set.items] as const)),
    liveProjects: new Map([['live', 10], ['reborn', 9]]),
    now: 1_234,
  };
}

describe('classifyProjectMethodStorage', () => {
  it('counts every prepared result once, under its first reason, and balances to the total', () => {
    const report = classifyProjectMethodStorage(mixedFixture());
    expect(report.byReason).toEqual({
      'project-deleted': 100 + 200 + 400,
      'job-ended': 1_000 + 2_000 + 8_000,
      kept: 20_000,
      superseded: 10_000 + 160_000,
    });
    expect(report.keepByCause).toEqual({
      'active-job': 7 + 9,
      'keep-in-flight': 4_000 + 40_000,
      ready: 80_000 + 1_000_000 + 2_000_000 + 4_000_000,
    });
    expect(report.totalBytes).toBe(100 + 200 + 400 + 7_000 + 8_000 + 310_000 + 7_000_000 + 16);
    const listed = report.reclaimable.reduce((sum, row) => sum + row.bytes, 0);
    expect(listed).toBe(report.reclaimableBytes);
    expect(listed + report.keepBytes).toBe(report.totalBytes);
    expect(report.keepBytes).toBe(16 + 44_000 + 7_080_000);
    expect(report.generatedAt).toBe(1_234);
    expect(report.reclaimable).toEqual([
      { reason: 'project-deleted', jobId: 'deleted-project', projectId: 'gone', ordinals: [0, 1], bytes: 300,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['project-deleted'] },
      { reason: 'project-deleted', jobId: 'recreated-project', projectId: 'reborn', ordinals: [0], bytes: 400,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['project-deleted'] },
      { reason: 'job-ended', jobId: 'cancelled', projectId: 'live', ordinals: [0, 1], bytes: 3_000,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'] },
      { reason: 'job-ended', jobId: 'failed', projectId: 'live', ordinals: [0], bytes: 8_000,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'] },
      { reason: 'kept', jobId: 'older', projectId: 'live', ordinals: [1], bytes: 20_000,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.kept },
      { reason: 'superseded', jobId: 'older', projectId: 'live', ordinals: [0, 4], bytes: 170_000,
        consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.superseded },
    ]);
  });

  it.each(['queued', 'running', 'paused', 'interrupted'] as const)(
    'never lists a %s job, even when its project is deleted mid-run', (status) => {
      const set = job('active', status, 'gone', 10, 1, [{ photo: 'a', bytes: 50, keep: 'kept' }, { photo: 'b', bytes: 70 }]);
      const report = classifyProjectMethodStorage({ jobs: [set.job], itemsByJob: new Map([['active', set.items]]), liveProjects: new Map(), now: 0 });
      expect(report.reclaimable).toEqual([]);
      expect(report.keepByCause['active-job']).toBe(120);
      expect(report.keepBytes).toBe(report.totalBytes);
    });

  it('never lists a job a worker still holds a lease on', () => {
    const set = job('leased', 'cancelled', 'live', 10, 1, [{ photo: 'a', bytes: 50 }], true);
    const report = classifyProjectMethodStorage({ jobs: [set.job], itemsByJob: new Map([['leased', set.items]]), liveProjects: new Map([['live', 10]]), now: 0 });
    expect(report.reclaimable).toEqual([]);
  });

  it.each(['intent', 'undo-intent', 'uncertain'] as const)(
    'never lists an item whose Keep is %s, in a finished, ended or deleted-project job', (keep) => {
      const sets = [
        job('done', 'succeeded', 'live', 10, 1, [{ photo: 'a', bytes: 11, keep }]),
        job('ended', 'cancelled', 'live', 10, 2, [{ photo: 'a', bytes: 13, keep }]),
        job('orphan', 'succeeded', 'gone', 10, 3, [{ photo: 'a', bytes: 17, keep }]),
        // A newer ready result for the same photo must not turn the in-flight one into a superseded copy.
        job('later', 'succeeded', 'live', 10, 4, [{ photo: 'a', bytes: 19 }]),
      ];
      const report = classifyProjectMethodStorage({ jobs: sets.map(set => set.job),
        itemsByJob: new Map(sets.map(set => [set.job.id, set.items] as const)), liveProjects: new Map([['live', 10]]), now: 0 });
      expect(report.reclaimable).toEqual([]);
      expect(report.keepByCause).toEqual({ 'active-job': 0, 'keep-in-flight': 41, ready: 19 });
    });

  it('keeps the newest ready result for a photo and never lets an ended or running job supersede', () => {
    const sets = [
      job('first', 'succeeded', 'live', 10, 1, [{ photo: 'a', bytes: 1 }]),
      job('second', 'succeeded', 'live', 10, 2, [{ photo: 'a', bytes: 2 }]),
      job('third', 'succeeded', 'live', 10, 3, [{ photo: 'a', bytes: 4 }]),
      job('ended-later', 'cancelled', 'live', 10, 4, [{ photo: 'a', bytes: 8 }]),
      job('running-later', 'running', 'live', 10, 5, [{ photo: 'a', bytes: 16 }]),
      job('other-project', 'succeeded', 'other', 10, 6, [{ photo: 'a', bytes: 32 }]),
    ];
    const report = classifyProjectMethodStorage({ jobs: sets.map(set => set.job),
      itemsByJob: new Map(sets.map(set => [set.job.id, set.items] as const)), liveProjects: new Map([['live', 10], ['other', 10]]), now: 0 });
    expect(report.byReason).toEqual({ 'project-deleted': 0, 'job-ended': 8, kept: 0, superseded: 3 });
    expect(report.keepByCause).toEqual({ 'active-job': 16, 'keep-in-flight': 0, ready: 4 + 32 });
  });

  it('breaks createdAt ties deterministically by job id, deduplicates repeated candidateIds, and stays balanced on zero and near-4 GB sizes', () => {
    const tieA = job('job-a', 'succeeded', 'live', 10, 500, [{ photo: 'p1', bytes: 2 * 1024 ** 3 }]);
    const tieB = job('job-b', 'succeeded', 'live', 10, 500, [{ photo: 'p1', bytes: 2 * 1024 ** 3 - 1 }]);
    const zeroJob = job('job-zero', 'failed', 'live', 10, 500, [{ photo: 'p2', bytes: 0 }]);
    // Duplicate candidateId in the same job's item list must be counted once, not twice.
    const dupItems = [...tieA.items, tieA.items[0]!];
    const report = classifyProjectMethodStorage({
      jobs: [tieB.job, tieA.job, zeroJob.job],
      itemsByJob: new Map([
        [tieA.job.id, dupItems],
        [tieB.job.id, tieB.items],
        [zeroJob.job.id, zeroJob.items],
      ]),
      liveProjects: new Map([['live', 10]]),
      now: 999,
    });
    expect(report.totalBytes).toBe(4 * 1024 ** 3 - 1);
    expect(report.keepBytes + report.reclaimableBytes).toBe(report.totalBytes);
    expect(report.byReason.superseded).toBe(2 * 1024 ** 3);
    expect(report.keepByCause.ready).toBe(2 * 1024 ** 3 - 1);
    expect(report.reclaimable.find(row => row.jobId === 'job-a')).toMatchObject({ reason: 'superseded', ordinals: [0] });
    expect(report.reclaimable.find(row => row.jobId === 'job-b')).toBeUndefined();
  });
});

describe('projectMethodStorageReclaimReport', () => {
  it('gathers through the two readers only and performs no write', async () => {
    const fixture = mixedFixture();
    const reads: string[] = [];
    const readers: ProjectMethodStorageReclaimDatabase = {
      list: async () => { reads.push('list'); return { jobs: [...fixture.jobs], corruptCount: 2 }; },
      listItems: async (jobId) => { reads.push(`items:${jobId}`); return { items: [...fixture.itemsByJob.get(jobId) ?? []], corruptCount: 1 }; },
    };
    // Every other member of the Jobs database, mutating or not, throws; so does a read-write transaction.
    const database = new Proxy(readers, {
      get(target, property) {
        if (property === 'list' || property === 'listItems') return target[property];
        if (property === 'transact') return (_stores: unknown, mode: string) => {
          if (mode !== 'readonly') throw new Error('The storage report opened a read-write transaction.');
          throw new Error('The storage report reached past its two readers.');
        };
        throw new Error(`The storage report touched database.${String(property)}.`);
      },
      set() { throw new Error('The storage report wrote to the database object.'); },
    });
    const frozenProjects = Object.freeze([Object.freeze({ id: 'live', createdAt: 10 }), Object.freeze({ id: 'reborn', createdAt: 9 })]);
    const report = await projectMethodStorageReclaimReport({
      database, loadProjects: async () => { reads.push('projects'); return frozenProjects; }, now: () => 1_234,
    });
    expect(report).toEqual({ ...classifyProjectMethodStorage(fixture), unreadable: { jobs: 2, items: fixture.jobs.length } });
    expect(report.reclaimableBytes).toBeGreaterThan(0);
    // Jobs before projects: a project created during the read is never reported as deleted.
    expect(reads).toEqual(['list', ...fixture.jobs.map(entry => `items:${entry.id}`), 'projects']);
  });

  it('fails rather than reporting every project as deleted when the Library cannot be read', async () => {
    const fixture = mixedFixture();
    await expect(projectMethodStorageReclaimReport({
      database: { list: async () => ({ jobs: [...fixture.jobs], corruptCount: 0 }), listItems: async () => ({ items: [], corruptCount: 0 }) },
      loadProjects: async () => { throw new Error('Library unavailable'); }, now: () => 0,
    })).rejects.toThrow('Library unavailable');
  });

  it('reads a real Jobs database without opening a read-write transaction', async () => {
    // An empty store keeps this cheap; the two readers are also called directly so both run under the guard.
    const indexedDb = new IDBFactory(), databaseName = 'storage-reclaim-readonly';
    const database = new AutomationJobsDatabase({ indexedDb, databaseName });
    await database.list();
    const modes: string[] = [];
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDb.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const prototype = Object.getPrototypeOf(connection) as IDBDatabase;
    const original = prototype.transaction;
    connection.close();
    prototype.transaction = function (this: IDBDatabase, stores: string | Iterable<string>, mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
      modes.push(mode ?? 'readonly');
      if (mode !== undefined && mode !== 'readonly') throw new Error('The storage report opened a read-write transaction.');
      return original.call(this, stores as string, mode, options);
    };
    try {
      const report = await projectMethodStorageReclaimReport({ database, loadProjects: async () => [], now: () => 5 });
      expect(report).toMatchObject({ totalBytes: 0, keepBytes: 0, reclaimable: [], unreadable: { jobs: 0, items: 0 } });
      expect(await database.listItems('no-such-job')).toEqual({ items: [], corruptCount: 0 });
      // The guard itself is live: a mutating call on the same database is refused by it.
      await expect(database.setPinned('no-such-job', true)).rejects.toThrow('read-write');
    } finally { prototype.transaction = original; }
    expect(modes).toEqual(['readonly', 'readonly', 'readwrite']);
  });

  it('attaches live project names and look names from versionJson or recipeSnapshot, omitting projectName for deleted or recreated projects', async () => {
    const withMeta = (
      id: string,
      status: AutomationJobStatus,
      projectId: string,
      projectCreatedAt: number,
      createdAt: number,
      rows: readonly Row[],
      meta: { readonly versionJson?: string; readonly recipeName?: string; readonly targetProjectName?: string },
    ) => {
      const built = job(id, status, projectId, projectCreatedAt, createdAt, rows);
      const plan = built.job.plan as unknown as Record<string, unknown>;
      const target = plan.target as Record<string, unknown>;
      const projectMethod = plan.projectMethod as Record<string, unknown>;
      if (meta.targetProjectName) target.projectName = meta.targetProjectName;
      if (meta.versionJson !== undefined) projectMethod.versionJson = meta.versionJson;
      if (meta.recipeName) plan.recipeSnapshot = { name: meta.recipeName };
      return built;
    };

    const sets = [
      withMeta('live-version', 'cancelled', 'p-live', 10, 100, [{ photo: 'a', bytes: 1_000 }], {
        versionJson: JSON.stringify({ definition: { name: 'Studio White' } }),
        recipeName: 'Fallback Look',
        targetProjectName: 'Old Project Name',
      }),
      withMeta('live-fallback', 'failed', 'p-live', 10, 110, [{ photo: 'b', bytes: 2_000 }], {
        versionJson: '{not-json',
        recipeName: 'Warm Matte',
      }),
      withMeta('deleted-proj', 'succeeded', 'p-gone', 10, 120, [{ photo: 'a', bytes: 3_000 }], {
        versionJson: JSON.stringify({ definition: { name: 'Clean Cutout' } }),
        targetProjectName: 'Deleted Name',
      }),
      // Recreated project reuses p-reborn with a newer createdAt: must not borrow the new project's name.
      withMeta('recreated-proj', 'succeeded', 'p-reborn', 5, 130, [{ photo: 'a', bytes: 4_000 }], {
        versionJson: JSON.stringify({ definition: { name: 'Soft Shadow' } }),
      }),
    ];

    const report = await projectMethodStorageReclaimReport({
      database: {
        list: async () => ({ jobs: sets.map(set => set.job), corruptCount: 0 }),
        listItems: async jobId => ({ items: sets.find(set => set.job.id === jobId)?.items ?? [], corruptCount: 0 }),
      },
      loadProjects: async () => [
        { id: 'p-live', createdAt: 10, name: 'Spring Shoes' },
        { id: 'p-reborn', createdAt: 99, name: 'Brand New Project' },
      ],
      now: () => 500,
    });

    const byJob = new Map(report.reclaimable.map(row => [row.jobId, row]));
    expect(byJob.get('live-version')).toMatchObject({ projectName: 'Spring Shoes', lookName: 'Studio White' });
    expect(byJob.get('live-fallback')).toMatchObject({ projectName: 'Spring Shoes', lookName: 'Warm Matte' });
    expect(byJob.get('deleted-proj')).toMatchObject({ reason: 'project-deleted', lookName: 'Clean Cutout' });
    expect(byJob.get('deleted-proj')?.projectName).toBeUndefined();
    expect(byJob.get('recreated-proj')).toMatchObject({ reason: 'project-deleted', lookName: 'Soft Shadow' });
    expect(byJob.get('recreated-proj')?.projectName).toBeUndefined();
  });
});
