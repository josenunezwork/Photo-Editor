import { IDBFactory, IDBObjectStore as FakeIDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_SHIFT_NOT_BEFORE_HORIZON_MS,
  AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE,
  AUTOMATION_JOB_EVENTS_STORE,
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_JOBS_DB_VERSION,
  AUTOMATION_METHOD_CANDIDATES_STORE,
  AUTOMATION_METHOD_PUBLICATIONS_STORE,
  AUTOMATION_JOBS_STORE,
  AUTOMATION_SERIES_DRAFTS_STORE,
  AutomationJobsDatabase,
  parseDeferredSeriesDraftCleanupV1,
  type DeferredSeriesDraftCleanupV1,
} from './database';
import {
  decodeAutomationJobArtifact,
  decodeAutomationJobRecord,
  type AutomationJobCriticReceipt,
  type AutomationJobPlan,
  type AutomationJobRecord,
  type AutomationJobSubmission,
} from './types';
import * as libraryDb from '@/lib/library/libraryDb';
import { seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { digestSeriesPutBackReviewV1, type SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import type { SeriesDraftCleanupV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { reduceSeriesPreparationV1 } from '@/lib/automation/agent/creativePartner/series/seriesPreparation';
import { fingerprintAdaptiveGoalEnvelopeV1 } from './goalEnvelope';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { resolveAdaptiveGoalEnvelope, verifyAdaptiveGoalEnvelope } from './adaptiveResolver';

function plan(overrides: Partial<AutomationJobPlan> = {}): AutomationJobPlan {
  return {
    schemaVersion: 1,
    kind: 'generic-v1',
    recipeId: 'export-web',
    recipeVersion: '1.0.0',
    recipeSnapshot: {
      id: 'export-web',
      name: 'Export Web',
      description: 'Test recipe snapshot.',
      loop: 'proofing-handoff',
      tags: ['test'],
      steps: [{ type: 'operator-note', note: 'Run the export.' }],
    },
    target: { kind: 'attachments' },
    parameters: { format: 'webp', quality: 85 },
    attachments: [
      {
        kind: 'file-handle',
        id: 'input-1',
        name: 'hero.psd',
        mimeType: 'image/vnd.adobe.photoshop',
        byteLength: 1234,
        lastModified: 10,
        relativePath: null,
      },
    ],
    steps: [{ id: 'export', label: 'Export for web', sideEffect: 'external' }],
    ...overrides,
  };
}

function submission(dedupeKey: string, overrides: Partial<AutomationJobSubmission> = {}): AutomationJobSubmission {
  return { id: `job-${dedupeKey}`, dedupeKey, plan: plan(), ...overrides };
}

/** Online, every capture must be exact; a deferred one is a failure, not a value. */
async function exactCapture(
  pending: Promise<SeriesDraftCleanupV1 | DeferredSeriesDraftCleanupV1>,
): Promise<SeriesDraftCleanupV1> {
  const capture = await pending;
  if (capture.version !== 'series-draft-cleanup-v1') throw new Error('The cleanup capture was deferred.');
  return capture;
}

/** The chunk install precache excludes; offline its fetch rejects like this. */
const SERIES_PERSISTENCE = '@/lib/automation/agent/creativePartner/series/seriesPersistence';
function unreachableOnDemandChunk(): never {
  throw new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:4239/agent-project-lazy/agent-project-D3f4ult.js');
}

function inertSeriesEnvelope(id: string, projectId = 'project-1', retiredAt: number | null = null) {
  return { storageVersion: 1, id, projectId, updatedAt: 1_000, retiredAt,
    payload: { version: 'unqualified-fixture', note: 'Inert compatibility fixture.' } };
}

function projectBatchPlan(documentCount = 2, overrides: Partial<AutomationJobPlan> = {}): AutomationJobPlan {
  return plan({
    kind: 'project-batch-v1',
    recipeVersion: 'project-updated-at:100',
    target: { kind: 'project', projectId: 'project-1', projectName: 'Campaign' },
    attachments: Array.from({ length: documentCount }, (_, ordinal) => ({
      kind: 'project-document' as const,
      id: `attachment-${ordinal}`,
      projectId: 'project-1',
      documentRefId: `document-${ordinal}`,
      name: `Asset ${ordinal}`,
    })),
    steps: [
      { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
      { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
      { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
    ],
    ...overrides,
  });
}

function openRaw(factory: IDBFactory, name: string, version = AUTOMATION_JOBS_DB_VERSION): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

async function putRaw(factory: IDBFactory, name: string, storeName: string, value: unknown): Promise<void> {
  const db = await openRaw(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('raw put failed'));
  });
  db.close();
}

async function getRaw(factory: IDBFactory, name: string, storeName: string, key: IDBValidKey): Promise<unknown> {
  const db = await openRaw(factory, name);
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('raw get failed'));
    });
  } finally { db.close(); }
}

async function deleteRaw(factory: IDBFactory, name: string, storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openRaw(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('raw delete failed'));
  });
  db.close();
}

