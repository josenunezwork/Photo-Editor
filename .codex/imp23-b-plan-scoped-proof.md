# IMP23 Lane B — deferrable widening + plan-scoped proof

**Read `.codex/imp23-common.md` first**, then ADR 0021 §Decision 2 and 3. You own contracts
**C2** and **C3**. Lane A is concurrently adding `operation` to plan steps (contract C1) — write
against C1's shape; treat the `operation` field as present on the option you receive.

## Goal

An approved plan step becomes proof: a matching call is admitted within its parser's clamps
without goal-text parameter mentions, and the three reversible classes join the deferrable set so
the canonical select → mask → adjust recipe flows without pauses.

## Scope

1. **Widening** (`agentOperationAllowlist.ts`): `ADR_0010_NON_DESTRUCTIVE_CLASSES` becomes C2's
   five-member literal. Measure `catalogAdmitsAllowlisting` for the three new classes: if a
   class's catalog entry lacks `availability: 'agent-run'` + `authority: 'agent-with-review'` +
   `procedure-m` profile, fix the catalog entry to tell the truth about the ADR 0021 decision
   (line-additive) — do NOT weaken the intersection predicate itself. Update
   `AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1` (`agentRunPlan.ts`) and its `AGENT_PLAN_CLASS_COPY_V1`
   copy entries for the three new classes.
2. **Proof hook** (`agentExecutionPolicy.ts`): add `approvedPlanStep` per C3 to
   `AgentExecutionPolicyOptions`. When present AND the call matches (tool === step.tool,
   call operation === step.operation, target consistent with step.targetKind):
   - waive the goal-text parameter-mention requirement — the per-tool parser's clamps are the
     admission boundary, and the call must still parse;
   - bind the intent proof to `step.operation` instead of goal text (a matched step of a live
     approved plan IS the operator's stated intent for this call);
   - leave disposition to the existing deferral machinery — do not add a new disposition value.
   When absent or non-matching: byte-for-byte today's behavior. A non-matching call under a live
   plan is the drift path (lane A), not a policy fallback — assert you did not create a second
   drift judge.
3. **Composite goals**: locate the exact refusal(s) that block multi-intent goals (measured in
   IMP22: per-call proof against goal text refuses when the goal names several treatments). With
   a matched `approvedPlanStep`, those refusals must not fire. Without one, they fire exactly as
   today. Do not loosen the negation-guard (`agentExecutionPolicy.ts:654` region) — negated goals
   stay refusals even under a plan.
4. **Run-loop supply**: wire the pending approved step from the plan state into
   `classifyAgentExecutionCall` call sites (workspace run loop; find every call site and walk
   them in your final message). Only a live, approved, non-expired plan's pending step may be
   supplied; anything else passes `undefined`.
5. **Tests** (`agentExecutionPolicy.test.ts`, `agentRunPlan.test.ts`, allowlist tests): the
   five-member literal (loud-failure pin per ADR 0021 §Consequences); matched-step admission for
   a parameterless-goal call in each of the three new classes; non-matching call unchanged;
   negated goal still refused under a matched step; expired/torn-down plan supplies nothing.

## Out of scope

Step vocabulary parsing (lane A), budget derivation (lane C), consent (lane D), planner (lane E).

## Predicted parity delta

Zero (408 · 198 · 131 · 79). Catalog profile edits change no tier rows — if the parity script
disagrees, stop and explain.
