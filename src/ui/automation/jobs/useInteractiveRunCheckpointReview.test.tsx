// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearInteractiveAgentRunRecoveryBridgeForTests } from '@/automationRuntime/interactiveAgentRunRecoveryBridge';
import {
  AutomationJobsDatabase, automationJobsDatabase,
  type InteractiveRunJobLoadResult, type InteractiveRunJobSnapshot,
} from '@/lib/automation/project/jobs/database';
import { buildInteractiveRunCheckpointV1, buildInteractiveRunJournalProjectionV1 } from '@/lib/automation/project/jobs/interactiveRunCheckpoint';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

import { projectInteractiveRunCheckpointReview } from './interactiveRunCheckpointReview';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from './interactiveRunCheckpointReviewCopy';
import { useInteractiveRunCheckpointReview } from './useInteractiveRunCheckpointReview';

let database: AutomationJobsDatabase;
function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
async function seed(digit = '1', uncertain = false): Promise<InteractiveRunJobSnapshot> {
  const journal = uncertain ? [await buildInteractiveRunJournalProjectionV1({
    sequence: 0, turn: 1, kind: 'execution', operationCode: 'gimpshop.set_layer_properties',
    sideEffect: 'mutation', outcome: 'uncertain', revisionBefore: 4, revisionAfter: 4,
    summaryCode: 'failed', errorCode: 'commit-state-uncertain', settlement: 'outcome-uncertain',
  })] : [];
  if (journal.some((entry) => entry === null)) throw new Error('Invalid fixture journal.');
  const checkpoint = await buildInteractiveRunCheckpointV1({
    digests: { plan: digit.repeat(64), source: '2'.repeat(64), catalog: '3'.repeat(64), engine: '4'.repeat(64) },
    cursor: { nextTurn: uncertain ? 2 : 1, nextPlanStep: 0 },
    counters: { turns: uncertain ? 1 : 0, mutationAuthorityConsumed: uncertain ? 1 : 0,
      visualObservations: 0, externalEffectsInitiated: 0 },
    reloadPhase: uncertain ? 'recovery-required' : 'needs-source-reopen', journal,
  });
  if (!checkpoint) throw new Error('Invalid fixture checkpoint.');
  const created = await database.createInteractiveRunJob(checkpoint);
  if (created.status === 'conflict') throw new Error('Fixture checkpoint conflicted.');
  return created.run;
}
function harness(jobs: AutomationJobRecord[]) {
  let visit: object | null = {};
  const getVisit = () => visit;
  const handoff = vi.fn<Parameters<typeof useInteractiveRunCheckpointReview>[3]>(() => true);
  const delivered = vi.fn();
  const deleted = vi.fn();
  const h = renderHook(({ open, rows }) => useInteractiveRunCheckpointReview(open, rows, getVisit, handoff, delivered, deleted), {
    initialProps: { open: true, rows: jobs },
  });
  const trigger = document.createElement('button');
  document.body.append(trigger);
  return { ...h, handoff, delivered, deleted, trigger, changeVisit: (next: object | null) => { visit = next; } };
}
beforeEach(() => {
  database = new AutomationJobsDatabase({ databaseName: 'checkpoint-review-test', indexedDb: new IDBFactory(), now: () => 1000 });
  vi.spyOn(automationJobsDatabase, 'loadInteractiveRunJob').mockImplementation((id) => database.loadInteractiveRunJob(id));
  vi.spyOn(automationJobsDatabase, 'loadInteractiveRunForExplicitResume').mockImplementation((id, digest, explicit) =>
    database.loadInteractiveRunForExplicitResume(id, digest, explicit));
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); clearInteractiveAgentRunRecoveryBridgeForTests(); });