describe('AutomationJobsDatabase', () => {
  let factory: IDBFactory;
  let name: string;
  let now: number;
  let database: AutomationJobsDatabase;

  beforeEach(() => {
    factory = new IDBFactory();
    name = `automation-jobs-${Math.random()}`;
    now = 1_000;
    database = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
  });

  it('retains the saved recipe result in the fenced target settlement and rejects malformed receipts', async () => {
    const projectPlan = plan({ kind: 'project-batch-v1', recipeVersion: 'project-updated-at:100', target: { kind: 'project', projectId: 'p' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'p', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    });
    await database.submit({ id: 'retained', dedupeKey: 'retained', plan: projectPlan });
    const claim = await database.claim('retained', 'worker', 1000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('retained', claim.fence, 'preflight', { status: 'running' });
    await database.updateStep('retained', claim.fence, 'preflight', { status: 'succeeded' });
    await database.updateStep('retained', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('retained', claim.fence, 0);
    await expect(database.finishItem('retained', claim.fence, 0, 1, undefined, undefined, { tileDocumentId: '', projectUpdatedAt: 101 })).rejects.toThrow(/invalid/);
    await database.finishItem('retained', claim.fence, 0, 1, undefined, undefined, { tileDocumentId: 'result-a', projectUpdatedAt: 101 });
    expect((await database.listItems('retained')).items[0].projectResult).toEqual({ tileDocumentId: 'result-a', projectUpdatedAt: 101 });
  });

  it('sets a queued job not-before time within the bounded horizon', async () => {
    await database.submit(submission('not-before-accepted'));

    const result = await database.setNotBefore('job-not-before-accepted', now + 1_000);

    expect(result).toMatchObject({
      status: 'updated',
      job: { status: 'queued', notBeforeAt: now + 1_000 },
    });
    expect((await database.load('job-not-before-accepted')).job?.notBeforeAt).toBe(now + 1_000);
  });

  it('refuses to reschedule a running job', async () => {
    await database.submit(submission('not-before-running'));
    await database.claim('job-not-before-running', 'worker', 1_000);

    await expect(
      database.setNotBefore('job-not-before-running', now + 1_000),
    ).resolves.toMatchObject({ status: 'invalid-transition' });
  });

  it('clears a queued job not-before time without retaining an undefined field', async () => {
    await database.submit(submission('not-before-clear'));
    await database.setNotBefore('job-not-before-clear', now + 1_000);

    const result = await database.setNotBefore('job-not-before-clear', null);

    expect(result).toMatchObject({ status: 'updated', job: { status: 'queued' } });
    expect(Object.prototype.hasOwnProperty.call(
      (await database.load('job-not-before-clear')).job ?? {},
      'notBeforeAt',
    )).toBe(false);
  });

  it('refuses a queued job not-before time beyond the seven-day horizon', async () => {
    await database.submit(submission('not-before-horizon'));

    await expect(
      database.setNotBefore(
        'job-not-before-horizon',
        now + AGENT_SHIFT_NOT_BEFORE_HORIZON_MS + 1,
      ),
    ).resolves.toMatchObject({ status: 'invalid-transition' });
    expect((await database.load('job-not-before-horizon')).job?.notBeforeAt).toBeUndefined();
  });

  it('refuses a direct claim before the durable not-before floor', async () => {
    await database.submit(submission('not-before-claim'));
    await database.setNotBefore('job-not-before-claim', now + 1_000);

    await expect(
      database.claim('job-not-before-claim', 'worker', 1_000),
    ).resolves.toMatchObject({ status: 'ineligible', job: { status: 'queued' } });
    now += 1_000;
    await expect(
      database.claim('job-not-before-claim', 'worker', 1_000),
    ).resolves.toMatchObject({ status: 'claimed' });
  });

  it('rejects nonsensical not-before inputs before opening a transaction', async () => {
    await expect(database.setNotBefore('job-missing', -1)).rejects.toThrow(/non-negative integer/i);
    await expect(database.setNotBefore('job-missing', Number.POSITIVE_INFINITY)).rejects.toThrow(/non-negative integer/i);
    await expect(database.setNotBefore('job-missing', 1.5)).rejects.toThrow(/non-negative integer/i);
  });

  it('rejects a canonical but mismatched adaptive verification at both receipt and settlement boundaries', async () => {
    const envelope = {
      version: 'adaptive-goal-envelope-v1' as const, profileId: 'project-l' as const, goalDigest: 'a'.repeat(64),
      operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps', min: 1, max: 9_999, unit: 'basis-points' as const }] }],
      requiredPostconditions: [{ metric: 'opacity-basis-points' as const, comparator: 'gte' as const, value: 1, tolerance: 0 }],
      measurement: { scope: 'active-layer' as const, metrics: ['opacity-basis-points' as const], maxSamples: 1 }, maxTargets: 1, maxMutationsPerTarget: 1,
    };
    const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(envelope);
    const adaptivePlan = projectBatchPlan(1, {
      recipeId: 'adaptive-opacity-export-v1',
      recipeSnapshot: { id: 'adaptive-opacity-export-v1', name: 'Adaptive Export', description: 'Closed opacity output.', loop: 'proofing-handoff', tags: ['adaptive'], steps: [{ type: 'export', export: { fileSuffix: 'adaptive', format: 'png', scale: 1, background: 'transparent' } }] },
      attachments: [{ kind: 'project-document', id: 'attachment-0', projectId: 'project-1', documentRefId: 'document-0', name: 'Asset 0', approvedCanary: true }],
      goalEnvelopeSnapshot: envelope, envelopeFingerprint: fingerprint,
      envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1', reviewedAt: 1, approvedCanaryDocumentRefId: 'document-0' },
    });
    await database.submit({ id: 'adaptive-ledger', dedupeKey: 'adaptive-ledger', plan: adaptivePlan });
    const claim = await database.claim('adaptive-ledger', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected adaptive claim');
    await database.updateStep('adaptive-ledger', claim.fence, 'preflight', { status: 'running' });
    await database.updateStep('adaptive-ledger', claim.fence, 'preflight', { status: 'succeeded' });
    await database.updateStep('adaptive-ledger', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('adaptive-ledger', claim.fence, 0);
    const decision = await resolveAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': 5_000 });
    expect(decision.operations[0]?.params.opacityBps).toBe(5_001);
    const failedVerification = await verifyAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': 0 });
    const mismatchedVerification = await verifyAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': 7_000 });
    const verification = await verifyAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': decision.operations[0]!.params.opacityBps! });
    await expect(database.recordItemResolvedDecision('adaptive-ledger', claim.fence, 0, decision)).resolves.toMatchObject({ status: 'updated' });
    await expect(database.recordItemAdaptiveVerification('adaptive-ledger', claim.fence, 0, failedVerification)).resolves.toMatchObject({ status: 'invalid-transition' });
    await expect(database.recordItemAdaptiveVerification('adaptive-ledger', claim.fence, 0, mismatchedVerification)).resolves.toMatchObject({ status: 'invalid-transition' });
    await database.recordItemExport('adaptive-ledger', claim.fence, 0, { kind: 'file-export', id: 'export:adaptive-ledger:0:0', name: 'asset-adaptive.png', mimeType: 'image/png', byteLength: 1, attachmentId: 'attachment-0', createdAt: now });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'invalid-transition' });

    // Simulate a prior-version or hostile durable write that bypassed the
    // receipt API. Settlement must independently retain the same
    // decision-to-verification correlation fence.
    const stored = (await database.listItems('adaptive-ledger')).items[0];
    if (!stored) throw new Error('expected adaptive item');
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, { ...stored, adaptiveVerification: mismatchedVerification });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'invalid-transition' });

    // Matching a forged postcondition to the decision is insufficient when
    // the durable after-state measurement still reports a different value.
    const forgedMeasurementVerification = {
      ...mismatchedVerification,
      postconditions: mismatchedVerification.postconditions.map((condition) => ({
        ...condition,
        observed: decision.operations[0]!.params.opacityBps!,
      })),
    };
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, { ...stored, adaptiveVerification: forgedMeasurementVerification });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'invalid-transition' });

    // The durable decision itself cannot claim a target different from its
    // predicted receipt and still settle against a matching after-state.
    const forgedDecision = {
      ...decision,
      operations: decision.operations.map((operation) => ({
        ...operation,
        params: { ...operation.params, opacityBps: 7_000 },
      })),
    };
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, {
      ...stored,
      resolvedDecision: forgedDecision,
      adaptiveVerification: verification,
    });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'invalid-transition' });

    // A fully correlated pair with plausible digests still cannot override
    // the canonical decision that the persisted pre-mutation receipt derives.
    const forgedCorrelatedDecision = {
      ...decision,
      digest: 'b'.repeat(64),
      operations: decision.operations.map((operation) => ({
        ...operation,
        params: { ...operation.params, opacityBps: 7_000 },
      })),
      postconditions: decision.postconditions.map((condition) => ({ ...condition, observed: 7_000 })),
    };
    const forgedCorrelatedVerification = {
      ...mismatchedVerification,
      digest: 'c'.repeat(64),
    };
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, {
      ...stored,
      resolvedDecision: forgedCorrelatedDecision,
      adaptiveVerification: forgedCorrelatedVerification,
    });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'invalid-transition' });
    const { adaptiveVerification: _discardedVerification, ...withoutVerification } = stored;
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, withoutVerification);

    await expect(database.recordItemAdaptiveVerification('adaptive-ledger', claim.fence, 0, verification)).resolves.toMatchObject({ status: 'updated' });
    await expect(database.finishItem('adaptive-ledger', claim.fence, 0, 1)).resolves.toMatchObject({ status: 'updated' });
  });

  it('linearizes an expired renewal against recovery and later claims without relaxing mutation fences', async () => {
    await database.submit(submission('renewal-first'));
    const first = await database.claim('job-renewal-first', 'worker-a', 10);
    if (first.status !== 'claimed') throw new Error('expected first claim');
    now += 10;

    // If renewal commits first, recovery sees the renewed durable deadline and
    // backs off. The original owner remains the only current fence.
    await expect(database.renewLease('job-renewal-first', first.fence, 1_000)).resolves.toMatchObject({ status: 'updated' });
    await database.recoverStaleRunning();
    expect((await database.load('job-renewal-first')).job).toMatchObject({ status: 'running', lease: { ownerId: 'worker-a', fencingEpoch: first.fence.fencingEpoch } });
    await expect(database.updateStep('job-renewal-first', first.fence, 'export', { status: 'running' })).resolves.toMatchObject({ status: 'updated' });
    await expect(database.transition('job-renewal-first', first.fence, { status: 'failed', error: 'Completed renewal-race assertion.' })).resolves.toMatchObject({ status: 'updated' });

    await database.submit(submission('recovery-first'));
    const stale = await database.claim('job-recovery-first', 'worker-a', 10);
    if (stale.status !== 'claimed') throw new Error('expected stale claim');
    now += 10;

    // If recovery claims the expired record first, the old fence cannot renew
    // it or mutate it. A resumed/new claimant gets a different epoch.
    await database.recoverStaleRunning();
    await expect(database.renewLease('job-recovery-first', stale.fence, 1_000)).resolves.toMatchObject({ status: 'fenced' });
    await expect(database.updateStep('job-recovery-first', stale.fence, 'export', { status: 'running' })).resolves.toMatchObject({ status: 'fenced' });
    expect((await database.requestControl('job-recovery-first', 'resume', 'operator')).status).toBe('updated');
    const reclaimed = await database.claim('job-recovery-first', 'worker-b', 1_000);
    if (reclaimed.status !== 'claimed') throw new Error('expected reclaimed job');
    expect(reclaimed.fence.fencingEpoch).toBeGreaterThan(stale.fence.fencingEpoch);
    await expect(database.renewLease('job-recovery-first', stale.fence, 1_000)).resolves.toMatchObject({ status: 'fenced' });
  });

  it('bounds a dead lease after wall-clock rollback without immediately fencing a live owner', async () => {
    now = 1_000_000;
    await database.submit(submission('clock-rollback-owner'));
    await database.submit(submission('clock-rollback-waiter'));
    const owner = await database.claim('job-clock-rollback-owner', 'worker-a', 12_000);
    if (owner.status !== 'claimed') throw new Error('expected rollback owner claim');
    const originalDeadline = owner.job.lease?.expiresAt;
    if (originalDeadline === undefined) throw new Error('expected rollback owner lease');

    now = 1_000;
    expect(await database.recoverStaleRunning()).toEqual({ recovered: 0, corruptCount: 0 });
    const reanchored = (await database.load('job-clock-rollback-owner')).job;
    expect(reanchored).toMatchObject({
      status: 'running',
      lease: {
        ownerId: owner.fence.ownerId,
        fencingEpoch: owner.fence.fencingEpoch,
        expiresAt: 61_000,
      },
    });
    expect(reanchored?.lease?.expiresAt).toBeLessThan(originalDeadline);
    expect(await database.claim('job-clock-rollback-waiter', 'worker-b', 12_000)).toMatchObject({
      status: 'blocked',
      blockingJobId: 'job-clock-rollback-owner',
    });

    // The same durable fence remains authoritative throughout the grace
    // window. A live owner's renewal wins normally and re-anchors the deadline
    // to the current wall clock.
    now = 2_000;
    expect(await database.renewLease('job-clock-rollback-owner', owner.fence, 12_000)).toMatchObject({
      status: 'updated',
      job: { status: 'running', lease: { expiresAt: 14_000 } },
    });
    expect(await database.recoverStaleRunning()).toEqual({ recovered: 0, corruptCount: 0 });
    expect(await database.updateStep('job-clock-rollback-owner', owner.fence, 'export', { status: 'running' }))
      .toMatchObject({ status: 'updated' });
  });

  it('recovers a dead rollback-reanchored lease after one grace window and unblocks origin-wide claims', async () => {
    now = 1_000_000;
    await database.submit(submission('dead-clock-rollback'));
    await database.submit(submission('after-dead-clock-rollback'));
    const dead = await database.claim('job-dead-clock-rollback', 'dead-worker', 12_000);
    if (dead.status !== 'claimed') throw new Error('expected dead rollback claim');

    now = 1_000;
    expect((await database.claim('job-after-dead-clock-rollback', 'worker-b', 12_000)).status).toBe('blocked');
    const boundedDeadline = (await database.load('job-dead-clock-rollback')).job?.lease?.expiresAt;
    expect(boundedDeadline).toBe(61_000);

    now = boundedDeadline ?? 61_000;
    const claimed = await database.claim('job-after-dead-clock-rollback', 'worker-b', 12_000);
    expect(claimed.status).toBe('claimed');
    expect((await database.load('job-dead-clock-rollback')).job).toMatchObject({
      status: 'interrupted',
      lease: null,
    });
    expect(await database.renewLease('job-dead-clock-rollback', dead.fence, 12_000)).toMatchObject({ status: 'fenced' });
  });

  it('does not shorten an ordinary long lease while the wall clock remains monotonic', async () => {
    await database.submit(submission('ordinary-long-lease'));
    await database.submit(submission('ordinary-long-waiter'));
    const owner = await database.claim('job-ordinary-long-lease', 'worker-a', 120_000);
    if (owner.status !== 'claimed') throw new Error('expected ordinary long claim');

    expect(await database.recoverStaleRunning()).toEqual({ recovered: 0, corruptCount: 0 });
    expect((await database.load('job-ordinary-long-lease')).job?.lease?.expiresAt).toBe(121_000);
    expect(await database.claim('job-ordinary-long-waiter', 'worker-b', 12_000)).toMatchObject({
      status: 'blocked',
      blockingJobId: 'job-ordinary-long-lease',
    });
  });

  it('recovers another owner\'s live lease at once only for the execution-lock holder', async () => {
    await database.submit(submission('orphaned-live-lease'));
    const orphan = await database.claim('job-orphaned-live-lease', 'closed-tab', 12_000);
    if (orphan.status !== 'claimed') throw new Error('expected orphan claim');

    // Without the lock holder's owner id, an unexpired lease is still honoured.
    expect(await database.recoverStaleRunning()).toEqual({ recovered: 0, corruptCount: 0 });
    expect((await database.load('job-orphaned-live-lease')).job).toMatchObject({ status: 'running', lease: { ownerId: 'closed-tab' } });

    expect(await database.recoverStaleRunning({ exclusiveOwnerId: 'lock-holder' })).toEqual({ recovered: 1, corruptCount: 0 });
    const recovered = (await database.load('job-orphaned-live-lease')).job;
    expect(recovered).toMatchObject({ status: 'interrupted', lease: null });
    expect(recovered?.attempts.at(-1)?.status).toBe('interrupted');
    // The recovered fence can no longer write, exactly as after expiry.
    expect(await database.renewLease('job-orphaned-live-lease', orphan.fence, 12_000)).toMatchObject({ status: 'fenced' });
  });

  it('never instantly recovers a job leased to the lock holder itself', async () => {
    await database.submit(submission('own-live-lease'));
    const own = await database.claim('job-own-live-lease', 'lock-holder', 12_000);
    if (own.status !== 'claimed') throw new Error('expected own claim');

    expect(await database.recoverStaleRunning({ exclusiveOwnerId: 'lock-holder' })).toEqual({ recovered: 0, corruptCount: 0 });
    expect((await database.load('job-own-live-lease')).job).toMatchObject({ status: 'running', lease: { ownerId: 'lock-holder', fencingEpoch: own.fence.fencingEpoch } });

    // Its own expired lease still recovers through the ordinary expiry path.
    now += 12_000;
    expect(await database.recoverStaleRunning({ exclusiveOwnerId: 'lock-holder' })).toEqual({ recovered: 1, corruptCount: 0 });
    expect((await database.load('job-own-live-lease')).job).toMatchObject({ status: 'interrupted', lease: null });
  });

  it('marks an orphaned checkpointed target uncertain and refuses an empty lock-holder id', async () => {
    const projectPlan = plan({ kind: 'project-batch-v1', recipeVersion: 'project-updated-at:100', target: { kind: 'project', projectId: 'p' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'p', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    });
    await database.submit({ id: 'orphan-batch', dedupeKey: 'orphan-batch', plan: projectPlan });
    const claim = await database.claim('orphan-batch', 'closed-tab', 12_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('orphan-batch', claim.fence, 'preflight', { status: 'running' });
    await database.updateStep('orphan-batch', claim.fence, 'preflight', { status: 'succeeded' });
    await database.updateStep('orphan-batch', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('orphan-batch', claim.fence, 0);

    await expect(database.recoverStaleRunning({ exclusiveOwnerId: '' })).rejects.toThrow(/owner id/);
    expect((await database.load('orphan-batch')).job?.status).toBe('running');

    expect(await database.recoverStaleRunning({ exclusiveOwnerId: 'lock-holder' })).toEqual({ recovered: 1, corruptCount: 0 });
    expect((await database.load('orphan-batch')).job).toMatchObject({ status: 'interrupted', batchSummary: { activeOrdinal: null, resumeSafety: 'uncertain' } });
    expect((await database.listItems('orphan-batch')).items[0]).toMatchObject({ status: 'uncertain' });
  });

  it('allows safe project-batch resume only while its item ledger remains certain', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'project-document:project-1:doc-1', projectId: 'project-1', documentRefId: 'doc-1', name: 'asset.png' }],
      steps: [
        { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
        { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
        { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
      ],
    };
    await database.submit({ id: 'project-resume', dedupeKey: 'project-resume', plan: projectPlan });
    await database.requestControl('project-resume', 'pause', 'operator');
    expect((await database.requestControl('project-resume', 'resume', 'operator')).status).toBe('updated');
    expect((await database.load('project-resume')).job?.status).toBe('queued');
    const claimed = await database.claim('project-resume', 'worker', 1_000);
    if (claimed.status !== 'claimed') throw new Error('expected project batch claim');
    await database.requestControl('project-resume', 'pause', 'operator');
    await database.transition('project-resume', claimed.fence, { status: 'paused' });
    expect((await database.requestControl('project-resume', 'resume', 'operator')).status).toBe('updated');
    expect((await database.load('project-resume')).job?.status).toBe('queued');

    await database.submit(submission('generic-resume'));
    await database.requestControl('job-generic-resume', 'pause', 'operator');
    expect((await database.requestControl('job-generic-resume', 'resume', 'operator')).status).toBe('updated');
    expect((await database.load('job-generic-resume')).job?.status).toBe('queued');
  });

  it('atomically finalizes a paused project batch from its durable ledger and replaces the canonical report at the artifact cap', async () => {
    database = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { maxArtifactsPerJob: 2 },
    });
    const batchPlan = projectBatchPlan(6, {
      plannerProvenance: {
        kind: 'ai-treatment-plan-v1',
        providerLabel: 'Gemini',
        modelLabel: 'gemini-3.5-flash-lite',
        planFingerprint: 'fnv1a64:0123456789abcdef',
        plannedAt: '2026-07-28T12:00:00.000Z',
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
    });
    await database.submit({ id: 'paused-ledger-cancel', dedupeKey: 'paused-ledger-cancel', plan: batchPlan });
    const claim = await database.claim('paused-ledger-cancel', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('paused-ledger-cancel', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('paused-ledger-cancel', claim.fence, 0);
    await database.recordItemExport('paused-ledger-cancel', claim.fence, 0, {
      kind: 'file-export',
      id: 'export:paused-ledger-cancel:0:0',
      name: 'Asset-0-web.png',
      mimeType: 'image/png',
      byteLength: null,
      attachmentId: 'attachment-0',
      createdAt: now,
    });
    await database.finishItem('paused-ledger-cancel', claim.fence, 0, 1);
    for (const [ordinal, reason] of ['Skip one.', 'Skip two.', 'Skip three.', 'Skip four.'].entries()) {
      await database.beginItem('paused-ledger-cancel', claim.fence, ordinal + 1);
      await database.skipItem('paused-ledger-cancel', claim.fence, ordinal + 1, reason);
    }
    await database.appendArtifact('paused-ledger-cancel', claim.fence, {
      kind: 'report',
      id: 'report:paused-ledger-cancel',
      name: 'Project Batch Report',
      summary: 'A completion report that must not survive cancellation.',
      metrics: { processed: 1, skipped: 4, exported: 1 },
      createdAt: now,
    });
    await database.requestControl('paused-ledger-cancel', 'pause', 'operator');
    await database.transition('paused-ledger-cancel', claim.fence, { status: 'paused' });

    const cancelled = await database.requestControl('paused-ledger-cancel', 'cancel', 'operator');
    expect(cancelled.status).toBe('updated');
    if (cancelled.status !== 'updated') throw new Error('expected cancelled project batch');
    expect(cancelled.job).toMatchObject({
      status: 'cancelled',
      batchSummary: { processed: 1, skipped: 4, exported: 1, completed: 5, nextOrdinal: 5, resumeSafety: 'safe' },
      outcome: { kind: 'cancelled', completedAt: now },
    });
    expect(cancelled.job.artifacts).toHaveLength(2);
    expect(cancelled.job.artifacts[0]).toMatchObject({ kind: 'file-export', id: 'export:paused-ledger-cancel:0:0' });
    const report = cancelled.job.artifacts[1];
    expect(report).toMatchObject({
      kind: 'report',
      id: 'report:paused-ledger-cancel',
      name: 'Project Batch Cancellation Report',
      metrics: { processed: 1, skipped: 4, exported: 1 },
      summary: expect.stringContaining('Canceled outcome: 1 processed; 4 skipped; 1 remaining; 0 uncertain; browser download requests initiated: 1.'),
    });
    if (report?.kind !== 'report') throw new Error('expected cancellation report');
    expect(report.summary).toContain('Skip one. | Skip two. | Skip three. | Additional reasons omitted.');
    expect(report.summary).not.toContain('Skip four.');
    expect(report.summary).toContain('Reported planner (unverified): Gemini · gemini-3.5-flash-lite');
    expect(report.summary).toContain('Outputs are not retained; this record cannot confirm local filesystem persistence.');
    expect(report.summary).not.toContain('confirmed export');
    expect(report.summary.length).toBeLessThanOrEqual(800);
    expect(decodeAutomationJobArtifact(report)).toEqual(report);
    expect(decodeAutomationJobRecord(cancelled.job)).toEqual(cancelled.job);
  });

  it('reports exact remaining work when cancelling before progress, after an unreclaimed resume, and at a safe interrupted boundary', async () => {
    const submitBatch = async (id: string): Promise<void> => {
      await database.submit({ id, dedupeKey: id, plan: projectBatchPlan(2) });
    };
    const reportSummary = async (id: string): Promise<string> => {
      const artifact = (await database.load(id)).job?.artifacts.find((entry) => entry.id === `report:${id}`);
      if (artifact?.kind !== 'report') throw new Error('expected project batch cancellation report');
      return artifact.summary;
    };

    await submitBatch('paused-before-progress');
    await database.requestControl('paused-before-progress', 'pause', 'operator');
    await database.requestControl('paused-before-progress', 'cancel', 'operator');
    expect(await reportSummary('paused-before-progress')).toContain(
      'Canceled outcome: 0 processed; 0 skipped; 2 remaining; 0 uncertain; browser download requests initiated: 0.',
    );

    await submitBatch('resumed-unreclaimed');
    await database.requestControl('resumed-unreclaimed', 'pause', 'operator');
    await database.requestControl('resumed-unreclaimed', 'resume', 'operator');
    expect((await database.load('resumed-unreclaimed')).job?.status).toBe('queued');
    await database.requestControl('resumed-unreclaimed', 'cancel', 'operator');
    expect(await reportSummary('resumed-unreclaimed')).toContain(
      'Canceled outcome: 0 processed; 0 skipped; 2 remaining; 0 uncertain; browser download requests initiated: 0.',
    );

    await submitBatch('safe-interrupted');
    const claim = await database.claim('safe-interrupted', 'worker', 10);
    if (claim.status !== 'claimed') throw new Error('expected safe interrupted claim');
    await database.updateStep('safe-interrupted', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('safe-interrupted', claim.fence, 0);
    await database.finishItem('safe-interrupted', claim.fence, 0, 0);
    now += 11;
    await database.recoverStaleRunning();
    expect((await database.load('safe-interrupted')).job).toMatchObject({
      status: 'interrupted',
      batchSummary: { completed: 1, nextOrdinal: 1, resumeSafety: 'safe' },
    });
    await database.requestControl('safe-interrupted', 'cancel', 'operator');
    expect(await reportSummary('safe-interrupted')).toContain(
      'Canceled outcome: 1 processed; 0 skipped; 1 remaining; 0 uncertain; browser download requests initiated: 0.',
    );
  });

  it('preserves an uncertain active-target boundary and its initiated download count when cancellation follows interruption', async () => {
    await database.submit({ id: 'uncertain-interrupted', dedupeKey: 'uncertain-interrupted', plan: projectBatchPlan(2) });
    const claim = await database.claim('uncertain-interrupted', 'worker', 10);
    if (claim.status !== 'claimed') throw new Error('expected uncertain interrupted claim');
    await database.updateStep('uncertain-interrupted', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('uncertain-interrupted', claim.fence, 0);
    await database.recordItemExport('uncertain-interrupted', claim.fence, 0, {
      kind: 'file-export',
      id: 'export:uncertain-interrupted:0:0',
      name: 'Asset-0-web.png',
      mimeType: 'image/png',
      byteLength: null,
      attachmentId: 'attachment-0',
      createdAt: now,
    });
    now += 11;
    await database.recoverStaleRunning();
    expect((await database.load('uncertain-interrupted')).job).toMatchObject({
      status: 'interrupted',
      batchSummary: { activeOrdinal: null, completed: 0, nextOrdinal: 0, exported: 1, resumeSafety: 'uncertain' },
    });
    expect((await database.listItems('uncertain-interrupted')).items).toMatchObject([
      { ordinal: 0, status: 'uncertain', exportCount: 1 },
      { ordinal: 1, status: 'pending', exportCount: 0 },
    ]);

    const cancelled = await database.requestControl('uncertain-interrupted', 'cancel', 'operator');
    if (cancelled.status !== 'updated') throw new Error('expected uncertain cancellation');
    const report = cancelled.job.artifacts.find((artifact) => artifact.id === 'report:uncertain-interrupted');
    expect(report).toMatchObject({
      kind: 'report',
      metrics: { processed: 0, skipped: 0, exported: 1 },
      summary: expect.stringContaining('Canceled outcome: 0 processed; 0 skipped; 1 remaining; 1 uncertain; browser download requests initiated: 1.'),
    });
    expect(report?.kind === 'report' ? report.summary : '').toContain('Uncertain reasons: Lease expired; targ…');
    expect(decodeAutomationJobRecord(cancelled.job)).toEqual(cancelled.job);
  });

  it('linearizes repeated and concurrent cancellation, including cancel versus claim and lease expiry', async () => {
    await database.submit({ id: 'concurrent-cancel', dedupeKey: 'concurrent-cancel', plan: projectBatchPlan(1) });
    await database.requestControl('concurrent-cancel', 'pause', 'operator');
    const other = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    const concurrent = await Promise.all([
      database.requestControl('concurrent-cancel', 'cancel', 'operator-a'),
      other.requestControl('concurrent-cancel', 'cancel', 'operator-b'),
    ]);
    expect(concurrent.every((result) => result.status === 'updated')).toBe(true);
    const once = (await database.load('concurrent-cancel')).job;
    expect(once?.artifacts.filter((artifact) => artifact.id === 'report:concurrent-cancel')).toHaveLength(1);
    const repeated = await database.requestControl('concurrent-cancel', 'cancel', 'operator-c');
    expect(repeated).toMatchObject({ status: 'updated', job: once });

    await database.submit({ id: 'cancel-claim-race', dedupeKey: 'cancel-claim-race', plan: projectBatchPlan(1) });
    const [claim, cancel] = await Promise.all([
      database.claim('cancel-claim-race', 'worker', 10),
      other.requestControl('cancel-claim-race', 'cancel', 'operator'),
    ]);
    expect(cancel.status).toBe('updated');
    if (claim.status === 'claimed') {
      expect(cancel.status === 'updated' ? cancel.job.control.kind : null).toBe('cancel');
      now += 11;
      await database.recoverStaleRunning();
    } else {
      expect(claim.status).toBe('ineligible');
    }
    const raced = (await database.load('cancel-claim-race')).job;
    expect(raced?.status).toBe('cancelled');
    expect(raced?.artifacts.filter((artifact) => artifact.id === 'report:cancel-claim-race')).toHaveLength(1);
    expect(raced?.artifacts.find((artifact) => artifact.id === 'report:cancel-claim-race')).toMatchObject({
      kind: 'report',
      summary: expect.stringContaining('Canceled outcome: 0 processed; 0 skipped; 1 remaining; 0 uncertain; browser download requests initiated: 0.'),
    });

    await database.submit({ id: 'cancel-active-expiry', dedupeKey: 'cancel-active-expiry', plan: projectBatchPlan(2) });
    const active = await database.claim('cancel-active-expiry', 'worker', 10);
    if (active.status !== 'claimed') throw new Error('expected active cancellation claim');
    await database.beginItem('cancel-active-expiry', active.fence, 0);
    await database.requestControl('cancel-active-expiry', 'cancel', 'operator');
    now += 11;
    await database.recoverStaleRunning();
    const expired = (await database.load('cancel-active-expiry')).job;
    expect(expired).toMatchObject({
      status: 'cancelled',
      batchSummary: { activeOrdinal: null, resumeSafety: 'uncertain' },
    });
    expect(expired?.artifacts.find((artifact) => artifact.id === 'report:cancel-active-expiry')).toMatchObject({
      kind: 'report',
      summary: expect.stringContaining('Canceled outcome: 0 processed; 0 skipped; 1 remaining; 1 uncertain; browser download requests initiated: 0.'),
    });
    expect((await database.listItems('cancel-active-expiry')).items[0]).toMatchObject({ status: 'uncertain' });
  });

  it('atomically replaces a stale same-name cancellation report under concurrent running finalizers', async () => {
    await database.submit({ id: 'running-finalizer-race', dedupeKey: 'running-finalizer-race', plan: projectBatchPlan(1) });
    const claim = await database.claim('running-finalizer-race', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected running finalizer claim');
    await database.appendArtifact('running-finalizer-race', claim.fence, {
      kind: 'report',
      id: 'report:running-finalizer-race',
      name: 'Project Batch Cancellation Report',
      summary: 'Stale cancellation counts.',
      metrics: { processed: 99, skipped: 99, exported: 99 },
      createdAt: now,
    });
    await database.requestControl('running-finalizer-race', 'cancel', 'operator');
    const other = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    const results = await Promise.all([
      database.finalizeProjectBatchCancellation('running-finalizer-race', claim.fence, 'Cancelled concurrently.'),
      other.finalizeProjectBatchCancellation('running-finalizer-race', claim.fence, 'Cancelled concurrently.'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fenced', 'updated']);
    const cancelled = (await database.load('running-finalizer-race')).job;
    const reports = cancelled?.artifacts.filter((artifact) => artifact.id === 'report:running-finalizer-race') ?? [];
    expect(cancelled?.status).toBe('cancelled');
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
      metrics: { processed: 0, skipped: 0, exported: 0 },
      summary: expect.stringContaining('Canceled outcome: 0 processed; 0 skipped; 1 remaining; 0 uncertain; browser download requests initiated: 0.'),
    });
    expect(reports[0]?.kind === 'report' ? reports[0].summary : '').not.toContain('Stale cancellation counts.');
  });

  it('leaves a running cancellation request pending when its report cannot be derived', async () => {
    await database.submit({ id: 'finalizer-corrupt-ledger', dedupeKey: 'finalizer-corrupt-ledger', plan: projectBatchPlan(1) });
    const claim = await database.claim('finalizer-corrupt-ledger', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected corrupt-ledger claim');
    await database.requestControl('finalizer-corrupt-ledger', 'cancel', 'operator');
    const item = (await database.listItems('finalizer-corrupt-ledger')).items[0]!;
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, { ...item, attachmentId: 'wrong-attachment' });

    await expect(database.finalizeProjectBatchCancellation(
      'finalizer-corrupt-ledger',
      claim.fence,
      'Cancellation report must be durable.',
    )).resolves.toMatchObject({ status: 'corrupt' });
    expect((await database.load('finalizer-corrupt-ledger')).job).toMatchObject({
      status: 'running',
      control: { kind: 'cancel' },
      artifacts: [],
    });
    expect((await database.listItems('finalizer-corrupt-ledger')).items[0]).toMatchObject({
      status: 'pending',
      attachmentId: 'wrong-attachment',
    });
  });

  it('cancels a valid legacy project batch with an explicit counts-unavailable receipt', async () => {
    await database.submit({ id: 'legacy-project-cancel', dedupeKey: 'legacy-project-cancel', plan: projectBatchPlan(1) });
    const current = (await database.load('legacy-project-cancel')).job;
    if (!current) throw new Error('expected legacy seed');
    const { batchSummary: _batchSummary, ...legacy } = current;
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, legacy);

    const cancelled = await database.requestControl('legacy-project-cancel', 'cancel', 'operator');
    if (cancelled.status !== 'updated') throw new Error('expected legacy cancellation');
    const report = cancelled.job.artifacts.find((artifact) => artifact.id === 'report:legacy-project-cancel');
    expect(cancelled.job.status).toBe('cancelled');
    expect(report).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
      summary: expect.stringContaining('Canceled outcome: processed, skipped, remaining, uncertain, and browser download request counts are unavailable for this legacy record.'),
    });
    expect(report?.kind === 'report' ? report.summary : '').toContain(
      'Skipped and uncertain reasons are unavailable for this legacy record.',
    );
    expect(report?.kind === 'report' ? report.metrics : undefined).toBeUndefined();
    expect(decodeAutomationJobRecord(cancelled.job)).toEqual(cancelled.job);
  });

  it('keeps direct generic-job cancellation compatible without inventing a project report', async () => {
    await database.submit(submission('generic-direct-cancel'));
    const cancelled = await database.requestControl('job-generic-direct-cancel', 'cancel', 'operator');
    expect(cancelled).toMatchObject({ status: 'updated', job: { status: 'cancelled', artifacts: [] } });
    if (cancelled.status !== 'updated') throw new Error('expected generic cancellation');
    expect(decodeAutomationJobRecord(cancelled.job)).toEqual(cancelled.job);
  });

  /**
   * R107 — a cancel taken on a live batch is a durable write that queues behind
   * the runner's own transactions, so it can land on either side of the
   * runner's last boundary. Both sides must be truthful: one applies, the other
   * says the job finished first. Neither may be a silent no-op.
   */
  it('keeps a cancel that lands while the job still runs authoritative over a later success', async () => {
    await database.submit(submission('in-time-cancel'));
    const claim = await database.claim('job-in-time-cancel', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('job-in-time-cancel', claim.fence, 'export', { status: 'running' });
    await database.updateStep('job-in-time-cancel', claim.fence, 'export', { status: 'succeeded' });

    expect((await database.requestControl('job-in-time-cancel', 'cancel', 'operator')).status).toBe('updated');
    // The runner reaching its boundary after the request cannot settle the job
    // as anything but cancelled; that is what makes the request applying, not
    // merely recorded, a guarantee rather than a race the runner might win.
    expect((await database.transition('job-in-time-cancel', claim.fence, { status: 'succeeded' })).status).toBe('invalid-transition');
    expect((await database.transition('job-in-time-cancel', claim.fence, { status: 'cancelled' })).status).toBe('updated');
    expect((await database.load('job-in-time-cancel')).job?.status).toBe('cancelled');
    expect((await database.load('job-in-time-cancel')).job?.control).toEqual({ kind: 'none' });
  });

  it('records a cancel the runner outran on the settled job instead of refusing it', async () => {
    await database.submit(submission('outran-cancel'));
    const claim = await database.claim('job-outran-cancel', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('job-outran-cancel', claim.fence, 'export', { status: 'running' });
    await database.updateStep('job-outran-cancel', claim.fence, 'export', { status: 'succeeded' });
    expect((await database.transition('job-outran-cancel', claim.fence, { status: 'succeeded' })).status).toBe('updated');
    const settledAt = (await database.load('job-outran-cancel')).job?.outcome;

    now += 14_100;
    const late = await database.requestControl('job-outran-cancel', 'cancel', 'operator');
    if (late.status !== 'updated') throw new Error('a cancel that lost its race must not be refused');
    expect(late.job.status).toBe('succeeded');
    // The settled outcome is untouched: nothing was cancelled, and the record
    // must not pretend otherwise.
    expect(late.job.outcome).toEqual(settledAt);
    expect(late.job.control).toEqual({ kind: 'cancel', requestedAt: now, requestedBy: 'operator' });
    // The existing control shape, so a v5 reader still decodes the row.
    expect(decodeAutomationJobRecord(late.job)).toEqual(late.job);
    const reloaded = (await database.load('job-outran-cancel')).job;
    expect(reloaded).toEqual(late.job);

    now += 5;
    const repeated = await database.requestControl('job-outran-cancel', 'cancel', 'operator-b');
    expect(repeated).toEqual({ status: 'updated', job: reloaded });
  });

  it('records a cancel the runner outran on a failed job without reopening it', async () => {
    await database.submit(submission('outran-failure'));
    const claim = await database.claim('job-outran-failure', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    expect((await database.transition('job-outran-failure', claim.fence, { status: 'failed', error: 'Export refused.' })).status).toBe('updated');

    now += 4_000;
    const late = await database.requestControl('job-outran-failure', 'cancel', 'operator');
    if (late.status !== 'updated') throw new Error('a cancel that lost its race must not be refused');
    expect(late.job.status).toBe('failed');
    expect(late.job.outcome).toEqual({ kind: 'failed', completedAt: expect.any(Number), error: 'Export refused.' });
    expect(late.job.control).toEqual({ kind: 'cancel', requestedAt: now, requestedBy: 'operator' });
    expect(decodeAutomationJobRecord(late.job)).toEqual(late.job);
  });

  it('creates the jobs schema with the required detached method and inert series indexes', async () => {
    await database.list();
    const db = await openRaw(factory, name);
    expect(db.version).toBe(AUTOMATION_JOBS_DB_VERSION);
    expect([...db.objectStoreNames]).toEqual([AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE,
      'photoFeatures', 'photoLatest', 'projectRecord', 'recordMeta', 'rememberedFixes', 'resultEvidence', 'runBindings', AUTOMATION_SERIES_DRAFTS_STORE]);
    const tx = db.transaction([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE]);
    expect([...tx.objectStore(AUTOMATION_JOBS_STORE).indexNames]).toEqual(['byDedupeKey', 'byStatus', 'byUpdatedAt']);
    expect([...tx.objectStore(AUTOMATION_JOB_EVENTS_STORE).indexNames]).toEqual(['byJobId']);
    expect([...tx.objectStore(AUTOMATION_JOB_ITEMS_STORE).indexNames]).toEqual(['byJobId', 'byStatus']);
    expect([...tx.objectStore(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE).indexNames]).toEqual(['byCheckpointDigest', 'byUpdatedAt']);
    db.close();
  });

  it('seeds ordered target checkpoints atomically and makes a stale active target unsafe', async () => {
    const projectPlan: AutomationJobPlan = { ...plan(), kind: 'project-batch-v1', recipeVersion: 'project-updated-at:100', target: { kind: 'project', projectId: 'project-1' }, attachments: [
      { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
      { kind: 'project-document', id: 'b', projectId: 'project-1', documentRefId: 'b', name: 'B' },
    ], steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }, { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' }] };
    await database.submit({ id: 'ledger', dedupeKey: 'ledger', plan: projectPlan });
    expect((await database.listItems('ledger')).items.map((item) => [item.ordinal, item.status])).toEqual([[0, 'pending'], [1, 'pending']]);
    const claim = await database.claim('ledger', 'worker', 1); if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.beginItem('ledger', claim.fence, 0); now += 2;
    await database.recoverStaleRunning();
    expect((await database.load('ledger')).job?.batchSummary?.resumeSafety).toBe('uncertain');
    expect((await database.listItems('ledger')).items[0]).toMatchObject({ status: 'uncertain' });
    expect((await database.requestControl('ledger', 'resume', 'operator')).status).toBe('invalid-transition');
  });

  it('durably counts a running target export before settlement and preserves it when the target becomes uncertain', async () => {
    const projectPlan: AutomationJobPlan = { ...plan(), kind: 'project-batch-v1', recipeVersion: 'project-updated-at:100', target: { kind: 'project', projectId: 'project-1' }, attachments: [
      { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
    ], steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }, { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' }] };
    await database.submit({ id: 'partial-export', dedupeKey: 'partial-export', plan: projectPlan });
    const claim = await database.claim('partial-export', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.beginItem('partial-export', claim.fence, 0);
    const artifact = { kind: 'file-export' as const, id: 'export:partial-export:0:0', name: 'A-web.png', mimeType: 'image/png', byteLength: null, attachmentId: 'a', createdAt: now };
    await expect(database.recordItemExport('partial-export', claim.fence, 0, artifact)).resolves.toMatchObject({ status: 'updated' });
    // A duplicated observer callback is a no-op, not a second export count.
    await expect(database.recordItemExport('partial-export', claim.fence, 0, artifact)).resolves.toMatchObject({ status: 'updated' });
    expect((await database.load('partial-export')).job?.batchSummary).toMatchObject({ exported: 1, activeOrdinal: 0 });
    expect((await database.listItems('partial-export')).items[0]).toMatchObject({ status: 'running', exportCount: 1 });
    await database.markItemUncertain('partial-export', claim.fence, 0, 'The later operator note failed.');
    expect((await database.load('partial-export')).job?.batchSummary).toMatchObject({ exported: 1, resumeSafety: 'uncertain' });
    expect((await database.listItems('partial-export')).items[0]).toMatchObject({ status: 'uncertain', exportCount: 1 });
    expect((await database.load('partial-export')).job?.artifacts.filter((entry) => entry.kind === 'file-export')).toHaveLength(1);
  });

  it('makes an expired batch unsafe when another queued job claims past its stale lease', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [
        { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
        { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
        { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
      ],
    };
    await database.submit({ id: 'expired-batch', dedupeKey: 'expired-batch', plan: projectPlan });
    const batchClaim = await database.claim('expired-batch', 'worker-a', 10);
    if (batchClaim.status !== 'claimed') throw new Error('expected batch claim');
    await database.beginItem('expired-batch', batchClaim.fence, 0);

    await database.submit(submission('unrelated-queued'));
    now += 20;
    const unrelatedClaim = await database.claim('job-unrelated-queued', 'worker-b', 1_000);
    expect(unrelatedClaim.status).toBe('claimed');

    const expired = (await database.load('expired-batch')).job;
    expect(expired).toMatchObject({
      status: 'interrupted',
      batchSummary: { activeOrdinal: null, activeTimeMs: null, resumeSafety: 'uncertain' },
    });
    expect((await database.listItems('expired-batch')).items[0]).toMatchObject({ status: 'uncertain' });
    expect((await database.requestControl('expired-batch', 'resume', 'operator')).status).toBe('invalid-transition');
  });

  it('keeps coarse phases resumable when a stale lease expires between safe targets', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [
        { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
        { kind: 'project-document', id: 'b', projectId: 'project-1', documentRefId: 'b', name: 'B' },
      ],
      steps: [
        { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
        { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
        { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
      ],
    };
    await database.submit({ id: 'safe-boundary', dedupeKey: 'safe-boundary', plan: projectPlan });
    const claim = await database.claim('safe-boundary', 'worker', 10);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('safe-boundary', claim.fence, 'preflight', { status: 'running' });
    await database.updateStep('safe-boundary', claim.fence, 'preflight', { status: 'succeeded' });
    await database.updateStep('safe-boundary', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('safe-boundary', claim.fence, 0);
    await database.finishItem('safe-boundary', claim.fence, 0, 1);

    now += 11;
    await database.recoverStaleRunning();
    const interrupted = (await database.load('safe-boundary')).job;
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      batchSummary: { completed: 1, nextOrdinal: 1, resumeSafety: 'safe' },
    });
    expect(interrupted?.steps.find((step) => step.id === 'run-batch')?.status).toBe('pending');

    expect((await database.requestControl('safe-boundary', 'resume', 'operator')).status).toBe('updated');
    const resumed = (await database.load('safe-boundary')).job;
    expect(resumed).toMatchObject({
      status: 'queued',
      batchSummary: { completed: 1, nextOrdinal: 1, resumeSafety: 'safe' },
    });
    expect(resumed?.steps.find((step) => step.id === 'preflight')?.status).toBe('succeeded');
    expect(resumed?.steps.find((step) => step.id === 'run-batch')?.status).toBe('pending');
    expect((await database.listItems('safe-boundary')).items.map((item) => item.status))
      .toEqual(['succeeded', 'pending']);
  });

  it('recovers an expired safe boundary during another job claim without making completed targets uncertain', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [
        { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
        { kind: 'project-document', id: 'b', projectId: 'project-1', documentRefId: 'b', name: 'B' },
      ],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'claim-safe-boundary', dedupeKey: 'claim-safe-boundary', plan: projectPlan });
    const batchClaim = await database.claim('claim-safe-boundary', 'worker-a', 10);
    if (batchClaim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('claim-safe-boundary', batchClaim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('claim-safe-boundary', batchClaim.fence, 0);
    await database.finishItem('claim-safe-boundary', batchClaim.fence, 0, 1);

    await database.submit(submission('claim-safe-boundary-other'));
    now += 11;
    expect((await database.claim('job-claim-safe-boundary-other', 'worker-b', 1_000)).status).toBe('claimed');
    const interrupted = (await database.load('claim-safe-boundary')).job;
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      batchSummary: { completed: 1, nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'safe' },
    });
    expect(interrupted?.steps[0]).toMatchObject({ status: 'pending' });
    expect(interrupted?.steps.some((step) => step.status === 'uncertain')).toBe(false);

    expect((await database.requestControl('claim-safe-boundary', 'resume', 'operator')).status).toBe('updated');
    expect((await database.listItems('claim-safe-boundary')).items.map((item) => item.status)).toEqual(['succeeded', 'pending']);
  });

  it('keeps cancellation dominant and skips coarse work when stale recovery finds a safe project-batch boundary', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'stale-cancel-safe', dedupeKey: 'stale-cancel-safe', plan: projectPlan });
    const claim = await database.claim('stale-cancel-safe', 'worker', 10);
    if (claim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('stale-cancel-safe', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('stale-cancel-safe', claim.fence, 0);
    await database.finishItem('stale-cancel-safe', claim.fence, 0, 1);
    await database.requestControl('stale-cancel-safe', 'cancel', 'operator');

    now += 11;
    expect(await database.recoverStaleRunning()).toEqual({ recovered: 1, corruptCount: 0 });
    const cancelled = (await database.load('stale-cancel-safe')).job;
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      batchSummary: { activeOrdinal: null, resumeSafety: 'safe' },
      outcome: { kind: 'cancelled' },
    });
    expect(cancelled?.steps[0]).toMatchObject({ status: 'skipped', error: 'Canceled at a completed target boundary while the worker lease expired.' });
    expect(cancelled?.steps.some((step) => step.status === 'uncertain')).toBe(false);
  });

  it('recovers a safely cancelled expired batch while another job claims without creating uncertainty', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'claim-cancel-safe', dedupeKey: 'claim-cancel-safe', plan: projectPlan });
    const batchClaim = await database.claim('claim-cancel-safe', 'worker-a', 10);
    if (batchClaim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('claim-cancel-safe', batchClaim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('claim-cancel-safe', batchClaim.fence, 0);
    await database.finishItem('claim-cancel-safe', batchClaim.fence, 0, 1);
    await database.requestControl('claim-cancel-safe', 'cancel', 'operator');

    await database.submit(submission('claim-cancel-safe-other'));
    now += 11;
    expect((await database.claim('job-claim-cancel-safe-other', 'worker-b', 1_000)).status).toBe('claimed');
    const cancelled = (await database.load('claim-cancel-safe')).job;
    expect(cancelled).toMatchObject({ status: 'cancelled', batchSummary: { activeOrdinal: null, resumeSafety: 'safe' } });
    expect(cancelled?.steps[0]).toMatchObject({ status: 'skipped', error: 'Canceled at a completed target boundary while the worker lease expired.' });
    expect(cancelled?.steps.some((step) => step.status === 'uncertain')).toBe(false);
  });

  it('skips a running coarse phase when cancellation lands at a safe project-batch boundary', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [
        { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
        { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
        { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
      ],
    };
    await database.submit({ id: 'cancel-safe-boundary', dedupeKey: 'cancel-safe-boundary', plan: projectPlan });
    const claim = await database.claim('cancel-safe-boundary', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('cancel-safe-boundary', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('cancel-safe-boundary', claim.fence, 0);
    await database.finishItem('cancel-safe-boundary', claim.fence, 0, 1);

    await database.requestControl('cancel-safe-boundary', 'cancel', 'operator');
    expect((await database.finalizeProjectBatchCancellation('cancel-safe-boundary', claim.fence, 'Cancelled by operator.')).status).toBe('updated');
    const cancelled = (await database.load('cancel-safe-boundary')).job;
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      batchSummary: { activeOrdinal: null, resumeSafety: 'safe' },
    });
    expect(cancelled?.steps.find((step) => step.id === 'run-batch')).toMatchObject({
      status: 'skipped', error: 'Cancelled by operator.',
    });
    expect(cancelled?.steps.some((step) => step.status === 'uncertain')).toBe(false);
  });

  it('keeps cancellation uncertain while a project-batch target is active', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'cancel-active-target', dedupeKey: 'cancel-active-target', plan: projectPlan });
    const claim = await database.claim('cancel-active-target', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected project batch claim');
    await database.updateStep('cancel-active-target', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('cancel-active-target', claim.fence, 0);

    await database.requestControl('cancel-active-target', 'cancel', 'operator');
    expect((await database.finalizeProjectBatchCancellation('cancel-active-target', claim.fence, 'Cancelled by operator.')).status).toBe('updated');
    const cancelled = (await database.load('cancel-active-target')).job;
    expect(cancelled).toMatchObject({ status: 'cancelled', batchSummary: { activeOrdinal: null, resumeSafety: 'uncertain' } });
    expect(cancelled?.steps[0]).toMatchObject({ status: 'uncertain', error: 'Cancelled by operator.' });
    expect((await database.listItems('cancel-active-target')).items[0]).toMatchObject({
      status: 'uncertain',
      skipReason: 'Cancellation was requested while target completion remained uncertain.',
    });
    expect(cancelled?.artifacts.find((artifact) => artifact.id === 'report:cancel-active-target')).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
    });
  });

  it('round-trips an explicit empty reviewed-look authority marker through IndexedDB', async () => {
    const reviewedNoLook = plan({ lookPresetSnapshots: [] });
    await database.submit(submission('reviewed-no-look', { plan: reviewedNoLook }));
    const loaded = (await database.load('job-reviewed-no-look')).job;
    expect(loaded?.plan).toHaveProperty('lookPresetSnapshots', []);
    expect(Object.prototype.hasOwnProperty.call(loaded?.plan ?? {}, 'lookPresetSnapshots')).toBe(true);

    await database.submit(submission('legacy-no-look'));
    const legacy = (await database.load('job-legacy-no-look')).job;
    expect(legacy?.plan.lookPresetSnapshots).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(legacy?.plan ?? {}, 'lookPresetSnapshots')).toBe(false);
  });

  it('upgrades v1 ledgers without rewriting stores or discarding legacy rows', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        const jobs = request.result.createObjectStore(AUTOMATION_JOBS_STORE, { keyPath: 'id' });
        jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true }); jobs.createIndex('byUpdatedAt', 'updatedAt'); jobs.createIndex('byStatus', 'status');
        const events = request.result.createObjectStore(AUTOMATION_JOB_EVENTS_STORE, { keyPath: ['jobId', 'sequence'] });
        events.createIndex('byJobId', 'jobId');
      };
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction(AUTOMATION_JOBS_STORE, 'readwrite');
        transaction.objectStore(AUTOMATION_JOBS_STORE).put({ id: 'legacy-row', dedupeKey: 'legacy-row', status: 'queued' });
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => reject(transaction.error ?? new Error('legacy write failed'));
      };
      request.onerror = () => reject(request.error ?? new Error('legacy open failed'));
    });
    await database.list();
    const upgraded = await openRaw(factory, name);
    expect(upgraded.version).toBe(AUTOMATION_JOBS_DB_VERSION);
    await new Promise<void>((resolve, reject) => {
      const get = upgraded.transaction(AUTOMATION_JOBS_STORE).objectStore(AUTOMATION_JOBS_STORE).get('legacy-row');
      get.onsuccess = () => { expect(get.result).toMatchObject({ id: 'legacy-row', dedupeKey: 'legacy-row' }); resolve(); };
      get.onerror = () => reject(get.error ?? new Error('legacy read failed'));
    });
    upgraded.close();
  });

  it('upgrades all v4 stores byte-for-byte and opens the additive sidecars', async () => {
    const originals = [
      [AUTOMATION_JOBS_STORE, { id: 'legacy', dedupeKey: 'legacy', status: 'interrupted' }],
      [AUTOMATION_JOB_EVENTS_STORE, { jobId: 'legacy', sequence: 1, payload: { type: 'info', message: 'Retained.' } }],
      [AUTOMATION_JOB_ITEMS_STORE, { jobId: 'legacy', ordinal: 0, libraryReviewJournal: { state: 'uncertain' } }],
      [AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE, { jobId: 'legacy', checkpointDigest: 'retained-digest' }],
    ] as const;
    await new Promise<void>((resolve, reject) => {
      const request = factory.open(name, 4);
      request.onupgradeneeded = () => {
        for (const [storeName] of originals) {
          const keyPath = storeName === AUTOMATION_JOBS_STORE ? 'id'
            : storeName === AUTOMATION_JOB_EVENTS_STORE ? ['jobId', 'sequence']
              : storeName === AUTOMATION_JOB_ITEMS_STORE ? ['jobId', 'ordinal'] : 'jobId';
          request.result.createObjectStore(storeName, { keyPath });
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const legacy = request.result;
        const tx = legacy.transaction(originals.map(([storeName]) => storeName), 'readwrite');
        for (const [storeName, value] of originals) tx.objectStore(storeName).put(value);
        tx.oncomplete = () => { legacy.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
    expect(await database.inspectSeriesDraftStorageV1()).toEqual({ records: 0, measuredBytes: 0,
      unknownRecords: 0, overLimit: false, writesEnabled: true, influenceEnabled: false });
    const upgraded = await openRaw(factory, name);
    expect(upgraded.version).toBe(AUTOMATION_JOBS_DB_VERSION);
    for (const [storeName, value] of originals) {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = upgraded.transaction(storeName).objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      expect(rows).toEqual([value]);
    }
    const indexNames = upgraded.transaction(AUTOMATION_SERIES_DRAFTS_STORE).objectStore(AUTOMATION_SERIES_DRAFTS_STORE).indexNames;
    expect(Array.from(indexNames)).toEqual(['byProjectId', 'byUpdatedAt']);
    upgraded.close();
    // A pre-compatibility v4 binary cannot be a rollback after this upgrade.
    await expect(openRaw(factory, name, 4)).rejects.toMatchObject({ name: 'VersionError' });
    const compatibleRollback = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory });
    expect(await compatibleRollback.inspectSeriesDraftStorageV1()).toMatchObject({ records: 0, influenceEnabled: false });
  });

  it('keeps a v6 ledger intact and prevents a stale v6 writer from changing it after upgrade', async () => {
    const older = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory,
      openDatabase: databaseName => factory.open(databaseName, 6) });
    await older.submit(submission('before-counter-upgrade'));
    const before = await older.load('job-before-counter-upgrade');
    expect(before.job?.status).toBe('queued');
    const oldConnection = await openRaw(factory, name, 6);
    let requestedVersion: number | null = null;
    oldConnection.onversionchange = event => {
      requestedVersion = event.newVersion;
      oldConnection.close();
    };
    try {
      expect(await database.load('job-before-counter-upgrade')).toEqual(before);
      expect(requestedVersion).toBe(AUTOMATION_JOBS_DB_VERSION);
      await expect(older.requestControl('job-before-counter-upgrade', 'cancel', 'stale-tab')).rejects.toMatchObject({ name: 'VersionError' });
      expect(await database.load('job-before-counter-upgrade')).toEqual(before);
    } finally { oldConnection.close(); }
  });

  it('keeps sidecar payloads out of job listing, claiming, and recovery', async () => {
    await database.list();
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, {
      ...inertSeriesEnvelope('sidecar-only'), payload: { version: 'future', status: 'queued', executionAuthority: 'claimed' },
    });
    await expect(database.list()).resolves.toEqual({ jobs: [], corruptCount: 0 });
    await expect(database.load('sidecar-only')).resolves.toEqual({ job: null, corrupt: false });
    await expect(database.claim('sidecar-only', 'worker', 1_000)).resolves.toMatchObject({ status: 'missing' });
    const inspection = await database.inspectSeriesDraftStorageV1();
    expect(inspection).toMatchObject({ records: 1, writesEnabled: true, influenceEnabled: false });
    expect(inspection).not.toHaveProperty('payload');
  });

  it('collects expired retired drafts while preserving active, recent, malformed and future envelopes', async () => {
    const db = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now,
      policy: { terminalRetentionMs: 100 } });
    await db.list();
    const rows = [inertSeriesEnvelope('expired', 'project-1', 100),
      inertSeriesEnvelope('active'), inertSeriesEnvelope('recent', 'project-1', 950),
      { ...inertSeriesEnvelope('future', 'project-1', 100), storageVersion: 2 },
      { ...inertSeriesEnvelope('malformed', 'project-1', 100), retiredAt: -1 }];
    for (const row of rows) await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, row);
    expect(await db.garbageCollectSeriesDraftsV1()).toBe(1);
    expect(await db.inspectSeriesDraftStorageV1()).toMatchObject({ records: 4, unknownRecords: 2, overLimit: null });
    expect(await db.garbageCollectSeriesDraftsV1()).toBe(0);
    await db.garbageCollect();
    expect(await db.inspectSeriesDraftStorageV1()).toMatchObject({ records: 4 });
  });

  it('reports record and byte ceilings without evicting active drafts to make room', async () => {
    await database.list();
    const raw = await openRaw(factory, name);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite');
      for (let index = 0; index < 101; index++) {
        const row = { ...inertSeriesEnvelope(`draft-${index}`), payload: index < 24
          ? { notes: Array.from({ length: 40 }, () => 'Inert bounded note. '.repeat(250)) }
          : { note: 'Inert compatibility fixture.' } };
        tx.objectStore(AUTOMATION_SERIES_DRAFTS_STORE).put(row);
      }
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    });
    raw.close();
    const inspection = await database.inspectSeriesDraftStorageV1();
    expect(inspection.records).toBe(101);
    expect(inspection.unknownRecords).toBe(0);
    expect(inspection.measuredBytes).toBeGreaterThan(4 * 1024 * 1024);
    expect(inspection.overLimit).toBe(true);
    expect(await database.garbageCollectSeriesDraftsV1()).toBe(0);
  });

  it('defers the cleanup capture when the on-demand cleanup module cannot be fetched', async () => {
    await database.list();
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('a'));
    vi.doMock(SERIES_PERSISTENCE, unreachableOnDemandChunk);
    try {
      // Install precache deliberately excludes `agent-project-lazy/`, so a
      // cold-installed offline client cannot fetch the cleanup parsers. Deletion
      // is a durable local act and must not be refused because of that fetch.
      expect(await database.captureSeriesDraftCleanupV1('project-1', 'project-generation-a')).toEqual({
        version: 'series-draft-cleanup-deferred-v1', projectId: 'project-1',
        projectIncarnation: 'project-generation-a', operationId: expect.any(String),
      });
    } finally { vi.doUnmock(SERIES_PERSISTENCE); }
    // The deferred descriptor stamped no row and wrote no fence, so the online
    // retry is the first writer and still deletes under the same incarnation.
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 1, unknownRecords: 0 });
    const capture = await database.captureSeriesDraftCleanupV1('project-1', 'project-generation-a');
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 1, preserved: 0 });
  });

  it('refuses a deferred capture whose project identity is unbounded', async () => {
    vi.doMock(SERIES_PERSISTENCE, unreachableOnDemandChunk);
    try {
      await expect(database.captureSeriesDraftCleanupV1('p'.repeat(129), 'project-generation-a'))
        .rejects.toThrow('Bounded project and incarnation identities are required.');
      await expect(database.captureSeriesDraftCleanupV1('project-1', ''))
        .rejects.toThrow('Bounded project and incarnation identities are required.');
    } finally { vi.doUnmock(SERIES_PERSISTENCE); }
  });

  it('reads a deferred cleanup descriptor back and rejects every neighbouring shape', async () => {
    const deferred = { version: 'series-draft-cleanup-deferred-v1', projectId: 'project-1',
      projectIncarnation: 'project-generation-a', operationId: 'operation-1' };
    expect(parseDeferredSeriesDraftCleanupV1(deferred)).toEqual(deferred);
    expect(parseDeferredSeriesDraftCleanupV1({ ...deferred, version: 'series-draft-cleanup-v1' })).toBeNull();
    expect(parseDeferredSeriesDraftCleanupV1({ ...deferred, targets: [] })).toBeNull();
    expect(parseDeferredSeriesDraftCleanupV1({ ...deferred, projectIncarnation: 'i'.repeat(129) })).toBeNull();
    expect(parseDeferredSeriesDraftCleanupV1({ version: 'series-draft-cleanup-deferred-v1', projectId: 'project-1', operationId: 'operation-1' })).toBeNull();
    expect(parseDeferredSeriesDraftCleanupV1(null)).toBeNull();
  });

  it('deletes all matching project sidecars including unknown payloads without changing Jobs or another project', async () => {
    await database.submit(submission('retained-job'));
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('a'));
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, { id: 'corrupt', projectId: 'project-1', payload: null });
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('b', 'project-2'));
    const capture = await database.captureSeriesDraftCleanupV1('project-1', 'project-generation-a');
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 2, preserved: 0 });
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 0, preserved: 0 });
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 2 });
    expect((await database.list()).jobs.map(job => job.id)).toEqual(['job-retained-job']);
  });

  it('aborts project sidecar cleanup atomically when a deletion fails', async () => {
    await database.list();
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('a'));
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('b'));
    const capture = await database.captureSeriesDraftCleanupV1('project-1', 'project-generation-a');
    const original = FakeIDBObjectStore.prototype.delete;
    let deleted = 0;
    const spy = vi.spyOn(FakeIDBObjectStore.prototype, 'delete').mockImplementation(function (this: InstanceType<typeof FakeIDBObjectStore>, key) {
      if (++deleted === 2) throw new Error('Injected deletion failure.');
      return original.call(this, key);
    });
    try {
      await expect(database.deleteCapturedSeriesDraftsV1(capture)).rejects.toThrow('Injected deletion failure.');
    } finally { spy.mockRestore(); }
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 3 });
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 2, preserved: 0 });
  });

  it('fences captured creation identities and preserves same-ID recreation during a delayed cleanup retry', async () => {
    await database.list();
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('same-id'));
    const capture = await exactCapture(database.captureSeriesDraftCleanupV1('project-1', 'old-project-generation'));
    expect(capture.targets).toHaveLength(1);
    expect(capture.targets[0]?.incarnation).toBeTruthy();
    // Same id/timestamp/payload, different creation identity; timestamp/digest matching is insufficient.
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, {
      ...inertSeriesEnvelope('same-id'), incarnation: 'new-row-incarnation', projectIncarnation: 'old-project-generation',
    });
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 0, preserved: 1 });
    // A recreated project also survives even if an old row token were copied.
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, {
      ...inertSeriesEnvelope('same-id'), incarnation: capture.targets[0]!.incarnation, projectIncarnation: 'new-project-generation',
    });
    expect(await database.deleteCapturedSeriesDraftsV1(capture)).toEqual({ status: 'completed', deleted: 0, preserved: 1 });
    expect(await database.deleteCapturedSeriesDraftsV1({ ...capture, targets: [{ id: 'same-id', incarnation: 'new-row-incarnation' }] })).toEqual({ status: 'refused' });
    expect(await database.deleteCapturedSeriesDraftsV1({ ...capture, operationId: 'forged-operation' })).toEqual({ status: 'refused' });
    const oldGeneration = await exactCapture(database.captureSeriesDraftCleanupV1('project-1', 'old-project-generation'));
    expect(oldGeneration.targets).toEqual([]);
    const fresh = await database.captureSeriesDraftCleanupV1('project-1', 'new-project-generation');
    expect(await database.deleteCapturedSeriesDraftsV1(fresh)).toEqual({ status: 'completed', deleted: 1, preserved: 0 });
    expect(await database.garbageCollectSeriesDraftsV1()).toBe(0);
  });

  it('bounds retained cleanup fences and cancels only a proven precommit capture', async () => {
    await database.list();
    await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, inertSeriesEnvelope('remaining'));
    const captures = [];
    for (let index = 0; index < 100; index++) captures.push(await exactCapture(database.captureSeriesDraftCleanupV1('project-1', 'generation')));
    await expect(database.captureSeriesDraftCleanupV1('project-1', 'generation')).rejects.toThrow('capacity is exhausted');
    const first = captures[0]!;
    await expect(database.cancelSeriesDraftCleanupV1({ ...first, targets: [{ id: 'remaining', incarnation: 'changed' }] })).rejects.toThrow('fence changed');
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 101 });
    await database.cancelSeriesDraftCleanupV1(first);
    await database.cancelSeriesDraftCleanupV1(first);
    expect(await database.deleteCapturedSeriesDraftsV1(first)).toEqual({ status: 'refused' });
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 100 });
    const replacement = await database.captureSeriesDraftCleanupV1('project-1', 'generation');
    expect(await database.deleteCapturedSeriesDraftsV1(replacement)).toEqual({ status: 'completed', deleted: 1, preserved: 0 });
    // A project without sidecars creates no retained fence, even at capacity.
    const empty = await exactCapture(database.captureSeriesDraftCleanupV1('project-1', 'generation'));
    expect(empty.targets).toEqual([]);
    expect(await database.deleteCapturedSeriesDraftsV1(empty)).toEqual({ status: 'completed', deleted: 0, preserved: 0 });
    await database.cancelSeriesDraftCleanupV1(empty);
    expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 100 });
  });

  it('writes only bounded canonical CP sidecars with exact creation CAS and no work refunds', async () => {
    const incarnation = vi.spyOn(libraryDb, 'readProjectIncarnationV1').mockResolvedValue('generation');
    try {
      const state = seriesPreparationStateFixtureV1();
      const request = { id: 'series-state-1', projectId: 'project-1', projectIncarnation: 'generation', payload: state, expected: null };
      const first = await database.putSeriesDraftRecordV1(request);
      expect(first.status).toBe('stored');
      if (first.status !== 'stored') throw new Error('Expected a stored fixture.');
      expect(await database.putSeriesDraftRecordV1(request)).toEqual({ status: 'refused' });
      const active = reduceSeriesPreparationV1(state, { type: 'begin-target', seriesId: 'series-1', scopeRevision: 1, documentRefId: 'target-1', attemptId: 'attempt-1', kind: 'initial' })!;
      const expected = { incarnation: first.record.incarnation, revision: first.record.revision };
      const second = await database.putSeriesDraftRecordV1({ ...request, payload: active, expected });
      expect(second.status).toBe('stored');
      if (second.status !== 'stored') throw new Error('Expected updated fixture.');
      expect(second.record.revision).toBe(1);
      expect(await database.putSeriesDraftRecordV1({ ...request, payload: active, expected })).toEqual({ status: 'refused' });
      expect(await database.putSeriesDraftRecordV1({ ...request, expected: { incarnation: second.record.incarnation, revision: 1 } })).toEqual({ status: 'refused' });
      expect((await database.readSeriesDraftRecordV1(request.id))?.payload).toEqual(active);
      incarnation.mockResolvedValue('recreated-generation');
      expect(await database.readSeriesDraftRecordV1(request.id)).toBeNull();
      expect(await database.putSeriesDraftRecordV1({ ...request, payload: active, expected: { incarnation: second.record.incarnation, revision: 1 } })).toEqual({ status: 'refused' });
    } finally { incarnation.mockRestore(); }
  });

  it('lists bounded current sidecars without hiding unknown rows or reviving deleted incarnations', async () => {
    const incarnation = vi.spyOn(libraryDb, 'readProjectIncarnationV1').mockResolvedValue('generation');
    try {
      const request = { id: 'state-1', projectId: 'project-1', projectIncarnation: 'generation', payload: seriesPreparationStateFixtureV1(), expected: null };
      expect((await database.putSeriesDraftRecordV1(request)).status).toBe('stored');
      await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, { id: 'unknown', projectId: 'project-1', payload: null });
      expect(await database.listSeriesDraftRecordsV1('project-1')).toMatchObject({ status: 'ready', records: [{ id: 'state-1' }], unknownRecords: 1 });
      incarnation.mockResolvedValue('recreated');
      expect(await database.listSeriesDraftRecordsV1('project-1')).toEqual({ status: 'ready', records: [], unknownRecords: 1 });
      incarnation.mockResolvedValueOnce('generation').mockResolvedValueOnce('recreated');
      expect(await database.listSeriesDraftRecordsV1('project-1')).toEqual({ status: 'unavailable' });
      incarnation.mockResolvedValue(null);
      expect(await database.listSeriesDraftRecordsV1('project-1')).toEqual({ status: 'unavailable' });
    } finally { incarnation.mockRestore(); }
  });

  it('stores Put Back as one create-only intent and never restarts an uncertain restore', async () => {
    const incarnation = vi.spyOn(libraryDb, 'readProjectIncarnationV1').mockResolvedValue('generation');
    try {
      const seed: SeriesPutBackJournalV1 = { version: 'series-put-back-journal-v1', operationId: 'restore-1', jobId: 'job-1', manifestDigest: 'a'.repeat(64),
        documentRefId: 'target-1', projectId: 'project-1', projectIncarnation: 'generation', publicationId: 'publication-1', versionId: 'version-1',
        expectedProjectUpdatedAt: 100, expectedHeadTileDocumentId: 'library/current', expectedHeadRevisionAtAdd: 2,
        expectedVersionTileDocumentId: 'library/previous', expectedVersionRevisionAtSave: 1, expectedVersionSavedAt: 90,
        archiveVersionId: 'archive-1', savedAt: 110, reviewDigest: '0'.repeat(64), status: 'not-dispatched', projectUpdatedAtAfter: null, reason: null };
      const payload = { ...seed, reviewDigest: (await digestSeriesPutBackReviewV1(seed))! };
      const request = { id: seed.operationId, projectId: seed.projectId, projectIncarnation: 'generation', payload, expected: null };
      expect(await database.putSeriesDraftRecordV1({ ...request, payload: { ...payload, status: 'restored', projectUpdatedAtAfter: 111 } })).toEqual({ status: 'refused' });
      const initial = await database.putSeriesDraftRecordV1(request);
      if (initial.status !== 'stored') throw new Error('Expected initial restore intent.');
      expect(await database.putSeriesDraftRecordV1(request)).toEqual({ status: 'refused' });
      const dispatched = await database.putSeriesDraftRecordV1({ ...request, payload: { ...payload, status: 'dispatching' }, expected: { incarnation: initial.record.incarnation, revision: 0 } });
      if (dispatched.status !== 'stored') throw new Error('Expected dispatch intent.');
      const uncertain = await database.putSeriesDraftRecordV1({ ...request, payload: { ...payload, status: 'uncertain', reason: 'recovery-required' }, expected: { incarnation: initial.record.incarnation, revision: 1 } });
      expect(uncertain.status).toBe('stored');
      expect(await database.putSeriesDraftRecordV1({ ...request, payload: { ...payload, status: 'dispatching' }, expected: { incarnation: initial.record.incarnation, revision: 2 } })).toEqual({ status: 'refused' });
    } finally { incarnation.mockRestore(); }
  });

  it('fences old project writers and self-cleans a write raced by committed deletion', async () => {
    const incarnation = vi.spyOn(libraryDb, 'readProjectIncarnationV1').mockResolvedValue('generation');
    try {
      const request = { id: 'state-1', projectId: 'project-1', projectIncarnation: 'generation', payload: seriesPreparationStateFixtureV1(), expected: null };
      const stored = await database.putSeriesDraftRecordV1(request);
      if (stored.status !== 'stored') throw new Error('Expected fixture.');
      const capture = await database.captureSeriesDraftCleanupV1('project-1', 'generation');
      expect(await database.putSeriesDraftRecordV1({ ...request, id: 'state-2' })).toEqual({ status: 'refused' });
      await database.cancelSeriesDraftCleanupV1(capture);
      incarnation.mockResolvedValueOnce('generation').mockResolvedValueOnce(null);
      expect(await database.putSeriesDraftRecordV1({ ...request, id: 'raced-state' })).toEqual({ status: 'refused' });
      expect(await database.inspectSeriesDraftStorageV1()).toMatchObject({ records: 1 });
      incarnation.mockResolvedValue(null);
      expect(await database.readSeriesDraftRecordV1('state-1')).toBeNull();
    } finally { incarnation.mockRestore(); }
  });

  it('refuses unknown capacity and oversized or accessor payloads before positive storage', async () => {
    const incarnation = vi.spyOn(libraryDb, 'readProjectIncarnationV1').mockResolvedValue('generation');
    try {
      await database.list();
      await putRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, { id: 'unknown', projectId: 'project-1', payload: null });
      const request = { id: 'state-1', projectId: 'project-1', projectIncarnation: 'generation', payload: seriesPreparationStateFixtureV1(), expected: null };
      expect(await database.putSeriesDraftRecordV1(request)).toEqual({ status: 'refused' });
      const read = vi.fn(() => request.payload);
      const accessor = Object.defineProperty({ ...request }, 'payload', { get: read, enumerable: true });
      expect(await database.putSeriesDraftRecordV1(accessor)).toEqual({ status: 'refused' });
      expect(read).not.toHaveBeenCalled();
      await deleteRaw(factory, name, AUTOMATION_SERIES_DRAFTS_STORE, 'unknown');
      const saved = await database.putSeriesDraftRecordV1(request);
      expect(saved.status).toBe('stored');
    } finally { incarnation.mockRestore(); }
  });

  it('quarantines an expired corrupt running index row without deleting it', async () => {
    await database.submit(submission('quarantine-target'));
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, {
      id: 'corrupt-running', dedupeKey: 'corrupt-running', status: 'running', lease: { expiresAt: now + 20 },
    });
    expect((await database.claim('job-quarantine-target', 'worker', 1_000)).status).toBe('blocked');
    now += 21;
    expect((await database.claim('job-quarantine-target', 'worker', 1_000)).status).toBe('claimed');
    const raw = await new Promise<unknown>((resolve, reject) => {
      const request = factory.open(name, AUTOMATION_JOBS_DB_VERSION);
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction(AUTOMATION_JOBS_STORE).objectStore(AUTOMATION_JOBS_STORE).get('corrupt-running');
        get.onsuccess = () => { resolve(get.result); db.close(); };
        get.onerror = () => reject(get.error);
      };
      request.onerror = () => reject(request.error);
    });
    expect(raw).toMatchObject({ id: 'corrupt-running', status: 'corrupt-quarantined' });
    expect((await database.list()).corruptCount).toBeGreaterThan(0);
  });

  it.each([
    ['record', (job: AutomationJobRecord) => ({ ...job, schemaVersion: 2, addedLater: true })],
    ['plan', (job: AutomationJobRecord) => ({ ...job, plan: { ...job.plan, schemaVersion: 2, addedLater: true } })],
  ])('leaves a running job whose %s says a newer version wrote it exactly as stored', async (_part, asNewer) => {
    await database.submit(submission('newer'));
    await database.submit(submission('mine'));
    const claimed = await database.claim('job-newer', 'newer-window', 1_000);
    if (claimed.status !== 'claimed') throw new Error('expected a claimed job');
    const newer = asNewer(claimed.job);
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, newer);

    expect(await database.claim('job-mine', 'worker', 1_000)).toMatchObject({ status: 'blocked', blockingJobId: 'job-newer' });
    expect(await getRaw(factory, name, AUTOMATION_JOBS_STORE, 'job-newer')).toEqual(newer);
    now += 1_001;
    expect((await database.claim('job-mine', 'worker', 1_000)).status).toBe('claimed');
    expect(await getRaw(factory, name, AUTOMATION_JOBS_STORE, 'job-newer')).toEqual(newer);
    expect(await database.list()).toMatchObject({ corruptCount: 1, newerVersionJobIds: ['job-newer'] });
  });

  it('treats cross-field attempt, step, and artifact tampering as corrupt', async () => {
    await database.submit(submission('tamper'));
    const valid = (await database.load('job-tamper')).job;
    if (!valid) throw new Error('expected job');
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, {
      ...valid,
      steps: [{ ...valid.steps[0]!, label: 'Forged label' }],
      artifacts: [{ kind: 'report', id: 'duplicate', name: 'One', summary: 'One.', createdAt: 1 }, { kind: 'report', id: 'duplicate', name: 'Two', summary: 'Two.', createdAt: 1 }],
    });
    expect(await database.load('job-tamper')).toMatchObject({ job: null, corrupt: true });
  });

  it('surfaces blocked and timeout opens through the injectable open seam', async () => {
    let blockedRequest: IDBOpenDBRequest | null = null;
    const blocked = new AutomationJobsDatabase({
      openDatabase: () => {
        const request = { onblocked: null, onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest;
        blockedRequest = request;
        queueMicrotask(() => request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent));
        return request;
      },
      openTimeoutMs: 100,
    });
    await expect(blocked.list()).rejects.toThrow('blocked');
    expect(blockedRequest).not.toBeNull();

    const timeout = new AutomationJobsDatabase({
      openDatabase: () => ({ onblocked: null, onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest),
      openTimeoutMs: 1,
    });
    await expect(timeout.list()).rejects.toThrow('Timed out');
  });

  it('atomically deduplicates concurrent submissions', async () => {
    const [left, right] = await Promise.all([
      database.submit(submission('same')),
      database.submit({ ...submission('same'), id: 'different-id' }),
    ]);
    expect([left.status, right.status].sort()).toEqual(['created', 'deduped']);
    expect(left.job.id).toBe(right.job.id);
    expect((await database.list()).jobs).toHaveLength(1);
  });

  it('dedupes canonical plan key order but reports a changed-plan conflict', async () => {
    await database.submit(submission('canonical', { plan: plan({ parameters: { quality: 85, format: 'webp' } }) }));
    const reordered = await database.submit(submission('canonical', { plan: plan({ parameters: { format: 'webp', quality: 85 } }) }));
    expect(reordered.status).toBe('deduped');
    const changed = await database.submit(submission('canonical', { plan: plan({ parameters: { format: 'png', quality: 85 } }) }));
    expect(changed.status).toBe('conflict');
  });

  it('allows exactly one winner in a two-instance claim race', async () => {
    await database.submit(submission('claim-race'));
    const other = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    const results = await Promise.all([
      database.claim('job-claim-race', 'worker-a', 1_000),
      other.claim('job-claim-race', 'worker-b', 1_000),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['busy', 'claimed']);
  });

  it('allows only one origin-wide winner when two tabs claim different queued jobs', async () => {
    await database.submit(submission('job-a'));
    await database.submit(submission('job-b'));
    const other = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    const results = await Promise.all([
      database.claim('job-job-a', 'worker-a', 1_000),
      other.claim('job-job-b', 'worker-b', 1_000),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['blocked', 'claimed']);
    expect((await database.list()).jobs.filter((job) => job.status === 'running')).toHaveLength(1);
  });

  it('interrupts expired external work without replay until explicit resume', async () => {
    await database.submit(submission('fence'));
    const first = await database.claim('job-fence', 'worker-a', 50);
    expect(first.status).toBe('claimed');
    if (first.status !== 'claimed') return;
    await database.updateStep('job-fence', first.fence, 'export', { status: 'running' });
    now += 51;
    const second = await database.claim('job-fence', 'worker-b', 50);
    expect(second.status).toBe('ineligible');
    expect(second.status === 'ineligible' ? second.job.status : null).toBe('interrupted');
    expect(second.status === 'ineligible' ? second.job.steps[0]?.status : null).toBe('uncertain');
    expect((await database.claim('job-fence', 'worker-b', 50)).status).toBe('ineligible');
    expect(await database.transition('job-fence', first.fence, { status: 'succeeded' })).toEqual({ status: 'fenced' });
    await database.requestControl('job-fence', 'resume', 'operator');
    expect((await database.load('job-fence')).job?.steps[0]?.status).toBe('pending');
    const resumed = await database.claim('job-fence', 'worker-b', 50);
    expect(resumed.status).toBe('claimed');
    if (resumed.status !== 'claimed') return;
    expect(resumed.fence.fencingEpoch).toBe(first.fence.fencingEpoch + 1);
  });

  it('preserves cancellation dominance when a claimed lease expires', async () => {
    await database.submit(submission('cancel-expired'));
    const claim = await database.claim('job-cancel-expired', 'worker-a', 10);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('job-cancel-expired', claim.fence, 'export', { status: 'running' });
    await database.requestControl('job-cancel-expired', 'cancel', 'operator');
    now += 11;
    const recovery = await database.recoverStaleRunning();
    expect(recovery.recovered).toBe(1);
    const loaded = await database.load('job-cancel-expired');
    expect(loaded.job).toMatchObject({ status: 'cancelled', control: { kind: 'none' }, outcome: { kind: 'cancelled' } });
    expect(loaded.job?.steps[0]).toMatchObject({ status: 'uncertain' });
    expect(loaded.job?.attempts[loaded.job.attempts.length - 1]).toMatchObject({ status: 'cancelled' });
  });

  it('preserves cancellation dominance when claim recovers an expired running job', async () => {
    await database.submit(submission('cancel-claim'));
    const first = await database.claim('job-cancel-claim', 'worker-a', 10);
    if (first.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('job-cancel-claim', first.fence, 'export', { status: 'running' });
    await database.requestControl('job-cancel-claim', 'cancel', 'operator');
    now += 11;
    const second = await database.claim('job-cancel-claim', 'worker-b', 10);
    expect(second.status).toBe('ineligible');
    expect(second.status === 'ineligible' ? second.job.status : null).toBe('cancelled');
    expect(second.status === 'ineligible' ? second.job.steps[0]?.status : null).toBe('uncertain');
  });

  it('marks stale running records interrupted during startup recovery', async () => {
    await database.submit(submission('stale'));
    const claim = await database.claim('job-stale', 'worker-a', 10);
    expect(claim.status).toBe('claimed');
    if (claim.status !== 'claimed') return;
    await database.updateStep('job-stale', claim.fence, 'export', { status: 'running' });
    now += 11;
    expect(await database.recoverStaleRunning()).toEqual({ recovered: 1, corruptCount: 0 });
    const loaded = await database.load('job-stale');
    expect(loaded.job?.status).toBe('interrupted');
    expect(loaded.job?.attempts[loaded.job.attempts.length - 1]?.status).toBe('interrupted');
    expect(loaded.job?.lease).toBeNull();
    expect(loaded.job?.steps[0]?.status).toBe('uncertain');
  });

  it('counts corrupt records without failing list, recovery, or load', async () => {
    await database.submit(submission('valid'));
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, { id: 'corrupt', dedupeKey: 'corrupt' });
    expect(await database.list()).toMatchObject({ corruptCount: 1, jobs: [{ id: 'job-valid' }] });
    expect(await database.load('corrupt')).toEqual({ job: null, corrupt: true });
    expect((await database.recoverStaleRunning()).corruptCount).toBe(1);
  });

  it('enforces lifecycle transitions and cooperative control requests', async () => {
    await database.submit(submission('lifecycle'));
    expect((await database.requestControl('job-lifecycle', 'pause', 'operator')).status).toBe('updated');
    expect((await database.load('job-lifecycle')).job?.status).toBe('paused');
    expect((await database.requestControl('job-lifecycle', 'resume', 'operator')).status).toBe('updated');
    const claim = await database.claim('job-lifecycle', 'worker', 1_000);
    expect(claim.status).toBe('claimed');
    if (claim.status !== 'claimed') return;
    const pause = await database.requestControl('job-lifecycle', 'pause', 'operator');
    expect(pause.status === 'updated' ? pause.job.control.kind : null).toBe('pause');
    expect((await database.transition('job-lifecycle', claim.fence, { status: 'paused' })).status).toBe('updated');
    expect((await database.transition('job-lifecycle', claim.fence, { status: 'succeeded' })).status).toBe('fenced');
    await database.requestControl('job-lifecycle', 'resume', 'operator');
    expect((await database.requestControl('job-lifecycle', 'cancel', 'operator')).status).toBe('updated');
    expect((await database.load('job-lifecycle')).job?.status).toBe('cancelled');
  });

  it('gives cancellation monotonic precedence over pause across two instances', async () => {
    await database.submit(submission('control-race'));
    const claim = await database.claim('job-control-race', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    const other = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now });
    await Promise.all([
      database.requestControl('job-control-race', 'pause', 'operator-a'),
      other.requestControl('job-control-race', 'cancel', 'operator-b'),
    ]);
    const loaded = await database.load('job-control-race');
    expect(loaded.job?.control.kind).toBe('cancel');
    const repeated = await database.requestControl('job-control-race', 'cancel', 'operator-c');
    expect(repeated.status === 'updated' ? repeated.job.control : null).toEqual(loaded.job?.control);
    expect((await database.requestControl('job-control-race', 'pause', 'operator-a')).status).toBe('updated');
    expect((await database.load('job-control-race')).job?.control.kind).toBe('cancel');
    expect((await database.transition('job-control-race', claim.fence, { status: 'paused' })).status).toBe('invalid-transition');
    expect((await database.transition('job-control-race', claim.fence, { status: 'cancelled' })).status).toBe('updated');
  });

  it('fences step progress and artifact metadata updates', async () => {
    await database.submit(submission('work-products'));
    const claim = await database.claim('job-work-products', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    expect((await database.updateStep('job-work-products', claim.fence, 'export', { status: 'running' })).status).toBe('updated');
    expect((await database.updateStep('job-work-products', claim.fence, 'export', { status: 'succeeded' })).status).toBe('updated');
    expect((await database.updateStep('job-work-products', claim.fence, 'export', { status: 'running' })).status).toBe('invalid-transition');
    expect((await database.appendArtifact('job-work-products', claim.fence, {
      kind: 'file-export',
      id: 'artifact-1',
      name: 'hero.webp',
      mimeType: 'image/webp',
      byteLength: 4321,
      attachmentId: null,
      createdAt: now,
    })).status).toBe('updated');
    expect((await database.load('job-work-products')).job?.artifacts).toHaveLength(1);
    await expect(database.appendArtifact('job-work-products', claim.fence, {
      kind: 'file-export',
      id: 'artifact-unsafe',
      name: 'data:image/png;base64,iVBORw0KGgo',
      mimeType: 'image/png',
      byteLength: 20,
      attachmentId: null,
      createdAt: now,
    })).rejects.toThrow('invalid');
    expect((await database.load('job-work-products')).job?.artifacts.map((artifact) => artifact.id)).toEqual(['artifact-1']);
  });

  it('keeps event sequence allocation atomic and enforces count and byte caps', async () => {
    database = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { maxEventsPerJob: 2, maxEventBytes: 300 },
    });
    await database.submit(submission('events'));
    const claim = await database.claim('job-events', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    const events = await Promise.all([
      database.appendEvent('job-events', claim.fence, { type: 'info', message: 'one' }),
      database.appendEvent('job-events', claim.fence, { type: 'info', message: 'two' }),
    ]);
    expect(events.map((event) => event.sequence).sort()).toEqual([1, 2]);
    await expect(database.appendEvent('job-events', claim.fence, { type: 'info', message: 'three' })).rejects.toThrow('maximum 2');
    expect((await database.listEvents('job-events')).events.map((event) => event.sequence)).toEqual([1, 2]);

    const roomyCount = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now, policy: { maxEventsPerJob: 3, maxEventBytes: 150 } });
    await expect(roomyCount.appendEvent('job-events', claim.fence, { type: 'info', message: 'x'.repeat(200) })).rejects.toThrow('exceeds 150');
  });

  it('counts corrupt event records without hiding valid events', async () => {
    await database.submit(submission('corrupt-events'));
    await putRaw(factory, name, AUTOMATION_JOB_EVENTS_STORE, {
      jobId: 'job-corrupt-events',
      sequence: 1,
      createdAt: now,
      payload: { type: 'lifecycle', from: null, to: 'queued' },
    });
    await putRaw(factory, name, AUTOMATION_JOB_EVENTS_STORE, {
      jobId: 'job-corrupt-events',
      sequence: 99,
      createdAt: now,
      payload: { type: 'unexpected' },
    });
    expect(await database.listEvents('job-corrupt-events')).toMatchObject({
      corruptCount: 1,
      events: [{ sequence: 1 }],
    });
  });

  it('garbage-collects old/excess terminal jobs while retaining pinned and nonterminal jobs', async () => {
    database = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { maxUnpinnedTerminalJobs: 1, terminalRetentionMs: 100 },
    });
    const finish = async (key: string, pinned = false): Promise<void> => {
      await database.submit(submission(key, { pinned }));
      const claim = await database.claim(`job-${key}`, 'worker', 10);
      if (claim.status !== 'claimed') throw new Error('expected claim');
      await database.appendEvent(`job-${key}`, claim.fence, { type: 'info', message: key });
      await database.updateStep(`job-${key}`, claim.fence, 'export', { status: 'running' });
      await database.updateStep(`job-${key}`, claim.fence, 'export', { status: 'succeeded' });
      await database.transition(`job-${key}`, claim.fence, { status: 'succeeded' });
    };
    await finish('old');
    await finish('pinned', true);
    now += 200;
    await finish('new');
    await database.submit(submission('queued'));
    const gc = await database.garbageCollect();
    expect(gc).toMatchObject({ deletedJobs: 1, deletedEvents: 1, corruptCount: 0 });
    expect((await database.list()).jobs.map((job) => job.id).sort()).toEqual(['job-new', 'job-pinned', 'job-queued']);
  });

  it('rejects forbidden attachment content, image payloads, credentials, and oversized plans', async () => {
    const unsafeAttachment = {
      ...plan(),
      attachments: [{ ...plan().attachments[0], content: 'data:image/png;base64,AAAA' }],
    } as unknown as AutomationJobPlan;
    await expect(database.submit(submission('unsafe-attachment', { plan: unsafeAttachment }))).rejects.toThrow('invalid');

    const credential = plan({ parameters: { apiKey: 'sk-definitely-not-allowed' } });
    await expect(database.submit(submission('credential', { plan: credential }))).rejects.toThrow('invalid');

    const geminiCredential = plan({ parameters: { label: 'AIza' + 'A'.repeat(35) } });
    await expect(database.submit(submission('gemini-credential', { plan: geminiCredential }))).rejects.toThrow('invalid');

    const imagePayload = plan({ parameters: { preview: 'data:image/png;base64,AAAA' } });
    await expect(database.submit(submission('image', { plan: imagePayload }))).rejects.toThrow('invalid');

    const numericPixels = plan({ parameters: { values: [255, 0, 0, 255] } as unknown as AutomationJobPlan['parameters'] });
    await expect(database.submit(submission('numeric-pixels', { plan: numericPixels }))).rejects.toThrow('invalid');

    const shortImage = plan({ parameters: { preview: 'iVBORw0KGgoAAAANSUhEUg' } });
    await expect(database.submit(submission('short-image', { plan: shortImage }))).rejects.toThrow('invalid');

    const thumbnailKey = plan({ parameters: { thumbnailHint: 'none' } });
    await expect(database.submit(submission('thumbnail-key', { plan: thumbnailKey }))).rejects.toThrow('invalid');

    const mismatchedRecipe = plan({ recipeSnapshot: { ...plan().recipeSnapshot, id: 'different-recipe' } });
    await expect(database.submit(submission('mismatched-recipe', { plan: mismatchedRecipe }))).rejects.toThrow('invalid');

    const tunneledRecipe = plan({
      recipeSnapshot: { ...plan().recipeSnapshot, opaquePayload: [255, 0, 0, 255] } as unknown as AutomationJobPlan['recipeSnapshot'],
    });
    await expect(database.submit(submission('tunneled-recipe', { plan: tunneledRecipe }))).rejects.toThrow('invalid');

    const misroutedBatch = plan({ kind: 'project-batch-v1', target: { kind: 'attachments' } });
    await expect(database.submit(submission('misrouted-batch', { plan: misroutedBatch }))).rejects.toThrow('invalid');

    await expect(database.submit({ ...submission('bad-id'), id: 'data:image/png;base64,AAAA' })).rejects.toThrow('forbidden');
    await expect(database.submit({ ...submission('bad-pinned'), pinned: 'yes' as unknown as boolean })).rejects.toThrow('boolean');

    const tiny = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, policy: { maxPlanBytes: 100 } });
    await expect(tiny.submit(submission('large'))).rejects.toThrow('exceeds 100');
  });

  it('rejects events that look like secrets or opaque image payloads', async () => {
    await database.submit(submission('safe-events'));
    const claim = await database.claim('job-safe-events', 'worker', 1_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await expect(database.appendEvent('job-safe-events', claim.fence, { type: 'info', message: 'Bearer not-a-log-value' })).rejects.toThrow('forbidden');
    await expect(database.appendEvent('job-safe-events', claim.fence, { type: 'info', message: 'data:image/png;base64,AAAA' })).rejects.toThrow('forbidden');
  });

  it('requires a live fence for worker events', async () => {
    await database.submit(submission('event-fence'));
    const claim = await database.claim('job-event-fence', 'worker', 10);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await expect(database.appendEvent('job-event-fence', { ownerId: 'other', fencingEpoch: claim.fence.fencingEpoch }, { type: 'info', message: 'wrong worker' })).rejects.toThrow('no longer current');
    await database.updateStep('job-event-fence', claim.fence, 'export', { status: 'running' });
    await database.updateStep('job-event-fence', claim.fence, 'export', { status: 'succeeded' });
    await database.transition('job-event-fence', claim.fence, { status: 'succeeded' });
    await expect(database.appendEvent('job-event-fence', claim.fence, { type: 'info', message: 'late log' })).rejects.toThrow('no longer current');
  });

  it('marks an attention record once without changing its execution evidence, and safely linearizes concurrent reviewers', async () => {
    await database.submit(submission('reviewable'));
    await database.requestControl('job-reviewable', 'pause', 'operator');
    const before = (await database.load('job-reviewable')).job;
    if (!before) throw new Error('expected reviewable job');
    const secondDatabase = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory, now: () => now + 10 });
    const [first, second] = await Promise.all([
      database.markAttentionReviewed('job-reviewable'),
      secondDatabase.markAttentionReviewed('job-reviewable'),
    ]);
    expect(first.status).toBe('updated');
    expect(second.status).toBe('updated');
    const reviewed = (await database.load('job-reviewable')).job;
    expect(reviewed).toMatchObject({ status: 'paused', attentionReviewedAt: expect.any(Number) });
    expect(reviewed?.attentionReviewedAt).toBeGreaterThanOrEqual(before.updatedAt + 1);
    const { attentionReviewedAt: _reviewedAt, updatedAt: _reviewedUpdatedAt, ...reviewedFacts } = reviewed!;
    const { updatedAt: _beforeUpdatedAt, ...beforeFacts } = before;
    expect(reviewedFacts).toEqual(beforeFacts);
    const idempotent = await database.markAttentionReviewed('job-reviewable');
    expect(idempotent).toMatchObject({ status: 'updated', job: reviewed });
  });

  it('rejects review markers for non-attention or corrupt records, and clears acknowledgement on safe resume', async () => {
    await database.submit(submission('queued-review'));
    await expect(database.markAttentionReviewed('job-queued-review')).resolves.toMatchObject({ status: 'invalid-transition' });
    await expect(database.markAttentionReviewed('missing-review')).resolves.toMatchObject({ status: 'missing' });
    await putRaw(factory, name, AUTOMATION_JOBS_STORE, { id: 'corrupt-review' });
    await expect(database.markAttentionReviewed('corrupt-review')).resolves.toMatchObject({ status: 'corrupt' });

    await database.submit(submission('resume-review'));
    await database.requestControl('job-resume-review', 'pause', 'operator');
    await database.markAttentionReviewed('job-resume-review');
    await database.requestControl('job-resume-review', 'resume', 'operator');
    const resumed = (await database.load('job-resume-review')).job;
    expect(resumed).toMatchObject({ status: 'queued' });
    expect(Object.prototype.hasOwnProperty.call(resumed ?? {}, 'attentionReviewedAt')).toBe(false);
  });

  it('retains newly reviewed attention records by their acknowledgement timestamp then removes expired unpinned records with their items and events', async () => {
    const shortRetention = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
      now: () => now,
      policy: { terminalRetentionMs: 10, maxUnpinnedTerminalJobs: 100 },
    });
    await shortRetention.submit(submission('review-gc'));
    await shortRetention.requestControl('job-review-gc', 'pause', 'operator');
    await shortRetention.markAttentionReviewed('job-review-gc');
    expect((await shortRetention.garbageCollect()).deletedJobs).toBe(0);
    now += 20;
    expect((await shortRetention.garbageCollect()).deletedJobs).toBe(1);
    expect((await shortRetention.load('job-review-gc')).job).toBeNull();
  });
  it('settles an advisory critic receipt atomically with the running to succeeded transition only', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [
        { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' },
        { kind: 'project-document', id: 'b', projectId: 'project-1', documentRefId: 'b', name: 'B' },
        { kind: 'project-document', id: 'c', projectId: 'project-1', documentRefId: 'c', name: 'C' },
      ],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'critic-ledger', dedupeKey: 'critic-ledger', plan: projectPlan });
    const claim = await database.claim('critic-ledger', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('critic-ledger', claim.fence, 'run-batch', { status: 'running' });

    const receipt: AutomationJobCriticReceipt = {
      kind: 'automation-job-critic-v1',
      executionAuthority: 'none',
      deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }],
      notMeasured: ['perceptual-change-negligible', 'perceptual-change-large'],
    };

    // The ledger row carries no advisory evidence while the target runs.
    await database.beginItem('critic-ledger', claim.fence, 0);
    expect((await database.listItems('critic-ledger')).items[0]?.criticReceipt).toBeUndefined();
    await database.finishItem('critic-ledger', claim.fence, 0, 1, receipt);
    const settled = (await database.listItems('critic-ledger')).items;
    expect(settled[0]).toMatchObject({ status: 'succeeded', criticReceipt: receipt });
    expect(settled.map((item) => item.ordinal)).toEqual([0, 1, 2]);

    // A skip and an uncertain settlement keep the ledger row receipt-free.
    await database.beginItem('critic-ledger', claim.fence, 1);
    await database.skipItem('critic-ledger', claim.fence, 1, 'Project source was unavailable.');
    await database.beginItem('critic-ledger', claim.fence, 2);
    await database.markItemUncertain('critic-ledger', claim.fence, 2, 'The lease was lost.');
    const after = (await database.listItems('critic-ledger')).items;
    expect(after[1]).toMatchObject({ status: 'skipped' });
    expect(after[1]?.criticReceipt).toBeUndefined();
    expect(after[2]).toMatchObject({ status: 'uncertain' });
    expect(after[2]?.criticReceipt).toBeUndefined();

    // Findings change no job state: status, ordinals, and the batch summary
    // are exactly what the same run without a receipt would have produced.
    expect((await database.load('critic-ledger')).job).toMatchObject({
      batchSummary: { processed: 1, skipped: 1, completed: 2, nextOrdinal: 2, resumeSafety: 'uncertain' },
    });
  });

  it('refuses to settle a malformed critic receipt instead of storing or repairing it', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'critic-invalid', dedupeKey: 'critic-invalid', plan: projectPlan });
    const claim = await database.claim('critic-invalid', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('critic-invalid', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('critic-invalid', claim.fence, 0);

    const malformed = { kind: 'automation-job-critic-v1', executionAuthority: 'local', deltas: [], notMeasured: [] } as unknown as AutomationJobCriticReceipt;
    await expect(database.finishItem('critic-invalid', claim.fence, 0, 1, malformed)).rejects.toThrow(/critic receipt is invalid/i);
    expect((await database.listItems('critic-invalid')).items[0]).toMatchObject({ status: 'running' });
  });

  it('rejects a stored ledger row whose critic receipt was tampered with, without an unsafe resume', async () => {
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: [{ kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'a', name: 'A' }],
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'critic-corrupt', dedupeKey: 'critic-corrupt', plan: projectPlan });
    const claim = await database.claim('critic-corrupt', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('critic-corrupt', claim.fence, 'run-batch', { status: 'running' });
    await database.beginItem('critic-corrupt', claim.fence, 0);
    await database.finishItem('critic-corrupt', claim.fence, 0, 1, {
      kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [],
    });

    const stored = (await database.listItems('critic-corrupt')).items[0];
    expect(stored).toBeDefined();
    await putRaw(factory, name, AUTOMATION_JOB_ITEMS_STORE, { ...stored, criticReceipt: { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [{ criticId: 'invented-critic', deltaBp: 1 }], notMeasured: [] } });
    const reread = await database.listItems('critic-corrupt');
    expect(reread.items).toEqual([]);
    expect(reread.corruptCount).toBe(1);
  });
  it('returns the ledger in ordinal order regardless of what the critic receipts say', async () => {
    // The stored ledger is durable ordinal order. A presentation ranking that
    // leaked into this read would silently renumber every target for the CSV
    // export, the resume boundary, and the digest's own ordinal tiebreak.
    const projectPlan: AutomationJobPlan = {
      ...plan(),
      kind: 'project-batch-v1',
      recipeVersion: 'project-updated-at:100',
      target: { kind: 'project', projectId: 'project-1' },
      attachments: ['a', 'b', 'c'].map((id) => ({ kind: 'project-document' as const, id, projectId: 'project-1', documentRefId: id, name: id.toUpperCase() })),
      steps: [{ id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }],
    };
    await database.submit({ id: 'critic-order', dedupeKey: 'critic-order', plan: projectPlan });
    const claim = await database.claim('critic-order', 'worker', 10_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await database.updateStep('critic-order', claim.fence, 'run-batch', { status: 'running' });

    const clean: AutomationJobCriticReceipt = { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [] };
    const twoFindings: AutomationJobCriticReceipt = {
      kind: 'automation-job-critic-v1', executionAuthority: 'none',
      deltas: [
        { criticId: 'highlight-clipping-introduced', deltaBp: 240 },
        { criticId: 'zone-contrast-collapsed', deltaBp: 1_200 },
      ],
      notMeasured: [],
    };
    const oneFinding: AutomationJobCriticReceipt = {
      kind: 'automation-job-critic-v1', executionAuthority: 'none',
      deltas: [{ criticId: 'white-balance-drifted', deltaBp: 400 }], notMeasured: [],
    };

    // Ordinal 0 is the CLEANEST and ordinal 1 the noisiest, so any ranking by
    // finding count would visibly reverse this ledger.
    for (const [ordinal, receipt] of [clean, twoFindings, oneFinding].entries()) {
      await database.beginItem('critic-order', claim.fence, ordinal);
      await database.finishItem('critic-order', claim.fence, ordinal, 1, receipt);
    }

    const items = (await database.listItems('critic-order')).items;
    expect(items.map((item) => item.ordinal)).toEqual([0, 1, 2]);
    expect(items.map((item) => item.criticReceipt?.deltas.length)).toEqual([0, 2, 1]);
    expect(items.map((item) => item.documentRefId)).toEqual(['a', 'b', 'c']);
  });
});

