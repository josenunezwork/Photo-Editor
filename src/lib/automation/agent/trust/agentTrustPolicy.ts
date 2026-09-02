/**
 * Session-only presentation policy for the Agent Run trust dial.
 *
 * This module deliberately cannot grant execution authority.  In particular,
 * a deserialized Procedure M review plan proves only that a closed local
 * schedule exists; the separate review activation and one-use permits remain
 * owned by the Procedure runtime.
 */
import {
  parseAgentProcedureReviewPlanV3,
  verifyAgentProcedureReviewPlanV3,
} from '@/lib/automation/procedure/agentProcedureExecutionContractV3';
import { readExactDataRecord } from './agentAuthorityProfile';
import {
  activeAgentOperationAllowlistClassesV1,
  isAgentOperationClassAllowlistedV1,
  type AgentOperationAllowlistScopeV1,
  type AgentOperationAllowlistStateV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';

export const AGENT_TRUST_POLICY_VERSION = 'agent-trust-policy-v1' as const;

export type AgentTrustModeV1 =
  | 'review-every-change'
  | 'review-at-milestones'
  | 'review-destructive-only';

export interface AgentTrustSessionPolicyV1 {
  readonly version: typeof AGENT_TRUST_POLICY_VERSION;
  readonly mode: AgentTrustModeV1;
  readonly profileId: 'interactive-s' | 'procedure-m';
  readonly label: string;
  readonly description: string;
}

export interface AgentTrustMilestoneEvidenceV1 {
  /** A local Procedure V3 workspace audit, not a provider-supplied plan. */
  readonly audit: unknown;
  /** A parsed review-plan projection; it remains non-authorizing. */
  readonly reviewPlan: unknown;
}

export type AgentTrustPolicyAvailabilityV1 =
  | Readonly<{ readonly available: true; readonly policy: AgentTrustSessionPolicyV1 }>
  | Readonly<{ readonly available: false; readonly code: 'milestone-schedule-required' | 'destructive-tier-unavailable'; readonly reason: string }>;

export interface AgentTrustPolicyChangeV1 {
  readonly previous: AgentTrustModeV1;
  readonly requested: AgentTrustModeV1;
  readonly availability: AgentTrustPolicyAvailabilityV1;
  /** The caller must clear these before rendering another actionable preview. */
  readonly invalidates: Readonly<{
    readonly preview: true;
    readonly consent: true;
    readonly unconsumedGrants: true;
  }>;
  /** This value is always false: changing the dial does not mint authority. */
  readonly authorityGranted: false;
}

const INVALIDATES = Object.freeze({
  preview: true as const,
  consent: true as const,
  unconsumedGrants: true as const,
});

const INTERACTIVE_S = Object.freeze({
  version: AGENT_TRUST_POLICY_VERSION,
  mode: 'review-every-change' as const,
  profileId: 'interactive-s' as const,
  label: 'Review Every Change',
  description: 'Review each proposed mutation before the run continues.',
});

const PROCEDURE_M = Object.freeze({
  version: AGENT_TRUST_POLICY_VERSION,
  mode: 'review-at-milestones' as const,
  profileId: 'procedure-m' as const,
  label: 'Review At Milestones',
  description: 'Use an exact locally compiled Procedure M schedule, with at most four checked-local mutations between reviews.',
});

/**
 * ADR 0010 session-allowlist route to milestones. The run stays Interactive S
 * with its full budget and per-mutation checkpoints; only the review timing
 * of explicitly allowlisted non-destructive classes moves to the milestone.
 */
const INTERACTIVE_S_ALLOWLIST_MILESTONES = Object.freeze({
  version: AGENT_TRUST_POLICY_VERSION,
  mode: 'review-at-milestones' as const,
  profileId: 'interactive-s' as const,
  label: 'Review At Milestones',
  description: 'Defer review of session-allowlisted non-destructive classes to the next milestone (segment end or budget exhaustion). Every other proposal is still reviewed immediately.',
});

/**
 * ADR 0010 keeps this tier structurally unavailable: destructive, selection,
 * spatial, export, and cross-document classes are exactly the ones that must
 * remain review-every-change, so a tier that reviews only those while leaving
 * everything else unreviewed has no admissible meaning under the allowlist
 * model. Do not make this reachable.
 */
const DESTRUCTIVE_ONLY_REASON =
  'This project does not grant a destructive-only automation tier. Destructive changes still require exact local review.';
const MILESTONE_REQUIRED_REASON =
  'Review at milestones needs an exact locally compiled Procedure M schedule or at least one active session allowlist grant.';

function unavailable(
  code: Extract<AgentTrustPolicyAvailabilityV1, { readonly available: false }> ['code'],
  reason: string,
): AgentTrustPolicyAvailabilityV1 {
  return Object.freeze({ available: false as const, code, reason });
}

function available(policy: AgentTrustSessionPolicyV1): AgentTrustPolicyAvailabilityV1 {
  return Object.freeze({ available: true as const, policy });
}

/**
 * Verifies the non-authorizing projection of the Procedure M schedule against
 * its local audit.  The activation capability, document witness, preview, and
 * human consent are intentionally absent from both input and output.
 */
export async function procedureMilestoneEligibilityV1(
  evidence: AgentTrustMilestoneEvidenceV1 | undefined,
): Promise<boolean> {
  if (!evidence) return false;
  const outer = readExactDataRecord(evidence, ['audit', 'reviewPlan']);
  if (!outer) return false;
  const audit = readExactDataRecord(outer.audit, [
    'sourceDigest',
    'executionDigest',
    'worstCaseMutations',
    'worstCaseReviews',
    'reviewPolicy',
    'execution',
    'providerContacted',
    'durability',
  ]);
  const plan = parseAgentProcedureReviewPlanV3(outer.reviewPlan);
  const worstCaseMutations = audit?.worstCaseMutations;
  const worstCaseReviews = audit?.worstCaseReviews;
  if (
    !audit ||
    !plan ||
    !(await verifyAgentProcedureReviewPlanV3(plan)) ||
    audit.sourceDigest !== plan.sourceDigest ||
    audit.executionDigest !== plan.executionDigest ||
    audit.reviewPolicy !== 'human-approved-checked-local-milestones' ||
    audit.execution !== 'local-only' ||
    audit.providerContacted !== false ||
    audit.durability !== 'in-tab-only' ||
    plan.profileId !== 'procedure-m' ||
    plan.reviewPolicy !== 'human-approved-checked-local-milestones' ||
    plan.maxUncheckedMutations < 1 ||
    plan.maxUncheckedMutations > 4 ||
    plan.checkedLocalInvariantKinds.length === 0 ||
    plan.milestones.length === 0 ||
    typeof worstCaseMutations !== 'number' ||
    !Number.isSafeInteger(worstCaseMutations) ||
    worstCaseMutations < 1 ||
    worstCaseMutations > 16 ||
    typeof worstCaseReviews !== 'number' ||
    !Number.isSafeInteger(worstCaseReviews) ||
    worstCaseReviews !== 1 + Math.ceil(worstCaseMutations / 4)
  ) return false;

  return plan.milestones.every((milestone) =>
    milestone.maxUncheckedMutations >= 1 &&
    milestone.maxUncheckedMutations <= plan.maxUncheckedMutations,
  );
}

/**
 * ADR 0010 allowlist evidence: session-only, document-scoped state plus the
 * exact scope it is being evaluated in. It is review-timing evidence only and
 * cannot substitute for consent, preview, checkpoint, or witness machinery.
 */
export interface AgentTrustAllowlistEvidenceV1 {
  readonly state: AgentOperationAllowlistStateV1;
  readonly scope: AgentOperationAllowlistScopeV1;
}

export function hasActiveSessionAllowlistGrantV1(
  evidence: AgentTrustAllowlistEvidenceV1 | undefined,
): boolean {
  if (!evidence) return false;
  return activeAgentOperationAllowlistClassesV1(evidence.state, evidence.scope).length > 0;
}

export async function agentTrustPolicyAvailabilityV1(
  mode: AgentTrustModeV1,
  milestoneEvidence?: AgentTrustMilestoneEvidenceV1,
  allowlistEvidence?: AgentTrustAllowlistEvidenceV1,
): Promise<AgentTrustPolicyAvailabilityV1> {
  if (mode === 'review-every-change') return available(INTERACTIVE_S);
  if (mode === 'review-destructive-only') {
    // See the ADR 0010 note on DESTRUCTIVE_ONLY_REASON: never make this available.
    return unavailable('destructive-tier-unavailable', DESTRUCTIVE_ONLY_REASON);
  }
  if (await procedureMilestoneEligibilityV1(milestoneEvidence)) return available(PROCEDURE_M);
  if (hasActiveSessionAllowlistGrantV1(allowlistEvidence)) {
    return available(INTERACTIVE_S_ALLOWLIST_MILESTONES);
  }
  return unavailable('milestone-schedule-required', MILESTONE_REQUIRED_REASON);
}

/**
 * Computes a session state transition only. Consumers must invalidate every
 * actionable preview, consent, and unused grant regardless of availability.
 */
export async function changeAgentTrustPolicyV1(
  previous: AgentTrustModeV1,
  requested: AgentTrustModeV1,
  milestoneEvidence?: AgentTrustMilestoneEvidenceV1,
  allowlistEvidence?: AgentTrustAllowlistEvidenceV1,
): Promise<AgentTrustPolicyChangeV1> {
  return Object.freeze({
    previous,
    requested,
    availability: await agentTrustPolicyAvailabilityV1(requested, milestoneEvidence, allowlistEvidence),
    invalidates: INVALIDATES,
    authorityGranted: false as const,
  });
}

export type AgentProposalReviewTimingV1 = 'review-now' | 'defer-to-milestone';

/**
 * The single ADR 0010 review-timing decision. Pure and fail-closed: review is
 * deferred to the milestone ONLY when the dial sits at review-at-milestones
 * AND the proposal's class holds a live, in-scope session allowlist grant.
 * Every other input — unknown class, destructive/selection/spatial/export/
 * cross-document class, expired or out-of-scope grant, any other dial
 * position (including the unavailable destructive-only tier) — reviews now.
 * Deferral never skips the per-mutation checkpoint or witness.
 */
export function evaluateAgentProposalReviewV1(
  proposalClass: unknown,
  allowlist: AgentOperationAllowlistStateV1 | null | undefined,
  dialPosition: AgentTrustModeV1,
  scope: AgentOperationAllowlistScopeV1,
): AgentProposalReviewTimingV1 {
  if (dialPosition !== 'review-at-milestones') return 'review-now';
  return isAgentOperationClassAllowlistedV1(allowlist, proposalClass, scope)
    ? 'defer-to-milestone'
    : 'review-now';
}
