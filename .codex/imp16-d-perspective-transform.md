# IMP16 Lane D — Perspective / skew / distort transform (non-destructive layer quad)

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP16 section), then `docs/agents/spec-authoring.md`,
then `docs/agents/e2e-discipline.md`. Lanes A–C and F merged before this lane — rebase onto
post-F `main`. Chunk D0 (ADR + guardrail amendment) lands FIRST and alone, like IMP14-E0 did.

## Why this lane exists

AGENTS.md pins the layer model to offset/scale/rotation; IMP14 recorded extending it as an
owner-gated scope change. The owner authorized it 2026-08-05 (PLAN.md IMP16 header). Free
Transform today has only whole-box scale + rotate (`TransformInteraction` `mode:'scale'|'rotate'`,
`interactionTypes.ts:118-128`) — no per-corner drag, no skew, no perspective, the most visible
gap in the "Photoshop-class" claim.

## Goal

Non-destructive 4-corner perspective/skew for raster layers (text layers included — they are
raster + sidecar): corner-drag perspective and edge-drag skew in the transform tool, exact
GPU rendering via inverse homography, correct hit-testing/selection mapping, additive
serialization, lossy-with-warning interchange. Or as close as honestly possible; report reality.

## Chunk D0 — ADR 0012 + AGENTS.md amendment (lands FIRST, alone)

`docs/adr/0012-layer-quad-transform.md`: context (owner authorization, IMP14 deferral), decision
(optional per-layer `quad` — 4 document-space corners — superseding offset/size/rotation when
present; raster-family layers only; groups/adjustments excluded BY DESIGN — they ignore their own
transform fields in the compositor today, `Compositor.ts:1707-1853`), consequences (interchange
lossy warnings, align/fit stay AABB-naive consistent with rotation precedent, agent surface
deliberately NOT extended in v1 — destructive-bake rigor per `agentRasterTransform.ts:74-76`
doc comment). Amend AGENTS.md's layer-model sentence to offset/scale/rotation **+ optional
perspective quad**, citing the ADR. Nothing else in D0.

## Ground truth (verified 2026-08-05)

- There is NO vertex-stage transform. Every layer draw is a fullscreen triangle with per-fragment
  inverse mapping in `blendCompositeFragmentShader` (`Compositor.ts:141-209`; `rotatePoint`
  :169-173; inverse map + bounds reject :183-191; uniforms set in `drawTextureLayer`
  :1894-1948). Masks sample the same layerUv (:1929-1936); layer styles reuse drawTextureLayer
  via `buildDocumentAlignedStyleSource` (`LayerStyleRenderer.ts:460-490`) — a homography inside
  drawTextureLayer propagates to masks/styles/clipping runs FOR FREE. Groups/adjustments never
  take this path (`layerIsDocument=true`) — out of scope, per ADR.
- Filtering switch: bilinear chosen when rotation/scale non-trivial (`Compositor.ts:1907-1912`)
  — must also trip on non-null quad.
- CPU affine math to generalize: `src/lib/layerTransform.ts` — `documentToLayerPoint`/
  `layerToDocumentPoint` (:64-143), `layerDocumentCorners` (:145-155), selection resamplers
  `layerSelectionToDocument`/`sourceSelectionToDocument`/`documentSelectionToSource` (:241-295),
  `bilinearSelectionValue` (:178-185). Hit-testing and text/paint targeting all route through
  these — generalize the math, keep the call sites.
- Transform tool interaction: pointer-down :2492-2524, move :2721-2748, commits
  `commitTransform`/`commitRotation` (:1994-2046 — non-destructive field writes through
  `commitDocumentChange('Free transform')`). Handle drawing `drawTransformedRect`
  (`CanvasView.tsx:2492-2532`) + `rectTransform.tsx` (rotate-arc hit test :77-89; NO per-corner
  handle state — this interaction layer is a rewrite, not an extension). The crop tool's
  `resizeRectFromHandle` (:2700-2711) shows the per-handle drag pattern to follow.
- `resetLayerTransform` (`editorStore.ts:4327-4355`) must also clear the quad; catalog id
  `editor.layer.reset-layer-transform` (pin row exists — title/behavior copy update only).
- Serialization: `.gimpshop` additive optional fields parse-with-defaults
  (`gimpshop.ts:405,414` precedent) — NO version bump; `PROJECT_VERSION` stays 1.
