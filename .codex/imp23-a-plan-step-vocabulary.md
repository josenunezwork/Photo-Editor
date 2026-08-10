# IMP23 Lane A — plan step vocabulary v2

**Read `.codex/imp23-common.md` first**, then ADR 0021 §Decision 1. You own contract **C1**.

## Goal

A plan step gains a closed `operation` slot so the plan card can honestly name each treatment
("manage_effect · vignette · document"), and the drift matcher matches on it exactly.

## Scope

1. **Wire** (`agentRunProtocol.ts`): extend the plan-step parse inside the `plan-proposal` branch
   to admit the optional `operation` key per C1. Required iff the tool's vocabulary is non-empty.
   Exact-key parsing, fail closed, freeze. Extend the wire-idempotency representative set with a
   v2 plan proposal.
2. **Vocabulary map** (`agentRunPlan.ts`): author `AGENT_PLAN_STEP_OPERATIONS_V1`, one entry per
   `AgentToolNameV1` in existing tool order, values imported from the existing closed per-tool
   operation vocabularies (selection ops, effect registry op ids, mask ops, layer-stack actions,
   document-geometry ops, …). A tool with no operation concept maps to `[]`. Measure each tool's
   real vocabulary from its parser — do not guess from names.
3. **Refusals** (`agentRunPlan.ts`): add `'unknown-operation'` to the refusal union + frozen list
   (line-additive). `parseAgentRunPlanStepsV1` refuses a step whose operation is absent-but-
   required, present-but-forbidden, or not in the tool's list.
4. **Drift matcher**: a live approved plan's pending step now matches on tool AND operation (and
   targetKind as today). A tool-call with a different operation than the pending step is drift
   teardown, exactly like a different tool.
5. **Plan card + step explanation** (`agentStepExplanation.ts`, plan card view-model in
   `agentRunPlan.ts` / `AgentRunWorkspace.tsx` plan card region): each step row shows the
   operation in human copy. Keep `AGENT_PLAN_CLASS_COPY_V1` keyed-off-union pattern — no
   fallback branch for missing copy.
6. **Provider side** (`agentProviderTurn.ts`): the plan tool schema gains the `operation`
   property (enum per the map — if a single flat enum is unavoidable in JSON schema, use the
   union of all vocabularies and let the parser hold the per-tool law; state which you did).
   Prompt line for plans updated: steps must name the operation; edits line-additive.
7. **Tests**: parser (required/forbidden/unknown/idempotency), map (every tool covered, values
   `toBe` the imported vocabularies — identity, not copies), drift-on-operation, card copy.

## Out of scope

Budgets (lane C), deferrable classes & proof semantics (lane B), local planner (lane E), consent
(lane D). Do not change `AGENT_PLAN_MAX_STEPS_V1` — lane C owns it; write your tests against the
current value read from the constant, not a literal.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
