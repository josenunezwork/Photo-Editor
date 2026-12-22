import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectRecord, resetProjectRecordHandleForTests } from '@/lib/automation/project/record/projectRecordHandle';
import { recordDigest } from '@/lib/automation/project/record/recordPrimitives';
import {
  readUnattended, setUnattended, settleUnattendedRuns, watchedFolderIdentity,
} from './unattended';
import { scheduleIdentity, bindUnattendedRun, unattendedStart } from './unattendedRun';

const PROJECT = { projectId: 'project-1', projectCreatedAt: 1_700_000_000_000 } as const;
const LOOK_DIGEST = 'a'.repeat(64);
let database: AutomationJobsDatabase;
let seq = 0;

beforeEach(async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  database = new AutomationJobsDatabase({ databaseName: `unattended-${++seq}`, indexedDb: new IDBFactory() });
  await database.list();
  projectRecord(database);
});
afterEach(() => { resetProjectRecordHandleForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const events = async (type: 'autonomy-set' | 'run-started' | 'run-ended') => (await projectRecord().readEventsOfType(PROJECT, type)).rows;

const gate = async (overrides: Partial<Parameters<typeof unattendedStart>[0]> = {}) => unattendedStart({
  project: PROJECT, startedBy: 'watch-folder', identity: await watchedFolderIdentity('g1'),
  targets: ['a', 'b', 'c'], newTargets: new Set(['a', 'b', 'c']), modelOnDevice: true, ...overrides,
});

describe('folder identity', () => {
  it('gives two grants two identities and the same grant the same one', async () => {
    expect(await watchedFolderIdentity('g1')).toBe(await watchedFolderIdentity('g1'));
    expect(await watchedFolderIdentity('g1')).not.toBe(await watchedFolderIdentity('g2'));
    expect(await scheduleIdentity(PROJECT)).not.toBe(await scheduleIdentity({ ...PROJECT, projectCreatedAt: 1 }));
    expect(await scheduleIdentity(PROJECT)).not.toBe(await watchedFolderIdentity(PROJECT.projectId));
  });

  it('digests nothing but the grant id or the project key', async () => {
    expect(await watchedFolderIdentity('g1')).toBe(await recordDigest('folder', { watched: 'g1' }));
    expect(await scheduleIdentity(PROJECT)).toBe(await recordDigest('folder', { schedule: 'project-1', createdAt: PROJECT.projectCreatedAt }));
  });
});

describe('the tick', () => {
  it('is off until the person sets it, and is written with actor person', async () => {
    const identity = await watchedFolderIdentity('g1');
    expect(await readUnattended(PROJECT, identity)).toBe(false);
    expect(await setUnattended(PROJECT, identity, true)).toBe(true);
    expect(await readUnattended(PROJECT, identity)).toBe(true);
    const rows = await events('autonomy-set');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'person', refId: null, jobId: null, folderDigest: identity, on: true });
  });

  it('lets the newest row win: on, then off, is off', async () => {
    const identity = await watchedFolderIdentity('g1');
    await setUnattended(PROJECT, identity, true);
    await setUnattended(PROJECT, identity, false);
    expect(await readUnattended(PROJECT, identity)).toBe(false);
  });

  it('answers false when the record cannot be written', async () => {
    vi.spyOn(projectRecord(), 'appendEvent').mockResolvedValueOnce({ ok: false, refusal: 'record-full' });
    expect(await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true)).toBe(false);
  });
});

