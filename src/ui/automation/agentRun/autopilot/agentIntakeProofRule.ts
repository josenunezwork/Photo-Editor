import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import type { AgentInstantAdmissionRefusalV1 } from '@/lib/automation/agent/trust/agentInstantSession';

/*
 * ── OAS M4 (ADR 0088) — the one intake's derivation ──────────────────────────
 *
 * ADR 0088: "One intake mints one grant carrying `proofRule ∈ { 'task',
 * 'each-mutation', 'marked-region', 'checked-local' }`, derived from what the
 * person supplied beside the prompt: nothing, a slower pace, a marked region,
 * or a step list."
 *
 * This module is that derivation and nothing else. It is pure — no store, no
 * grant, no React, no port that could mint, spend or read authority — so the
 * rung a run is about to declare can be read, tested and audited without
 * standing a workspace up. The single minting site in `AgentRunWorkspace.tsx`
 * passes this function's answer as the grant's `proofRule` argument; there is
 * no second expression anywhere that decides a rung.
 */

/**
 * OAS M4 decision 8 — pace is an INTAKE control, not a trust mode.
 *
 * It is session-only: it is never written to the durable trust memory (ADR
 * 0065 makes that memory tighten-only) and it is never a fourth
 * `AgentTrustModeV1` (`lib/automation/agent/trust/agentTrustPolicy.ts` is
 * untouched by this milestone). `'review'` means only this: the run declares
 * `each-mutation`, and the existing trust dial's mode then governs the review
 * timing verbatim, exactly as it governs an ordinary reviewed run today.
 *
 * OAS M6 (root's decision 18) — ONE pace with THREE positions, and nothing
 * else on the intake asks about tempo. `'plan'` is ADR 0013's Plan Mode
 * verbatim — the reviewed run with the plan card armed: the plan is approved
 * once, then its listed reversible edits run under the reviewed run's
 * authority — as a position of the pace rather than a separate checkbox. It
 * declares `each-mutation` exactly as `'review'` does; the two differ only in
 * `agentIntakePlanArmedV1`, which is the one reader the old checkbox had.
 */
export type AgentIntakePaceV1 = 'dont-stop' | 'plan' | 'review';

/** Decision 18 — Plan Mode (ADR 0013) is armed by the pace, never chosen apart from it. */
export function agentIntakePlanArmedV1(pace: AgentIntakePaceV1): boolean {
  return pace === 'plan';
}

/** The default pace of a fresh intake: one prompt, one Make It, no stops. */
export const AGENT_INTAKE_DEFAULT_PACE_V1: AgentIntakePaceV1 = 'dont-stop';

/**
 * What the person put beside the one prompt, as three facts.
 *
 * `procedure` and `region` are "was this actually admitted at intake", not
 * "could it be": a step list that failed admission and a region pause the
 * person cancelled both leave their field `false`, so a rung is never declared
 * on an intention.
 */
export interface AgentIntakeProofRuleInputV1 {
  /** A step list was admitted at the one intake (M3's route). */
  readonly procedure: boolean;
  /** A region was marked and its pause settled at intake (M2's pre-run Mark). */
  readonly region: boolean;
  /** The pace control beside the prompt. */
  readonly pace: AgentIntakePaceV1;
}

/**
 * OAS M4 decision 9 — the derivation, in the order root fixed it.
 *
 * `checked-local` if a procedure was opened → else `marked-region` if a region
 * was marked at intake → else `each-mutation` if the pace is `review` → else
 * `task`. The order is total and the function is closed over four answers, so
 * every intake state has exactly one rung and no state has none.
 *
 * The order is not arbitrary: it runs from the narrowest witness to the
 * broadest. A step list and a marked region each carry their own one-use
 * capability minted by a human gesture on an exact preview (ADR 0088
 * invariant 1) and the model cannot reach either rung at all, so they outrank
 * a pace dial that only changes how often a person is asked. `task` is last
 * because it is the only rung with no human witness inside the run.
 */
export function deriveAgentIntakeProofRuleV1(
  input: AgentIntakeProofRuleInputV1,
): AgentAutopilotProofRuleV1 {
  if (input.procedure) return 'checked-local';
  if (input.region) return 'marked-region';
  if (input.pace === 'review' || input.pace === 'plan') return 'each-mutation';
  return 'task';
}

/**
 * OAS M6 (decision 18) — the route the seat is on, as one fact.
 *
 * `'local'` is the PROVEN keyless seat (cr4 Half A's `instantAvailability !==
 * null`: exact local-planner, no provider transport, the companion probe
 * answered); `'model'` is every other seat, including the frames in which a
 * provider probe has not replied yet. It is an input to the entry below, never
 * a thing a person chooses: the run source control chooses the source, and the
 * route is what that source proves.
 */
export type AgentIntakeRouteV1 = 'local' | 'model';

/**
 * CR4 Half A (ADR 0070) — why Instant is or is not offered on the local route.
 *
 * `null` at the caller means the seat is not the proven keyless one (the
 * `'model'` route). The `unavailable` cases are the ones a person can act on —
 * free a policy row, or add the document to a Library project — and under
 * OAS M6 the reason IS the intake's one blocker line while the pace reads
 * "Don't stop". Version capacity is deliberately not among them: it is decided
 * inside the atomic write, never guessed at render time.
 */
export type AgentIntakeInstantAvailabilityV1 =
  | { readonly kind: 'available' }
  | { readonly kind: 'unavailable'; readonly reason: AgentInstantAdmissionRefusalV1 };

/**
 * Where the one Make It seat sends a run, per rung and route (root's
 * decisions 9, 16 and 18).
 *
 *   • `reviewed-run` — `each-mutation` only. ADR 0004/0024's reviewed run on
 *     the OPEN document, verbatim: the seat under this rung IS today's
 *     "Prepare Exact Preview" → Run tempo, with no label, gesture or assertion
 *     changed, because the preview-consent tempo is exactly what the rung
 *     names. Nothing is minted at the press; the reviewed run has no task
 *     grant.
 *   • `instant-run` — `task` on the LOCAL route (decision 18). "Don't stop"
 *     with no model configured is today's Instant (ADR 0070) verbatim: up to
 *     four supported local edits on the open document, a Library restore
 *     point saved first, the reviewed run's own consent state written by the
 *     admission. No task grant is minted; the Instant grant is the window's,
 *     and the restore point is the one consent gesture Make It buys.
 *   • `autopilot-task` — every other rung. One gesture: mint through the ONE
 *     site with the derived rule, then enter the run. What the rung then
 *     permits is the grant's business and not the seat's — a `checked-local`
 *     grant pauses on its steps at the intake fence, and neither it nor
 *     `marked-region` can buy a provider turn at all (the reservation sites
 *     refuse them structurally).
 *
 * `instant` is therefore DERIVED — from the pace (`task` is what "don't stop"
 * with nothing else beside the prompt declares) and the route — and never
 * chosen separately: the apply-edits radio this replaces asked the pace's
 * question a second time in a second vocabulary.
 */
export type AgentIntakeEntryV1 = 'reviewed-run' | 'autopilot-task' | 'instant-run';

/** Total over the four rungs and two routes; `each-mutation` is the one reviewed entry. */
export function agentIntakeEntryV1(
  proofRule: AgentAutopilotProofRuleV1,
  route: AgentIntakeRouteV1,
): AgentIntakeEntryV1 {
  if (proofRule === 'each-mutation') return 'reviewed-run';
  if (proofRule === 'task' && route === 'local') return 'instant-run';
  return 'autopilot-task';
}
