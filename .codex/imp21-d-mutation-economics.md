# IMP21 Lane D — Mutation-budget economics (ADR 0020)

**Read `.codex/imp21-common.md` first**, then `AGENTS.md`,
`docs/adr/0008-graduated-agent-authority.md`, `docs/adr/0009-legible-agent-runs.md`, and the
IMP19 + IMP20 sections of `PLAN.md`. Branch: `imp21-d`.

## 1. Why this lane exists

The Agent Run budget is **8 UI turns, 2 provider requests per turn (16 per run), 4,096 output
tokens per request, 4 mutations, 5 visual observations, 24 journal entries.** Those numbers
predate masks, layer authoring, and Color Range.

Measured on the current surface, the workflow the harness now exists to perform costs:

```
manage_selection (color-range)   1 mutation
add-adjustment-layer             1 mutation   (IMP21 lane A, concurrent)
manage_layer_mask (from-selection) 1 mutation (IMP20 lane A)
manage_effect (set the adjustment) 1 mutation
                                 ─────────────
                                 4 = MAX_AGENT_MUTATIONS
```

That is the entire budget, with **nothing left to correct with** — and every mutation also
requires a fresh visual observation, against a cap of 5. A single misjudged parameter ends the
run in `budget-exhausted` with the document in a half-finished state. IMP20 lane D added
continuation, which softens the landing but does not change the arithmetic.

Note also that IMP20 shipped a defect where `manage_layer_mask` classified as `'none'` and
consumed no mutation budget at all. That was fixed on main (`495c966`). **The arithmetic above is
the post-fix reality**, which is newer than any budget number in the repo.

## 2. What this lane is — and is not

This is **an analysis-and-decision lane that produces an ADR**, plus whatever minimal change the
ADR concludes is right. It is not a licence to raise a number.

The budget is a safety property, not a performance tuning knob. It bounds how much a bounded
local agent can do to someone's image between reviews. Treat any increase as an authority change
requiring an argument, and be willing to conclude that the right answer is **not** to raise it.

Work the problem in this order:

1. **Measure, don't assume.** Establish the real cost of the canonical workflows on today's
   surface. Write them down as sequences with per-step side effects. Include at least: the
   local-edit workflow above; a simple global correction (inspect → effect → verify); and a
   two-adjustment correction. Use the actual classifiers (`proposalSideEffectV1`,
   `proposalConsumesMutationV1`) rather than reasoning from names — that is what caught the
   IMP20 defect.
2. **Enumerate the options honestly**, with their costs:
   - **Raise `MAX_AGENT_MUTATIONS`.** Simple; directly widens unreviewed reach per run.
   - **Leave it and lean on continuation** (IMP20-D). Zero authority change; costs the user a
     consent gesture mid-task and loses run-local context.
   - **Make some mutations cheaper than others.** Structural edits that are trivially reversible
     and visually inert (adding an *empty* mask, adding an *empty* adjustment layer) arguably
     should not cost the same as a pixel-visible change. This is the most interesting option and
     the most dangerous to get wrong: "visually inert" must be a *proven* property, not a
     guessed one, or it becomes a laundering route for real mutations.
   - **A compound/transactional step** — one reviewed unit covering a fixed, closed sequence.
     Strong review story, largest implementation surface.
3. **Recommend one and argue it**, including what you would need to observe to revisit it.

## 3. ADR 0020

Write `docs/adr/0020-agent-mutation-economics.md` in the house style (read 0008, 0009, and 0014
first; 0014's "tighten-only" framing is directly relevant). It must contain:

- the measured workflow costs from §1, as evidence rather than assertion;
- why the budget exists and what it protects — state this before proposing any change to it;
- each option with its authority cost, not just its ergonomics;
- the recommendation, and explicitly **what it does not permit**;
- if the recommendation is a cheaper class of mutation: the exact predicate for admission, why
  that predicate is decidable *before* the mutation runs, and how it fails closed when
  undecidable;
- the revisit condition.

Add it to whatever ADR index `docs:check` validates.

## 4. Implementation bounds

Implement **only** what the ADR concludes, and keep it minimal.

Hard limits regardless of conclusion:

- **Never remove the post-mutation visual-evidence requirement.** `agentJournalHasPostMutationVisualEvidenceV1`
  is a review guarantee. A mutation class that skips the mutation *count* must still be reviewable;
  if your proposal weakens review rather than accounting, it is out of scope.
- **Never make a budget unbounded**, configurable by the provider, or extendable from within a run.
- **Never let the provider influence its own budget.** The turn request carries the budget; the
  provider must not be able to propose a new one. Re-read `parseAgentRunBudgetV1` and confirm the
  bounds still clamp to the module constants.
- If you introduce a cheaper mutation class, it must be **derived from a closed, declared list**
  with a compile-time exhaustiveness guard — not a hand-maintained parallel list. That is the
  systemic lesson of IMP20 and lane E is working the same problem from the other end.

If the ADR concludes "change nothing," that is a complete and successful lane. Ship the ADR, the
measurements, and any test that pins the current arithmetic so the next round inherits the
evidence instead of re-deriving it.

## 5. Files

**Own (create):** `docs/adr/0020-agent-mutation-economics.md`; a test pinning the measured
workflow costs (e.g. `agentMutationEconomics.test.ts`).

**Edit, only if the ADR requires it:** `agentRunProtocol.ts` (budget constants and/or side-effect
classification), `AgentRunBudgetHud.tsx` if the HUD's copy becomes wrong,
`docs/AUTOMATION.md` (the budget is documented there and in `docs/CAPABILITY_MATRIX.md` — both
state the numbers, so both must stay true), `CHANGELOG.md` (one bullet, only if user-visible).

**Do not touch:** `agentEffect.ts` (lane B), `agentLayerStack.ts` (lane A), `aiTreatmentPlan.ts`
(lane C), the parity table, the capability catalog. **This lane adds no tool and no new
reachability** — the parity gate must report unchanged counts (408 · 143 · 186 · 79 at your
branch point, before other lanes merge).

## 6. Verification

Six gates plus your scoped tests. If you touched `agentRunProtocol.ts`, RULE 1's two files are
mandatory — the closed-surface guard lives in one of them and it is the direct descendant of the
IMP20 defect this lane's arithmetic depends on.

In your final message: the measured workflow table, the recommendation, what you implemented,
and — if you implemented nothing — say plainly that the ADR concluded no change and why that is
the right outcome.