describe('explicit Jobs recovery checkpoint review', () => {
  it('loads a native validated checkpoint only on request and hands off the exact locator without authority', async () => {
    const run = await seed();
    const h = harness([run.job]);
    expect(automationJobsDatabase.loadInteractiveRunJob).not.toHaveBeenCalled();
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    expect(h.result.current.review?.snapshot).toMatchObject({ jobId: run.job.id,
      checkpointDigest: run.checkpoint.checkpointDigest, provenMutationReceipts: 0, canOpenRecovery: true });
    expect(h.result.current.review?.snapshot).not.toHaveProperty('job');
    expect(h.result.current.review?.snapshot).not.toHaveProperty('checkpoint');
    await act(async () => { await h.result.current.openRecovery(); });
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).toHaveBeenCalledExactlyOnceWith(
      run.job.id, run.checkpoint.checkpointDigest, true,
    );
    expect(h.handoff.mock.calls[0]?.[0]).toEqual({
      jobId: run.job.id, checkpointDigest: run.checkpoint.checkpointDigest, authorityGranted: false,
    });
    expect(h.delivered).toHaveBeenCalledTimes(1);
    expect(h.result.current.review).toBeNull();
  });

  it('refuses a changed digest until an explicit refresh establishes a new capture', async () => {
    const run = await seed();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    const changed = await buildInteractiveRunCheckpointV1({
      digests: run.checkpoint.digests, cursor: { nextTurn: 1, nextPlanStep: 0 },
      counters: { turns: 0, mutationAuthorityConsumed: 0, visualObservations: 0, externalEffectsInitiated: 0 },
      reloadPhase: 'needs-role-rebind', journal: [],
    });
    if (!changed) throw new Error('Invalid changed checkpoint fixture.');
    expect((await database.updateInteractiveRunCheckpoint(run.job.id, run.checkpoint.checkpointDigest, changed)).status).toBe('updated');
    await act(async () => { await h.result.current.openRecovery(); });
    expect(h.result.current.review).toMatchObject({ requiresRefresh: true, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.changed });
    await act(async () => { await h.result.current.openRecovery(); });
    expect(h.handoff).not.toHaveBeenCalled();
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).toHaveBeenCalledTimes(1);
    act(() => { h.result.current.refresh(); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    expect(h.result.current.review?.requiresRefresh).toBe(false);
    expect(h.result.current.review?.snapshot?.checkpointDigest).toBe(changed.checkpointDigest);
  });

  it('retires a held native read across close/reopen without overwriting the successor capture', async () => {
    const first = await seed('1');
    const second = await seed('5');
    const read = held<InteractiveRunJobLoadResult>();
    vi.mocked(automationJobsDatabase.loadInteractiveRunJob).mockReturnValueOnce(read.promise);
    const h = harness([first.job, second.job]);
    act(() => { h.result.current.openReview(first.job.id, h.trigger); });
    act(() => { h.changeVisit(null); h.rerender({ open: false, rows: [first.job, second.job] }); });
    act(() => { h.changeVisit({}); h.rerender({ open: true, rows: [first.job, second.job] }); });
    act(() => { h.result.current.openReview(second.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    await act(async () => { read.resolve({ status: 'loaded', run: first }); await read.promise; });
    expect(h.result.current.review?.snapshot?.jobId).toBe(second.job.id);
    expect(h.handoff).not.toHaveBeenCalled();
  });

  it('retains earlier capture honestly during refresh failure and blocks recovery', async () => {
    const run = await seed();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    const snapshot = h.result.current.review?.snapshot;
    vi.mocked(automationJobsDatabase.loadInteractiveRunJob).mockRejectedValueOnce(new Error('Storage unavailable.'));
    act(() => { h.result.current.refresh(); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    expect(h.result.current.review?.snapshot).toBe(snapshot);
    expect(h.result.current.review).toMatchObject({ requiresRefresh: true, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.readFailed });
    await act(async () => { await h.result.current.openRecovery(); });
    expect(h.handoff).not.toHaveBeenCalled();
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).not.toHaveBeenCalled();
  });

  it('keeps uncertain settlement quarantined and rejects wrong-job projections', async () => {
    const run = await seed('1', true);
    const snapshot = projectInteractiveRunCheckpointReview(run, run.job.id, 2000);
    expect(snapshot).toMatchObject({ canOpenRecovery: false, uncertainQuarantine: true,
      provenMutationReceipts: 0, mutationAuthorityConsumed: 1 });
    expect(snapshot?.journal[0]?.settlement).toBe('outcome-uncertain');
    expect(projectInteractiveRunCheckpointReview(run, 'another-job', 2000)).toBeNull();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    await act(async () => { await h.result.current.openRecovery(); });
    expect(h.handoff).not.toHaveBeenCalled();
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).not.toHaveBeenCalled();
  });

  it('allows row reparenting while timestamp drift or absence marks captured facts stale', async () => {
    const run = await seed();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    act(() => { h.rerender({ open: true, rows: [{ ...run.job }] }); });
    expect(h.result.current.stale).toBe(false);
    act(() => { h.rerender({ open: true, rows: [{ ...run.job, updatedAt: run.job.updatedAt + 1 }] }); });
    expect(h.result.current.stale).toBe(true);
    act(() => { h.rerender({ open: true, rows: [] }); });
    expect(h.result.current.stale).toBe(true);
    expect(automationJobsDatabase.loadInteractiveRunJob).toHaveBeenCalledTimes(1);
  });

  it('refuses an old capture after the visit changes before a new render', async () => {
    const run = await seed();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    h.changeVisit({});
    await act(async () => { await h.result.current.openRecovery(); });
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).not.toHaveBeenCalled();
    expect(h.handoff).not.toHaveBeenCalled();
    expect(h.delivered).not.toHaveBeenCalled();
  });

  it('retires a held verification across close/reopen without handing off or clearing the successor', async () => {
    const first = await seed('1');
    const second = await seed('5');
    const verification = held<Awaited<ReturnType<typeof automationJobsDatabase.loadInteractiveRunForExplicitResume>>>();
    vi.mocked(automationJobsDatabase.loadInteractiveRunForExplicitResume).mockReturnValueOnce(verification.promise);
    const h = harness([first.job, second.job]);
    act(() => { h.result.current.openReview(first.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    let recovery!: Promise<void>;
    act(() => { recovery = h.result.current.openRecovery(); });
    expect(h.result.current.review?.handoffPending).toBe(true);
    await act(async () => { await h.result.current.openRecovery(); });
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).toHaveBeenCalledTimes(1);
    act(() => { h.rerender({ open: false, rows: [first.job, second.job] }); });
    act(() => { h.rerender({ open: true, rows: [first.job, second.job] }); });
    act(() => { h.result.current.openReview(second.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    await act(async () => { verification.resolve({ status: 'loaded', run: first }); await recovery; });
    expect(h.result.current.review?.snapshot?.jobId).toBe(second.job.id);
    expect(h.handoff).not.toHaveBeenCalled();
    expect(h.delivered).not.toHaveBeenCalled();
  });

  it('rejects a same-digest wrong-job verification without delivering recovery', async () => {
    const run = await seed();
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    vi.mocked(automationJobsDatabase.loadInteractiveRunForExplicitResume).mockResolvedValueOnce({
      status: 'loaded', run: { ...run, job: { ...run.job, id: 'wrong-job' } },
    });
    await act(async () => { await h.result.current.openRecovery(); });
    expect(h.result.current.review).toMatchObject({ requiresRefresh: true,
      feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.changed });
    expect(h.handoff).not.toHaveBeenCalled();
    expect(h.delivered).not.toHaveBeenCalled();
  });

  it('consumes a deletion confirmation synchronously and requires fresh capture after a conflict', async () => {
    const run = await seed();
    const deletion = held<Awaited<ReturnType<typeof automationJobsDatabase.deleteInteractiveRunJob>>>();
    const remove = vi.spyOn(automationJobsDatabase, 'deleteInteractiveRunJob').mockReturnValue(deletion.promise);
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    act(() => { h.result.current.beginDelete(); });
    let completion!: Promise<void>;
    act(() => { completion = h.result.current.confirmDelete(); void h.result.current.confirmDelete(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith(run.job.id, run.checkpoint.checkpointDigest);
    act(() => { h.result.current.refresh(); h.result.current.cancelDelete(); });
    await act(async () => { await h.result.current.openRecovery(); });
    expect(automationJobsDatabase.loadInteractiveRunJob).toHaveBeenCalledTimes(1);
    expect(automationJobsDatabase.loadInteractiveRunForExplicitResume).not.toHaveBeenCalled();
    await act(async () => { deletion.resolve({ status: 'conflict' }); await completion; });
    expect(h.result.current.review).toMatchObject({ requiresRefresh: true, deletion: { status: 'conflict' } });
    act(() => { h.result.current.beginDelete(); });
    await act(async () => { await h.result.current.confirmDelete(); });
    expect(remove).toHaveBeenCalledTimes(1);
    act(() => { h.result.current.refresh(); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    expect(h.result.current.review).toMatchObject({ requiresRefresh: false, deletion: { status: 'conflict', checked: 'loaded' } });
    act(() => { h.result.current.beginDelete(); });
    expect(h.result.current.review?.deletion?.status).toBe('confirm');
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('retains unconfirmed deletion honestly even when an explicit refresh proves absence', async () => {
    const run = await seed();
    const remove = vi.spyOn(automationJobsDatabase, 'deleteInteractiveRunJob').mockRejectedValue(new Error('lost response'));
    const h = harness([run.job]);
    act(() => { h.result.current.openReview(run.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    act(() => { h.result.current.beginDelete(); });
    await act(async () => { await h.result.current.confirmDelete(); });
    expect(h.result.current.review).toMatchObject({ requiresRefresh: true, deletion: { status: 'unconfirmed' } });
    vi.mocked(automationJobsDatabase.loadInteractiveRunJob).mockResolvedValueOnce({ status: 'missing' });
    act(() => { h.result.current.refresh(); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    expect(h.result.current.review).toMatchObject({ unavailable: true, snapshot: null,
      deletion: { status: 'unconfirmed', checked: 'missing' } });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(h.handoff).not.toHaveBeenCalled();
  });

  it('retains physical deletion settlement across retirement without publishing into the successor capture', async () => {
    const first = await seed('1');
    const second = await seed('5');
    const deletion = held<Awaited<ReturnType<typeof automationJobsDatabase.deleteInteractiveRunJob>>>();
    const remove = vi.spyOn(automationJobsDatabase, 'deleteInteractiveRunJob').mockReturnValueOnce(deletion.promise);
    const h = harness([first.job, second.job]);
    act(() => { h.result.current.openReview(first.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    act(() => { h.result.current.beginDelete(); });
    let completion!: Promise<void>;
    act(() => { completion = h.result.current.confirmDelete(); });
    act(() => { h.result.current.closeReview(); h.result.current.openReview(second.job.id, h.trigger); });
    await waitFor(() => { expect(h.result.current.review?.loading).toBe(false); });
    await act(async () => {
      deletion.resolve({ status: 'deleted', deletedEvents: 0, deletedItems: 0 });
      await completion;
    });
    expect(h.result.current.review?.snapshot?.jobId).toBe(second.job.id);
    expect(h.result.current.review?.deletion).toBeNull();
    expect(h.deleted).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledExactlyOnceWith(first.job.id, first.checkpoint.checkpointDigest);
  });
});
