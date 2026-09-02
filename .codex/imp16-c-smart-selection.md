# IMP16 Lane C — Magnetic Lasso (Intelligent Scissors) + Select by Color Range

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `docs/agents/e2e-discipline.md`. Lanes A and B merged before this lane — rebase onto post-B
`main` (they touched keymap/Toolbar/ToolOptionsBar; expect `countShortcutRows` and `TOOL_IDS` to
have moved).

## Why this lane exists

The selection suite (marquee/lasso/wand) has nothing edge-following and no global color-range
dialog. GIMP's Intelligent Scissors is the canonical edge-snapping selection; the repo already has
the math substrate (Sobel in `src/lib/canny.ts`, but it exports only the binarized result — the
continuous gradient magnitude is private, canny.ts:106-161) and the interaction substrate (the
wand hover-preview scheduler, `createWandPreviewScheduler` in `src/tools/select/fuzzy.ts:92-184`).
`selectByColor` (`fuzzy.ts:293-303`) already computes exactly what a Color Range dialog needs — it
only lacks UI and a pixel source reachable from MenuBar.

## Goal

(1) A `magneticLasso` ToolId: anchor clicks, live least-cost path preview to the cursor, closes to
a committed selection honoring combine mode + feather. (2) A `Select ▸ Color Range…` dialog over
`selectByColor` with live preview. Or as close as honestly possible; report what shipped.

## Formulas (land in GIMP_ALGORITHMS.md FIRST — new §5.x "Intelligent Scissors" subsection)

Pinned from GIMP master `app/tools/gimpiscissorstool.c` 2026-08-05:
- Weights `OMEGA_G = 0.8` (gradient), `OMEGA_D = 0.2` (direction). No zero-crossing term.
- Gradient map: per-pixel 8-bit gradient magnitude + 8-bit quantized direction (Sobel over
  Gaussian-smoothed luminance). Cost uses INVERTED magnitude `grad_cost = 255 - magnitude`.
- Link cost to an 8-connected neighbor:
  cardinal `grad_cost * OMEGA_G`; diagonal `floor(grad_cost * sqrt(2)) * OMEGA_G`;
  plus `(direction_value[dir1][link] + direction_value[dir2][link]) * OMEGA_D` with the LUT
  `dv[i][0]=(127-|127-i|)*2; dv[i][1]=|127-i|*2; dv[i][2]=|191-i|*2; dv[i][3]=|63-i|*2;
  dv[255][k]=255` (255 = undefined direction, max penalty).
- Shortest path: single-source Dijkstra/DP wavefront from the seed anchor; backtrace from the
  cursor gives the live path. GIMP packs `(cum_cost << 8) | link` — our implementation may use a
  typed-array binary heap; document any representation difference in the doc section.
- Document the windowing strategy (below) in the same section as a GIMPshop implementation note.

## Ground truth (verified 2026-08-05)

- Selection = full-document Float32Array coverage mask (`src/model/Selection.ts:14-21`); commit
  API `applySelection(selection, mode?, label)` (`editorStore.ts:3610-3625`) + feather via
  `applyFeatherRadius(sel, toolOptions.featherRadius, true)`. Combine mode = the persistent
  `toolOptions.selectionMode` segmented toggle shared by selection tools (NOT held-key modifiers).
- Lasso interaction precedent: `LassoInteraction` (`interactionTypes.ts:130-135`), pointerdown
  `useCanvasInteraction.ts:2461-2483`, freehand ≥2px sample throttle (:2750-2765), commit
  (:2928-2938, Enter :3068-3081, Escape :3013). Overlay polyline drawing `CanvasView.tsx:
  2892-2920` — the magnetic live path draws here (presentation-only), NOT via document.selection.
- `rasterizePolygon` is O(W·H·N) point-in-polygon (`Selection.ts:503-525`) — a dense livewire
  trace (thousands of vertices) must be DECIMATED before rasterizing (suggest Douglas–Peucker,
  tolerance ~0.75 px) or rasterized via the Path2D+readback trick the marching-ants raster
  fallback uses. Measure and pick; record the choice.

