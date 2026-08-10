# IMP23 Lane C — plan-scoped budgets

**Read `.codex/imp23-common.md` first**, then ADR 0022. You own contract **C4**. You are the ONE
lane authorized to touch budget/ceiling constants this round (common brief §3).

## Goal

An approved plan carries its own budget — up to 8 named mutations, observations scaled to match,
no budget-shaped interruption mid-plan. Unplanned runs keep today's flat 8/4/5 exactly.

## Scope

1. **Constants** (`agentRunProtocol.ts`): `AGENT_PLAN_MAX_STEPS_V1` 4 → 8; wire parse ceilings
   per C4 — turn/budget ints admit up to 16/8/9; `MAX_AGENT_JOURNAL_ENTRIES` 24 → 48. Audit
   every use of `MAX_AGENT_TURNS` / `MAX_AGENT_MUTATIONS` / `MAX_AGENT_VISUAL_OBSERVATIONS`
   (`grep -rn` across `src/`, walk each in your final message): each use is either a **wire
   ceiling** (raise) or a **flat default** (must keep meaning 8/4/5 — introduce
   `AGENT_RUN_DEFAULT_BUDGET_V1 = { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 }`
   and point default-budget sites at it). A site you cannot classify is a stop-and-explain.
2. **Derivation** (`agentRunPlan.ts`): on approval, compute the plan-derived budget per C4 from
   `agentPlanStepMutatesV1` counts. Computed once at approval; teardown does not restore spent
   units; a plan does not cross a continuation seam (unchanged). `agentRunPlanBudgetFitV1`
   validates the plan against the budget the approval creates (order matters — fit must not
   refuse an 8-step plan against the flat default it is about to replace; measure the current
   call order and state what you found).
3. **Burndown UI** (`agentRunBurndown` + its workspace consumers): caps are already props/params
   in places (`agentRunBurndown.test.ts` passes `cap:`) — make the plan-derived budget flow to
   the burndown display so an 8-step plan shows 8, not 4.
4. **ADR 0020 regression table** (`agentRunProtocol` / policy tests that pin the 0020 rows): add
   plan-derived rows; keep the flat rows unchanged and passing.
5. **Tests**: derivation math (mutating vs inspect steps; caps 8/9/16), flat default untouched
   with no plan, journal ceiling, wire round-trip of a turn-16 request (RULE 1 idempotency set),
   fit-vs-derivation ordering, teardown-no-restore.

## Out of scope

Step `operation` slot (lane A — write step fixtures as `{ tool, targetKind }` only if A's shape
has not merged in your worktree; your derivation must not read `operation`). Proof/deferral
(lane B), consent (lane D).

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
