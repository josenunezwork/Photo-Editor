# IMP22 Lane A — Anchor-snap vocabulary for transform_layer

**Read `.codex/imp22-common.md` first**, then `AGENTS.md` and the IMP21 section of `PLAN.md`.
Branch: `imp22-a`.

## 1. Why this lane exists

The largest remaining reviewed-local cluster is **16 commands with one identical rationale**:

> "Anchor snap; the transform vocabulary has no anchor operation."

They are exactly the 8 non-center anchor positions × {canvas, selection}:
`editor.layer.snap-layer-to-{canvas,selection}-{top,bottom}-{left,center,right}` and
`-{center-left,center-right}`. The **edge aligns and both center snaps are already `agent-run`**
through `transform_layer` — their rationales read "transform_layer align with edge … against the
canvas/selection" and "center … is arithmetically reachable." This lane completes a vocabulary
that is 14/30 finished, using the same tool, the same review path, and the same authority shape.

"Center the logo bottom-right" is the canonical ask this unblocks.

## 2. What you are building

Extend `gimpshop.transform_layer` with an **anchor operation**: a closed anchor-position enum ×
a closed reference enum (`canvas` | `selection`), mapping one-to-one onto the 16 pinned editor
commands. Before coding, read how the existing edge-align and center-snap operations are encoded
in the transform tool and **match that encoding** — this is a vocabulary completion, not a new
grammar. If the existing encoding already implies a natural spelling for corners (e.g. a pair of
edge values), prefer that over inventing a parallel anchor concept; say which you chose and why.

Constraints:

- Closed enums only. No coordinates, no offsets, no free parameters. An anchor with an offset is
  a different (declined) feature.
- The selection-referenced anchors must behave exactly like the pinned commands when no selection
  exists — find out what the editor command does (refuse? canvas fallback?) and match it. Pin
  the answer with a test either way; do not guess.
- Side effect stays `mutation` (it already is for transform_layer — verify, don't assume).

## 3. Parity

Predicted: **16 promotions**, `agent-run` 170 → 186, `reviewed-local` 159 → 143, total 408.
Each promoted command gets a rationale in the voice of the existing promoted siblings
("transform_layer anchor … against the …"), and a reachability row. Registry-closure rule:
tier + reachability + code, one commit. RULE 3: one entry per line, existing id order.

## 4. Files

**Edit:** the transform tool's parser/executor modules and their tests,
`agentToolSurface.ts` (the transform entry's schema/parser facts — RULE 1 applies),
`agentProviderTurn.ts` (schema enum), `agentStepExplanation` copy if the step string enumerates
operations, `agentCommandParityDecisions.ts`, `agentCapabilityCatalog.ts` prose if it states the
anchor gap, `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`, `CHANGELOG.md` (one bullet).

**Do not touch:** `agentSelection.ts` (lane C), `agentRunContinuation.ts` (lane D), document
geometry (lane B), budget constants, `playwright.config.ts` (lane F).

No new ADR — same tool, same authority shape, same review path as the 14 already promoted.

## 5. Verification

Six gates + RULE 1's three files + your scoped tests. Tests must include: every one of the 16
anchors producing the same result as its pinned editor command (derive the pairing, don't
hand-list it twice); refusal of an unknown anchor, an unknown reference, and any numeric
parameter smuggled alongside; the no-selection behaviour from §2.

Final message: RULE 2 surface walk, actual parity counts vs the predicted 186/143, and the
no-selection behaviour you found and matched.
