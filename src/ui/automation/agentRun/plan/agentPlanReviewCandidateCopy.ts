import { countNoun } from '@/lib/shell/copyFormat';
import type { AgentPlanEditRefusalCodeV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import type { AgentRunPlanRefusalCodeV1 } from '@/lib/automation/agent/run/agentRunPlan';

export const AGENT_PLAN_APPROVE_THROUGH_COPY = 'Approve through this step';
export const AGENT_PLAN_EXACT_REVIEW_COPY = 'Review this step exactly';
export const AGENT_PLAN_PREFIX_DETAIL_COPY =
  'Only the included steps receive this plan’s allowance. Later proposals still follow the run’s permissions and remaining limits.';

export function agentPlanExactReviewCountV1(count: number): string {
  return count === 0
    ? 'No additional exact reviews selected.'
    : `${countNoun(count, 'included change')} will pause for exact review before execution.`;
}

const REFUSAL_COPY: Readonly<Record<AgentPlanEditRefusalCodeV1 | AgentRunPlanRefusalCodeV1, string>> = {
  'edit-length-mismatch': 'The review choices no longer match the proposed steps.',
  'edit-below-minimum': 'Include at least two steps to approve a plan.',
  'edit-exceeds-plan': 'The chosen boundary is beyond the proposed steps.',
  'edit-malformed': 'The review choices could not be read.',
  'plan-malformed': 'The selected plan could not be read.',
  'plan-too-short': 'Include at least two steps to approve a plan.',
  'plan-too-long': 'The selected plan has too many steps.',
  'unknown-tool': 'A selected step uses an unsupported tool.',
  'unknown-target': 'A selected step uses an unsupported target.',
  'unknown-operation': 'A selected step uses an unsupported operation.',
  'plan-not-armed': 'Plan review is not enabled for this run.',
  'plan-already-proposed': 'This run has already received a plan.',
  'plan-not-first-turn': 'A plan must arrive before the run continues.',
  'plan-after-mutation': 'A plan cannot be approved after an edit has run.',
  'plan-step-forbidden': 'A selected step cannot receive plan approval.',
  'plan-step-policy-blocked': 'Your permissions block a selected step.',
  'plan-step-policy-review-required': 'Your permissions require separate review of a selected step.',
  'plan-over-budget': 'The selected plan exceeds the remaining allowance.',
};

export function agentPlanCandidateRefusalV1(code: AgentPlanEditRefusalCodeV1 | AgentRunPlanRefusalCodeV1): string {
  return `${REFUSAL_COPY[code]} Change the included steps or decline the plan.`;
}
