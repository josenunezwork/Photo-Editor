import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { identityAgentPlanEditV1, type AgentPlanEditV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import type { AgentRunPlanViewV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { PendingPlanReview } from '@/ui/automation/agentRun/workspace/types';
import type { PendingPlanCanvasStagingV1 } from './agentPlanCanvasStaging';
import {
  agentPlanReviewCandidateV1,
  type AgentPlanReviewResultV1,
  type AgentPlanReviewSourceV1,
} from './agentPlanReviewCandidate';

/** One pending decision owns editing, both approvals, and synchronous preview retirement. */
export function useAgentPlanReviewCandidate({
  pendingRef,
  setPending,
  sharePreviewsRef,
  unservedClausesRef,
  clearCanvasRef,
  discardStrength,
}: {
  readonly pendingRef: MutableRefObject<PendingPlanReview | null>;
  readonly setPending: Dispatch<SetStateAction<PendingPlanReview | null>>;
  readonly sharePreviewsRef: MutableRefObject<boolean>;
  readonly unservedClausesRef: MutableRefObject<PendingPlanReview['unservedClauses']>;
  readonly clearCanvasRef: MutableRefObject<() => void>;
  readonly discardStrength: () => void;
}) {
  const resolvePendingPlanReview = useCallback((decision: 'approve' | 'decline', expected?: PendingPlanReview | null) => {
    const pending = pendingRef.current;
    if (!pending) return;
    if (decision === 'approve') {
      const candidate = pending.candidate;
      if (candidate && !candidate.ok) return;
      if (expected !== undefined &&
        (!expected || pending.resolve !== expected.resolve || candidate !== expected.candidate)) return;
      pending.resolve(Object.freeze({ kind: 'approve', candidate: candidate ?? null }));
    } else pending.resolve(Object.freeze({ kind: 'decline' }));
  }, [pendingRef]);

  const changePlanPreviewSharing = useCallback((expected: PendingPlanReview, checked: boolean) => {
    const pending = pendingRef.current;
    if (!pending || pending.resolve !== expected.resolve || pending.candidate !== expected.candidate) return;
    const next = Object.freeze({ ...pending, sharePreviews: checked });
    sharePreviewsRef.current = checked;
    pendingRef.current = next;
    setPending(next);
  }, [pendingRef, setPending, sharePreviewsRef]);

  const awaitPlanReview = useCallback((
    view: AgentRunPlanViewV1,
    canvas: PendingPlanCanvasStagingV1 | null,
    signal: AbortSignal,
    source: AgentPlanReviewSourceV1 | null = null,
  ): Promise<AgentPlanReviewResultV1> => new Promise((resolve) => {
    let settled = false;
    const finish = (decision: AgentPlanReviewResultV1) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      if (pendingRef.current?.resolve === finish) {
        pendingRef.current = null;
        clearCanvasRef.current();
        if (decision.kind === 'decline') discardStrength();
        setPending(null);
      }
      resolve(decision);
    };
    const abort = () => finish(Object.freeze({ kind: 'decline' }));
    const onEditChange = (edit: AgentPlanEditV1) => {
      const pending = pendingRef.current;
      if (!source || settled || signal.aborted || pending?.resolve !== finish) return;
      if (pending.candidate?.edit === edit) return;
      clearCanvasRef.current();
      discardStrength();
      sharePreviewsRef.current = false;
      const candidate = agentPlanReviewCandidateV1(source, edit);
      const next = Object.freeze({
        ...pending,
        candidate,
        candidateRevision: pending.candidateRevision + 1,
        canvas: candidate.ok ? candidate.canvas : null,
        sharePreviews: false,
      });
      pendingRef.current = next;
      setPending(next);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();
    const candidate = source
      ? agentPlanReviewCandidateV1(source, identityAgentPlanEditV1(source.proposed.steps.length))
      : null;
    sharePreviewsRef.current = false;
    const pending: PendingPlanReview = Object.freeze({
      view,
      resolve: finish,
      candidate,
      candidateRevision: 0,
      onEditChange: source ? onEditChange : undefined,
      canvas: candidate ? candidate.ok ? candidate.canvas : null : canvas,
      sharePreviews: false,
      unservedClauses: unservedClausesRef.current,
    });
    pendingRef.current = pending;
    setPending(pending);
  }), [clearCanvasRef, discardStrength, pendingRef, setPending, sharePreviewsRef, unservedClausesRef]);

  return { awaitPlanReview, resolvePendingPlanReview, changePlanPreviewSharing };
}
