# IMP22 Lane B — Document geometry (flips, quarter rotations, image size)

**Read `.codex/imp22-common.md` first**, then `AGENTS.md` and the IMP21 section of `PLAN.md`.
Branch: `imp22-b`.

## 1. Why this lane exists

Six image-group commands are reviewed-local for a scoping reason, not a safety one:

- `editor.image.flip-horizontal` / `flip-vertical` — "Document-level flip; the raster tool is
  scoped to one observed layer."
- `editor.image.rotate-90-cw` / `rotate-90-ccw` — "Document-level rotation; the transform tool
  is scoped to one observed layer."
- `editor.image.image-size` — "Resamples pixels; resize_canvas changes canvas bounds only."

Flips and quarter rotations are exact, lossless, fully reversible, and parameter-free — the
safest whole-document mutations in the product. A sideways phone photo is the single most common
real-world input, and the agent cannot fix it.

## 2. What you are building

A typed document-geometry capability with a **closed verb enum**: `flip-horizontal`,
`flip-vertical`, `rotate-90-cw`, `rotate-90-ccw`, and — decision below — `resample`.

Shape decision, yours to make and defend: extend `gimpshop.resize_canvas` (already the
document-bounds tool) with these verbs, or add one new tool. Prefer extending if the existing
tool's grammar accommodates a verb cleanly; a new tool costs a full surface entry and should buy
something. Either way RULE 1 and the compile-locked table apply.

**On `image-size` (resample):** it is the one lossy member. Investigate what the editor command
does (resample method, bounds) before deciding. If you carry it: dimensions clamped to the
document limits the editor itself enforces, closed resample-method enum if the command exposes
one, side effect `mutation`, and the rationale must say "lossy resample" honestly. If you
conclude it needs a human judgment the agent can't encode (e.g. method choice is aesthetic),
**decline it with a stated reason** — 4 exact verbs carried honestly beats 5 with a fudge.
IMP21-B's curves declination is the precedent.

Constraints:

- Document-level ops act on the whole document — verify undo captures them as one step, and that
  the revision counter the harness observes advances (the post-mutation visual review depends on
  it).
- Side effect `mutation` for every verb. Run the closed-surface guard (RULE 1) — this is exactly
  the IMP20 `manage_layer_mask` defect shape.

## 3. Parity

Predicted: **4 promotions certain** (flips + rotations), **+1 if resample is carried**:
`agent-run` 170 → 174 or 175. Rationales in the promoted voice; reachability rows; closure rule;
RULE 3 line-additive edits. If you decline resample, rewrite its rationale to record the
declination and why (the IMP21 curves rationale is the model).

## 4. Files

**Edit:** the canvas/document tool modules and tests, `agentToolSurface.ts`,
`agentProviderTurn.ts`, `agentCommandParityDecisions.ts`, `agentCapabilityCatalog.ts` prose,
`docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`, `CHANGELOG.md` (one bullet).

**Do not touch:** transform_layer (lane A), `agentSelection.ts` (lane C),
`agentRunContinuation.ts` (lane D), budget constants, `playwright.config.ts` (lane F). The
auto-correction commands (`auto-levels` etc.) are explicitly out of scope this round.

No new ADR unless you conclude document-level mutation is a new authority shape — the existing
whole-document `resize_canvas` precedent says it is not, but if your reading differs, stop and
say so rather than writing one.

## 5. Verification

Six gates + RULE 1's three files + scoped tests. Tests must include: each verb equals its pinned
editor command's result; two flips = identity and 4 rotations = identity (cheap, decisive);
refusal of unknown verbs and out-of-bounds dimensions; the closed-surface guard updated for any
new tool name.

Final message: RULE 2 walk, the extend-vs-new-tool decision and why, the resample verdict
(carried with bounds, or declined with reason), actual parity counts.
