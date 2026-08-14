# ADR 0022: Plan-Scoped Budgets

## Status

Accepted. This ADR is an explicit **amendment to ADR 0020 (Agent
Mutation-Budget Economics)**. ADR 0020 rejected raising `MAX_AGENT_MUTATIONS`
because a flat raise "directly widens the amount of provider-directed editing
possible in one reviewed segment." This ADR raises budgets **only inside an
operator-approved ordered plan**, where the segment is no longer "unreviewed
reach" — every mutating step was individually named (tool + operation, ADR
0021) on the approval card before anything ran.

## Context

Measured current constants (`agentRunProtocol.ts:47-59`, re-verify on the lane
tip): `MAX_AGENT_TURNS = 8`, `MAX_AGENT_MUTATIONS = 4`,
`MAX_AGENT_VISUAL_OBSERVATIONS = 5`, `MAX_AGENT_JOURNAL_ENTRIES = 24`,
`AGENT_PLAN_MIN_STEPS_V1 = 2`, `AGENT_PLAN_MAX_STEPS_V1 = 4`
(`agentRunProtocol.ts:113-114`). `agentRunPlanBudgetFitV1`
(`agentRunPlan.ts:301`) already refuses a plan that does not fit the live
budget (`plan-over-budget`).

A realistic composite goal is 5–8 mutating steps ("warm grade + vignette +
sharpen + caption" is four effects, a text layer, and usually a selection and
mask). Under the flat caps, such a goal forces an ADR 0020 continuation seam
mid-plan — an interruption that exists for budget reasons, not review reasons,
because the operator already approved every step by name.

## Decision

1. **`AGENT_PLAN_MAX_STEPS_V1`: 4 → 8.** `AGENT_PLAN_MIN_STEPS_V1` stays 2.
2. **Plan-derived budget.** On plan approval, the run segment's budget becomes:
   - `maxMutations` = the plan's mutating-step count
     (`agentPlanStepMutatesV1`), capped at **8**;
   - `maxVisualObservations` = `maxMutations + 1`, capped at **9** — the
     initial exact preview plus one fresh review after every permitted
     mutation, exactly ADR 0020's reachability invariant, scaled;
   - `maxTurns` = `min(16, 2 × steps + 2)`.
   A run with no approved plan keeps the flat defaults **8 / 4 / 5,
   unchanged**. The plan-derived budget is computed once at approval and never
   grows mid-plan; teardown (drift, revoke, expiry) does not restore spent
   units.
3. **Wire ceilings raise to admit the above:** parse bounds become
   `maxTurns ≤ 16`, `maxMutations ≤ 8`, `maxVisualObservations ≤ 9`;
   `MAX_AGENT_JOURNAL_ENTRIES`: 24 → **48**. Ceilings are parse bounds, not
   grants — the budget object in the request remains the live authority, and
   `agentRunPlanBudgetFitV1` still refuses any plan that exceeds what the
   approval created.
4. **Everything else is deliberately unchanged:** two provider requests per
   turn, 4,096 output tokens per request, `MAX_AGENT_JSON_BYTES`, the
   post-mutation visual-evidence completion proof
   (`agentJournalHasPostMutationVisualEvidenceV1`), and ADR 0020 continuation
   (a plan still does not cross a continuation seam;
   `AGENT_RUN_PLAN_MAX_AGE_MS` stays 30 minutes).

The inert plan proposal is outside the approved segment's turn budget. Its
approved decision remains visible in the stateless journal as one exact
non-mutating turn-zero marker (`proposal` / `none` / `ok` / `proposed`, with no
revision change). Turn zero is invalid for every other journal shape. This
keeps the next plan step at segment turn one while preserving a bounded local
receipt of the approval; it grants no tool, mutation, or provider authority.

## Options considered

**Flat raise of `MAX_AGENT_MUTATIONS` to 8**: rejected again, for ADR 0020's
original reason — it widens unplanned, per-call-reviewed runs too, where no
ordered approval exists.

**Unbounded plan-derived budget** (budget = whatever the plan says): rejected —
the 8-step cap keeps a single approval humanly reviewable; past that, the
honest unit of consent is a second plan (via continuation), not a longer card.

**Observation budget decoupled from mutations**: rejected — ADR 0020's
`mutations + 1` reachability relation is the review guarantee; scaling both
together preserves it verbatim.

## Consequences

- An approved 8-step plan executes in one segment: 8 mutations, 9 observations,
  16 turns, no budget-shaped interruption.
- Unplanned runs are exactly as bounded as before this ADR.
- The ADR 0020 regression test gains plan-derived rows; `agentRunPlan.test.ts`
  pins the new caps as literals so any further widening is a visible edit
  against this ADR.
