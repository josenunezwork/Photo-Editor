/**
 * Pre-authorized repair in the default posture (ADR 0062), and the informed
 * retry's auto-preview predicate — the pure half of lane AX25.
 *
 * ADR 0026's default posture (Review Every Change) refuses an automatic
 * revert because it would delete the Keep/Undo decision the operator holds at
 * failure time. ADR 0062 authorizes exactly one narrowing of that decision:
 * a per-proposal, opt-in, pre-review grant, made while the planner's
 * prediction is displayed, that schedules the revert the operator would
 * otherwise click for. The decision is moved one step earlier and made
 * explicit; it is never deleted, never a mode, never a preference, and never
 * inherited by the retry, whose proposal still comes back for ordinary
 * review.
 *
 * Invariants (asserted by the colocated tests):
 *
 * 1. **Pure and local.** No provider calls, no I/O, no DOM, no pixels. A
 *    grant is data; the workspace stays free to refuse its answer.
 * 2. **No authority moves.** Nothing here reverts, refunds, executes, or
 *    constructs a proposal. The agent remains the sole author of any
 *    corrective value; the operator reviews a rendered result and never
 *    types a number that executes.
 * 3. **One grant, one use.** A grant binds one action, one canonical
 *    expectation key, one document/revision/generation, and one run
 *    identity; consumption is final, and every mismatch is a distinct
 *    closed refusal that degrades to the ordinary offer, never to silence.
 * 4. **The caps are not touched.** Attempt ceilings, the refund cap, and
 *    ADR 0026's proven-revert refund accounting are read by the workspace
 *    from `agentRepairLoop` exactly as before; this module holds no copy of
 *    them and mints no `repair-*` status code.
 */

/**
 * The journal `actionId` suffix for a revert scheduled by a pre-authorization
 * grant. `recordProvenRepairRevert` builds its journal id as
 * `'repair-revert-' + turn + '-' + actionId`, so the three revert paths read
 * apart on the receipt: the milestone posture passes the response action id,
 * the operator's click passes `'offer'`, and a consumed grant passes this
 * constant. The `summaryCode` stays `repair-attempt-reverted`; no new
 * `STATUS_COPY` key exists for pre-authorization, by ADR 0062's decision.
 */
export const AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID = 'preauthorized';

/** Closed refusal vocabulary. Every mismatch degrades to the ordinary offer. */
export const AGENT_PREAUTHORIZED_REPAIR_REFUSALS = Object.freeze([
  'action-mismatch',
  'expectation-mismatch',
  'revision-drift',
  'generation-drift',
  'run-identity-changed',
  'already-consumed',
  'not-retry-eligible',
  'posture-mismatch',
] as const);
export type AgentPreauthorizedRepairRefusalV1 =
  (typeof AGENT_PREAUTHORIZED_REPAIR_REFUSALS)[number];

/**
 * One per-proposal pre-authorization grant. Identity fields are frozen at
 * mint time; `used` is the one mutable cell, following the workspace's
 * `resultEligibilityRef` one-use precedent, and only
 * `agentPreauthorizedRepairConsumeV1` may set it.
 */
export interface AgentPreauthorizedRepairGrantV1 {
  readonly actionId: string;
  readonly documentId: string;
  /** `agentRepairTargetKeyV1(expectation)` — the canonical expectation key. */
  readonly expectationKey: string;
  readonly generation: number;
  readonly revision: number;
  readonly runId: string;
  used: boolean;
}

/** Mints a fresh, unconsumed grant with its identity fields sealed. */
export function mintAgentPreauthorizedRepairGrantV1(input: {
  readonly actionId: string;
  readonly documentId: string;
  readonly expectationKey: string;
  readonly generation: number;
  readonly revision: number;
  readonly runId: string;
}): AgentPreauthorizedRepairGrantV1 {
  return Object.seal({
    actionId: input.actionId,
    documentId: input.documentId,
    expectationKey: input.expectationKey,
    generation: input.generation,
    revision: input.revision,
    runId: input.runId,
    used: false,
  });
}