describe('the gate', () => {
  it('refuses with no tick', async () => {
    expect(await gate()).toEqual({ ok: false, why: 'not-turned-on' });
  });

  it('refuses when the tick is for another folder', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g2'), true);
    expect(await gate()).toEqual({ ok: false, why: 'not-turned-on' });
  });

  it('refuses when the look model is not on the device', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true);
    expect(await gate({ modelOnDevice: false })).toEqual({ ok: false, why: 'model-not-on-device' });
  });

  it('says nothing is new when every target already has a result', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true);
    expect(await gate({ newTargets: new Set(['z']) })).toEqual({ ok: false, why: 'nothing-new' });
  });

  it('keeps only the new targets, with limits that cannot send or spend', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true);
    expect(await gate({ newTargets: new Set(['a', 'c']) })).toEqual({
      ok: true, targets: ['a', 'c'], limits: { startedBy: 'watch-folder', leavesDevice: false, spendCeilingMicros: 0 },
    });
  });

  it('refuses when the record cannot be read', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true);
    vi.spyOn(projectRecord(), 'readEventsOfType').mockRejectedValueOnce(new Error('closed'));
    expect(await gate()).toEqual({ ok: false, why: 'refused' });
  });

  it('fails closed on an unreadable tick row', async () => {
    await setUnattended(PROJECT, await watchedFolderIdentity('g1'), true);
    vi.spyOn(projectRecord(), 'readEventsOfType').mockResolvedValueOnce({ rows: [], unreadable: 1, truncated: false });
    expect(await gate()).toEqual({ ok: false, why: 'not-turned-on' });
  });
});

describe('the run rows', () => {
  const limits = { startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 } as const;

  it('writes one run-started by the run and one binding with the run\'s limits', async () => {
    expect(await bindUnattendedRun({ project: PROJECT, jobId: 'job-1', lookMethodId: 'look-1', lookContentDigest: LOOK_DIGEST, limits, targetCount: 4, now: 7 }))
      .toEqual({ started: true, bound: true });
    expect(await events('run-started')).toEqual([expect.objectContaining({ actor: 'run', jobId: 'job-1', startedBy: 'schedule', targetCount: 4 })]);
    const { row } = await projectRecord().readRunBinding('job-1');
    expect(row).toMatchObject({ jobId: 'job-1', limits, fixes: [], scope: null, createdAt: 7 });
  });

  it('binds no remembered choice to a run nobody started, even when a caller passes some', async () => {
    const fix = { fixId: 'fix-1', reason: 'source-enlargement-required', override: 'keep-size' };
    const input = { project: PROJECT, jobId: 'job-2', lookMethodId: 'look-1', lookContentDigest: LOOK_DIGEST, limits, targetCount: 1, fixes: [fix] };
    await bindUnattendedRun(input as Parameters<typeof bindUnattendedRun>[0]);
    const { row } = await projectRecord().readRunBinding('job-2');
    expect(row).toMatchObject({ jobId: 'job-2', fixes: [] });
  });

  it('never writes a second binding for the same job', async () => {
    const input = { project: PROJECT, jobId: 'job-1', lookMethodId: 'look-1', lookContentDigest: LOOK_DIGEST, limits, targetCount: 1 };
    await bindUnattendedRun(input);
    expect((await bindUnattendedRun(input)).bound).toBe(false);
  });

  it('settles each ended run once; hidden when found later', async () => {
    const input = { project: PROJECT, lookMethodId: 'look-1', lookContentDigest: LOOK_DIGEST, limits, targetCount: 1 };
    await bindUnattendedRun({ ...input, jobId: 'job-now' });
    await bindUnattendedRun({ ...input, jobId: 'job-old' });
    await bindUnattendedRun({ ...input, jobId: 'job-running' });
    const jobs = [
      { id: 'job-now', status: 'succeeded', updatedAt: 1_000 },
      { id: 'job-old', status: 'cancelled', updatedAt: 1_000 - 10 * 60_000 },
      { id: 'job-running', status: 'running', updatedAt: 1_000 },
      { id: 'job-person', status: 'succeeded', updatedAt: 1_000 },
    ];
    expect(await settleUnattendedRuns(PROJECT, jobs, () => true, 1_000)).toBe(2);
    expect(await settleUnattendedRuns(PROJECT, jobs, () => true, 1_000)).toBe(0);
    const ended = await events('run-ended');
    expect(ended.find(row => row.jobId === 'job-now')).toMatchObject({ status: 'succeeded', finishedHidden: false });
    expect(ended.find(row => row.jobId === 'job-old')).toMatchObject({ status: 'cancelled', finishedHidden: true });
  });
});
