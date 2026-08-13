# ADR 0028: The Settled-Run → Jobs Bridge

## Status

Accepted.

## Context

An Interactive Agent Run binds exactly one `documentId` (ADR 0004, ADR 0009),
so no per-run ceiling change can ever serve "apply this to all my images" —
"run" is the wrong unit for N-document work. The right unit already exists:
the Jobs project batch, a durable, human-consented lane with project review,
target selection, a test-photo canary, and an explicit queue gesture
(`projectBatchPlan.ts`, `AutomationJobCoordinatorProvider`). What was missing
was any path from a settled run to it: an operator who just reviewed a good
result had to reconstruct it by hand as a recipe.

The precedent is the `ai-treatment-plan-v1` provenance lane (ADR 0003): a
reviewed AI artifact enters Jobs as an ordinary validated recipe plus a
bounded provenance marker, and every Jobs consent stays human.

## Decision

On a **settled** run — terminal stage, at least one committed mutation — whose
committed mutations are **all recipe-expressible**, the Decide region offers
**"Apply This Result to More Images"**. Accepting it:

1. **Mints** an `AutomationRecipe` draft from the run's accepted-mutation
   ledger (`mintAgentRunRecipeV1` in
   `src/lib/automation/agent/agentRunRecipeMint.ts`) — a pure function that
   either emits every committed edit as a recipe step, in run order, or
   refuses with closed coded reasons naming exactly which edits blocked it.
2. **Saves** the draft into the device-local custom recipe library
   (`persistCustomAutomationRecipes`) — the same library the Automate Project
   workspace's "Choose a recipe" list reads live.
3. **Routes** into the existing project-batch flow: the reviewed current
   document is added to the chosen (or a fresh) local project and the
   Automate Project workspace opens (`openProjectAutomation`), so the batch
   is reviewed against — and can be tested on — the exact image whose result
   the operator just approved interactively.

This library-handoff shape is the **v1 bridge**. The durable Jobs snapshot
decoder (`decodeRecipeSnapshot` in `project/jobs/types.ts`) canonicalizes
every recipe against the closed recipe schema, and the reusable-recipe lane
selects recipes from its own library rather than accepting an injected
pre-selection; pre-selecting the minted recipe inside that workspace is a
deliberate non-goal for v1 rather than a reason to widen either contract.

### The closed expressibility check

Each committed mutation must map onto an **existing** `AutomationRecipeStep`
type (`recipe/recipes.ts`); the mint never widens the recipe grammar:

| Committed mutation tool | Recipe step | Condition |
| --- | --- | --- |
| `gimpshop.apply_recipe` | `apply-photo-action` | action not in `PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS` |
| `gimpshop.apply_portable_look` | `apply-look-preset` | always (the local layer handle is dropped: batch recipes run on materialized single-layer sources, exactly like the reviewed AI-treatment lane) |
| `gimpshop.add_text_layer` | `add-text-layer` | arguments stay inside the recipe step's own vocabulary; extended typography (fontFamily/weight/stretch/letter-spacing/line-height) refuses |
| `gimpshop.resize_canvas` | `resize-canvas` | explicit width/height/anchor only; whole-document flips/rotations refuse |

Everything else is **structurally non-expressible** and refuses by closed
class: selection and mask edits, layer-stack changes, layer transforms,
destructive raster transforms, undo-authority steps — and, because the
current recipe grammar simply has no step for them, non-destructive effect,
adjustment-layer, and layer-property edits. Note the grammar-gap honesty: the
slate sketch assumed effect and layer-property steps would be expressible;
against the tree they are not, and the mint says so instead of approximating.

### Refusal behavior

Emission is all-or-nothing. The mint refuses — naming every blocked edit with
its 1-based run ordinal and closed reason — when any committed mutation is
non-expressible; it also refuses when the ledger is poisoned, inconsistent
with the run's consumed mutation count, or missing an exact one-revision
proof (the same fail-closed gating as the ADR 0005 procedure recorder). The
Decide card then withholds the offer entirely and renders the closed refusal
copy plus the per-edit blocker list; a run with zero committed mutations
renders nothing. A recipe that silently dropped a committed edit would claim
to replay a result it does not produce.

### Provenance

The minted draft carries a mint-provenance marker in the fields the recipe
schema already owns, following the `ai-treatment-plan-v1` idiom of a bounded,
versioned kind that excludes goals and inputs: the closed tag
`agent-run-recipe-mint-v1` plus the fixed name/description
("Reviewed Agent Run Result" / "Minted from a reviewed interactive Agent
Run…"). Tags and description survive `decodeRecipeSnapshot`'s canonical
sanitization into the durable `recipeSnapshot`, so Jobs rows and receipts
show the recipe came from a reviewed interactive run — the same channel the
Jobs view model already reads for the `ai-treatment` tag. A dedicated
structured provenance field is deliberately deferred: it would have to be
added to the recipe schema, its validator, the JSON schema, and the durable
snapshot sanitizer together, and the tag answers the audit question today.

No goal text, document identity, layer identity, or image bytes enter the
recipe beyond what the recipe schema already carries (text-layer content is
recipe-schema content and was itself human-reviewed at proposal time).

## What is granted, and what is not

**Granted:** one pre-filled recipe *draft* entering an existing
human-consented lane, from an explicit operator gesture on a settled,
reviewed run.

**Not granted:**

- **No auto-enqueue.** Nothing is submitted, scheduled, or executed by the
  offer. Every existing Jobs consent stays: project review
  (`requireProjectMatch`), target selection, the test-photo canary, source
  witness preflight, and the explicit queue gesture. The mint pre-fills; it
  never skips.
- **No new executor authority.** The minted recipe passes through the exact
  validators every recipe passes through at enqueue
  (`validateAutomationRecipe`, `assertProjectBatchActionPolicy`), and the
  mint additionally runs both before offering.
- **No budget change.** ADR 0020's mutation economics, ADR 0022's plan-scoped
  budgets, and every run-side ceiling are untouched; the bridge exists
  precisely so those ceilings do not have to move (ADR 0020's revisit clause).
- **Destructive operations are non-expressible by construction.** The recipe
  grammar has no destructive raster, selection, mask, or spatial step, and
  the mint's closed tool table refuses rather than approximates; the batch
  action policy independently re-refuses the forbidden photo actions.

## Revisit condition

Widening expressibility (effect, adjustment, or layer-property steps) means
widening the *recipe grammar* that every batch consumer replays — that is a
recipe-schema and batch-executor decision with its own ADR, not a mint
change. Pre-selecting the minted recipe inside the Automate Project
workspace is a UI affordance that may land without amending this decision,
provided the library remains the source of truth and no consent is skipped.

## Evidence

`src/lib/automation/agent/agentRunRecipeMint.test.ts` mints from ledgers
built by the real recorder append: a clean expressible ledger yields the
steps in run order and passes the enqueue validators; every non-expressible
tool class refuses naming the blocking edits; batch-forbidden photo actions,
whole-document geometry, and beyond-grammar typography refuse; poisoned,
mismatched, unproven, and empty ledgers refuse; the provenance tag is present
and the serialized draft carries no run identity.
`src/ui/automation/runWorkspace/ApplyRunToProject.test.tsx` proves the offer
renders only on a visible settled row with at least one committed mutation
and fully expressible steps, that refusals render the closed copy and
per-edit blockers instead of the offer, and that accepting saves the tagged
draft and requests the workspace handoff without queueing anything. This is
mint-and-offer evidence only; it does not exercise the durable Jobs executor,
which is deliberately unchanged.
