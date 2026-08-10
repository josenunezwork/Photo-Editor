# IMP24 Lane E — the keyless lexicon is now the product

**Read `.codex/imp24-common.md` first**, then ADR 0024 §Consequences (final paragraph). Content
lane: `agentLocalPlannerLexicon.ts` and its tests, nothing else. Do not touch flags, build config,
budgets, or UI.

## Goal

The local planner ships as **the** engine (ADR 0024). Its composite vocabulary is two recipes
("warm vintage look", "select the background, mask it, and add a vignette") — adequate for a
keyless test harness, thin as a shipped product. Widen it, without loosening a single safety
property.

## Scope

1. **Measure the real surface first.** The agent has 198 agent-run commands; the planner's
   single-intent lexicon and its two composite recipes reach a fraction. Report what the planner
   can actually match today (single-intent families + composites) before adding anything — the gap
   table is half this lane's value, and lane D derives its shipped capability copy from these same
   exported constants.
2. **Add composite recipes** covering the workflows a photo editor's users actually want and the
   agent already has the verbs for. Strong candidates, judged against the real op registry:
   punchy/contrast look, black-and-white conversion with a tone adjustment, portrait warm-and-soften,
   flatten-and-sharpen for export, straighten/geometry then crop-free tidy. Take the ones the
   existing closed vocabularies genuinely support; **decline the rest explicitly and say why** — a
   declined recipe with a reason is a better outcome than a recipe with an invented parameter.
3. **Every recipe obeys the existing rules, no exceptions**: fixed parser-bounded literal args, no
   free text, no coordinates, no handles, no inferred numbers; conservative whole-word triggers; an
   unmatched or ambiguous goal keeps today's refusal rather than guessing. A recipe that needs a
   new arg shape is out of scope — say so.
4. **Learn from IMP23's finding: recipes must be *executable*, not merely well-formed.** R2 shipped
   a vignette step that could never run (the exact effect command refuses while a selection is
   active) because planner-level tests never exercised the executors. **Every new recipe needs a
   test that runs all of its steps against a real document through the real executors** and asserts
   the document actually changed. This is the lane's most important requirement.
5. **Budget fit**: each recipe's mutating-step count must fit ADR 0022's derived plan budget
   (≤ 8 mutations, observations = mutations + 1). State each recipe's step and mutation count.
6. **Tests**: trigger matching (positive, negative, near-miss, negated); execution of every step
   (per 4); wire idempotency of emitted plan proposals (RULE 1's representative set); ordering and
   drift-free sequencing; ambiguity between recipes resolves deterministically or refuses — never
   picks arbitrarily.

## Out of scope

New tools, new arg shapes, new operation vocabularies, policy changes, UI. If a compelling recipe
needs any of those, write it up as a finding instead of building it.

## Verification

Six gates plus `npx vitest run src/lib/automation/agent`. Parity must stay **408 · 198 · 131 · 79** —
recipes are provider-free content over existing tools, not new surface. If the gate disagrees, stop
and explain rather than editing the table.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
