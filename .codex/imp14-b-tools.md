# IMP14 Lane B — Tools: wand tolerance preview and radial-N symmetry

READ FIRST: `AGENTS.md`, then `PLAN.md` (IMP14), then `docs/agents/e2e-discipline.md` §3 (the
synthetic-input blind-spot catalog — both chunks here add canvas-surface interaction, which is
exactly where those bugs live).

Two serial chunks; both touch `src/ui/layout/ToolOptionsBar.tsx`, so do them in order in one lane.

## Chunk B1 — Wand tolerance preview

**Today:** the magic wand computes its selection only on click —
`useCanvasInteraction.ts:1536/1595-1597` call `fuzzySelect`/`selectByColor` with
`toolOptions.wandThreshold`. There is no preview; picking a tolerance is guess-click-undo-repeat.

**Goal:** while the wand tool is active and the pointer is over the canvas, show what the current
tolerance *would* select, updating as the pointer moves and as the tolerance slider is dragged.

Constraints — this is the risky one, treat the perf budget as part of the contract:

1. **Never recompute on every pointermove.** `fuzzySelect` is a flood fill over the full pixel
   buffer. Recompute on a trailing rAF at most, skip while a previous computation is in flight,
   and skip entirely when the pointer has not moved more than a pixel. Measure and report the
   worst-case recompute time at 4000×3000.
2. **Do not touch the document selection mask.** The preview is presentation only — it must not
   push history, must not mutate `document.selection`, and must vanish on tool change, pointer
   leave, and Escape. A preview that leaks into the model is a failed chunk.
3. **Reuse the existing overlay path.** Marching-ants/overlay rendering already exists for
   selections; render the preview through the same mechanism at reduced emphasis (dashed or
   low-opacity — pick something that reads as provisional, and follow the design tokens).
4. **Pointer capture.** Anything you add inside the canvas section must survive real pointer
   capture (blind-spot #1). Verify with a real Playwright pointer move, not a synthetic event.
5. **Sample-merged and contiguous** toggles (`wandSampleMerged`, `wandContiguous`) both change what
   the preview means — the preview must honor them, including the non-contiguous `selectByColor`
   path.

Add a Tool Options affordance to turn the preview off (some users will find it noisy); default it
**on**, and persist it with the other tool options.

> **DEVIATION (implementation, 2026-08-04):** The existing marching-ants renderer is private to
> `CanvasView.tsx` (`drawMarchingAnts` and its overlay loop), and the four listed Lane B files have
> no transient-selection presentation port. Reusing `editorStore.previewDocument` would publish a
> replacement document whose `selection` is the preview, violating the model-purity requirement and
> the identity-watcher warning in the E2E playbook. B1 therefore adds the smallest presentation-only
> seam in `CanvasView.tsx` and the required `ToolOptionsState`/default entries in
> `EditorValueTypes.ts`, `editorStore.ts`, and `workspaceSlice.ts`; the `editorStore.ts` edit is only
> the tool-option default and does not touch Lane D layer selection. The repository does not persist
> any tool options across reload (`updateToolOptions` is a shallow in-memory Zustand merge), so
> `wandPreview` deliberately follows that existing session-state behavior rather than inventing a
> one-off storage contract.

## Chunk B2 — Radial-N symmetry

**Today:** `src/tools/paint/symmetry.ts` supports `off | vertical | horizontal | both`, and its
doc comment states radial is "intentionally omitted for now; it does not fall out of the two
reflection axes cleanly (it needs rotational copies), so it is deferred." That comment is the spec
for this chunk — and it must be rewritten when you land, not left contradicting the code.

**Goal:** add rotational symmetry with N segments (GIMP's Mandala symmetry), optionally combined
with mirroring.

Design notes:
- `SymmetryMode` becomes a discriminated shape rather than a bare union of four strings, or gains
  `radial` plus a separate `symmetrySegments: number` tool option — **pick one and justify it**.
  Whatever you choose must round-trip through the persisted tool options and stay exhaustively
  switched (no silent default branch).
- Rotation about the document centre by `2πk/N` for `k = 1..N-1`. Rotation is an isometry, so — as
  the existing comment observes for reflections — dab spacing is preserved exactly; keep that
  property and say so in the doc comment.
- **Mirrored + radial** is the classic mandala: N rotations × optional reflection. Support the
  combination or explicitly scope it out; do not half-land it silently.
- Sensible N range (say 2–16) with the ToolOptionsBar control; guard N ≤ 1 as "off".
- `mirrorPoints` currently returns points *excluding* the original — preserve that contract for
  every caller, and extend `symmetry.test.ts` with rotational cases including odd/even N,
  N=2 (which must equal the existing 180° case), and centre-pixel behavior at odd document sizes.

> **DEVIATION (implementation, 2026-08-04):** B2 keeps the string `SymmetryMode` and adds separate
> `symmetrySegments`/`symmetryMirror` fields, but the repository's tool options are session-only
> Zustand state, not project-serialized or reload-persisted; radial settings follow that existing
> contract, as B1 already recorded. The four nominal ownership files also cannot carry the canonical
> type/defaults, fixed pointer-session snapshot, or existing symmetry guide, so B2 necessarily adds
> supporting edits in `EditorValueTypes.ts`, the tool-option defaults/tests in `editorStore.ts` and
> `workspaceSlice.ts`, `interactionTypes.ts`, and `CanvasView.tsx` without touching Lane D layer
> selection. Finally, “excluding the original” means excluding the identity transform slot, not
> coordinate-deduplicating symmetry fixed points: the pre-B2 centre-axis tests retained coincident
> reflection slots, and `useCanvasInteraction` advances the sibling strokes by stable array index.
> Dropping coincident coordinates would change cardinality when a drag crosses the centre or an axis
> and misroute later samples, so radial retains deterministic transform slots for the whole stroke.
> Full acceptance also exposed a pre-existing race in the hosted lease-expiry Playwright fixture:
> Supabase can replace its auth generation while the first mocked claim is in flight, so an aborted
> short claim used to make the replacement startup claim receive the long recovery lease. B2 changes
> only that test fixture to keep all startup claims short and reserve the long lease for the explicit
> Retry action; hosted product code and admission behavior are unchanged.

## File ownership

Lane B owns `src/tools/paint/symmetry.ts`, `src/tools/select/fuzzy.ts`,
`src/ui/canvas/hooks/useCanvasInteraction.ts`, and `src/ui/layout/ToolOptionsBar.tsx`.
Lane D owns `LayersPanel.tsx`/`editorStore.ts` layer selection and `MenuBar.tsx` — stay out of
those. Lane A owns `src/lib/export/**`.

## Acceptance

- `npm run typecheck`, `npm run build` clean; full `npx vitest run` green.
- `symmetry.test.ts` extended as above; wand preview logic tested at the pure-function seam
  (what gets computed) even though the overlay itself is visual.
- **Real-input verification, not synthetic**: a Playwright check that moving the pointer over the
  canvas with the wand active produces the preview and that clicking still produces the same
  selection as before; a real brush drag proving radial dabs land where the math says. Read
  `docs/agents/e2e-discipline.md` before writing either.
- Measured worst-case wand recompute time at 4000×3000 reported.
- `npm run test:e2e` and `npm run test:e2e:agent-run` green; `docs:check` green.
- `docs/USER_GUIDE.md` gains the radial symmetry control and the wand preview toggle;
  `CHANGELOG.md` `[Unreleased]` entries.

## Report

The perf numbers, the `SymmetryMode` shape decision and why, evidence the preview never touches
the document selection, and the real-input evidence for both chunks.
