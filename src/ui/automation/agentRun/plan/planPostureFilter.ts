/**
 * AX26 — the per-step posture post-filter.
 *
 * Modelled directly on the shipped precedent for post-filtering a plan
 * evaluation without editing `agentRunPlan.ts`:
 * `pinAgentPresetPlanEvaluationV1` (`presetPlanAdmission.ts`). Like that
 * function, this one is pure, reads the pre-advance cursor off the live
 * plan, and returns the input evaluation `Object.is`-unchanged in every case
 * that does not apply.
 *
 * THE PROOF THIS MODULE MUST KEEP: it can only ever rewrite
 * `'defer-to-milestone'` to `'review-now'`. There is no branch, no input, and
 * no combination of `livePlan`/`edit` that can rewrite `'review-now'` to
 * `'defer-to-milestone'` — the function's codomain for the timing field is
 * `{unchanged, 'review-now'}`, never the other direction. That is what makes
 * an operator's per-step posture gesture (`agentPlanEdit.ts`) a tightening of
 * ADR 0014's own policy rather than an amendment to it: review timing only
 * ever moves toward the human, never away from them.
 *
 * This module does not edit `agentRunPlan.ts`, tear down a plan, rewind a
 * cursor, or withdraw the plan's authority envelope. It changes exactly one
 * field, in exactly one direction, on exactly one evaluation.
 *
 * Pure and synchronous: no React, no store, no clock, no I/O.
 */
import type { AgentPlanEditV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import type { AgentRunPlanEvaluationV1, AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentApprovedPlanReviewV1 } from './agentPlanReviewCandidate';

/** The exact-review choice vetoes every composed relief source for this matched act. */
export function exactAgentPlanReviewRequiredV1(
  reviewed: AgentApprovedPlanReviewV1 | null,
  livePlan: AgentRunPlanStateV1 | null,
  evaluation: AgentRunPlanEvaluationV1,
  runId: string | null,
  actionId: string | null,
): boolean {
  return reviewed !== null && livePlan !== null &&
    reviewed.state === livePlan && livePlan.runId === runId && reviewed.actionId === actionId &&
    livePlan.status === 'approved' && evaluation.teardownCode === null &&
    (evaluation.outcome === 'plan-step-matched' || evaluation.outcome === 'plan-completed') &&
    reviewed.edit.postures[livePlan.cursor] === 'review-now';
}

/** Keep postures beside the exact native successor; drift retires their ownership. */
export function advanceAgentPlanReviewV1(
  reviewed: AgentApprovedPlanReviewV1 | null,
  livePlan: AgentRunPlanStateV1 | null,
  evaluation: AgentRunPlanEvaluationV1,
): AgentApprovedPlanReviewV1 | null {
  if (!reviewed || reviewed.state !== livePlan || evaluation.teardownCode !== null || !evaluation.state) return null;
  return Object.freeze({ ...reviewed, state: evaluation.state });
}

/**
 * Rewrites a `'defer-to-milestone'` evaluation to `'review-now'` when the
 * operator marked the step the evaluation just matched with the `review-now`
 * posture. Every other input returns `evaluation` `Object.is`-unchanged:
 *
 * - no live plan, or no edit — nothing to tighten against;
 * - `evaluation.timing !== 'defer-to-milestone'` — already at the tightest
 *   timing, or not a step-matched evaluation at all;
 * - `edit.postures[livePlan.cursor] !== 'review-now'` — the operator did not
 *   ask for exact review on this step.
 *
 * `livePlan.cursor` is the PRE-ADVANCE cursor: the index of the step this
 * proposal just matched, the same index `pinAgentPresetPlanEvaluationV1`
 * reads for the same reason (`presetPlanAdmission.ts`) — `evaluation.state`
 * already holds the advanced cursor, so reading from there would score the
 * NEXT step's posture against THIS step's proposal.
 *
 * When it fires, every other field of the evaluation is carried through
 * unchanged — same `outcome`, same advanced `state`, same `teardownCode`.
 */
export function tightenAgentRunPlanEvaluationV1(
  evaluation: AgentRunPlanEvaluationV1,
  livePlan: AgentRunPlanStateV1 | null,
  edit: AgentPlanEditV1 | null,
): AgentRunPlanEvaluationV1 {
  if (!livePlan || !edit) return evaluation;
  if (evaluation.timing !== 'defer-to-milestone') return evaluation;
  if (edit.postures[livePlan.cursor] !== 'review-now') return evaluation;
  return Object.freeze({
    outcome: evaluation.outcome,
    timing: 'review-now' as const,
    state: evaluation.state,
    teardownCode: evaluation.teardownCode,
  });
}
