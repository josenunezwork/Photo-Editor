import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { collectionRunSummary } from './collectionRunSummaryModel';
import { summarySnapshot } from './collectionRunSummaryModel.fixture';

describe('collection aggregate run summary', () => {
  it('keeps complete as a lifecycle fact when settled processing still has repair and unresolved entries', () => {
    const base = summarySnapshot();
    const snapshot = { ...base, counts: { ...base.counts, total: 9, images: 9, unsupported: 0, duplicates: 0,
      ready: 7, needsRepair: 1, unresolved: 1, unattempted: 0, active: 0, written: 7, awaitingDelivery: 0, deliveryUncertain: 0, handoffRequested: 0 } };
    const summary = collectionRunSummary({ snapshot, phase: 'complete', pauseReason: null, readOnly: false });
    expect(summary.status).toBe('complete');
    expect(summary.outcome).toMatchObject({ executionSettled: true, visualQualification: { ready: 7, total: 9, allQualified: false }, deliveryConfirmed: false });
  });
  it('keeps verified results, exceptions and delivery facts separate without claiming all 500 succeeded', () => {
    const snapshot = summarySnapshot();
    const summary = collectionRunSummary({ snapshot, phase: 'running', pauseReason: null, readOnly: false });
    expect(summary).toMatchObject({ status: 'running', imageEntries: 498, verified: 15, active: 2, unattempted: 478, needsRepair: 1, unresolved: 2, written: 10, awaitingDelivery: 3, deliveryUncertain: 1, handoffRequested: 1 });
    expect(summary.accounted).toBe(snapshot.heldBudget);
    expect(summary.remaining).toBe(snapshot.remainingBudget);
    expect(summary.original).toBe(snapshot.manifest.budgets);
  });

  it('suppresses live work and stale pause claims for saved history or a stopped collection', () => {
    const snapshot = summarySnapshot();
    expect(collectionRunSummary({ snapshot, phase: 'running', pauseReason: 'source', readOnly: true })).toMatchObject({ status: 'history', active: null, pauseReason: null });
    expect(collectionRunSummary({ snapshot: { ...snapshot, stopped: true }, phase: 'running', pauseReason: 'source', readOnly: false })).toMatchObject({ status: 'stopped', active: null, pauseReason: null });
    expect(collectionRunSummary({ snapshot, phase: 'paused', pauseReason: 'storage', readOnly: false })).toMatchObject({ status: 'paused', pauseReason: 'storage' });
  });

  it('pins numeric adjustment proposals to the actual routine route and counts duplicate image entries', () => {
    const base = summarySnapshot();
    const snapshot = { ...base, manifest: { ...base.manifest, numericRepair: { version: 'general-image-collection-numeric-repair-v1' as const, numericParameters: ['strength'] } } };
    const summary = collectionRunSummary({ snapshot, phase: 'running', pauseReason: null, readOnly: false });
    expect(summary.configured.numericProposal).toBe(GENERAL_IMAGE_TEST_POLICY.routine.model);
    expect(summary.configured.numericProposal).not.toBe(GENERAL_IMAGE_TEST_POLICY.repair.model);
    expect(snapshot.counts.duplicates).toBe(3);
    expect(summary.imageEntries).toBe(snapshot.counts.images);
    expect(summary.imageEntries).not.toBe(snapshot.counts.images - snapshot.counts.duplicates);
  });

  it('uses only pinned manifest recipients and never iterates collection members', () => {
    const snapshot = summarySnapshot();
    Object.defineProperty(snapshot.manifest, 'members', { get() { throw new Error('Member scans are outside the aggregate summary.'); } });
    const summary = collectionRunSummary({ snapshot, phase: 'running', pauseReason: null, readOnly: false });
    expect(summary.configured).toEqual({ provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider, critic: GENERAL_IMAGE_TEST_POLICY.critic.model, expert: GENERAL_IMAGE_TEST_POLICY['expert-critic'].model, routine: null, numericProposal: null, imageService: null });
    expect(summary).not.toHaveProperty('eta');
    expect(summary).not.toHaveProperty('currentModel');
  });
});
