# IMP16 Lane E — Pen tool, paths, and shape layers (vector sidecar)

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `docs/agents/e2e-discipline.md`, then `.codex/imp16-d-perspective-transform.md` (Lane D
merged before this lane — rebase onto post-D `main`; vector layers are raster-family layers, so
they inherit D's quad transform for free and must not break it).

## Why this lane exists

No vector capability exists: no pen/bezier, no shape layers, no path-to-selection. Text layers
prove the economical pattern for a live-editable layer kind: a raster layer with a sidecar
content field, CPU-rasterized to the layer texture on every edit (`Layer.text?: TextContent`,
`renderTextToPixels` in `src/lib/text.ts:7-41` — offscreen canvas2d is allowed; the guardrail
bans canvas2d COMPOSITING), zero compositor changes (`renderTextLayerPixels`,
`editorStore.ts:2109-2124`).

## Goal

Two chunks, serial: **E1** — `VectorContent` model + rasterizer + Shape tool (rect/ellipse/line/
polygon) + Properties editing + serialization/interchange; **E2** — Pen tool (bezier paths,
anchor editing) + Path to Selection + Rasterize command. Or as close as honestly possible;
report reality. A well-argued "E2 partially shipped" is acceptable if E1 is complete and green.

## Ground truth (verified 2026-08-05)

- New-layer-kind checklist derived from text (all verified spots): sidecar field on `Layer`
  (`src/model/Layer.ts:88` precedent — do NOT add a new `LayerType`; `types.ts:64` stays
  raster/group/adjustment), `add*Layer` store action (`addTextLayer`, `editorStore.ts:4985-5054`),
  `render*LayerPixels` re-cache helper (:2109-2124) invoked on every content edit, `rasterize*`
  detach command (`rasterizeTextLayer` :5067-5082 — just clears the sidecar), hit-test helper
  (`textLayerContainsDocumentPoint`, `useCanvasInteraction.ts:578-593`), PropertiesPanel gated
  section (`PropertiesPanel.tsx:723-731`, kind label :605-611, disabled-reason helpers
  `propertiesPanelState.ts:70-97`), LayersPanel context-menu guards (~20 `layer.text` gates +
  `layerMeta.ts:430`), gimpshop additive field (`parseLayerManifest`, `gimpshop.ts:414`
  precedent — parse-with-defaults, NO version bump), ORA/PSD lossy warnings
  (`'editable-text-rasterized'` `openRaster.ts:751`, `'text-rasterized-on-export'`
  `photoshop.ts:1123` — add `'vector-rasterized-on-export'` siblings), automation catalog-pin
  rows for new commands, `blendModeOptionGroupsForLayerType` untouched (type stays 'raster').
- Text→selection precedent for path-to-selection: `textLayerToSelection`
  (`editorStore.ts:5083-5101`) — local mask then `sourceSelectionToDocument` maps through the
  layer transform (post-D: quad-aware). Same shape for vector.
- New-ToolId wiring: the full checklist in `.codex/imp16-a-tonal-brushes.md` Ground truth
  (compile-guarded ×5 incl. BOTH TOOL_LABELS records and BOTH DEFAULT_TOOL_OPTIONS literals;
  keymap TOOL_IDS + countShortcutRows + toolForKey branch + shortcut-reference row; silent spots:
  Toolbar arrays, hints/status/guide chips, pointer dispatch, cursorClass, overlay branches).
  TWO new ToolIds: `pen`, `shape`.
- Selection rasterization utilities: `rasterizePolygon` (`Selection.ts:214-313`) exists for
  path→selection of flattened bezier polylines (decimate first — Lane C's O(W·H·N) warning).
- Command palette auto-derives tools; menu commands flow through the generic contract; pin regen
  command as in the other specs. sideEffect: rasterize-vector = `'reversible-edit'`
  (undo restores the sidecar); path-to-selection = inferred-safe.

## Suggested design (deviate with justification, recorded as dated DEVIATIONs)

**Model (E1)**
1. `VectorContent = { shapes: VectorShape[] }`;
   `VectorShape = { id, path: VectorPath, fill: { color, alpha, enabled }, stroke: { color,
   alpha, width, enabled } }`;
   `VectorPath = { subpaths: Subpath[] }`; `Subpath = { closed, anchors: Anchor[] }`;
   `Anchor = { x, y, hIn?: Point, hOut?: Point }` (absent handles = corner point). Coordinates in
   LAYER-LOCAL source space (like TextContent x/y) so the layer transform (incl. D's quad)
   applies untouched. New module `src/model/VectorContent.ts` (+ validation/clone helpers,
   tested).
2. Rasterizer `src/lib/vector.ts` (+test): `renderVectorToPixels(content, w, h)` via offscreen
   canvas2d Path2D (bezierCurveTo/closePath; fill 'nonzero'; stroke: round join/cap, center
   align only) → getImageData bytes (text.ts precedent). Deterministic output pin on fixtures
   (tolerate AA variance by testing coverage bounds, not exact bytes, if cross-platform AA
   differs — record the choice).
3. Store: `addShapeLayer(kind, rect)` / `addVectorLayerFromPath`, `updateVectorContent` (single
   History command per gesture via the existing command coalescing pattern used by text edits),
   `renderVectorLayerPixels`, `rasterizeVectorLayer`, `vectorLayerToSelection`.

**Shape tool (E1)**
4. ToolId `shape`; options: shape kind (rect/ellipse/line/polygon-N), fill color/enabled, stroke
   color/width/enabled, polygon sides 3-12. Drag creates the shape as a NEW vector layer sized
   to the drag rect (Shift = square/circle constraint — the marquee aspect precedent); the
   layer's sourceSize = document size (text precedent) with geometry in local coords. Guide chip
   + status readout + fixed-behavior chips per the established patterns.
5. Live drag preview via the existing overlay (draw the pending shape outline like marquee), one
   History entry on release ('Add shape layer').

**Pen tool (E2)**
6. ToolId `pen`; click = corner anchor, click-drag = smooth anchor (symmetric handles),
   click-near-first-anchor closes the subpath, Enter commits open path, Escape cancels,
   Backspace removes last anchor (mirror Lane C's magnetic-lasso keys). Committing creates a new
   vector layer ('Add path layer') or — when the active layer is a vector layer and a
   `penAppend` option is on — appends a subpath (record if v1 ships create-only).
7. Edit mode: with pen active over a vector layer, existing anchors render as handles;
   drag moves an anchor; Alt-drag pulls handles (record exactly which editing affordances
   shipped — anchor-move alone is an acceptable v1 floor, say so). Every committed edit is one
   History command and re-rasterizes via `renderVectorLayerPixels`.
8. Overlay drawing in CanvasView: path outline + anchor squares + handle lines, transformed
   through the layer transform (quad-aware via layerTransform helpers).

**Commands & panels (E1+E2)**
9. Layer menu + LayersPanel context: 'Rasterize Vector Layer', 'Vector Path to Selection'
   (+ combine variants deferred; record). Properties: VectorSection (shape count, fill/stroke
   editors for the selected shape — v1 edits shape 0 / last shape; record the rule), kind label
   "Shape layer" / "Path layer" via content flag.
10. Interchange: ORA/PSD export warnings; gimpshop round-trip test; PSD vector import explicitly
    out of scope (existing `'vector-mask-not-editable'` class stays as-is).
11. Docs: CHANGELOG (two entries E1/E2), USER_GUIDE vector chapter + shortcuts (suggest `P` pen —
    verify free; `Shift+P` or `R` shape — verify), ARCHITECTURE layer-kind paragraph.

## Constraints

1. `LayerType` union unchanged; compositor untouched; vector layers must pass through Lane D's
   quad rendering unmodified (canary proves it).
2. Rasterize-on-every-edit is the correctness anchor: pixels and sidecar may never disagree in a
   committed document (pin: mutate → assert texture re-rendered; undo → both revert).
3. Path flattening for selection/rasterization uses adaptive bezier subdivision (max error
   ~0.25 px) then decimation before `rasterizePolygon` — no O(W·H·N) blowups.
4. All editing is keyboard-cancelable and pointer-capture-safe (e2e blind-spot catalog — overlay
   handles need real-click coverage).
5. No new deps; no WASM; offscreen canvas2d for rasterization only (never compositing).
6. Do not touch PLAN.md; regenerate pin/artifacts; never hand-edit.
7. Bundle: model+rasterizer are entry-chunk (CanvasView graph) — keep lean; Properties additions
   live in the panels chunk; report deltas.
8. Locked layers refuse vector edits exactly like text edits do.

## File ownership

Owns: `VectorContent.ts(+test)`, `vector.ts(+test)`, editorStore vector actions(+tests),
Layer.ts sidecar field, both ToolIds' wiring files (post-D state), ToolOptionsBar sections,
CanvasView overlay branches + interaction branches, PropertiesPanel VectorSection,
LayersPanel/layerMeta guards, gimpshop/openRaster/photoshop additive changes, MenuBar items,
commandAliases rows, CHANGELOG/USER_GUIDE/ARCHITECTURE, regenerated pin.
Does NOT touch: compositor, text layer code paths (mirror, don't modify), Lane A-D code, PLAN.md.

## Acceptance

- Full gate sweep green: typecheck · build · vitest (totals) · test:e2e (post-D baseline) ·
  test:e2e:agent-run · automation:check · automation:artifacts:check · docs:check · bundle gate.
- New real-input canaries (editor-canary.spec.ts): shape — real drag creates a shape layer,
  artifact proves pixels, fill-color edit re-rasterizes, Undo chain restores; pen — real clicks
  place 3+ anchors, close, layer exists, path-to-selection yields a selection, rasterize detaches
  (Properties section disappears), full Undo chain restores each step; a quad-interop check:
  apply a Lane-D corner drag to a shape layer, artifact proves the warped shape.
- Unit tests: model validation/clone, rasterizer fixtures (fill rules, stroke width, open vs
  closed), bezier flattening error bound, path→selection through a transform, store action
  round-trips (apply/undo/redo for every new command), gimpshop round-trip, interchange warnings,
  locked-layer refusals.

## Report

Totals; pin delta; bundle deltas; exactly which pen editing affordances shipped (the E2 floor
line); DEVIATIONs; deliberately-not-done list (append-subpath, combine variants, PSD vector
import, per-shape z-reorder UI).

## Implementation record (E-core)

> **DEVIATION (implementation, 2026-08-05): `validateVectorContent` rejects a whole
> content rather than dropping the malformed shape.** The spec asked for "validation
> helpers" without saying what partial malformation means. The chosen rule follows the
> additive-quad precedent in `gimpshop.ts:399-402` ("dropped, never repaired"): any
> type error, non-finite number, blank shape id, or unparseable color makes
> `validateVectorContent` return `null`, so the sidecar is dropped whole and the layer
> keeps its persisted pixels as an ordinary raster. What *is* normalized, because it
> cannot mean anything else: hex colors canonicalize to lowercase `#rrggbb` (`#rgb`
> accepted), `alpha` clamps to 0..1, `width` clamps to `>= 0`, and `null` handles
> collapse to absent. Empty `shapes`/`subpaths`/`anchors` arrays are legal — an empty
> vector layer is a real editing state, not corruption.

> **DEVIATION (implementation, 2026-08-05): path→selection unions closed subpaths
> instead of applying the nonzero winding rule the rasterizer uses.** The spec said
> "flatten closed subpaths → decimate → `rasterizePolygon`", but `rasterizePolygon`
> (`Selection.ts:296`) is an even-odd fill over a *single* polygon and has no
> multi-contour winding mode. `vectorLayerToSelection` therefore rasterizes each closed
> subpath independently and takes the per-pixel maximum. For every shape E1 can create
> (rect/ellipse/line/polygon — one subpath each) this is identical to nonzero fill. It
> differs only for a hand-authored donut: the pixels show a hole, the selection does
> not. Subtracting inner contours needs a real winding-aware scanline and is deliberately
> not done here — recorded rather than half-landed.

> **DEVIATION (implementation, 2026-08-05): `renderVectorToPixels` returns
> `Uint8ClampedArray` and guards a missing `document`.** `renderTextToPixels`
> (`text.ts:7`) returns `Uint8Array`; the E1 contract specified `Uint8ClampedArray`, which
> is what `getImageData().data` already is, so the store wraps it in a zero-copy
> `Uint8Array` view for `resourceBridge.applyImage`. Unlike `text.ts` the rasterizer also
> returns a transparent buffer when `document` is undefined, so the Node-environment unit
> suite (`vitest.config.ts` uses `environment: 'node'`) can exercise the model and
> flattening halves without a DOM stub. A browser always has both.

> **DEVIATION (implementation, 2026-08-05): rasterizer tests assert coverage bounds and
> the drawing protocol, never bytes.** The spec allowed "coverage bounds if cross-platform
> AA differs"; here AA is not merely different but absent — the Node test environment has
> no canvas2d and no `Path2D`. `src/lib/vector.test.ts` installs a software stand-in that
> records the emitted `Path2D` commands and fills them with the project's own
> `rasterizePolygon`, so the assertions measure the code under test (path construction,
> fill/stroke gating, shape order) against analytic areas — rect ≈ w·h, ellipse ≈ π·rx·ry,
> 4-gon ≈ 2r² — plus protocol facts (`'nonzero'`, round join/cap, `lineWidth`).

> **DEVIATION (implementation, 2026-08-05): `vectorLayerToSelection(layerId)` ships
> without a `SelectionCombineMode` parameter,** unlike `textLayerToSelection(layerId,
> mode)` (`editorStore.ts:5109`). The E1 contract fixed the signature to a single
> argument, so combine variants (add/subtract/intersect) are deferred to E2 along with the
> menu items that would call them. The action always applies `'replace'` under the label
> `'Vector path to selection'`.

> **NOTE (implementation, 2026-08-05): decimation is a floor, not a reduction.** Adaptive
> flattening at 0.25 px already spaces a large ellipse ~20 px apart, so
> `decimatePolyline`'s 0.75 px filter is a no-op on typical shape geometry; it exists to
> bound pathological dense input (near-cusp handles, pen-traced paths) before
> `rasterizePolygon`. The test asserts both halves of that truth rather than pretending
> decimation always shrinks the polyline.

## Implementation record (E-ui)

The UI half of this lane (tools, interaction, panels, menus, docs, canaries) was built in an
isolated worktree against a stubbed core contract; the core half shipped separately. Only the
deviations below are UI-side decisions — the model/rasterizer/store record belongs to the core
lane's own heading.

> **DEVIATION (implementation, 2026-08-05): pen editing affordances — the E2 floor line.**
> The spec offers "anchor-move alone is an acceptable v1 floor, say so". What shipped is
> **creation-only editing plus read-only anchor display**, which is one notch below that floor:
> - Shipped: click = corner anchor; click-drag = smooth anchor with symmetric handles
>   (`penAnchorWithSymmetricHandles`, `src/lib/penDraft.ts`); click within 4 px of the first anchor
>   closes and commits; Enter commits an open path; Backspace pops the last anchor and abandons at
>   the last one; Escape cancels; switching tool or document abandons the draft. With the Pen
>   selected over a committed vector layer, that layer's outline and anchors render read-only,
>   mapped through `sourceToDocumentPoint` so a Lane D quad warps them correctly.
> - **Not shipped: moving a committed anchor, Alt-dragging its handles, and appending a subpath to
>   an existing layer.** Editing a committed path requires a hit-test over anchors, a drag session
>   that rewrites the sidecar mid-gesture, and coalesced history — a second interaction surface
>   rather than an extension of the creation gesture. Existing layers are edited through the
>   Inspector (fill, stroke, width) or rasterized. Recorded rather than half-landed.

> **DEVIATION (implementation, 2026-08-05): bezier handles are absolute control points, not deltas.**
> The contract types `hIn`/`hOut` as `{x;y}` without fixing the frame. They are stored as
> **absolute layer-local control points**, which is the form both consumers already want:
> `CanvasRenderingContext2D.bezierCurveTo` and the overlay's handle-arm drawing. A delta encoding
> would need converting at every one of those sites and at every flatten step.

> **DEVIATION (implementation, 2026-08-05): pen drafts live in document space, layer-local only at commit.**
> `PenInteraction.anchors` are document-space for the duration of the gesture, and become
> layer-local coordinates when `addPathLayer` runs. This is exact rather than approximate: a newly
> created vector layer is document-sized with an identity transform (`addTextLayer` precedent), so
> the two frames coincide at commit time. The consequence is that the draft overlay needs no layer
> transform at all, while a **committed** layer's anchors do go through the quad-aware helpers.

> **DEVIATION (implementation, 2026-08-05): two invisible-layer cases force a stroke rather than refusing.**
> A fill only paints inside a closed subpath, so (a) a `line` shape with stroke disabled and (b) a
> committed open pen path with stroke disabled would both write a fully transparent layer and a
> history entry for nothing. Both force `stroke.enabled` with a minimum width of 1 instead. A shape
> drag with *neither* fill nor stroke is refused outright with a toast, because there the user
> turned both off deliberately. The Pen's guide-chip tooltip states that an open path is always
> stroked.

> **DEVIATION (implementation, 2026-08-05): `Shift+P` is free; `Cmd/Ctrl+Shift+P` is not a conflict.**
> The spec suggested verifying `P`/`Shift+P`. Both are free against the 22 existing tool chords.
> `keymap.ts:657` claims `Cmd/Ctrl+Shift+P` for the Project Hub, but that branch is inside
> `if (command)` and returns before `toolForKey` is reached, so the unmodified chords never collide.
> `countShortcutRows` for the Tools section moves 23 → 25.

> **DEVIATION (implementation, 2026-08-05): vector disabled-reason helpers live in `propertiesPanelState.ts`.**
> They sit beside the text gates they are parallel to, and are imported from there by the Layers
> panel context menu and the MenuBar rather than being restated at each site. `src/lib/vectorLayer.ts`
> keeps only the presentation helpers (kind label, content summary, primary shape). The gate split
> matches the core's semantics exactly: a locked layer refuses style edits and Rasterize, but
> **Vector Path to Selection deliberately still works on a locked layer**, like Text to Selection.

> **DEVIATION (implementation, 2026-08-05): no React-component test was added.**
> The owner directive limits verification to `npm run typecheck` — no vitest, no Playwright. A
> jsdom component test for the Inspector's `VectorSection` could be written but never validated, and
> an unvalidated render test is more likely to encode a wrong assumption than to catch one. The
> silent wiring spots are covered instead by a pure test (`src/lib/vectorToolWiring.test.ts`) that
> exercises the real `toolForKey` dispatch, both label records, the hint branches, and the
> shortcut-reference rows without a renderer.

> **DEVIATION (implementation, 2026-08-05): the Layer ▸ Vector menu carries no combine variants.**
> `vectorLayerToSelection` takes no combine mode, so Add / Subtract / Intersect siblings of
> "Vector Path to Selection" are deliberately absent from the menu, the Layers context menu, the
> Inspector, and the palette aliases — unlike the four Text-to-Selection variants. Both vector
> commands declare `sideEffect: 'reversible-edit'` at their menu-item definition site; Rasterize is
> reversible because Undo restores the sidecar, so it is **not** classified `destructive` the way
> Rasterize Text Layer is.

> **DEVIATION (implementation, 2026-08-05): the Inspector edits shape 0, and says so on screen.**
> Both creation paths produce exactly one shape, so "first shape" and "the shape" coincide today.
> A multi-shape layer can only arrive through interchange; when one does, the section renders an
> explicit line — "These controls edit the first shape only. Rasterize the layer to bake the rest."
> — rather than silently editing an arbitrary shape.
