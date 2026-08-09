# IMP20 Lane C — Browser-local `color-range` selection for agents

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md`.** Branch: `imp20-c`.

## 1. Why this lane exists

IMP18 Lane E tried to add a `color-range` agent selection operation and **dropped it through
its own escape hatch**. `PLAN.md` records the reason verbatim:

> "`AutomationCanvasActions` has no composite-pixel read, and inventing that port was out of
> scope; the local params path shipped without it."

That reasoning was right for IMP18 and it is still right: `inspectImage` returns only bounded
basis-point integers, `snapshotComposite` returns a downsampled preview blob, and the header of
`agentImageInspection.ts` says plainly that it "never returns pixel data, image identity,
labels, paths, or coordinates." **Do not weaken any of that.** A raw-pixel port that hands
samples to the agent layer would be the single worst change anyone could make to this codebase.

The resolution is that `color-range` never needed a pixel *read* — it needed a pixel
*computation*. The agent names the parameters; the browser reads its own composite, computes
the selection locally, and only the resulting selection becomes observable. No sample crosses
the provider boundary, because no sample crosses any boundary at all.

Every piece of the computation already exists and is already UI-neutral:

- `src/lib/colorRange.ts` — `ColorRangeSettings`, `colorRangeReference`,
  `clampColorRangeThreshold`, `clampColorRangeFeather`, `colorRangeSummary`.
- `src/tools/select/fuzzy.ts` — `selectByColor`, the same routine the wand's global mode uses.
- `src/ui/layout/MenuBar.tsx` — the human dialog, which owns only the readback and the form.
  Read `colorRangeSelectionFromPixels` there (around line 1183) as your reference
  implementation. **Do not import from `MenuBar.tsx` and do not edit it.**

## 2. The load-bearing design constraint: where the reference color comes from

The agent must **never** author a pixel target. It may not propose an RGB triple, a hex
string, a coordinate, a region, or an English colour name — any of those is the provider
selecting pixels in the user's private image, which this harness does not permit and which is
exactly why spatial requests route to human Local Region Treatment.

Follow the precedent already in `agentSelection.ts`. `load-saved-selection` takes a slot:

> "1-based ordinal, never a name or an id."

Apply the same shape. The reference colour is chosen from a **closed set of
human-established sources**, and the agent picks *which source*, never *what colour*:

```ts
export const AGENT_COLOR_RANGE_REFERENCES_V1 = [
  'foreground', 'background', 'last-picked',
] as const;
```

All three already exist in `editorStore.ts`: `foregroundColor`, `backgroundColor`, and
`lastPickedColor` (with its `lastPickedColorContext`). Each was set by a human action — the
colour picker, a swatch click, the eyedropper. The agent selecting "the colour the person most
recently picked" is not the agent choosing a colour.

Fail closed when the named source is empty: `last-picked` with `lastPickedColor === null`
**rejects before any side effect**. Do not fall back to another source — a silent fallback
would let the agent aim at a colour nobody chose.

## 3. What the agent may propose

Extend `AgentManageSelectionV1` with a `color-range` operation carrying only:

- `reference` — one of the three above. Required.
- `threshold` — bounded integer, clamped through `clampColorRangeThreshold`. Required.
- `feather` — bounded integer, clamped through `clampColorRangeFeather`. Optional, default 0.
- `criterion` — from the existing `SelectCriterion` union used by
  `COLOR_RANGE_CRITERION_OPTIONS`. Optional, default the existing default.
- `combine` — reuse the existing `AGENT_SELECTION_COMBINE_MODES_V1`
  (`replace` / `add` / `subtract` / `intersect`).

Nothing else. No coordinates, no colour values, no bounds, no layer targeting beyond the
active document composite the human is already looking at.

Parse it with the same strictness as the rest of `agentSelection.ts` — `exact()`,
`enumValue()`, bounded ints, plain/null-prototype object only. An out-of-range threshold is a
**rejection**, not a clamp, at the parser boundary; the clamps in `colorRange.ts` are a
second, internal defence, not a substitute for refusing a malformed proposal.

## 4. The port method

Add **one** method to `AutomationCanvasActions` in `canvasPort.ts`. It takes the parsed,
bounded request plus the usual `expectedDocument` / `expectedRevision` witnesses, and returns
the resulting `Selection` (or a bounded failure code) — **never pixels, never a sample count
that could act as an oracle, never bounds-derived data beyond what a `Selection` already
carries**, which is the same thing the human dialog produces and which the existing selection
observation already exposes.

Requirements on the implementation, which lives on the canvas host side:

- It reads the composite **locally**, computes via `selectByColor`, and discards the pixel
  buffer before returning. Do not retain it, do not cache it across turns, do not put it on
  any object the agent layer can reach.
- It re-checks the document/revision witness **after** the readback and before applying, the
  same double-check `captureAgentImageInspectionV1` does — a tab swap or ABA revision
  replacement mid-readback must abort rather than apply a selection computed against a
  different image.
- `src/lib/automation` stays UI-neutral (`AGENTS.md` is binding here): the port is *injected
  by the canvas host*. Automation code must not import React, `src/ui`, or canvas
  presentation modules. If you find yourself adding such an import, you are implementing it in
  the wrong layer.

## 5. Registry closure — read this before you touch the parity table

Adding a member to `AGENT_SELECTION_OPERATIONS_V1` takes it from 8 to 9. **IMP18 recorded
exactly what happens next**, and `PLAN.md` says it plainly:

> "adding an eighth member to `AGENT_SELECTION_OPERATIONS_V1` trips Lane A's R4
> registry-closure rule … R3 fires in reverse if only one does."

So: the tier row and the reachability row move **together, in the same commit**. Do not land
one and chase the gate with the other. The affected pinned command is the editor's
Select-by-Colour / Colour Range entry — find its exact id in `editorCommandCatalogPin.ts`
rather than guessing from spelling; the parity file's own header warns that
reachability is deliberately never derived from id spelling and lists four ids that would be
mis-mapped by a suffix rule.

Expected parity movement: total stays **408**, `agent-run` **139 → 140**, and the source tier
drops by one. If the gate reports a different shape, report the discrepancy — do not edit the
table until it agrees with you.

## 6. Files

**You own (create):**
- `src/lib/automation/agent/agentColorRangeSelection.ts` — reference vocabulary, request type,
  strict parser, and the pure computation seam.
- `src/lib/automation/agent/agentColorRangeSelection.test.ts`

**You edit (line-additive only):**
- `agentSelection.ts` — the 9th registry member + the new optional fields on
  `AgentManageSelectionV1`.
- `agentSelectionExecution.ts` — the execution branch.
- `agentExecutionPolicy.ts` (preconditions + fail-closed empty-source rejection),
  `agentProviderTurn.ts`, `agentStepExplanation.ts`, `agentCapabilityCatalog.ts`
  (`selection-algebra`'s description and `AGENT_SELECTION_LABELS_V1` — the description
  currently says it "does not ask a provider to draw a target"; **that remains true** and the
  new text must keep saying so).
- `canvasPort.ts` — one method.
- `agentCommandParityDecisions.ts` — tier + reachability, together.
- `procedure/agentProcedure.ts` if selection ops are procedure-eligible there.
- `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`, `CHANGELOG.md` (one bullet).

**Do not touch:** `MenuBar.tsx`, `colorRange.ts`, `tools/select/fuzzy.ts` (reuse, don't
modify), `agentImageInspection.ts`, `AgentRunWorkspace.tsx`, `editorStore.ts`.

No ADR is required — the authority boundary does not move and the capability class
(`selection-algebra`) is already `agent-run`. If you conclude otherwise, say so in your final
message rather than writing one.

## 7. Verification

The six gates plus your scoped test file. Tests must include:

- the parser rejecting extra keys, prototype pollution, an RGB/hex/coordinate field, and
  out-of-range `threshold`/`feather`;
- `last-picked` with a null source **rejecting before** the port is called (assert the port
  spy was not invoked — not merely that the outcome says `rejected`);
- the post-readback witness re-check aborting on a revision change;
- a test asserting the returned value carries no pixel data — walk the returned object and
  fail on any typed array or data URL.

State explicitly in your final message that you could not exercise the real GPU composite
readback from Node, and which parts of the port therefore rest on the injected test double.
That gap is expected and the orchestrator will cover it in the browser; an unstated gap is the
problem, not the gap itself.
