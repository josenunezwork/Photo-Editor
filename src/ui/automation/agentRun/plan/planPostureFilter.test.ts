import { describe, expect, it } from 'vitest';

import { advanceAgentPlanReviewV1, exactAgentPlanReviewRequiredV1, tightenAgentRunPlanEvaluationV1 } from './planPostureFilter';
import {
  identityAgentPlanEditV1,
  withAgentPlanStepPostureV1,
  type AgentPlanEditV1,
} from '@/lib/automation/agent/plan/agentPlanEdit';
import {
  admitAgentRunPlanV1,
  approveAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  type AgentRunPlanEvaluationV1,
  type AgentRunPlanScopeV1,
  type AgentRunPlanStateV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import { createDefaultAgentOperationPolicyV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';

const DOCUMENT_ID = 'doc-1';
const RUN_ID = 'run-1';
const ACTIVE_HANDLE = 'layer-2';

const readStep = { targetKind: 'none', tool: 'gimpshop.inspect_image' } as const;
const effectStep = { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' } as const;

const scope: AgentRunPlanScopeV1 = Object.freeze({
  documentId: DOCUMENT_ID,
  runId: RUN_ID,
  nowMs: 1_000,
  activeLayerHandle: ACTIVE_HANDLE,
});

const readProposal: AgentProposalV1 = {
  kind: 'tool-call',
  tool: 'gimpshop.inspect_image',
  args: { metrics: ['channel-means'], scope: 'document' },
};

const effectProposal: AgentProposalV1 = {
  kind: 'tool-call',
  tool: 'gimpshop.manage_effect',
  args: { action: 'add', layer: ACTIVE_HANDLE, op: 'gaussian-blur', target: 'layer' },
};

/** A live, approved two-step plan: an inspect step, then a deferrable mutation. */
function approvedTwoStepPlan(): AgentRunPlanStateV1 {
  const admission = admitAgentRunPlanV1({
    steps: [readStep, effectStep],
    armed: true,
    alreadyProposed: false,
    policy: {
      status: 'ready' as const,
      origin: 'catalog-default' as const,
      policy: createDefaultAgentOperationPolicyV1(),
    },
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: DOCUMENT_ID,
    runId: RUN_ID,
    now: () => 1_000,
  });
  if (!admission.ok) throw new Error('fixture plan refused: ' + admission.code);
  return approveAgentRunPlanV1(admission.state, () => 1_000);
}

function reviewNowEdit(stepCount: number, index: number): AgentPlanEditV1 {
  return withAgentPlanStepPostureV1(identityAgentPlanEditV1(stepCount), index, 'review-now');
}

describe('tightenAgentRunPlanEvaluationV1', () => {
  it('tightens a defer-to-milestone evaluation to review-now when the matched step is review-now-postured', () => {
    const approved = approvedTwoStepPlan();
    const first = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    expect(first).toMatchObject({ outcome: 'plan-step-matched', timing: 'review-now' });
    if (!first.state) throw new Error('fixture lost the plan state');

    // livePlan for the SECOND evaluation is `first.state`, whose cursor (1) is
    // the PRE-ADVANCE index of the step effectProposal is about to match —
    // the same index the operator's posture gesture is stored at.
    const evaluation = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    expect(evaluation).toMatchObject({ outcome: 'plan-completed', timing: 'defer-to-milestone' });

    const edit = reviewNowEdit(2, 1);
    const tightened = tightenAgentRunPlanEvaluationV1(evaluation, first.state, edit);
    expect(tightened.timing).toBe('review-now');
    // Every other field carries through unchanged.
    expect(tightened.outcome).toBe(evaluation.outcome);
    expect(Object.is(tightened.state, evaluation.state)).toBe(true);
    expect(tightened.teardownCode).toBe(evaluation.teardownCode);
  });

  it('leaves the evaluation Object.is-unchanged with no live plan or no edit', () => {
    const approved = approvedTwoStepPlan();
    const first = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    if (!first.state) throw new Error('fixture lost the plan state');
    const evaluation = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    const edit = reviewNowEdit(2, 1);

    expect(Object.is(tightenAgentRunPlanEvaluationV1(evaluation, null, edit), evaluation)).toBe(true);
    expect(Object.is(tightenAgentRunPlanEvaluationV1(evaluation, first.state, null), evaluation)).toBe(true);
  });

  it('leaves a review-now evaluation Object.is-unchanged regardless of posture', () => {
    const approved = approvedTwoStepPlan();
    const evaluation = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    expect(evaluation.timing).toBe('review-now');
    const reviewNow = reviewNowEdit(2, 0);
    const planTiming = identityAgentPlanEditV1(2);
    expect(Object.is(tightenAgentRunPlanEvaluationV1(evaluation, approved, reviewNow), evaluation)).toBe(true);
    expect(Object.is(tightenAgentRunPlanEvaluationV1(evaluation, approved, planTiming), evaluation)).toBe(true);
  });

  it('leaves a defer-to-milestone evaluation Object.is-unchanged when the matched step kept plan-timing', () => {
    const approved = approvedTwoStepPlan();
    const first = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    if (!first.state) throw new Error('fixture lost the plan state');
    const evaluation = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    expect(evaluation.timing).toBe('defer-to-milestone');
    const planTiming = identityAgentPlanEditV1(2);
    expect(Object.is(tightenAgentRunPlanEvaluationV1(evaluation, first.state, planTiming), evaluation)).toBe(true);
  });

  // Criterion 6.3: the exhaustive cross product. No cell may rewrite
  // 'review-now' to 'defer-to-milestone', and every non-tightening cell
  // returns the input Object.is-unchanged.
  it('is exhaustively one-directional over {timing} x {posture}', () => {
    const approved = approvedTwoStepPlan();
    const first = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    if (!first.state) throw new Error('fixture lost the plan state');
    const reviewNowEvaluation = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    const deferEvaluation = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    expect(reviewNowEvaluation.timing).toBe('review-now');
    expect(deferEvaluation.timing).toBe('defer-to-milestone');

    const cases: Array<{
      evaluation: AgentRunPlanEvaluationV1;
      livePlan: AgentRunPlanStateV1;
      posture: 'plan-timing' | 'review-now';
      cursor: number;
      shouldTighten: boolean;
    }> = [
      { evaluation: reviewNowEvaluation, livePlan: approved, posture: 'plan-timing', cursor: 0, shouldTighten: false },
      { evaluation: reviewNowEvaluation, livePlan: approved, posture: 'review-now', cursor: 0, shouldTighten: false },
      { evaluation: deferEvaluation, livePlan: first.state, posture: 'plan-timing', cursor: 1, shouldTighten: false },
      { evaluation: deferEvaluation, livePlan: first.state, posture: 'review-now', cursor: 1, shouldTighten: true },
    ];

    for (const testCase of cases) {
      const edit = testCase.posture === 'review-now'
        ? reviewNowEdit(2, testCase.cursor)
        : identityAgentPlanEditV1(2);
      const result = tightenAgentRunPlanEvaluationV1(testCase.evaluation, testCase.livePlan, edit);
      // The hard invariant: never the wrong direction.
      expect(result.timing === 'defer-to-milestone' && testCase.evaluation.timing === 'review-now').toBe(false);
      if (testCase.shouldTighten) {
        expect(result.timing).toBe('review-now');
      } else {
        expect(Object.is(result, testCase.evaluation)).toBe(true);
      }
    }
  });
});


describe('exact approved plan review ownership', () => {
  it('binds review to the exact plan successor, run, action and pre-advance cursor', () => {
    const approved = approvedTwoStepPlan();
    const reviewed = { actionId: 'approved-action', state: approved, edit: reviewNowEdit(2, 1) };
    const first = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    if (!first.state) throw new Error('Fixture lost the native successor.');
    const next = advanceAgentPlanReviewV1(reviewed, approved, first);
    expect(next?.state).toBe(first.state);
    const effect = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    expect(exactAgentPlanReviewRequiredV1(next, first.state, effect, RUN_ID, 'approved-action')).toBe(true);
    expect(exactAgentPlanReviewRequiredV1(next, { ...first.state }, effect, RUN_ID, 'approved-action')).toBe(false);
    expect(exactAgentPlanReviewRequiredV1(next, first.state, effect, 'another-run', 'approved-action')).toBe(false);
    expect(exactAgentPlanReviewRequiredV1(next, first.state, effect, RUN_ID, 'another-action')).toBe(false);
    expect(exactAgentPlanReviewRequiredV1(reviewed, first.state, effect, RUN_ID, 'approved-action')).toBe(false);
    expect(exactAgentPlanReviewRequiredV1(next, effect.state, effect, RUN_ID, 'approved-action')).toBe(false);
    expect(advanceAgentPlanReviewV1(reviewed, { ...approved }, first)).toBeNull();
    const drift = evaluateAgentRunPlanProposalV1(first.state, readProposal, scope);
    expect(drift.teardownCode).not.toBeNull();
    expect(exactAgentPlanReviewRequiredV1(next, first.state, drift, RUN_ID, 'approved-action')).toBe(false);
    expect(advanceAgentPlanReviewV1(next, first.state, drift)).toBeNull();
  });
});
