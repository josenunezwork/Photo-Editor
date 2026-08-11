# IMP28 — Pixel provenance inspector

## Read first

Binding, in order:

1. `AGENTS.md` — stack, architecture, directory layout, design tokens, guardrails.
2. `CLAUDE.md` — working agreement.
3. `GIMP_ALGORITHMS.md` — the authoritative math reference. Relevant here because this feature's
   entire purpose is reporting what the pipeline actually computed.
4. `PLAN.md` — improvement-phase status and the bundle-budget gate.
5. `docs/ARCHITECTURE.md`.

## The feature

Point at a pixel and see every stage that produced its final color: the source sample, each
adjustment node in order, layer styles, the mask value, opacity, and the blend with the backdrop —
for every layer that contributed, bottom to top.

This is a **read-only explanation tool**. It never changes the document.

It is possible here only because adjustments are kept as a non-destructive GEGL-style node graph
(`Layer.effects: AdjustmentNode[]`). A destructive editor cannot answer this question at all.

## The readability problem, and the design that solves it

A real document produces a long chain — ten layers with five effects each is fifty stages. Rendered
naively that is an unreadable wall, and the feature fails.

**The chain is dominated by stages that barely move the pixel.** Rank by contribution and collapse
the rest.

Required presentation:

- **One row per stage**, in pipeline order, grouped by layer. Each row shows: a color swatch of the
  value *after* that stage, the stage name, the magnitude of its change as a small bar, and the
  parameter(s) responsible.
- **Consecutive stages whose change is below a visibility threshold collapse** into a single summary
  row — "14 stages, no visible change" — expandable on click. Choose the threshold in a perceptual
  measure (ΔE or ΔL*), not raw RGB distance, and state the threshold and your reasoning in a
  comment. Raw RGB distance misrepresents perceived change and would collapse the wrong rows.
- **A header** stating the final composited color and the single largest contributor, e.g.
  "Curves on 'Sky' moved this pixel most."
- **Layer group rows** end with that layer's mask value, opacity, and blend mode against the
  accumulated backdrop.
- Values readable in both 8-bit and the document's working precision — see
  `src/engine/CompositorReadback.deepColor.test.ts` for how deep color is already handled.

## How to compute it — this part is not negotiable

**Run the real pipeline and read back. Do not reimplement any op on the CPU.**

A CPU reimplementation would drift from the GLSL and report values the renderer never produced. For
a tool whose only job is explaining truth, that is worse than not shipping. Reuse
`src/engine/ops/executor.ts` and `src/engine/CompositorReadback.ts`.

Region sizing is decided by op class — `src/engine/ops/opSpatialClass.ts` already makes this
distinction:

- **Pointwise ops** (curves, levels, brightness/contrast, colour ops): evaluate on a minimal region.
  The result at the target coordinate is exact.
- **Spatial ops** (blurs, edge detection, anything sampling a neighbourhood): a minimal region is
  wrong, because the correct value depends on neighbouring pixels. Either render a tile with
  sufficient margin for the op's kernel radius, or sample the already-rendered full-resolution
  result at that coordinate. Pick one, implement it consistently, and **state in the UI when a
  stage's value came from the full-resolution render rather than an isolated evaluation.** Do not
  silently present an approximation as an exact intermediate.

If you find an op whose class cannot be determined, treat it as spatial (the conservative choice)
and say so in your report.

## Hard constraints

**Read-only.** No document mutation, no revision bump, no history entry, no dirty flag. Add a test
asserting an inspection leaves document revision and history length unchanged.

**Do not disturb live compositor GPU state.** `src/engine/Compositor.gpuState.test.ts` shows this
codebase already guards GPU state discipline. Inspection must not leak bound framebuffers,
textures, programs, or viewport state into the live render path. Add a test proving GPU state is
identical before and after an inspection.

**Invoke explicitly, never continuously.** This runs on demand — a command or modifier-click — not
on pointer move. A per-frame provenance readback would destroy interactive performance. Add a test
proving pointer movement alone triggers no evaluation.

**Bound the work.** A document with 200 layers and 1,000 total nodes must not hang the tab. Cap the
number of evaluated stages, and when the cap is hit say so in the UI explicitly — a silently
truncated explanation is a wrong explanation. State the cap and your reasoning.

**Degrade gracefully.** Renderer unavailable, lost WebGL context, nothing composited yet, or a
coordinate outside the canvas must produce a clear empty state, never a throw and never a retry
loop. This project already models renderer-unavailable failures — follow that precedent.

**Human-only.** Do not add this to `src/lib/automation/`, the agent-facing command registry, or the
MCP tool catalog. Use the existing `humanOnly` flag in `src/lib/commandPalette.ts:33`, exactly as
IMP27 did.

**Accessibility.** The result must be navigable by keyboard and readable by a screen reader — this
is a data table, not a picture. Colour swatches must never be the sole carrier of meaning; pair
every swatch with its numeric value. Follow the focus-ring and touch-target idioms in `src/ui`.

**Bundle.** Lazy-load the panel and its machinery — this is an occasional-use inspector and must not
land in the boot-critical path. Measure before and after. Do not change any budget constant.

## Out of scope — do NOT do these

- Editing a node from inside the inspector. Explanation only in this milestone; jumping to a node in
  the Layers/Properties panel is acceptable, editing in place is not.
- Provenance for a region or selection. Single pixel only.
- Exporting or serializing a provenance report.
- Agent access of any kind.
- Any change to op math, shaders, or `GIMP_ALGORITHMS.md`.

## Docs

- `docs/USER_GUIDE.md` — how to invoke it, how to read the collapsed rows, and the fact that spatial
  stages may report full-resolution values.
- `docs/ARCHITECTURE.md` — where the inspector sits relative to the compositor and executor.
- `PLAN.md` — an IMP28 entry with acceptance criteria and resulting status.

## Verification

    npm run typecheck
    npm run build
    npx vitest run

Report actual output. `scripts/agent-run-gemini-canary.test.ts` has one **known pre-existing
failure** unrelated to this work (empty replay corpus exits 0 where the test expects 2). It fails at
baseline. Leave it untouched and do not count it.

Acceptance criteria:

1. Typecheck and build clean; suite green except the one known pre-existing canary failure.
2. A test proves inspection leaves document revision and history length unchanged.
3. A test proves GPU state is identical before and after an inspection.
4. A test proves pointer movement alone triggers no evaluation.
5. Reported values come from the real pipeline; no op is reimplemented on the CPU. Add a test
   comparing an inspected final value against the actual composited pixel at that coordinate.
6. Spatial-op stages are labelled as such in the UI.
7. Stage cap is enforced and surfaced in the UI when reached.
8. Keyboard navigable; every swatch paired with a numeric value.
9. Bundle measured before and after, both reported, nothing in the boot-critical path, no budget
   constant changed.

## Final report

State every file changed and why; the perceptual threshold chosen for collapsing rows and why; how
you handled spatial ops and how that is surfaced; the stage cap and its reasoning; before/after
bundle numbers; and anything in this spec that turned out to be wrong about the existing code.

The tree has uncommitted IMP25, IMP26, and IMP27 work. Do not revert, stash, amend, or commit it,
and do not commit your own work.
