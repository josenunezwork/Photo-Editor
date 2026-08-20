import { AGENT_RUN_PLAN_MAX_AGE_MS, type AgentRunPlanStateV1 } from '@/lib/automation/agent/agentRunPlan';

/** The only two preview-consent tempos. Generation remains the default. */
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan';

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
