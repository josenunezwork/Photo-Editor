# North star — the Outcome Editor

**Date:** 2026-08-13 · **Status:** ✅ greenlit and executed as IMP37–IMP41 (2026-08-13); IMP41 is
code-complete with deployment remaining an owner decision — see PLAN.md § IMP37–41. The original
"awaiting greenlight" framing is preserved below as authored.
**One sentence:** stop making the agent a feature you visit; make stated intent the front door of
the whole editor — one sentence in, and the app answers with an exact command, a reviewed plan, or
a partitioned plan plus an honest handoff list, at single-image or project scale.

## The wall, measured (all verified this session)

| Limit | Fact | Consequence |
| --- | --- | --- |
| Capability | Keyless lexicon: **9 single intents + 5 recipes** (+ clause synthesis, ADR 0027) vs the **198-command** provider surface the lexicon file itself names | Most honest sentences still refuse |
| Scale | A run binds **one `documentId`**; Jobs exists but nothing bridges a settled run to it | "All images" — the original ambition — has no path |
| Ease | The Essentials launcher (`What do you want to do?`) resolves outcome phrasing to **one command**; the agent plans but lives behind its own button | The two halves of "do what I mean" never meet |
| Honesty ceiling | One unsafe term vetoes a whole goal; `agentGoalPreflight` already partitions and is advisory-only | Mixed goals — most real goals — dead-end |

## The program, sequenced by dependency

### IMP37 — Partition, not veto (ADR 0024 amendment) · M
The slate item deliberately deferred until synthesis landed; synthesis has landed, and partition
inherits its clause machinery. A mixed goal ("brighten this and crop to square") yields a plan for
the supported clauses plus a named human-handoff list **on the plan card and in the receipt**, so
"partially done" can never read as "done". Refuse only at zero supported clauses. This converts the
refusal funnel — which we now instrument — directly into served goals.

### IMP38 — The lexicon breadth program (in scope per ADR 0024) · L, highly parallelizable
The grind that changes everything for the SHIPPED product: grow single intents from 9 toward the
closed families the policy already admits (effects, adjustments, layer properties, selection
algebra, text layer, masks, whole-document geometry). Each intent = trigger terms + proposal
builder + goal-text value proofs + an honest expectation template (or pinned-empty) + tests. The
per-intent recipe is now well-worn (ADR 0027 work built five more). Perfect fleet work: one agent
per family, disjoint lexicon regions, the funnel data (IMP34/35) picks the order — start with the
Essentials launcher's own outcome phrases (`brighten photo`, `remove selected object`, `add
headline`, `export for web`) so tier-2 answers exist for exactly what the front door advertises.

### IMP39 — Intent at the front door · M
The unification, and it is smaller than it looks because both halves exist:
- **Cmd+K**: when an outcome query resolves to no single command but preflight says the agent (or
  a partitioned plan) can serve it, the launcher's first row becomes **"Plan this with the agent"**
  — one click opens the workspace with the goal drafted and the plan card already offered. The
  launcher already ranks against the live catalog; this adds one result source.
- **The contextual action bar** (Essentials) gains the same affordance for its "More actions" path.
- The agent workspace stops being the only door; it becomes where plans are *reviewed*, which is
  what it is best at. Nothing about consent, budgets, or review changes — entry point only.

### IMP40 — The Jobs bridge (new ADR) · M–L
Seeded already as the honest answer to "all images": on a settled run whose committed mutations are
recipe-expressible, **"Apply this result to more images…"** mints an `AutomationRecipe` from the
committed steps and opens the existing Jobs enqueue flow with the current document pre-selected as
the reviewed canary. Every existing Jobs consent stays human; destructive ops are structurally
non-expressible in the mint. Precedent: the `ai-treatment-plan-v1` provenance lane.
With IMP38 breadth, this multiplies every new capability by N images.

### IMP41 — Provider runs for hosted users (new ADR + ops decision) · L
The capability multiplier that needs a business call, recorded but not assumed: a thin Edge
Function proxy (the hosted control plane already runs Supabase/Stripe/Edge Functions) holds the
provider key; hosted users get the full catalog path with ONLY goal text and bounded observations
crossing — never pixels. The keyless planner remains the shipped default and the privacy story is
untouched. Decide after IMP37–40, when the funnel shows what the keyless ceiling still refuses.

## Sequencing logic
37 before 38 (partition turns every lexicon gap into a visible, countable handoff instead of a
dead end — better data for 38's priorities). 38 before 39 (the front door must have answers before
it advertises them). 40 independent after 37. 41 last, and only by explicit owner decision — it is
an ops/business commitment, not just code.

## What this is not
No change to the review model, budgets, or authority boundaries — every ADR from 0010 to 0027
holds. The bet is not "more autonomy"; it is more UNDERSTOOD SENTENCES, more honest partial
service, more scale through the lane built for it, and one front door instead of two.
