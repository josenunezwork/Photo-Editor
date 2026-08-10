# IMP22 Lane C — Selection from layer and text geometry

**Read `.codex/imp22-common.md` first**, then `AGENTS.md`, the IMP20 + IMP21 sections of
`PLAN.md`, and `docs/adr/0018-*` (layer-mask authoring). Branch: `imp22-c`.

## 1. Why this lane exists

Eight layer-group commands are reviewed-local with two rationales of the same shape:

- ×4: "Selection algebra from layer geometry; not one of the eight selection operations."
- ×4: "Selection algebra from text geometry; requires an existing text layer."

(The count in the rationale is stale — `AGENT_SELECTION_OPERATIONS_V1` has **nine** members
since IMP20 added `color-range`. Fix the prose where you touch it.)

Selection-from-geometry is the missing link in the workflow IMP20/21 built: **select from a
layer's alpha → `manage_layer_mask` from-selection → adjustment layer masked to exactly that
layer's content.** The agent can author masks and adjustment layers but cannot yet derive the
selection that makes them precise. And the text-geometry variants compose with
`add_text_layer`, which the agent already has.

## 2. What you are building

Extend `gimpshop.manage_selection` with geometry-sourced operations. Survey the eight pinned
commands first and write down exactly what each does (which geometry source, which combine
mode — replace/add/subtract/intersect are the likely axis). Then encode:

- a closed **source** (`layer-alpha` | `text-outline` — match what the commands actually use);
- the existing closed **combine** enum from `color-range` (IMP20 lane C) — reuse it, do not
  mint a parallel one (that is the IMP20 defect pattern);
- the target is the **observed active layer**, same addressing discipline as
  `set_layer_properties` — no arbitrary handle authoring by the provider.

Constraints:

- Refusal behaviour must match the editor command's: text-geometry ops on a non-text layer
  refuse (find the editor's exact behaviour and pin it); layer-alpha on a layer with no alpha
  does whatever the editor does — match it, test it.
- Side effect: selections classify as `mutation` (verify against `color-range`'s current
  classification and match it — do not reason from names, run the classifier).
- Nothing here draws: "requires a human-authored vector path" commands stay reviewed-local.

## 3. Parity

Predicted: **8 promotions**, `agent-run` 170 → 178, `reviewed-local` 159 → 151, total 408.
New rationales in the promoted voice, naming the actual mechanism. Reachability rows; closure
rule; RULE 3. Also sweep for other rationales stating "the eight selection operations" — that
number is stale wherever it appears; correct it to a derivation or drop the count.

## 4. Files

**Edit:** `agentSelection.ts` + tests, its execution module, `agentToolSurface.ts`,
`agentProviderTurn.ts` (the manage_selection schema — **verify you edit that constant**, the
IMP20 defect was these params landing on the wrong schema), `agentCommandParityDecisions.ts`,
`agentCapabilityCatalog.ts` prose, `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`,
`CHANGELOG.md` (one bullet).

**Do not touch:** transform_layer (lane A), document geometry (lane B),
`agentRunContinuation.ts` (lane D), budget constants, `playwright.config.ts` (lane F),
`agentLayerMask.ts` beyond reading it.

No new ADR — selection authoring is an established agent authority (nine existing operations);
this adds sources, not a new shape.

## 5. Verification

Six gates + RULE 1's three files + scoped tests, plus
`npx vitest run src/lib/automation/agent/agentSelection.test.ts` and the mask tests that consume
selections. Tests must include: each new op equals its pinned editor command; refusal of unknown
source/combine and of any coordinate or handle parameter; the non-text-layer and no-alpha
refusal cases; an end-to-end select-from-alpha → mask-from-selection sequence through the real
parser and policy (this is the workflow the lane exists for — prove it composes).

Final message: RULE 2 walk, the survey table (command → source → combine), actual parity
counts vs predicted 178/151, and the two refusal behaviours you found and matched.
