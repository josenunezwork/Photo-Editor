import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE,
  AUTOMATION_JOB_EVENTS_STORE,
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_JOBS_DB_VERSION,
  AUTOMATION_SERIES_DRAFTS_STORE,
  AUTOMATION_JOBS_STORE,
  AutomationJobsDatabase,
} from './database';
import {
  buildInteractiveRunCheckpointV1,
  buildInteractiveRunJournalProjectionV1,
  type BuildInteractiveRunJournalProjectionV1Input,
  type InteractiveRunJournalProjectionV1,
} from './interactiveRunCheckpoint';

const digest = (digit: string): string => digit.repeat(64);

async function receipt(
  overrides: Partial<BuildInteractiveRunJournalProjectionV1Input> = {},
): Promise<InteractiveRunJournalProjectionV1> {
  const value = await buildInteractiveRunJournalProjectionV1({
    sequence: 0,
    turn: 1,
    kind: 'checkpoint',
    operationCode: 'checkpoint',
    outcome: 'ok',
    sideEffect: 'none',
    revisionBefore: 4,
    revisionAfter: 4,
    summaryCode: 'saved',
    errorCode: null,
    settlement: 'not-applicable',
    ...overrides,
  });
  if (!value) throw new Error('Expected a valid test receipt.');
  return value;
}

async function checkpoint(
  planDigit = '1',
  journal: readonly InteractiveRunJournalProjectionV1[] = [],
) {
  const value = await buildInteractiveRunCheckpointV1({
    digests: { plan: digest(planDigit), source: digest('2'), catalog: digest('3'), engine: digest('4') },
    cursor: { nextTurn: journal.length === 0 ? 1 : 2, nextPlanStep: journal.length },
    counters: {
      turns: journal.length === 0 ? 0 : 1,
      mutationAuthorityConsumed: journal.filter((entry) => entry.sideEffect === 'mutation').length,
      visualObservations: journal.filter((entry) => entry.sideEffect === 'visual-observation' && entry.outcome === 'ok').length,
      externalEffectsInitiated: journal.filter((entry) => entry.sideEffect === 'external').length,
    },
    reloadPhase: journal.some((entry) => entry.outcome === 'uncertain') ? 'recovery-required' : 'needs-source-reopen',
    journal,
  });
  if (!value) throw new Error('Expected a valid test checkpoint.');
  return value;
}

function openRaw(factory: IDBFactory, name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Raw IndexedDB open failed.'));
  });
}