describe('the storage hold on a Look job record', () => {
  const hold = { kind: 'storage-full', ordinal: 0, heldByOtherJobs: 2_048, neededBytes: 512 } as const;
  const rawJob = (s: Awaited<ReturnType<typeof methodJobTestSetup>>) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction(AUTOMATION_JOBS_STORE, 'readonly').objectStore(AUTOMATION_JOBS_STORE).get('method-job');
      read.onsuccess = () => { db.close(); resolve(read.result as Record<string, unknown>); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  });
  async function pausedAtZero(now: () => number = () => 5_000) {
    const s = await methodJobTestSetup(now);
    const claim = await s.database.claim('method-job', 'tab', 100_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await s.database.requestControl('method-job', 'pause', 'prepared-results-storage');
    expect(await s.database.transition('method-job', claim.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });
    return { s, fence: claim.fence };
  }

  it('records a hold only on the pause it describes', async () => {
    const s = await methodJobTestSetup(() => 5_000);
    // Queued, then running: no pause to describe.
    expect(await s.database.recordProjectMethodHold('method-job', { ownerId: 'tab', fencingEpoch: 1 }, hold)).toEqual({ status: 'invalid-transition' });
    const claim = await s.database.claim('method-job', 'tab', 100_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    expect(await s.database.recordProjectMethodHold('method-job', claim.fence, hold)).toEqual({ status: 'invalid-transition' });
    expect('methodHold' in (await s.database.load('method-job')).job!).toBe(false);
    await s.database.requestControl('method-job', 'pause', 'prepared-results-storage');
    expect(await s.database.transition('method-job', claim.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });
    // Paused, but the run is waiting at another photo.
    expect(await s.database.recordProjectMethodHold('method-job', claim.fence, { ...hold, ordinal: 1 })).toEqual({ status: 'invalid-transition' });
    expect(await s.database.recordProjectMethodHold('missing', claim.fence, hold)).toEqual({ status: 'missing' });

    // Paused at that photo, but by another attempt or another owner.
    expect(await s.database.recordProjectMethodHold('method-job', { ...claim.fence, fencingEpoch: claim.fence.fencingEpoch - 1 }, hold)).toEqual({ status: 'invalid-transition' });
    expect(await s.database.recordProjectMethodHold('method-job', { ...claim.fence, ownerId: 'other-tab' }, hold)).toEqual({ status: 'invalid-transition' });

    const recorded = await s.database.recordProjectMethodHold('method-job', claim.fence, hold);
    expect(recorded).toMatchObject({ status: 'updated', job: { status: 'paused', methodHold: { ...hold, at: 5_000 } } });
    expect((await s.database.load('method-job')).job!.methodHold).toEqual({ ...hold, at: 5_000 });
  });

  it('never relabels a pause the person made after resuming a storage pause', async () => {
    const { s, fence } = await pausedAtZero();
    expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
    const again = await s.database.claim('method-job', 'tab', 100_000);
    if (again.status !== 'claimed') throw new Error('expected claim');
    expect(again.fence.fencingEpoch).toBeGreaterThan(fence.fencingEpoch);
    await s.database.requestControl('method-job', 'pause', 'person');
    expect(await s.database.transition('method-job', again.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });
    // The first attempt's note arrives late: same photo, paused again, but not the pause it describes.
    expect(await s.database.recordProjectMethodHold('method-job', fence, hold)).toEqual({ status: 'invalid-transition' });
    expect('methodHold' in (await rawJob(s))).toBe(false);
  });

  it('refuses a hold on a job that is not a Look run', async () => {
    const factory = new IDBFactory();
    const database = new AutomationJobsDatabase({ databaseName: `automation-jobs-${Math.random()}`, indexedDb: factory, now: () => 1_000 });
    await database.submit({ id: 'other', dedupeKey: 'other', plan: plan() });
    await database.requestControl('other', 'pause', 'person');
    expect((await database.load('other')).job?.status).toBe('paused');
    expect(await database.recordProjectMethodHold('other', { ownerId: 'tab', fencingEpoch: 0 }, hold)).toEqual({ status: 'invalid-transition' });
  });

  it('drops the hold on Resume and on Cancel', async () => {
    for (const action of ['resume', 'cancel'] as const) {
      const { s, fence } = await pausedAtZero();
      expect(await s.database.recordProjectMethodHold('method-job', fence, hold)).toMatchObject({ status: 'updated' });
      const moved = await s.database.requestControl('method-job', action, 'person');
      expect(moved).toMatchObject({ status: 'updated', job: { status: action === 'resume' ? 'queued' : 'cancelled' } });
      expect('methodHold' in (await rawJob(s))).toBe(false);
      expect(decodeAutomationJobRecord(await rawJob(s))).not.toBeNull();
    }
  });

  it('reads a record written without a hold byte for byte, and rejects a malformed or misplaced hold', async () => {
    const { s } = await pausedAtZero();
    const stored = await rawJob(s);
    expect('methodHold' in stored).toBe(false);
    expect(JSON.stringify(decodeAutomationJobRecord(stored))).toBe(JSON.stringify(stored));

    const held = { ...stored, methodHold: { ...hold, at: 5_000 } };
    expect(decodeAutomationJobRecord(held)?.methodHold).toEqual({ ...hold, at: 5_000 });
    expect(decodeAutomationJobRecord({ ...stored, methodHold: { ...hold, at: 5_000, heldByOtherJobs: null, neededBytes: null } })).not.toBeNull();
    for (const malformed of [
      null, 'storage-full', { ...hold }, { ...hold, at: 5_000, kind: 'other' }, { ...hold, at: 5_000, ordinal: -1 },
      { ...hold, at: 5_000, ordinal: 3 }, { ...hold, at: 5_000, neededBytes: 1.5 }, { ...hold, at: 5_000, heldByOtherJobs: '1' },
      { ...hold, at: 5_000, reason: 'text' }, { ...hold, at: Number.NaN },
    ]) expect(decodeAutomationJobRecord({ ...stored, methodHold: malformed })).toBeNull();
    // Valid in shape, but a queued job is not waiting on anything.
    expect(decodeAutomationJobRecord({ ...held, status: 'queued' })).toBeNull();
    expect(decodeAutomationJobRecord({ ...stored, status: 'queued' })).not.toBeNull();
  });

  it('returns a claimed photo to pending only while nothing has been recorded on it', async () => {
    const s = await methodJobTestSetup(() => 5_000);
    const claim = await s.database.claim('method-job', 'tab', 100_000);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    const before = (await s.database.listItems('method-job')).items;
    expect(await s.database.releaseItem('method-job', claim.fence, 0)).toEqual({ status: 'invalid-transition' });
    expect(await s.database.beginItem('method-job', claim.fence, 0)).toMatchObject({ status: 'updated' });
    expect(await s.database.releaseItem('method-job', claim.fence, 1)).toEqual({ status: 'invalid-transition' });
    expect(await s.database.releaseItem('method-job', { ...claim.fence, fencingEpoch: claim.fence.fencingEpoch + 1 }, 0)).toEqual({ status: 'fenced' });

    expect(await s.database.releaseItem('method-job', claim.fence, 0)).toMatchObject({ status: 'updated',
      job: { batchSummary: { nextOrdinal: 0, completed: 0, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' } } });
    expect((await s.database.listItems('method-job')).items).toEqual(before);
    // The photo can be claimed again, and a settled one cannot be released.
    expect(await s.database.beginItem('method-job', claim.fence, 0)).toMatchObject({ status: 'updated' });
    expect(await s.database.skipItem('method-job', claim.fence, 0, 'Skipped.', true)).toMatchObject({ status: 'updated' });
    expect(await s.database.releaseItem('method-job', claim.fence, 0)).toEqual({ status: 'invalid-transition' });
  });
});