> **DEVIATION (implementation, 2026-08-05):** Both offered options were wrong, in opposite
> directions. (a) **There is no Path2D+readback marching-ants raster fallback.** The only `Path2D`
> in the tree is `CanvasView.tsx:1074/1135/1187`, and it builds the *spatial region draft* overlay;
> marching ants are stroked polylines (`drawMarchingAnts`), never rasterized back into a mask. A
> canvas readback would also have been unusable in unit tests (no canvas in the vitest env) and
> would have put canvas2d in the selection commit path.
> (b) **Decimation alone does not save it.** Measured on this machine (Node 24.13, 4000×3000
> synthetic subject): `rasterizePolygon` with a decimated 116-vertex boundary took **21 405 ms**, and
> 9 143 ms for the raw 1 007-vertex trace at only 1000×1000. Every existing lasso commit was already
> paying this.
> **Built instead:** `rasterizePolygon` is now an even-odd **scanline** fill (`Selection.ts`) —
> crossings computed once per sample row, spans accumulated through a difference array. Same sample
> grid, same crossing expression, same strict `x < crossing` parity rule, so the output is
> bit-identical; 13 new equivalence tests (concave / self-intersecting / clipped / degenerate-edge /
> 20 random polygons, AA on and off) pin that. Measured after: **133 ms** at 4000×3000 (116 verts,
> 161×), **27.9 ms** at 1000×1000 (1 007 verts, 328×). Decimation is kept — it is no longer
> load-bearing for speed, but it shrinks the committed boundary ~9× at a tolerance below the
> quantization of a pixel-stepping trace. `Selection.ts` is outside this lane's declared ownership;
> the change is additive-in-behavior (a pure O(W·H·N) → O(H·N + W·H) rewrite of one function plus
> deletion of the now-dead `pointInPolygon`) and benefits freehand/polygon lasso identically.
- Wand preview seam to copy for any expensive hover recompute: trailing-rAF + in-flight-skip +
  epoch (`createWandPreviewScheduler`), preview state PRIVATE to CanvasView (never
  previewDocument — model purity, PLAN.md:5713-5723).
- MenuBar has NO compositor access. Color Range needs a new `CanvasActions` member (pattern:
  `inspectImage`/`cannyEdges` threading — `CanvasActionsContext.tsx:123-266`, implemented in
  CanvasView with `compositor.readCompositePixelsSrgb(document)`).
- Dialog conventions: I45 pattern — presentational component in `src/ui/dialogs/`, MenuBar owns
  open-state + submit handler, shared `Dialog`/`DialogButtons` primitives (I279 shell); Select
  menu lives at `MenuBar.tsx:2767-2779` (All/None/Invert + Feather/Grow/Shrink/Border dialogs).