- Interchange: add `'perspective-not-exported'` lossy warnings beside the existing
  `'rotation-not-exported'` (`openRaster.ts:773`) and `'display-transform-not-exported'`
  (`photoshop.ts:1139`) — merged preview/composite stays visually correct in both formats, only
  transform editability is lost. PSD/ORA import: nothing to import (no source format carries our
  quad) — no reader changes.
- Numeric controls precedent: PropertiesPanel X/Y/Deg (`PropertiesPanel.tsx:1601-1696`).
- `layerAlign.ts` align/center/anchor/fit/fill are ALREADY rotation-blind (raw offset/size box)
  — quad layers keep the same naive semantics (documented in ADR), except `layerBoundsToSelection`
  which is transform-correct via `layerDocumentCorners` and must become quad-correct.
- Thumbnails/histograms sample raw source textures — unaffected (`Compositor.ts:1533-1582`).
- Agent transform surface (`agentLayerTransform.ts`) — NOT extended in v1 (ADR-recorded owner
  call). Existing operations must keep working on quad layers: define the rule — set-position
  translates the quad; rotate/center/align/fit/fill on a quad layer are REFUSED with a typed
  refusal (cleaner than silently dropping the quad; follow the closed-DTO refusal precedent).
  Record a DEVIATION if implementation reveals a better rule.

## Suggested design (deviate with justification, recorded as dated DEVIATIONs)

