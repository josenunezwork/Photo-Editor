// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { identityAgentPlanEditV1, withAgentPlanKeptStepCountV1, withAgentPlanStepPostureV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import { createDefaultAgentOperationPolicyV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import { admitAgentRunPlanV1, agentRunPlanViewModelV1, type AgentRunPlanAdmissionInputV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { PendingPlanReview } from '@/ui/automation/agentRun/workspace/types';
import type { AgentPlanReviewSourceV1 } from './agentPlanReviewCandidate';
import { useAgentPlanReviewCandidate } from './useAgentPlanReviewCandidate';

afterEach(cleanup);

function source(): AgentPlanReviewSourceV1 {
  const input: AgentRunPlanAdmissionInputV1 = {
    steps: [
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
    ],
    armed: true, alreadyProposed: false,
    policy: { status: 'ready', origin: 'catalog-default', policy: createDefaultAgentOperationPolicyV1() },
    budget: { maxTurns: 12, maxMutations: 6, maxVisualObservations: 6, planTurn: 1, mutationsConsumed: 0, visualsConsumed: 0 },
    documentId: 'plan-document', runId: 'plan-run', now: () => 1000,
  };
  const admitted = admitAgentRunPlanV1(input);
  if (!admitted.ok) throw new Error(`Plan fixture refused: ${admitted.code}`);
  return { input, proposed: admitted.state, view: agentRunPlanViewModelV1(admitted.state, admitted.fit),
    resolutions: [null, null, null], actionId: 'plan-action', document: null, stageCanvas: false };
}

function harness() {
  const pendingRef: { current: PendingPlanReview | null } = { current: null };
  const clearCanvas = vi.fn();
  const discardStrength = vi.fn();
  const sharePreviewsRef = { current: false };
  const { result } = renderHook(() => useAgentPlanReviewCandidate({ pendingRef,
    setPending: vi.fn(), sharePreviewsRef, unservedClausesRef: { current: null },
    clearCanvasRef: { current: clearCanvas }, discardStrength }));
  return { result, pendingRef, clearCanvas, discardStrength, sharePreviewsRef };
}

function pending(ref: { current: PendingPlanReview | null }): PendingPlanReview {
  if (!ref.current) throw new Error('Expected a live plan review.');
  return ref.current;
}

describe('exact pending plan candidate', () => {
  it('approves only the edited candidate and rejects an approval captured before editing', async () => {
    const h = harness(), original = source(), controller = new AbortController();
    let decision!: ReturnType<typeof h.result.current.awaitPlanReview>;
    act(() => { decision = h.result.current.awaitPlanReview(original.view, null, controller.signal, original); });
    const first = pending(h.pendingRef);
    act(() => { h.result.current.changePlanPreviewSharing(first, true); });
    const edit = withAgentPlanStepPostureV1(withAgentPlanKeptStepCountV1(identityAgentPlanEditV1(3), 2), 1, 'review-now');
    act(() => { first.onEditChange?.(edit); });
    const edited = pending(h.pendingRef), candidate = edited.candidate;
    expect(candidate?.ok).toBe(true);
    if (!candidate?.ok) throw new Error('Expected admitted edited candidate.');
    expect(candidate.state.steps).toHaveLength(2);
    expect(candidate.state.proposedAtMs).toBe(original.proposed.proposedAtMs);
    expect(candidate.state.runId).toBe(original.proposed.runId);
    expect(candidate.resolutions).toHaveLength(2);
    expect(candidate.view.mutationStepCount).toBe(1);
    expect(candidate.edit.postures[1]).toBe('review-now');
    expect(h.sharePreviewsRef.current).toBe(false);
    expect(h.clearCanvas).toHaveBeenCalledTimes(1);
    expect(h.discardStrength).toHaveBeenCalledTimes(1);
    act(() => { h.result.current.resolvePendingPlanReview('approve', first); });
    expect(h.pendingRef.current).toBe(edited);
    act(() => { h.result.current.resolvePendingPlanReview('approve', edited); });
    expect(await decision).toEqual({ kind: 'approve', candidate });
    expect(h.pendingRef.current).toBeNull();
    act(() => { h.result.current.resolvePendingPlanReview('approve', edited); });
    expect(h.clearCanvas).toHaveBeenCalledTimes(2);
  });

  it('keeps a refused edit inspectable and refuses approval until explicitly declined', async () => {
    const h = harness(), original = source(), controller = new AbortController();
    let decision!: ReturnType<typeof h.result.current.awaitPlanReview>;
    act(() => { decision = h.result.current.awaitPlanReview(original.view, null, controller.signal, original); });
    act(() => { pending(h.pendingRef).onEditChange?.({ ...identityAgentPlanEditV1(3), keptStepCount: 1 }); });
    const refused = pending(h.pendingRef);
    expect(refused.candidate?.ok).toBe(false);
    expect(refused.canvas).toBeNull();
    act(() => { h.result.current.resolvePendingPlanReview('approve', refused); });
    expect(h.pendingRef.current).toBe(refused);
    act(() => { h.result.current.resolvePendingPlanReview('decline'); });
    expect(await decision).toEqual({ kind: 'decline' });
    expect(h.pendingRef.current).toBeNull();
  });

  it('Stop declines once and a stale approval cannot settle a subsequent review', async () => {
    const h = harness(), original = source(), stopped = new AbortController();
    let first!: ReturnType<typeof h.result.current.awaitPlanReview>;
    act(() => { first = h.result.current.awaitPlanReview(original.view, null, stopped.signal, original); });
    const old = pending(h.pendingRef);
    act(() => { stopped.abort(); });
    expect(await first).toEqual({ kind: 'decline' });
    expect(h.pendingRef.current).toBeNull();
    let next!: ReturnType<typeof h.result.current.awaitPlanReview>;
    act(() => { next = h.result.current.awaitPlanReview(original.view, null, new AbortController().signal, original); });
    const current = pending(h.pendingRef);
    act(() => { h.result.current.resolvePendingPlanReview('approve', old); });
    expect(h.pendingRef.current).toBe(current);
    act(() => { h.result.current.resolvePendingPlanReview('approve', current); });
    expect(await next).toEqual({ kind: 'approve', candidate: current.candidate });
  });
});
