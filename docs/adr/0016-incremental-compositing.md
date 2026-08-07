# ADR 0016: Incremental Compositing (Dirty-Region Replay for the Human Paint Path)

- **Status:** Accepted
- **Date:** 2026-08-06
- **Decision owners:** GIMPshop Web maintainers (IMP19 Lane A, round flagship)
- **Scope:** The compositor's whole-frame cache and invalidation contract. This ADR does not
  change any blend formula, any shader pass order, any uniform value, the public render API
  (`render` / `renderComparison` / `composite`), the layer model, or any agent capability.

## Context

The document composite is all-or-nothing. `Compositor.compositeVariant` holds exactly one
whole-document result keyed `(documentId, revision, variant, width, height)`; on any miss it
clears an accumulator and replays `renderLayerSequence` — every visible layer drawn fullscreen
at document resolution, bottom to top. Every content edit funnels into
`bumpLayerSourceRevision`, which **discards the edit's geometry** and calls the full
`invalidate()`. During a brush stroke, the rAF render loop therefore replays the entire blend
chain on every pointer move: a 3-px dab on a 4000×3000, 12-layer document costs the same GPU
work as recompositing the whole document, because it is recompositing the whole document.

Three reuse layers already exist, and this design composes with them rather than replacing
them:

1. **The stroke's dirty rect already reaches the compositor.** `applyCoverageRegionToDrawable`
   and `applyImageRegionToDrawable` receive a caller-computed dirty rect and do a scissored
   `texSubImage2D` + scissored draw into the layer texture. The rect was then thrown away.
2. **Per-layer effect-stack results are cached** (IMP17-C, `OpExecutor.layerCache`, byte-budgeted
   LRU keyed by source revision) — unchanged layers skip their effect passes, but their blend
   passes still ran fullscreen.
3. **Tile geometry exists** (IMP17-C): `RASTER_HISTORY_TILE_SIZE = 256` and
   `tileRectsForDirtyRect` already define the raster-history tile grid.

The gap is purely at the blend-chain level: nothing carries an edit's geometry from the
drawable write into `compositeVariant`.

## Decision

Add a **region-carrying invalidation beside `invalidate()`** and consume it in
`compositeVariant` as a **scissored replay** of the existing layer sequence over a
tile-snapped document rect. Blend math, pass order, and uniforms are byte-identical — only the
fragment coverage shrinks. Every construct the design cannot prove correct **bails to today's
full recomposite**, so zero visual change holds by construction.

### 1. The seam (one field, one method, two call sites)

- `Compositor` gains `private pendingDirty: DocDirtyState | 'full' | null`.
- `invalidate()` additionally sets `pendingDirty = 'full'`; its meaning is otherwise untouched
  and it remains the default for every mutation that does not carry a rect (uploads, clears,
  flips/rotates, warp, mask create/apply, effect-cache invalidation, tile restore, context
  restore).
- New private `bumpLayerSourceRevisionRegion(layerId, kind, rect)` — called **only** from the
  two region-carrying drawable seams (`applyCoverageRegionToDrawable`,
  `applyImageRegionToDrawable`, with their already-clamped rects) — advances `sourceRevisions`,
  calls `ops.markLayerStale`, bumps `contentGeneration` (the comparison-capture key depends on
  it), unions the edit into `pendingDirty` (unless already `'full'`), and does **not** reset
  `cachedRevision`.
- `compositeVariant`, when the whole-frame cache key matches exactly **and** `pendingDirty`
  is a region state **and** the variant is `'full'`, asks the pure planner for a plan. A
  `region` plan executes the scissored replay; any `full` plan falls through to the existing
  path. `pendingDirty` is consumed (nulled) on **every** composite, full or regional.

Mid-stroke this admission is decidable because per-move paint goes bridge-direct and does not
bump `document.revision`; today's per-move recomposite is forced purely by `invalidate()`
inside `bumpLayerSourceRevision`. The stroke-end store commit still bumps `revision` → one
full recomposite per stroke end (accepted).

### 2. Pure planning (`src/engine/compositeDirtyRegion.ts`)

All geometry and admission policy is a pure module (no GL, no DOM; frozen outputs; integer
tile math). `planIncrementalComposite(document, edits)` returns either
`{ mode: 'region', docRect }` or `{ mode: 'full', reason }` with a closed bail-reason union:

`'layer-missing' | 'own-spatial-unbounded' | 'styles-active' | 'ancestor-group-effects' |
'backdrop-spatial-adjustment' | 'area-over-threshold' | 'unsupported-construct'`

Steps, in order:

1. **Map** each edit's layer-local (source-pixel) rect to a document-space AABB through the
   layer transform. First expand the rect **in source space** by the edited layer's
   effect-stack spatial reach plus 1 texel of LINEAR-filter bleed, then forward-map the four
   corners (scale/rotation path, or the quad homography via the same `homographyFromRect`
   normalization the selection clip uses), then pad the mapped AABB by 1 document px for
   rasterization slack. Source-space-first ordering matters: effects run in layer texture
   space, so a 10-px blur on a 4×-upscaled layer reaches 40 document px. Convexity of a
   renderable quad guarantees w > 0 across the source rect (w is affine in x,y and positive at
   all four corners), so the image of the rect is contained in the hull of its mapped corners.
2. **Pad** via `OP_SPATIAL_CLASS` (below): a mask edit takes no effect pad (masks multiply at
   blend time, after the effect stack); a layer edit sums the enabled nodes' pads; any enabled
   `unbounded` node on the edited layer bails (`'own-spatial-unbounded'`).
3. **Admission scan** over the visible graph in `buildLayerSequence` order (recursing into
   groups, covering clipping-run bases and clipped members):
   - any drawn layer with an active style → `'styles-active'` (style internals blur their own
     document-space intermediates; under a replay scissor those would bleed garbage);
   - any drawn group with an enabled effect → `'ancestor-group-effects'` (see the
     cache-poisoning invariant below — this is deliberately **broader** than "ancestor of the
     edit": a cold LRU cache can force any group's effects to recompute from a region-only
     accumulator);
   - any drawn adjustment layer with a non-`pointwise` op → `'backdrop-spatial-adjustment'`
     (deliberately broader than "can see the edit": during a replay, out-of-region accumulator
     texels hold final-composite or stale values, never "the backdrop at this node's stack
     position", so any spatial read from them is wrong regardless of where the edit sits);
   - edits targeting non-raster layers, empty/over-cap edit lists, non-finite geometry,
     degenerate transforms, or transient negative preview revisions → `'unsupported-construct'`
     (the closed default: everything unproven bails).
   Clipping runs, pass-through groups, group masks/opacity, invisible layers, raster layers
   with any effect stack (edited or not), and pointwise adjustment layers are admissible.
4. **Snap** the padded union to the 256-px raster-history grid via `tileRectsForDirtyRect`
   (single-sourced from `rawTextureTileSnapshot.ts` — no second tile constant) and emit the
   tiles' bounding rect clamped to the document.
5. **Area bail**: if the snapped rect covers more than `INCREMENTAL_FULL_BAIL_RATIO = 0.5` of
   the document, return `'area-over-threshold'` — a scissored replay of most of the canvas
   costs more than the plain path.

### 3. Op spatial classification (`src/engine/ops/opSpatialClass.ts`)

`OP_SPATIAL_CLASS: Record<AdjustmentOpType, OpSpatialClass>` is compile-time exhaustive over
the 60-member op union (the same missing/extra-key guard pattern as `OP_DEFINITIONS_BY_TYPE`).
Classes:

- `pointwise` — output texel reads only its own input texel; includes position-dependent but
  texel-local ops (vignette, halftone, dither, film grain, clouds, lens flare, light leak),
  whose procedural terms are deterministic in position/seed/resolution and therefore replay
  byte-identically under a scissor.
- `spatial` — finite, params-derived `padPx(node, layerSize)`. Gaussian-family pads are
  computed from the real kernel machinery (`gaussianHalf`, `gaussianPyramidPlan`), covering
  the pyramid path's downsample/upsample spread with a conservative `2^levels * (half + 2) + 2`
  per-axis bound.
- `unbounded` — warp-domain or image-proportional reach (twirl, pinch, polar, kaleidoscope,
  lens-*, radial blur, glitch): always a bail on the edited layer's stack and on drawn
  adjustment layers.

Classification is implementation-verified against each op's fragment shader, not guessed from
op names; where the spec's suggested lists disagreed with shader truth, the shader won (see
the lane spec's DEVIATIONS). Misclassifying spatial-as-pointwise is a silent visual bug; the
reverse merely costs a full recomposite — when in doubt, `unbounded`.

### 4. Region replay and scissor space-discipline

No new FBO and **zero new persistent GPU memory**: the replay starts with
`read = cachedComposite` (which aliases `accumulatorA` or `B`) and `write =` the other.
Inside one `withGlState` wrapper (so scissor/framebuffer/program state restores on the error
path):

- enable `SCISSOR_TEST` on `docRect` (Y-flipped to the GL bottom-left origin) for the whole
  chain; scissored clear of `read`; run the existing `renderLayerSequence` **unchanged**;
- the scissor rect is **document-space** and may gate only document-space accumulator work:
  the sequence clear, `drawTextureLayer` target draws, the `adjustmentMix` draw, group and
  clipping-run pool-FBO clears, and the sequence-internal doc-space `copyTexture` calls
  (pass-through group entry/exit copies, the clipping-run clip-base copy). A
  `regionReplayActive` flag makes `copyTexture` keep the scissor **only** during a replay; in
  every other context it still force-disables the scissor so a dirty-rect scissor can never
  truncate a history snapshot (the pre-existing guarantee, now stated conditionally);
- the scissor is **disabled around every `ops.applyLayerEffects` call** (`withScissorDisabled`,
  restoring on the error path): those passes run in **layer** texture space on always-fully-valid
  layer sources and write the cross-frame `layerCache`, so they must always produce full
  frames. Adjustment-layer `ops.applyEffects` stays scissored: it is uncached, runs in
  document space, and only pointwise ops are admitted;
- afterwards, if the final ping-pong result is not the FBO `cachedComposite` points at (odd
  number of draws), one **scissored** copy of `docRect` lands the region back into it.
  `cachedComposite` keeps pointing at the same FBO either way.

**Why the presented frame is fully correct**: out-of-region texels of `cachedComposite` are
written by nothing during the replay — every accumulator write (clear, blend draw, doc-space
copy, copy-back) is scissored, and the carve-out around `applyLayerEffects` writes only
layer-space executor targets. Those texels therefore still hold the previous composite, which
is exactly what a full recomposite would produce there, because the union of all state deltas
since that composite (the pending region edits, mapped, padded, and snapped conservatively)
lies inside `docRect`. In-region texels are recomputed by the byte-identical pass chain
reading only in-region accumulator texels (every admitted construct is pointwise in document
space) and fully-valid layer/mask/selection/LUT resources. A failed replay (exception
mid-chain) calls `invalidate()` before rethrowing, so a partially-written region can never be
served from the cache afterwards.

### 5. Cache-poisoning invariant (the landmine this design is built around)

**No scissored write may ever persist into any cross-frame cache or resource**:
`OpExecutor.layerCache` framebuffers, LUT textures, layer/mask textures, the selection
texture. A region-only result cached as if it were full poisons the next full recomposite
with stale garbage outside the region. Concretely, every `applyLayerEffects` invocation
(layer stacks **and** group effect stacks) either runs scissor-free on fully-valid inputs, or
its construct is not admitted:

- raster-layer stacks: input is the layer source texture, which is always fully valid (the
  scissored drawable writes update the region and retain everything else) → safe under the
  scissor carve-out, cold cache or not;
- group stacks: input is the group's just-composed accumulator, which under a replay is only
  region-valid → **never safe to recompute**, and cache-hit-ness is not decidable in the pure
  planner (the LRU can evict between frames) → any drawn group with an enabled effect bails.
  Groups whose effect list is empty or fully disabled return their source without caching
  (verified in `applyLayerEffects`) and are admissible;
- LUT and selection textures are uploaded via `texImage2D`/`texSubImage2D`, which the scissor
  does not affect.

### 6. Bail ladder (defense in depth)

1. Structural: no cache key match (any `revision` bump, document switch, resize, variant
   change, context restore) → full path, `pendingDirty` consumed.
2. `pendingDirty === 'full'` (any `invalidate()`) → full path.
3. Planner bails (the closed reason union above) → full path.
4. Area threshold → full path.
5. Replay exception → `invalidate()` + rethrow → next composite is full.
6. `ensureCompositeTargets` reallocation and context restore drop/replace pending state — a
   restored context never trusts a pre-loss region.

### 7. Instrumentation (perf evidence surface)

`PerfStats` gains two additive running counters — `fullComposites` / `incrementalComposites` —
fed by `compositeVariant` (cache hits count as neither; they composite nothing), surfaced as
one new PerfHud line ("Composites — N full · M region"). `runBenchmark` semantics are
untouched: it deliberately forces full recomposites per iteration and its iterations count as
full composites.

## Consequences

**Positive**

- A brush stroke recomposites only the affected 256-px tiles' union instead of the whole
  document; on large multi-layer documents the per-move GPU cost becomes proportional to the
  brush, not the canvas.
- Zero new persistent GPU allocations (Lane C's byte-accounting surface is untouched).
- The blend chain, shaders, uniforms, and pass order are byte-identical; the parity canaries
  (`blend.parity.test.ts`) pin them untouched.
- Every readback/export consumer (`composite()`, eyedropper, scopes, thumbnails, agent
  snapshots, Lane B's 16-bit readback) observes a full-document, fully-correct composite after
  any incremental update, because the cached target is whole-frame-correct by the argument
  above — readback paths need no changes and take no partial frames.

**Negative / accepted**

- The admission scan is conservative: documents using group effects, layer styles, spatial
  adjustment layers, or warp-domain ops on the edited layer keep today's full-recomposite
  behavior for every stroke move. That is the deliberate safety posture, not a bug.
- The stroke-end store commit still triggers one full recomposite (revision bump).
- `renderComparison` mode composites both variants and never takes the region path (the
  Before capture thrashes the single-slot cache); comparison-mode painting stays full-cost.
- Two counters widen `PerfStats`; the empty-summary shape changes accordingly (test updated in
  the same commit).

**Deliberately deferred**

- Undo/redo regional invalidation (`restoreDrawableTiles` already carries exact tile rects) —
  stretch item A-3, only after the paint path is green and committed.
- Carrying stroke-commit rects through the store so the stroke-end bump also replays
  regionally (needs a store-visible seam; reported as an honest boundary instead).
- Regional effect-stack recomputation (the effect LRU still recomputes whole layers).

## Compatibility

- Public API unchanged: `render(document, viewport, canvasSize)`, `renderComparison(...)`,
  `composite(document)` keep their signatures; no new public render API.
- `invalidate()` keeps its meaning and stays the default invalidation; all existing callers
  behave identically.
- The blend zero-edit boundary holds: `shaders/blend.ts`, `blendModes.ts`,
  `blendReference.ts`, `blend.parity.test.ts`, and every `GIMP_ALGORITHMS.md` formula are
  untouched.
- Preview documents (negative transient revisions, ARCHITECTURE "transient render revisions")
  are structurally excluded from admission (`revision < 0` bails), preserving the `-1 =
  invalidate()` sentinel convention.
- Serialization, project files, and the automation command surface are untouched (zero parity
  deltas).

## Rollback

One seam: route both region drawable seams back to `bumpLayerSourceRevision` (full
`invalidate()`), or equivalently make `bumpLayerSourceRevisionRegion` delegate to it. With
`pendingDirty` never a region state, `compositeVariant`'s admission branch is dead code and
behavior is bit-for-bit the pre-IMP19 compositor. The pure modules and counters can remain
inert or be deleted independently.

## Evidence

Verified at authoring time on branch point `c5e7ff4` (all cited anchors re-checked in-tree):
the whole-frame cache and full replay (`Compositor.ts` `compositeVariant`/`invalidate`), the
rect-discarding bump (`bumpLayerSourceRevision`), the two scissored drawable seams already
carrying caller rects, the effect LRU + `markLayerStale` contract (`executor.ts`), the
256-px tile grid (`rawTextureTileSnapshot.ts`), `copyTexture`'s unconditional scissor-disable,
`applyLayerEffects`' empty-stack early return (returns source, caches nothing), and the
transient negative preview-revision convention (`layerBlendPreview.ts`).

Test evidence shipped with the lane (mock-GL; vitest has no real GPU):

- `compositeDirtyRegion.test.ts` — mapping under offset/scale/rotation/quad, source-space pad
  ordering, every bail reason reachable, tile snapping agrees with `tileRectsForDirtyRect`,
  area-threshold edges, multi-edit unions, mask-kind edits.
- `opSpatialClass.test.ts` — runtime exhaustiveness against `OP_DEFINITIONS`, per-class spot
  checks, finite and monotone pads (including across the Gaussian pyramid crossover).
- `Compositor.incrementalComposite.test.ts` — scissor enabled exactly during the replay and
  restored after (including the throw path), the `applyLayerEffects` carve-out, region bumps
  advancing `contentGeneration`/`sourceRevisions` but not `cachedRevision`, `pendingDirty`
  consumed on every composite, the scissored copy-back targeting the cached FBO,
  `runBenchmark` still invalidating per iteration, and `copyTexture`'s replay-conditional
  scissor gating.

**Owner measurement methodology (post-merge, real GPU):** open a many-layer document (>= 8
layers, >= 4000×3000), enable View ▸ Show Performance HUD, paint a continuous stroke, and read
the Frame/Avg lines before vs. after this change; the new "Composites" line must show the
region counter advancing during the stroke (and the full counter advancing on stroke end),
proving the incremental path engaged. Run the HUD benchmark button before/after to confirm the
forced-full benchmark numbers are unchanged (constraint: `runBenchmark` measures the full
path by design). Zero-visual-change spot check: brush strokes on documents exercising masks,
clipping runs, pass-through groups, and pointwise adjustment layers, comparing against a
forced-full composite (toggle any layer's visibility twice to force one) — owner call A-2
tracks whether this becomes a Playwright screenshot canary.

## Evidence Limitations

- No real GPU in vitest: scissor semantics (`clear`/draw gating), LINEAR-filter bleed, and
  driver behavior are modelled in mock-GL tests, not executed. The GLSL runtime-only risk
  playbook applies; the owner's in-browser methodology above is the closing evidence.
- No performance numbers are claimed in this ADR: the perf infrastructure records counters and
  frame times, and the owner's post-merge run produces the before/after measurements. Nothing
  here fabricates results.
- The zero-visual-change property for admitted constructs rests on the invariant argument in
  §4/§5 plus mock-GL state assertions; the bail-to-full construction bounds the blast radius
  of any unforeseen construct to "no faster, never wrong".