1. **Model**: `Layer.quad?: { corners: [Point, Point, Point, Point] }` (document space, TL/TR/BR/BL
   from the layer's un-transformed source rect). Null/absent = existing fast path, byte-identical
   rendering (pin with a test). Creating a quad initializes corners from
   `layerDocumentCorners(layer)` (current rotated rect). While a quad exists, offset/size/rotation
   are superseded; Move tool translates all four corners; resetLayerTransform clears it.
2. **Math**: new `src/lib/homography.ts` (pure, tested): `homographyFromQuad(srcRect, corners)`
   via the standard 4-point DLT solve (closed-form adjugate, no numeric library), `invert`,
   `applyH(point)` with w-divide, degeneracy detection (collinear/self-intersecting/near-zero w
   → refuse the drag, keep last valid). layerTransform.ts functions branch to homography when
   quad is set.
3. **GPU**: drawTextureLayer computes the inverse homography (document px → source layer px) in
   JS per draw, uploads `mat3 uInverseHomography` + a `uUseHomography` flag; shader:
   `vec3 h = uInverseHomography * vec3(docPx, 1); if (h.z <= 1e-6) reject; layerPx = h.xy / h.z;`
   then the existing bounds check/UV path. Rotation-only layers keep the existing cheaper branch.
4. **Tool UI**: transform tool gains submodes — corner drag (perspective, default when grabbing a
   corner handle), edge drag (skew: translates the edge's two corners along the edge direction),
   existing rotate arcs and box-scale preserved. Rewrite `rectTransform.tsx` into quad-aware
   handle model (8 handles + rotate arcs), `TransformInteraction` gains
   `mode:'corner'|'edge'` + corner index; `drawTransformedRect` draws the general quad.
   Live preview via the existing `previewDocument` path; commit label 'Perspective transform' /
   'Skew transform'. Esc cancels (existing pattern).
5. **Properties panel**: when a quad exists show a compact "Perspective active" row with corner
   count-free copy + Reset button (reuse resetLayerTransform) — no per-corner numeric fields in
   v1 (record as deliberate).
6. **Selection/paint correctness**: painting/wand/text-hit on quad layers flows through the
   generalized documentToLayerPoint; selection resamplers likewise. Pin with unit tests (known
   homography, hand-computed points).
7. **Interchange/serialization**: additive `quad` field in gimpshop manifest (parse-with-default);
   ORA/PSD export warnings as above; `.gimpshop` round-trip test.
8. **Docs**: CHANGELOG; USER_GUIDE transform chapter (+ how to reset); ARCHITECTURE compositor
   paragraph updated to mention the homography branch.

## Constraints

1. D0 (ADR + AGENTS.md) lands first, alone.
2. Null-quad rendering is byte-identical to pre-lane rendering — pin with the existing
   editor-canary artifact discipline (stable-frame capture comparison on the layered sample).
3. Degenerate quads are unrepresentable in committed state — the drag refuses, the model
   validates on load (malformed persisted quad → dropped with a parse default, never NaN render).
4. GLSL is invisible to tsc — in-browser verification mandatory (quad layer + mask + drop-shadow
   style + inside a clipping run + under selection).
5. No group/adjustment quads; no destructive bake command in v1; no agent capability extension
   (typed refusals instead) — all ADR-recorded.
6. No new deps; no WASM.
7. Do not touch PLAN.md; regenerate the pin (transform-tool submode/menu copy may move rows);
   never hand-edit.
8. Bundle: entry-chunk code (engine/CanvasView) — homography.ts is small; report deltas.

## File ownership

Owns: ADR 0012, the AGENTS.md layer-model sentence, `Layer.ts` quad field, `homography.ts(+test)`,
`layerTransform.ts` generalization(+tests), Compositor shader + drawTextureLayer changes,
`rectTransform.tsx` rewrite(+test), `interactionTypes.ts` transform modes,
`useCanvasInteraction.ts` transform branches, CanvasView handle drawing, PropertiesPanel
perspective row, `editorStore.ts` resetLayerTransform + agent-refusal rule, gimpshop/openRaster/
photoshop additive changes, CHANGELOG/USER_GUIDE/ARCHITECTURE sections, regenerated pin.
Does NOT touch: paint/selection lanes' new code, layerAlign.ts semantics, group compositing,
PLAN.md.

## Acceptance

- Full gate sweep green: typecheck · build · vitest (totals) · test:e2e (post-F baseline) ·
  test:e2e:agent-run · automation:check · automation:artifacts:check · docs:check · bundle gate.
- New real-input canary (editor-canary.spec.ts): select transform tool, real-drag one corner of
  the sample's photo layer, assert canvas pixels changed (stable-frame), commit, Undo restores
  the artifact byte-identically; then a mask+style layer variant proving styles follow the warp.
- Unit tests: homography solve/invert round-trip on fixtures (incl. near-affine and extreme
  quads), degeneracy refusals, documentToLayerPoint equivalence pin (quad == rotation math when
  the quad IS the rotated rect), selection resample through a known homography, gimpshop
  round-trip, ORA/PSD warning presence, resetLayerTransform clears quad, agent-op refusal rule.
- In-browser verification checklist from Constraint 4 (report what you looked at).

## Report

Totals; pin delta; bundle deltas; null-quad byte-identity proof method; the exact agent-surface
rule shipped; DEVIATIONs; deliberately-not-done (numeric corner fields, group quads, bake
command, agent capability).

---

## Implementation record (2026-08-05, Claude in worktree `imp16-d`)

Every file:line in "Ground truth" was re-verified against the post-Lane-B tree. The structural claims
all held; the line numbers had drifted (Lanes A/B added four paint tools and brush-tip fields), which
is expected and not recorded individually below.

> **DEVIATION (implementation, 2026-08-05): "a homography inside drawTextureLayer propagates to
> masks/styles/clipping runs FOR FREE" is true, but it does NOT cover the effect selection clip.**
> The spec treats `blendCompositeFragmentShader` as the single per-fragment seam. It is the single
> seam for *compositing* — masks sample the same `layerUv`, `LayerStyleRenderer` renders its source
> through `drawTextureLayer`, and clipping runs sample in document space, so all three did follow for
> free and needed no code. But selection-scoped **effects** run through a second, independent shader:
> `OpExecutor.applySelectionClip` → `selectionClipFragmentShader`, which carries its own
> `uLayerOffset`/`uLayerSize`/`uLayerRotation` *forward* map (layer texture px → document px). Left
> alone, an adjustment on a quad layer would have been clipped by a selection projected through the
> superseded affine transform. Shipped: `SelectionClip` gains an optional `layerHomography`, the
> shader gains a matching `uLayerHomography`/`uUseHomography` projective branch, and the clip cache
> key includes the matrix. Constraint 4's browser checklist therefore has a fifth item ("under
> selection") that exercises a *different* shader from the other four.
>
> Noted in passing, not fixed (out of ownership): that shader's affine branch computes `localPx` from
> `uSourceSize` (the effect texture's real pixel size) but then centers it on `uLayerSize` (display
> size). For a non-destructively scaled layer those differ, so the existing affine selection clip is
> already misaligned. The new quad branch normalizes by the source-pixel rect and is correct in
> exactly the case the affine branch is not.

> **DEVIATION (implementation, 2026-08-05): `TransformInteraction` needed more than
> `mode:'corner'|'edge'` + a corner index, and drags are routed by state, not by mode name.**
> Suggested design 4 assumes rotate and box-scale can be "preserved" untouched alongside two new
> modes. They can — but only on quad-*less* layers. Once a quad exists, `rotation` and `size` are
> superseded, so the rotate arcs and the whole-box drag would have written fields the compositor
> ignores: both would have been silent no-ops on exactly the layers the tool is for. Shipped:
> `mode: 'scale' | 'rotate' | 'corner' | 'edge' | 'quad-move'` plus `startCorners` / `corners` /
> `handleIndex`. On a quad layer the rotate arcs spin the four corners about their centroid (Shift
> snaps the drag *delta*, since there is no absolute angle to snap), and a body drag translates the
> quad. Every quad drag — including rotate — is routed by the presence of `startCorners` rather than
> by mode, which keeps pointer-move, pointer-up, Enter, and Esc to one branch each. Quad-less layers
> take the pre-lane code path verbatim.

> **DEVIATION (implementation, 2026-08-05): the offset-writing commands could not be left alone.**
> Ground truth is right that `layerAlign.ts` is rotation-blind and that only `layerBoundsToSelection`
> needed to become quad-correct (it did, for free, via `layerDocumentCorners`). But the *store's*
> offset writers — `setLayerOffset`, `alignLayer`, `snapLayerToAnchor`, `centerLayer`,
> `fitLayerToBounds`, `fillLayerToBounds`, the Move tool, and arrow-key nudge — would have become
> visual no-ops on a quad layer, which is worse than naive. Shipped `layerMovedToOffset` in
> `layerQuad.ts`: the raw-box math that produces the new offset is **unchanged**, and the resulting
> offset *delta* is applied to the quad as a translation (translation commutes with a homography, so
> this is exact). Size changes are deliberately **not** carried into the quad, so Fit/Fill reposition
> a warped layer without resizing it — recorded as a known limitation rather than a silent partial
> edit. Snapping still snaps the raw box, not the quad, consistent with the rotation precedent.

> **DEVIATION (implementation, 2026-08-05): the agent refusal rule needs an apply-time re-check.**
> Ground truth specifies the rule but places it implicitly at plan time.
> `buildAgentLayerTransformMutationPlanV1` and `agentLayerTransformAfterDocumentV1` are separate
> entry points, and the document can gain a quad between them. Shipped
> `agentLayerTransformAllowedOnQuadV1` as one exported predicate consulted by both, so the two cannot
> drift; the refusal reuses the existing `handle-invalid` reason rather than growing the closed
> vocabulary that saved recipes and the run journal pin.

> **DEVIATION (worktree rule, 2026-08-05): the null-quad byte-identity proof is a unit pin, not a
> canary artifact comparison.** Constraint 2 asks for a stable-frame capture comparison. This
> worktree does not run Playwright (orchestrator instruction), so the proof shipped as
> `Compositor.layerQuad.test.ts` — which asserts the exact uniform *sequence* a quad-less draw
> emits (one added int, `uUseHomography = 0`, no matrix uploaded) and that the bilinear/nearest
> switch is still driven by rotation and scale alone — plus exact-equality tests in
> `layerTransform.test.ts` pinning the affine branch down to floating-point association order. The
> visual byte-identity check remains for the orchestrator post-merge.

> **DEVIATION (worktree rule, 2026-08-05): the catalog pin was not regenerated.** Constraint 7 asks
> for it; the orchestrator owns pin regeneration post-merge. Nothing in this lane adds, removes, or
> renames a command id — `editor.layer.reset-layer-transform` keeps its id and its title; only its
> *behavior* widened (it now also clears the quad) and its tooltip copy in the Inspector changed for
> the perspective row. `MenuBar.commandCatalogPin.test.tsx` and `automation:artifacts:check` were not
> run here.

### Deliberately not done (all ADR-recorded)

Per-corner numeric fields in the Properties panel (presence + Reset only); group and adjustment-layer
quads; a destructive bake command; any new agent capability; Shift-constrained corner drags; a hover
cursor for transform handles when no drag is active (the cursor changes during a drag only).

> **DEVIATION (owner directive, 2026-08-05): verification stopped mid-lane.** The owner directed that
> no suite be run from that point on — vitest, Playwright, `npm run build`, the bundle gate, and
> `docs:check` all became off-limits, leaving `npm run typecheck` as the only permitted check. Every
> gate figure in the closing report was measured *before* the directive; the final two commits
> (`0d08c32` refactor, `c9d4c35` far-click box-scale restoration) carry a clean typecheck and nothing
> else. The tests specced for this lane are written and committed but, for those two commits, unrun.