describe('durable interactive Agent Run Jobs database', () => {
  let factory: IDBFactory;
  let name: string;
  let now: number;
  let database: AutomationJobsDatabase;

  beforeEach(() => {
    factory = new IDBFactory();
    name = `interactive-run-jobs-${Math.random()}`;
    now = 1_000;
    database = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
  });

  it('migrates V3 in place and preserves existing stores while adding checkpoint and inert series stores', async () => {
    const request = factory.open(name, 3);
    await new Promise<void>((resolve, reject) => {
      request.onupgradeneeded = () => {
        const db = request.result;
        const jobs = db.createObjectStore(AUTOMATION_JOBS_STORE, { keyPath: 'id' });
        jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
        jobs.createIndex('byUpdatedAt', 'updatedAt');
        jobs.createIndex('byStatus', 'status');
        const events = db.createObjectStore(AUTOMATION_JOB_EVENTS_STORE, { keyPath: ['jobId', 'sequence'] });
        events.createIndex('byJobId', 'jobId');
        const items = db.createObjectStore(AUTOMATION_JOB_ITEMS_STORE, { keyPath: ['jobId', 'ordinal'] });
        items.createIndex('byJobId', 'jobId');
        items.createIndex('byStatus', ['jobId', 'status']);
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(AUTOMATION_JOB_EVENTS_STORE, 'readwrite');
        tx.objectStore(AUTOMATION_JOB_EVENTS_STORE).add({
          jobId: 'legacy-job', sequence: 1, createdAt: 1,
          payload: { type: 'info', message: 'Legacy event.' },
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error ?? new Error('V3 seed failed.'));
      };
      request.onerror = () => reject(request.error ?? new Error('V3 open failed.'));
    });

    expect(await database.listEvents('legacy-job')).toMatchObject({ corruptCount: 0, events: [{ sequence: 1 }] });
    const upgraded = await openRaw(factory, name, AUTOMATION_JOBS_DB_VERSION);
    expect(upgraded.version).toBe(5);
    expect([...upgraded.objectStoreNames]).toContain(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE);
    expect([...upgraded.objectStoreNames]).toContain(AUTOMATION_SERIES_DRAFTS_STORE);
    upgraded.close();
  });

  it('atomically creates, reloads, lists, and deduplicates a non-runnable Job/checkpoint pair', async () => {
    const initial = await checkpoint();
    const created = await database.createInteractiveRunJob(initial);
    expect(created.status).toBe('created');
    if (created.status === 'conflict') throw new Error('Expected created run.');
    expect(created.run.job).toMatchObject({
      status: 'paused',
      plan: {
        kind: 'interactive-agent-run-v1',
        executionAuthority: 'none',
        resumePolicy: 'explicit-user-action',
        attachments: [],
        parameters: {},
      },
      attempts: [],
      artifacts: [],
    });
    expect(JSON.stringify(created.run)).not.toMatch(/goal|prompt|provider|documentId|actionId|roleId|pixel|base64/i);

    const reloaded = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    await expect(reloaded.loadInteractiveRunJob(created.run.job.id)).resolves.toMatchObject({
      status: 'loaded', run: { checkpoint: { checkpointDigest: initial.checkpointDigest } },
    });
    await expect(reloaded.list()).resolves.toMatchObject({ jobs: [{ id: created.run.job.id }], corruptCount: 0 });
    await expect(reloaded.listInteractiveRunJobs()).resolves.toMatchObject({
      runs: [{ job: { id: created.run.job.id }, checkpoint: { checkpointDigest: initial.checkpointDigest } }],
      corruptCount: 0,
    });
    await expect(reloaded.createInteractiveRunJob(initial)).resolves.toMatchObject({ status: 'deduped' });
    await expect(reloaded.claim(created.run.job.id, 'background-worker', 1_000)).resolves.toMatchObject({ status: 'ineligible' });
    await expect(reloaded.requestControl(created.run.job.id, 'resume', 'generic-coordinator')).resolves.toMatchObject({ status: 'invalid-transition' });
    await expect(reloaded.loadInteractiveRunForExplicitResume(created.run.job.id, initial.checkpointDigest, true)).resolves.toMatchObject({
      status: 'loaded', run: { checkpoint: { reload: { executionAuthority: 'none' } } },
    });
  });

  it('uses digest CAS and monotonic journal ordering for atomic checkpoint updates', async () => {
    const initial = await checkpoint();
    const created = await database.createInteractiveRunJob(initial);
    if (created.status === 'conflict') throw new Error('Expected created run.');
    const next = await checkpoint('1', [await receipt()]);
    now += 10;
    await expect(database.updateInteractiveRunCheckpoint(created.run.job.id, initial.checkpointDigest, next)).resolves.toMatchObject({
      status: 'updated', run: { job: { status: 'paused', updatedAt: now }, checkpoint: { checkpointDigest: next.checkpointDigest } },
    });
    await expect(database.updateInteractiveRunCheckpoint(created.run.job.id, initial.checkpointDigest, next)).resolves.toMatchObject({ status: 'conflict' });
    await expect(database.updateInteractiveRunCheckpoint(created.run.job.id, next.checkpointDigest, initial)).resolves.toMatchObject({ status: 'invalid-transition' });
    await expect(database.loadInteractiveRunJob(created.run.job.id)).resolves.toMatchObject({
      status: 'loaded', run: { checkpoint: { checkpointDigest: next.checkpointDigest } },
    });
    await expect(database.createInteractiveRunJob(initial)).resolves.toMatchObject({
      status: 'deduped', run: { job: { id: created.run.job.id }, checkpoint: { checkpointDigest: next.checkpointDigest } },
    });
  });

  it('quarantines uncertainty as recovery-required and never exposes generic resume', async () => {
    const uncertain = await receipt({
      kind: 'execution',
      operationCode: 'gimpshop.set_layer_properties',
      sideEffect: 'mutation',
      outcome: 'uncertain',
      errorCode: 'commit-state-uncertain',
      settlement: 'outcome-uncertain',
    });
    const quarantined = await checkpoint('5', [uncertain]);
    const created = await database.createInteractiveRunJob(quarantined);
    if (created.status === 'conflict') throw new Error('Expected created run.');
    expect(created.run.job).toMatchObject({ status: 'interrupted', steps: [{ status: 'uncertain' }] });
    expect(created.run.checkpoint.reload).toEqual({
      phase: 'recovery-required', executionAuthority: 'none', uncertainQuarantine: true,
    });
    await expect(database.claim(created.run.job.id, 'background-worker', 1_000)).resolves.toMatchObject({ status: 'ineligible' });
    await expect(database.requestControl(created.run.job.id, 'resume', 'generic-coordinator')).resolves.toMatchObject({ status: 'invalid-transition' });
  });

  it('deletes the Job, checkpoint, events, and item ledger in one cascade', async () => {
    const initial = await checkpoint();
    const created = await database.createInteractiveRunJob(initial);
    if (created.status === 'conflict') throw new Error('Expected created run.');
    const jobId = created.run.job.id;
    await database.appendSystemEvent(jobId, { type: 'lifecycle', from: null, to: 'paused' });
    const raw = await openRaw(factory, name, AUTOMATION_JOBS_DB_VERSION);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite');
      tx.objectStore(AUTOMATION_JOB_ITEMS_STORE).add({
        jobId, ordinal: 0, attachmentId: 'orphan-check', documentRefId: 'orphan-check',
        status: 'pending', startedAt: null, endedAt: null, exportCount: 0, skipReason: null,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Item seed failed.'));
    });
    raw.close();

    await expect(database.deleteInteractiveRunJob(jobId, initial.checkpointDigest)).resolves.toEqual({
      status: 'deleted', deletedEvents: 1, deletedItems: 1,
    });
    await expect(database.loadInteractiveRunJob(jobId)).resolves.toEqual({ status: 'missing' });
    await expect(database.listEvents(jobId)).resolves.toEqual({ events: [], corruptCount: 0 });
    await expect(database.listItems(jobId)).resolves.toEqual({ items: [], corruptCount: 0 });
  });

  it('garbage-collection cascades a reviewed interactive checkpoint without touching active records', async () => {
    const shortRetention = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { terminalRetentionMs: 0 },
    });
    const created = await shortRetention.createInteractiveRunJob(await checkpoint('9'));
    if (created.status === 'conflict') throw new Error('Expected created run.');
    await shortRetention.markAttentionReviewed(created.run.job.id);
    now += 10;
    await expect(shortRetention.garbageCollect()).resolves.toMatchObject({ deletedJobs: 1 });
    await expect(shortRetention.loadInteractiveRunJob(created.run.job.id)).resolves.toEqual({ status: 'missing' });
  });

  it('bounds record count and returns deterministic newest-first ordering', async () => {
    const bounded = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { maxInteractiveRunJobs: 2 },
    });
    const first = await bounded.createInteractiveRunJob(await checkpoint('6'));
    now += 1;
    const second = await bounded.createInteractiveRunJob(await checkpoint('7'));
    if (first.status === 'conflict' || second.status === 'conflict') throw new Error('Expected created runs.');
    expect((await bounded.listInteractiveRunJobs()).runs.map((run) => run.job.id)).toEqual([
      second.run.job.id,
      first.run.job.id,
    ]);
    now += 1;
    await expect(bounded.createInteractiveRunJob(await checkpoint('8'))).rejects.toThrow(/2-record limit/);
    expect((await bounded.listInteractiveRunJobs()).runs).toHaveLength(2);
  });

  it('rejects a checkpoint with forbidden durable additions before opening a write transaction', async () => {
    const initial = await checkpoint();
    await expect(database.createInteractiveRunJob({ ...initial, prompt: 'private prompt' })).rejects.toThrow(/invalid|forbidden/i);
    await expect(database.list()).resolves.toEqual({ jobs: [], corruptCount: 0 });
  });
});