- New-ToolId wiring: the full checklist in `.codex/imp16-a-tonal-brushes.md` "Ground truth"
  applies verbatim (compile-guarded records ×5, keymap tests + `countShortcutRows` bump +
  `toolForKey()` branch — Lane A fixed the dead-shortcut class; don't reintroduce it), Toolbar
  arrays, hints/status/guide chips, pointer dispatch, cursorClass crosshair.

> **DEVIATION (implementation, 2026-08-05):** The Lane A checklist is accurate but its *numbers* had
> already moved twice. Post-A/B the union is 22 tools, `keymap.test.ts` `TOOL_IDS` lists 22 entries,
> and the Tools shortcut-reference section holds 22 rows (`countShortcutRows` pinned at 22, not the
> 18 Lane A's spec recorded). This lane takes all three to 23. `brushCursor.ts`'s
> `BRUSH_CURSOR_TOOLS` is deliberately **not** extended — the magnetic lasso has no dab footprint, so
> a brush ring would be a lie; it takes the crosshair like the other selection tools.
> Shortcut: `Shift+W` was free (`toolForKey` ignored shift on `w`), so `w` now branches on shift.
- `isSelectionTool` (`ToolOptionsBar.tsx:114`) must include the new tool so it inherits the
  selectionMode + feather controls; wand options block (:341-416) is the template for extras.
- Status readouts (I441/I442) derive from `document.selection` — zero extra wiring.
- Pin regen: `UPDATE_EDITOR_COMMAND_PIN=1 npx vitest run src/ui/layout/
  MenuBar.commandCatalogPin.test.tsx`. Color Range menu item: `opensDialog: true`, sideEffect
  stays inferred-safe (`reversible-edit` via dialog submit → applySelection/executeCommand).
  No `commandManifest.ts` changes (generic list/preview/run contract covers it).

## Suggested design (deviate with justification, recorded as dated DEVIATIONs)

**Magnetic lasso**
1. Pure module `src/tools/select/livewire.ts` (+test): `buildCostMap(pixels, region)` (Gaussian
   σ≈1 luminance smooth → Sobel magnitude+direction → 8-bit maps; either refactor canny.ts to
   export its pre-hysteresis magnitude or implement the ~40-line Sobel here — do NOT duplicate
   canny's public API), `shortestPath(costMap, seed, target)` with a typed-array binary heap,
   `decimatePath(points, tolerance)`.
2. Windowing: cost map + Dijkstra run over a bounded ROI — the bbox of (last anchor, cursor)
   padded by 64 px, clamped to the document, recomputed when the cursor exits the ROI or a new
   anchor lands. Full-document Dijkstra per pointermove is banned (wand preview's measured
   precedent: 589.7 ms cold at 4000×3000 for a cheaper op). Live path recompute rides a
   trailing-rAF scheduler clone.
3. Pixel source: sample-merged composite by default (`readCompositePixelsSrgb`), read once per
   anchor (not per move) and cached per ROI; honor an options toggle `magneticSampleMerged`
   mirroring `wandSampleMerged`.
4. Interaction: extend `LassoInteraction` with `mode:'magnetic'` + `anchors: PointShape[]` +
   `livePath: PointShape[]`; click adds an anchor (freezing the current best path into the
   accumulated boundary), double-click / click within 4 px of the first anchor / Enter closes;
   Escape cancels; Backspace removes the last anchor (GIMP behavior). Commit: decimate →
   `rasterizePolygon` → `applyFeatherRadius` → `applySelection(sel, mode, 'Magnetic lasso
   select')`.

> **DEVIATION (implementation, 2026-08-05):** Built as a **separate `MagneticLassoInteraction`
> variant** of `CanvasInteraction`, not a third `mode` on `LassoInteraction`. Every existing
> `interaction?.type === 'lasso'` site (pointerdown, pointermove, endPointer, Escape) assumes the
> freehand/polygon shape — a third mode would have had to be excluded at each of them, which is the
> same edit count with none of the type safety. The variant also carries what the freehand shape has
> no room for: `segments[i]` (the frozen least-cost path from `anchors[i]` to `anchors[i+1]`, so
> Backspace is a paired pop) and `livePathFallback`. The commit path is exactly as specced.
>
> **DEVIATION (implementation, 2026-08-05):** Added a **solver budget** the spec did not ask for:
> `MAX_LIVEWIRE_REGION_PIXELS = 1_500_000`. "Windowed" alone does not bound anything — one anchor
> and a cursor at the opposite corner of a 4000×3000 document makes the padded window the *whole
> document*, measured here at **5.2 s** (1.0 s cost map + 4.2 s Dijkstra). At the 1.5 MP cap the same
> rebuild is **389 ms**, and a typical 200 px anchor hop is **13.5 ms**. Past the cap the live path
> becomes a dashed grey straight segment rather than a multi-second freeze; the guide copy and
> USER_GUIDE say so. Per-move cost is a backtrace only: **0.008–0.017 ms**.
>
> **DEVIATION (implementation, 2026-08-05):** `magneticSampleMerged` defaults to **true** (the wand's
> `wandSampleMerged` defaults to false). Edge finding wants the visible composite: on a layered
> document the active layer alone usually has no edge where the user sees one.
>
> **Not done (deliberate):** the GIMP `GRADIENT_SEARCH`-style **edge-snap radius** for the anchor
> click itself. Anchors land exactly where clicked. The livewire already pulls the *path* onto the
> edge from an anchor placed several pixels off it (proved by the e2e canary), so snapping the anchor
> is polish rather than correctness; it would need its own local-maximum search and UI feedback.
5. Options: `magneticContrast` (0-100, scales the magnitude normalization), snap radius for
   anchor clicks (GRADIENT_SEARCH=32-style edge snap — optional v1, record if skipped), shared
   selectionMode/feather. Guide chip explaining anchor/close/Backspace keys.
6. Tool wiring: label "Magnetic Lasso", suggest shortcut `Shift+W` or a free chord (verify
   uniqueness); Toolbar next to lasso in Pro order and Essentials `moreToolIds`.

**Color Range**
> **DEVIATION (implementation, 2026-08-05):** The dialog seeds from the foreground colour as
> specced **and** exposes the swatch as an editable colour input, so the reference is changeable
> without closing the dialog. The real product flow the canary exercises is better than "FG only":
> pick the Color Picker (`I`), click the canvas, open `Select ▸ Color Range…` — the swatch arrives
> already sampled. Threshold/feather/criterion/antialias/combine-mode also seed from the shared
> `toolOptions` (wand threshold/criterion/antialias, `featherRadius`, `selectionMode`) so the dialog
> opens where the tools left off. **Not done (deliberate):** an in-dialog canvas eyedropper.
>
> **DEVIATION (implementation, 2026-08-05):** The dialog's combine mode is **dialog-local** — it
> seeds from `toolOptions.selectionMode` but does not write back. Reaching into a menu command and
> silently repointing the toolbar's persistent segmented control is a surprise; GIMP's own dialogs
> behave the same way.

7. `src/ui/dialogs/ColorRangeDialog.tsx`: reference swatch (seeded from the foreground color,
   with an in-dialog "sample from canvas" note deferred — v1 uses FG color; record as deliberate),
   criterion select (composite/red/green/blue/alpha/hue/saturation/value), threshold slider
   0-255, antialias checkbox, feather number, combine-mode segmented control defaulting to the
   shared `selectionMode`.
8. New `CanvasActions.sampleMergedPixels(): PixelBuffer | null` implemented in CanvasView;
   dialog submit runs `selectByColor(pixels, refIndex, opts)` — the reference index is the pixel
   whose color is nearest the chosen swatch? No: `selectByColor` compares to a reference pixel's
   actual color. DEVIATION-friendly detail: generalize `selectByColor` to accept an explicit
   reference RGBA instead of an index (additive param; existing callers unchanged) so the dialog
   can pass the swatch color directly.
9. Live preview: on parameter change (debounced ~150 ms), compute and show via the SAME
   private-preview channel as the wand preview (a second consumer of the marching-ants 'preview'
   appearance) — never through document.selection; clear on cancel.

> **DEVIATION (implementation, 2026-08-05):** It reuses the marching-ants `'preview'` **appearance**
> but not the wand's **state channel**. `wandPreviewSelection` lives in `useCanvasInteractionState`
> and is cleared aggressively by `hideWandPreview` on pointer-leave, tool change, and Escape — all of
> which fire the moment the pointer moves off the canvas onto a dialog, so a dialog preview on that
> channel would blink out as soon as the user reached for a control. The dialog therefore drives a
> second CanvasView-private state (`overlayPreviewSelection`) through a new
> `CanvasActions.previewSelectionOverlay(selection | null)` member, drawn by the same
> `selectionBoundary(..., 'preview')` + `drawMarchingAnts(..., 'preview')` pair. Model purity is
> unchanged and pinned by tests: `document.selection` and History move exactly once, at submit.
>
> **DEVIATION (implementation, 2026-08-05):** `MenuBar.test.tsx`'s canvas-actions double is a
> deliberately narrow partial (two clipboard methods) and MenuBar now calls
> `previewSelectionOverlay` from an effect on every mount. The double was widened rather than
> softening the call site to `?.()` — the live gateway proxy is always complete, and an optional call
> would hide a real wiring break.
10. Menu: `Select ▸ Color Range…` after Invert; palette aliases in `commandAliases.ts`
    ("select by color similar sample range fuzziness"); optional starter chip skipped.

**Shared**
11. GIMP_ALGORITHMS.md §5.x lands first (livewire); note Color Range = documented `selectByColor`
    math (§5 already covers fuzzy select — extend it with the reference-color generalization).
12. Docs: CHANGELOG entries ×2; USER_GUIDE selection chapter + shortcuts row.

## Constraints

1. Live path preview and Color Range preview are presentation-only — `document.selection` and
   History change ONLY at commit. Pin with tests.
2. Livewire pathfinding never runs unwindowed on the full document; the ROI strategy and its
   measured worst-case (4000×3000, methodology stated) go in the report.
3. `selectByColor` generalization must keep every existing wand/global-mode behavior — pin the
   current call sites with tests before touching it.
4. Combine modes + feather flow through the SAME helpers as lasso/wand (`applyFeatherRadius`,
   `applySelection`) — no parallel commit path.
5. No new deps; pure TS; no WASM.
6. Do not touch PLAN.md; regenerate the pin, never hand-edit; no commandManifest.ts changes.
7. Bundle: entry-chunk code; keep livewire.ts lean; report deltas.

## File ownership

Owns: `src/tools/select/livewire.ts(+test)`, `fuzzy.ts` selectByColor generalization(+tests),
`canny.ts` magnitude export IF that route is chosen, ColorRangeDialog(+test), CanvasActions
member, MenuBar Select-menu addition + dialog state, ToolId wiring files (post-A/B state),
CanvasView overlay branch + preview channel, GIMP_ALGORITHMS.md §5.x, commandAliases rows,
CHANGELOG/USER_GUIDE, regenerated pin. Does NOT touch: Lane A/B paint code, PLAN.md.

## Acceptance

- Full gate sweep green: typecheck · build · vitest (report totals) · test:e2e (post-B baseline)
  · test:e2e:agent-run · automation:check · automation:artifacts:check · docs:check · bundle gate.
- New real-input canary in `tests/e2e/editor-canary.spec.ts`: magnetic lasso — real clicks
  placing ≥3 anchors around the sample's high-contrast subject, Enter to close, assert
  `document.selection` non-null via getStatus and marching ants render (stable-frame capture);
  Color Range — open dialog via real menu click, move threshold, OK, assert selection committed
  and one Undo clears it.
- Unit tests: cost-map values against hand-computed 3×3 fixtures (every LUT row exercised),
  heap/Dijkstra on a synthetic gradient image (path hugs the edge), decimation tolerance,
  ROI-window equivalence pin (windowed path == full-document path on a small fixture),
  selectByColor reference-color generalization, dialog submit → applySelection wiring.

## Report

Totals; pin delta; bundle deltas; livewire worst-case timings (ROI recompute + per-move path
backtrace at 4000×3000); decimation-vs-Path2D rasterization choice with measurements; DEVIATIONs;
deliberately-not-done list (canvas eyedropper in dialog, edge-snap radius if skipped).