/**
 * Whether the pre-authorization control may be offered at all. A strict
 * conjunction with no defaults: the default posture only (a milestone-
 * deferred run already auto-reverts and needs no grant), a *displayed*
 * planner prediction (no expectation, no checkbox — ADR 0062's grant-time
 * condition), and the ADR 0026 retry-eligibility gate recomputed pre-approval
 * so a destructive or external command never sees the control even by
 * mistake.
 */
export function agentPreauthorizedRepairOfferableV1(input: {
  readonly deferredToMilestone: boolean;
  readonly expectationPresent: boolean;
  readonly retryEligible: boolean;
}): boolean {
  return (
    !input.deferredToMilestone &&
    input.expectationPresent &&
    input.retryEligible
  );
}

/** The same six identity fields, observed at outcome time, plus the gates. */
export interface AgentPreauthorizedRepairConsumeContextV1 {
  readonly actionId: string;
  readonly deferredToMilestone: boolean;
  readonly documentId: string;
  readonly expectationKey: string;
  readonly generation: number;
  readonly retryEligible: boolean;
  readonly revision: number;
  readonly runId: string;
}

/**
 * One-use consumption. Returns `'auto-revert'` only on an exact identity
 * match with every gate still true, and marks the grant consumed; any
 * mismatch returns its distinct refusal and leaves the grant untouched, so
 * the caller falls through to today's offer. A `null` grant (nothing was
 * pre-authorized) returns `null`: the ordinary offer path, not a refusal.
 *
 * The comparisons are deliberately field-wise, one refusal per field, so a
 * dropped comparison turns exactly one test red rather than hiding behind a
 * structural equality.
 */
export function agentPreauthorizedRepairConsumeV1(
  grant: AgentPreauthorizedRepairGrantV1 | null,
  context: AgentPreauthorizedRepairConsumeContextV1,
): 'auto-revert' | AgentPreauthorizedRepairRefusalV1 | null {
  if (grant === null) return null;
  if (grant.used) return 'already-consumed';
  if (context.deferredToMilestone) return 'posture-mismatch';
  if (!context.retryEligible) return 'not-retry-eligible';
  if (grant.runId !== context.runId) return 'run-identity-changed';
  if (grant.actionId !== context.actionId) return 'action-mismatch';
  if (grant.expectationKey !== context.expectationKey)
    return 'expectation-mismatch';
  if (grant.documentId !== context.documentId) return 'revision-drift';
  if (grant.revision !== context.revision) return 'revision-drift';
  if (grant.generation !== context.generation) return 'generation-drift';
  grant.used = true;
  return 'auto-revert';
}

/** How the operator asked for the retry whose proposal is now pending. */
export type AgentRepairRetryOriginV1 = 'offer-accepted' | 'preauthorized';

/**
 * Whether the harness may auto-render the pending retry proposal's preview.
 * A conjunction and nothing else: the family must be previewable, the
 * operator must already have asked for this retry (by clicking Undo & Try
 * Again or by pre-authorizing it — a spontaneous auto-preview would run a
 * disposable document branch nobody asked for), at most one auto-render per
 * pending-review identity, and never while the preview coordinator is busy.
 * Pure and authority-free: the render it recommends is the same disposable-
 * branch preview the operator can already trigger by hand, and the workspace
 * stays free to refuse the answer.
 */
export function agentRepairRetryAutoPreviewAllowedV1(input: {
  readonly alreadyAttempted: boolean;
  readonly previewBusy: boolean;
  readonly previewable: boolean;
  readonly repairOrigin: AgentRepairRetryOriginV1 | null;
}): boolean {
  return (
    input.previewable &&
    input.repairOrigin !== null &&
    !input.alreadyAttempted &&
    !input.previewBusy
  );
}
