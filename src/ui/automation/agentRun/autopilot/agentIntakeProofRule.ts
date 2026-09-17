import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';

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
 */
export type AgentIntakePaceV1 = 'dont-stop' | 'review';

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
  if (input.pace === 'review') return 'each-mutation';
  return 'task';
}

/**
 * Where the one Make It seat sends a run, per rung (root's decisions 9 and 16).
 *
 *   • `reviewed-run` — `each-mutation` only. ADR 0004/0024's reviewed run on
 *     the OPEN document, verbatim: the seat under this rung IS today's
 *     "Prepare Exact Preview" → Run tempo, with no label, gesture or assertion
 *     changed, because the preview-consent tempo is exactly what the rung
 *     names. Nothing is minted at the press; the reviewed run has no task
 *     grant.
 *   • `autopilot-task` — every other rung. One gesture: mint through the ONE
 *     site with the derived rule, then enter the run. What the rung then
 *     permits is the grant's business and not the seat's — a `checked-local`
 *     grant pauses on its steps at the intake fence, and neither it nor
 *     `marked-region` can buy a provider turn at all (the reservation sites
 *     refuse them structurally).
 */
export type AgentIntakeEntryV1 = 'reviewed-run' | 'autopilot-task';

/** Total over the four rungs; `each-mutation` is the one reviewed entry. */
export function agentIntakeEntryV1(
  proofRule: AgentAutopilotProofRuleV1,
): AgentIntakeEntryV1 {
  return proofRule === 'each-mutation' ? 'reviewed-run' : 'autopilot-task';
}
