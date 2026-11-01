import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { collectionRunSummary } from './collectionRunSummary';
import { summarySnapshot } from './collectionRunSummary.fixture';

describe('collection aggregate run summary', () => {
  it('keeps verified results, exceptions and delivery facts separate without claiming all 500 succeeded', () => {
    const snapshot = summarySnapshot();
    const summary = collectionRunSummary({ snapshot, phase: 'running', pauseReason: null, readOnly: false });
    expect(summary).toMatchObject({ status: 'running', eligible: 498, verified: 15, active: 2, unattempted: 478, needsRepair: 1, unresolved: 2, written: 10, awaitingDelivery: 3, deliveryUncertain: 1, handoffRequested: 1 });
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

  it('uses only pinned manifest recipients and never iterates collection members', () => {
    const snapshot = summarySnapshot();
    Object.defineProperty(snapshot.manifest, 'members', { get() { throw new Error('Member scans are outside the aggregate summary.'); } });
    const summary = collectionRunSummary({ snapshot, phase: 'running', pauseReason: null, readOnly: false });
    expect(summary.configured).toEqual({ provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider, critic: GENERAL_IMAGE_TEST_POLICY.critic.model, expert: GENERAL_IMAGE_TEST_POLICY['expert-critic'].model, routine: null, repair: null, imageService: null });
    expect(summary).not.toHaveProperty('eta');
    expect(summary).not.toHaveProperty('currentModel');
  });
});
