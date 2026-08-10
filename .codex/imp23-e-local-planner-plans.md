# IMP23 Lane E — local planner emits plans

**Read `.codex/imp23-common.md` first**, then ADR 0021 (vocabulary), ADR 0022 (budgets). You
consume contracts C1–C4 as given; you author none. Your deliverable is what makes lane F (and
every future keyless e2e round) possible: the provider-free local planner
(`agentLocalPlanner.ts`) must be able to propose and then follow a v2 plan for a small closed
set of composite goals.

## Goal

With no API key, a composite goal from the planner lexicon produces a `plan-proposal` with
operation-named steps; after approval, the planner emits the matching tool-calls in order,
requesting visual checks per the existing inspect/act/verify rhythm, and finishes.

## Scope

1. **Lexicon** (`agentLocalPlannerLexicon.ts`): add exactly two composite recipes, closed and
   deterministic (no free text, no parameter invention beyond fixed lexicon values):
   - **R1 "warm vintage"** — trigger phrasing family around "warm vintage look" +
     optional "with a (soft) vignette": steps = manage_effect ops (e.g. temperature/color
     balance, vignette) per the real effect-registry op ids you measure.
   - **R2 "isolate and adjust background"** — trigger family around "select the background,
     mask it, and <named effect>": steps = manage_selection color-range → manage_layer_mask
     add-mask-from-selection → manage_effect <named op>. This is the ADR 0020 canonical
     workflow and exercises the three newly deferrable classes.
   Triggers must be conservative: an unmatched composite goal keeps today's behavior
   (`goal-unsafe-for-local-planner` / finish), never a guessed plan.
2. **Plan emission** (`agentLocalPlanner.ts`): on a matched recipe with no live plan, propose
   `plan-proposal` with v2 steps (C1). On subsequent turns with the plan approved, emit the
   pending step's tool-call with the recipe's fixed lexicon parameters, then the visual-check
   rhythm, then `finish`/`completed`. Respect drift semantics: the planner must emit steps in
   plan order — a planner that self-drifts is a test failure, not a shrug.
3. **Budget honesty**: the planner consumes the budgets it is handed (C4 plan-derived); it never
   mints budget. R2 within flat budgets too (3 mutations) so it also works planless as three
   narrow goals — measure whether that already worked and say so.
4. **Tests** (`agentLocalPlanner.test.ts`, lexicon tests): both recipes end-to-end at the
   planner-turn level (propose → approve (simulated) → steps in order → finish); unmatched
   composite goal unchanged; parameters are lexicon literals within parser clamps; no plan
   proposed when one is live; wire idempotency of emitted proposals (RULE 1 set).

## Out of scope

Everything UI. Proof semantics (you rely on lane B's admission existing at merge; your unit
tests run planner-level, not policy-level — do not import the policy to fake it).

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
