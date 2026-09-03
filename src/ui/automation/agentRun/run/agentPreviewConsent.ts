import { AGENT_RUN_PLAN_MAX_AGE_MS, type AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

/** The three preview-consent tempos. Generation remains the default. */
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan' | 'segment';

export interface AgentPlanPreviewConsentGrantV1 {
  readonly scope: 'plan';
  readonly documentId: string;
  readonly runId: string;
  readonly approvedAtMs: number;
}

export interface AgentPlanPreviewConsentScopeV1 {
  readonly documentId: string;
  readonly runId: string;
  readonly nowMs: number;
  /**
   * True only while the just-completed plan's final post-mutation visual
   * evidence is still being captured in the same live run. Keeps the grant
   * alive for exactly that one terminal observation.
   */
  readonly completionVerificationPending?: boolean;
}

/**
 * ADR 0033 — the consent copy must name what rides. Given which extra parts a
 * pending review would attach beside the current image, this returns the one
 * enumerating sentence rendered under every provider consent surface. The
 * consent semantics (per generation, or an ADR 0023 plan-scoped standing
 * grant) are unchanged: all named parts are one consented observation.
 */
export interface AgentPreviewConsentPartsV1 {
  readonly before: boolean;
  readonly diff: boolean;
  readonly crop: Readonly<{ x: number; y: number; width: number; height: number }> | null;
}

export function agentPreviewConsentPartsSentenceV1(
  parts: AgentPreviewConsentPartsV1,
): string {
  const names: string[] = ['the current image'];
  if (parts.before) names.push('the pre-edit image');
  if (parts.diff) names.push('a change heatmap');
  if (parts.crop) {
    names.push(
      `a close-up crop of the ${String(parts.crop.width)} × ${String(parts.crop.height)} px rectangle at (${String(parts.crop.x)}, ${String(parts.crop.y)})`,
    );
  }
  const listed =
    names.length === 1
      ? names[0]!
      : names.length === 2
        ? `${names[0]!} and ${names[1]!}`
        : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]!}`;
  return `This review sends ${listed} to the provider.`;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The checkbox is intentionally an explicit argument. There is no exported
 * implicit/default grant path: absent or false is always a generation grant.
 */
export function grantAgentPlanPreviewConsentV1(
  checkboxChecked: boolean,
  plan: AgentRunPlanStateV1,
): AgentPlanPreviewConsentGrantV1 | null {
  if (
    checkboxChecked !== true ||
    plan.status !== 'approved' ||
    !validIdentifier(plan.documentId) ||
    !validIdentifier(plan.runId) ||
    !validTime(plan.approvedAtMs)
  )
    return null;
  return Object.freeze({
    scope: 'plan' as const,
    documentId: plan.documentId,
    runId: plan.runId,
    approvedAtMs: plan.approvedAtMs,
  });
}

/**
 * The grant is live only while its exact approved plan is live. This covers
 * completion, drift teardown, a continuation's new run id, and age expiry;
 * caller-owned revocation is represented by clearing the grant.
 */
export function agentPlanPreviewConsentIsLiveV1(
  grant: AgentPlanPreviewConsentGrantV1 | null | undefined,
  plan: AgentRunPlanStateV1 | null | undefined,
  scope: AgentPlanPreviewConsentScopeV1,
): boolean {
  if (!grant || !plan || grant.scope !== 'plan') return false;
  // `completed` stays live only while `scope.completionVerificationPending` —
  // the plan's own final post-mutation visual evidence is part of the run the
  // operator approved; the grant still dies at teardown, revoke, run change,
  // and expiry exactly as before.
  const liveStatus =
    plan.status === 'approved' ||
    (plan.status === 'completed' && scope.completionVerificationPending === true);
  if (
    !liveStatus ||
    plan.documentId !== grant.documentId ||
    plan.runId !== grant.runId ||
    plan.approvedAtMs !== grant.approvedAtMs ||
    scope.documentId !== grant.documentId ||
    scope.runId !== grant.runId ||
    !validTime(scope.nowMs) ||
    scope.nowMs < grant.approvedAtMs
  )
    return false;
  return scope.nowMs - grant.approvedAtMs < AGENT_RUN_PLAN_MAX_AGE_MS;
}

// ---------------------------------------------------------------------------
// ADR 0061 — segment-scoped preview consent.
//
// A segment grant auto-consents the prepared exact preview TRANSFER only, for
// a bounded, explicitly counted number of observations inside one run. It is
// deliberately narrower than the plan grant above: it carries no antecedent
// operation approval, so it must never touch `planConsentGenerationRef` (the
// marker that lets an approved plan also skip the Review & Continue click at
// `AgentRunWorkspace.tsx`'s auto-continue effect). "I consent to sending this
// preview" is not "I approve this edit" — see docs/adr/0061-*.md Decision 1.
// ---------------------------------------------------------------------------

/** Hard ceiling, independent of budget: a grant may never cover more. */
export const AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1 = 4;
export const AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS = 30 * 60_000;

export interface AgentSegmentPreviewConsentGrantV1 {
  readonly scope: 'segment';
  readonly documentId: string;
  readonly runId: string;
  readonly authorityProfile: 'interactive-s';
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly grantedAtMs: number;
  /** Auto-consented observations this grant may still cover. Immutable. */
  readonly observationAllowance: number;
}

export interface AgentSegmentPreviewConsentGrantInputV1 {
  /** The operator consented to the preview in front of them first. */
  readonly primaryConsentGiven: boolean;
  readonly documentId: string;
  readonly runId: string;
  readonly authorityProfile: 'interactive-s';
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly nowMs: number;
  /** `budget.maxVisualObservations - visualsUsed`; never a grant concern beyond this. */
  readonly remainingObservationBudget: number;
}

export interface AgentSegmentPreviewConsentScopeV1 {
  readonly documentId: string;
  readonly runId: string;
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly nowMs: number;
  /** Observations auto-consented under this grant so far. */
  readonly observationsSpent: number;
  /** True once the run reaches `finished` | `stopped` | `idle`. */
  readonly terminal: boolean;
}

/**
 * The checkbox is intentionally an explicit argument, mirroring
 * `grantAgentPlanPreviewConsentV1`. There is no exported implicit/default
 * grant path: absent or false is always a generation grant. The allowance is
 * a consent counter, never a budget — it is clamped to the module's hard
 * ceiling AND to the segment's own remaining observation budget, and it is
 * never grown after grant time (ADR 0061 Decision 4).
 */
export function grantAgentSegmentPreviewConsentV1(
  checkboxChecked: boolean,
  input: AgentSegmentPreviewConsentGrantInputV1,
): AgentSegmentPreviewConsentGrantV1 | null {
  if (
    checkboxChecked !== true ||
    input.primaryConsentGiven !== true ||
    !validIdentifier(input.documentId) ||
    !validIdentifier(input.runId) ||
    input.authorityProfile !== 'interactive-s' ||
    !validTime(input.nowMs)
  )
    return null;
  const allowance = Math.min(
    input.remainingObservationBudget,
    AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1,
  );
  if (!Number.isFinite(allowance) || allowance < 1) return null;
  return Object.freeze({
    scope: 'segment' as const,
    documentId: input.documentId,
    runId: input.runId,
    authorityProfile: input.authorityProfile,
    runSource: input.runSource,
    providerTransportKind: input.providerTransportKind,
    grantedAtMs: input.nowMs,
    observationAllowance: allowance,
  });
}

/**
 * Pure, fail-closed, no clock of its own. The grant is live only while every
 * one of its binding fields still matches the current scope, the run has not
 * reached a terminal stage, the grant has not aged out, and the counted
 * allowance is not exhausted. Reaching the allowance is what returns the run
 * to `'generation'` scope without any further gesture (ADR 0061 Decision 4).
 */
export function agentSegmentPreviewConsentIsLiveV1(
  grant: AgentSegmentPreviewConsentGrantV1 | null | undefined,
  scope: AgentSegmentPreviewConsentScopeV1,
): boolean {
  if (!grant || grant.scope !== 'segment' || scope.terminal) return false;
  if (
    scope.documentId !== grant.documentId ||
    scope.runId !== grant.runId ||
    scope.authorityProfile !== grant.authorityProfile ||
    scope.runSource !== grant.runSource ||
    scope.providerTransportKind !== grant.providerTransportKind
  )
    return false;
  if (!validTime(scope.nowMs) || scope.nowMs < grant.grantedAtMs) return false;
  if (scope.nowMs - grant.grantedAtMs >= AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS)
    return false;
  return scope.observationsSpent < grant.observationAllowance;
}

/** Clamped remaining count for the revocation chip. Never negative, never above the allowance. */
export function agentSegmentPreviewConsentRemainingV1(
  grant: AgentSegmentPreviewConsentGrantV1 | null | undefined,
  observationsSpent: number,
): number {
  if (!grant) return 0;
  return Math.max(0, Math.min(grant.observationAllowance, grant.observationAllowance - observationsSpent));
}
