# IMP19 Lane A — Incremental compositing (round flagship, engine core)

## Read first
`AGENTS.md` (the binding contract), then PLAN.md's IMP19 section (the authoritative round
record; the orchestrator appends it at round open), then `.codex/imp19-common.md` **if present**
(the round contract binds this spec; nothing below may contradict it), then
`docs/agents/spec-authoring.md` (spec-then-falsify; deviations recorded in THIS file) and
`docs/agents/gpu-op-recipe.md` (GLSL/alpha pitfalls; runtime-only shader failures).
`GIMP_ALGORITHMS.md` is the authoritative math reference — **this lane changes no blend math**.

**Your first task is re-verification.** Every file:line anchor below was verified on 2026-08-06
at spec-authoring time against main (`a3b2df7` era). Open every cited file, confirm the finding
still holds on your branch point, and record drift as dated `> **DEVIATION (implementation,
YYYY-MM-DD): …**` blockquotes in the DEVIATIONS section before writing code.

## Why this lane exists (measured surface, verified 2026-08-06)
The document composite is all-or-nothing. `Compositor.compositeVariant`
(`src/engine/Compositor.ts:808-844`) holds exactly one whole-document cache keyed
`(documentId, revision, variant, width, height)`; on any miss it clears an accumulator and
replays `renderLayerSequence(roots)` (`:833-834`, `:1768-1797`) — every visible layer drawn
fullscreen at document resolution, bottom to top. Every content edit funnels into
`bumpLayerSourceRevision` (`:2488-2492`), which **discards the edit's geometry** and calls the
full `invalidate()` (`:907-910`, sets `cachedRevision = -1`). During a brush stroke the render
loop (`src/ui/canvas/CanvasView.tsx:2540-2583`, rAF gated by `dirtyRef`) therefore replays the
entire blend chain on every pointer move.

The pieces around that gap are already in place:
- **The stroke's dirty rect already reaches the compositor.** `applyStrokeCoverage`
  (`src/ui/canvas/hooks/useCanvasInteraction.ts:1129-1170`) computes
  `combinedStrokeDirtyRect(strokes)` and hands it to
  `Compositor.applyCoverageRegionToDrawable` (`Compositor.ts:1337-1412`), which already does a
  **scissored** dirty-rect write into the layer texture (reused `coverageStrokeTexture`,
  `texSubImage2D` per move). `applyImageRegionToDrawable` (`:1474+`) is the same seam for
  clone/heal/blur-brush/smudge/region fills. The rect is then thrown away at `:1411`.
- **Per-layer effect-stack results are cached** (IMP17-C): `OpExecutor.layerCache`
  (`src/engine/ops/executor.ts:74-165`, byte-budgeted LRU; `markLayerStale` `:285`) means
  unchanged layers skip their effect passes — but their **blend passes still run fullscreen**.
- **Tile geometry exists** (IMP17-C): `RASTER_HISTORY_TILE_SIZE = 256` and
  `tileRectsForDirtyRect()` (`src/engine/gl/rawTextureTileSnapshot.ts:6,25-44`), consumed by
  the undo path (`src/ui/canvas/pixelOps/regionTileHistory.ts:116-118`,
  `Compositor.captureDrawableTiles` `:985-996`).
- **GPU↔CPU blend parity canaries exist** (IMP17-H): `src/engine/blendReference.ts` +
  `src/engine/shaders/blend.parity.test.ts` (four modes, RGBA16F target, modelled
  `PARITY_EPSILON`). They pin the blend math this lane must leave byte-identical.
- **Perf infrastructure exists**: `src/lib/perfStats.ts` (pure ring buffer),
  `Compositor.getPerfStats()`/`runBenchmark()` (`Compositor.ts:763-802`), bridged at
  `CanvasView.tsx:2439-2443` (typed `src/state/editorStore.ts:314`) into
  `src/ui/canvas/PerfHud.tsx` (benchmark button `:62-70`). `scripts/stats.ts` is a
  feature-count generator, **not** perf — do not touch it.

## Goal
Dirty-region invalidation for the human paint path: a brush stroke recomposites **only the
affected 256-px tiles' union region**, behind the existing render entry point
(`render`/`composite` signatures frozen), with **zero visual change** and
adjustment/group/mask/clipping/selection scoping semantics preserved exactly. Every case the
design cannot prove correct **bails to today's full recomposite** — bail-to-full is the
correctness escape hatch everywhere, so zero-visual-change holds by construction.

**ADR REQUIRED, first deliverable:** `docs/adr/0016-incremental-compositing.md` (0016 verified
as the next free number; `docs/adr/` ends at 0015). Follow the ADR 0012 house structure
(Status / Context / Decision / Consequences / Compatibility / Rollback / Evidence / Evidence
Limitations). Write it before code; it is the lane's contract. It must state: the admission
gates, the scissor space-discipline, the cache-poisoning invariant (constraint 6), the bail
ladder, tile-geometry reuse, the zero-visual-change argument, and rollback (= route region
invalidation back into `invalidate()`; one seam).

## Constraints (numbered — each is a behavior you could plausibly break without noticing)
1. **Zero blend-math change.** No edit to `src/engine/shaders/blend.ts`, `blendModes.ts`,
   `blendReference.ts`, `blend.parity.test.ts`, or any formula `GIMP_ALGORITHMS.md` governs.
   The parity canary must stay green **untouched** — if your change makes it fail, your change
   is wrong.
2. **Zero visual change.** The incremental path must produce byte-identical composites to the
   full path for every admitted case; every non-admitted case takes the full path. Scoping
   semantics preserved exactly: `adjustmentScope` backdrop/parent-group/clipping-base
   (`drawAdjustmentLayer` `:2013-2051`), clipping-run isolation (`drawClippingRun`
   `:1824-1889`), pass-through groups (`drawGroup` `:1905-1919`), mask × opacity, selection
   clip (`selectionClip` `:2361-2399`), and the perspective-quad transform.
3. **Behind the existing render entry point.** `render(document, viewport, canvasSize)`,
   `renderComparison(...)`, and `composite(document)` keep their signatures. No new public
   render API. Every existing `composite()` consumer (eyedropper, readbacks,
   `captureCompositeSample`, thumbnails, agent snapshots) must observe a full-document,
   fully-correct composite after any incremental update.
4. **`invalidate()` keeps its meaning.** Full invalidation stays available and stays the
   default for every mutation that does not carry a rect (upload, clear, flip/rotate, warp,
   mask create/apply, effect-cache invalidation, context restore). Only the two
   region-carrying drawable seams (`applyCoverageRegionToDrawable`,
   `applyImageRegionToDrawable`) may record a region instead. `contentGeneration` must still
   bump on region edits (the comparison capture key at `:739` depends on it), and
   `sourceRevisions` + `ops.markLayerStale` must still advance for the edited layer (the
   effect-stack cache key at `executor.ts:97` depends on it).
5. **Scissor space-discipline.** The replay scissor rect is **document-space**. It may gate
   only document-space accumulator work (the sequence clear, `drawTextureLayer` target draws,
   the `adjustmentMix` draw, group/clipping-run pool-FBO clears and doc-space copies). It must
   be **disabled around every `ops.applyLayerEffects` call** — those passes run in **layer**
   texture space and also write the cross-frame `layerCache`. Use the `withGlState` idiom
   (`:2323-2351`) so state always restores on the error path.
6. **Cache-poisoning invariant (the landmine).** No scissored write may ever persist into any
   cross-frame cache or resource: `OpExecutor.layerCache` framebuffers, LUT caches, layer/mask
   textures, the selection texture. A region-only result cached as if it were full poisons the
   next full recomposite with stale garbage outside the region. Concretely: any
   `applyLayerEffects` invocation (layer stacks **and group effect stacks**, `:1932`, `:2068`)
   either runs scissor-free on full valid inputs, or its construct is not admitted.
7. **No new persistent GPU memory.** Do not add a third document-sized accumulator: at the
   Print preset an RGBA16F doc target is ~160 MB. The suggested design reuses the existing
   `accumulatorA/B` ping-pong plus a scissored region copy (see design). If you deviate into
   any new persistent allocation, flag it prominently for Lane C (GPU byte admission).
8. **`runBenchmark` semantics unchanged.** It deliberately forces full recomposites
   (`invalidate()` per iteration, `:774-802`) — that is its documented meaning. Do not make it
   measure the incremental path; do not change its constants.
9. **Perf evidence uses existing infrastructure only.** Additive `PerfStats` counters + one
   PerfHud line (see design §Instrumentation) — no new benchmark harness, no invented numbers,
   no dev-server runs by this lane. The ADR's Evidence section records the measurement
   *methodology* for the owner's post-merge run, not fabricated results.
10. **Entry-chunk byte discipline.** The engine is on the eager entry path by design
    (AGENTS.md IMP13 guardrail). Keep the additions lean (small pure modules, no lookup tables
    beyond one `Record<AdjustmentOpType, …>`); `scripts/check-bundle-budget.ts` constants are
    Lane F's territory and must not be touched.
11. **Purity split.** All geometry/admission logic is pure (`src/engine/compositeDirtyRegion.ts`,
    no GL, no DOM): closed unions, integer tile math, frozen outputs. The Compositor consumes a
    computed plan; it does not re-derive policy inline.
12. **Tile geometry is single-sourced.** Reuse `RASTER_HISTORY_TILE_SIZE` and
    `tileRectsForDirtyRect` from `src/engine/gl/rawTextureTileSnapshot.ts` — do not mint a
    second tile constant or a parallel snapping routine.
13. **Context loss/dispose.** New state must reset correctly through `ensureCompositeTargets`
    resize (`:2450-2481`), `invalidate()`, `dispose()`, and the CanvasView context-restore path
    (raw GPU checkpoint restore); a restored context must never trust a pre-loss pending
    region.
14. **Copy conventions bind** any new user-facing string (PerfHud line: sentence case, no
    trailing period on single-sentence tooltips). This lane adds no menu items, no commands,
    no dialogs.

## Verified-premise notes (falsification record, 2026-08-06)
- **"Full recomposite on every edit" — PARTIAL.** True at the blend-chain level (the lane's
  reason to exist), but three reuse layers already exist and the design must compose with
  them, not replace them: scissored drawable writes (`:1337-1412`), the byte-budgeted
  layer-effect LRU (`executor.ts:74-165`), and the whole-frame cache hit (`:812-821`). The
  redesign is therefore *"add a region-carrying invalidation beside `invalidate()` and consume
  it in `compositeVariant`"* — not "introduce caching".
- **"Tile infrastructure exists (IMP17-C)" — HOLDS.** `rawTextureTileSnapshot.ts:6,25-44`; the
  same 256-px grid should snap composite dirty regions (constraint 12).
- **"Blend parity canaries exist and must stay green" — HOLDS.**
  `blendReference.ts` + `shaders/blend.parity.test.ts`; pixel assertions need a real GPU, the
  source-pin/epsilon assertions run in Node.
- **"ADR 0016 is next" — HOLDS.** `docs/adr/` ends at `0015-mcp-companion-endpoint.md`.
- **"Stats/bench infra exists" — HOLDS** (see the last bullet of *Why this lane exists*).
  `scripts/stats.ts` is unrelated (feature counts).
- **Stroke-time revision behavior (design-critical, re-verify on your branch):** per-move paint
  goes bridge-direct (`resourceBridge.applyCoverageRegion`, `useCanvasInteraction.ts:1106`) and
  does **not** bump `document.revision`; today's per-move recomposite is forced purely by
  `invalidate()` inside `bumpLayerSourceRevision`. So with a region-carrying bump the
  mid-stroke cache key still matches (`cachedRevision === document.revision`) and admission is
  decidable. The stroke-end store commit bumps `revision` → one full recomposite per stroke
  end (acceptable; see §Stretch for carrying commit rects).
- **Adjustment-on-backdrop effects are uncached** (`drawAdjustmentLayer` calls
  `ops.applyEffects`, not `applyLayerEffects`, `:2031`) — so scissoring them cannot poison a
  cache (constraint 6 concerns `applyLayerEffects` only), and pointwise backdrop adjustments
  are admissible under a global replay scissor.
- **Engine unit tests run against hand-rolled mock GL** (`Compositor.gpuState.test.ts`
  pattern, `vi.fn` stubs) — there is no real GPU in vitest. Plan tests accordingly.

## Suggested design (explicitly *suggested* — deviate with justification, recorded as dated blockquotes below)

### Seam
- `Compositor` gains `private pendingDirty: 'full' | DocDirtyState | null` where
  `DocDirtyState` is the pure module's union-of-edits value. `invalidate()` additionally sets
  `pendingDirty = 'full'` (semantics otherwise untouched). New private
  `bumpLayerSourceRevisionRegion(layerId, kind, rect)` — called **only** from
  `applyCoverageRegionToDrawable` (`:1411`) and `applyImageRegionToDrawable` — advances
  `sourceRevisions`, calls `ops.markLayerStale`, bumps `contentGeneration`, unions the edit
  into `pendingDirty` (unless already `'full'`), and **does not** reset `cachedRevision`.
- `compositeVariant` admission branch, checked before the existing cache-hit return: if the
  cache key matches exactly (`cachedComposite` present, same doc id/revision/variant
  `'full'`/w/h) **and** `pendingDirty` is a region state, compute the plan (below); execute a
  region replay on `plan.mode === 'region'`, else fall through to the full path. `pendingDirty`
  is consumed (nulled) on **every** composite, full or regional.

### Pure planning module — `src/engine/compositeDirtyRegion.ts`
```ts
export interface DrawableRegionEdit { layerId: string; kind: 'layer' | 'mask';
  rect: { x: number; y: number; w: number; h: number } } // layer-local pixels
export type IncrementalCompositePlan =
  | { mode: 'full'; reason: IncrementalBailReason }
  | { mode: 'region'; docRect: { x: number; y: number; w: number; h: number } } // tile-snapped
export function planIncrementalComposite(document: Document,
  edits: readonly DrawableRegionEdit[]): IncrementalCompositePlan
```
Closed `IncrementalBailReason` union (suggested: `'layer-missing'`, `'own-spatial-unbounded'`,
`'styles-active'`, `'ancestor-group-effects'`, `'backdrop-spatial-adjustment'`,
`'area-over-threshold'`, `'unsupported-construct'`). Steps:
1. **Map** each edit's layer-local rect to a document-space AABB through the layer transform
   (offset / rotation / perspective quad — forward-map the four rect corners with the same
   helpers the compositor uses: `quadCorners`, `layerSourceSize`, `homographyFromRect`), then
   pad +1 px for LINEAR-filter bleed (+2 px when rotated/quaded).
2. **Pad** by the edited layer's own effect-stack spatial reach: for each enabled node,
   `OP_SPATIAL_CLASS[node.type]` (below) yields `pointwise` (0), `spatial` (a finite
   params-derived pad), or `unbounded` (bail). Sum pads through the stack in order.
3. **Admission scan** over the visible graph (respecting `buildLayerSequence` order, from
   `@/model/LayerClipping`): bail to full when (a) any drawn layer has active styles
   (`hasActiveStyles` `:2084-2090` — style internals blur their own scissored intermediates,
   which under a replay scissor would bleed garbage into the region); (b) any **ancestor
   group** of an edited layer has enabled effects (its `applyLayerEffects` result is cached
   from a region-only group accumulator — constraint 6); (c) any adjustment layer that can see
   the edit (backdrop-scoped above it, or scoped to a containing group / clipping run) has a
   non-pointwise op; (d) any construct you have not proven (closed default: bail
   `'unsupported-construct'`). Clipping runs, pass-through groups, group masks/opacity, and
   pointwise adjustment layers are admissible.
4. **Snap** the padded union to the 256-px grid with `tileRectsForDirtyRect` (constraint 12)
   and clamp to the document; emit the tiles' bounding rect as `docRect`.
5. **Area bail**: if `docRect` covers more than `INCREMENTAL_FULL_BAIL_RATIO` (suggested 0.5,
   one named constant) of the document, return full (`'area-over-threshold'`) — a scissored
   replay of most of the canvas costs more than the plain path.

### Op classification — `src/engine/ops/opSpatialClass.ts`
`export const OP_SPATIAL_CLASS: Record<AdjustmentOpType, OpSpatialClass>` — a compile-time
exhaustive Record over the 61-member union (`src/model/AdjustmentNode.ts:1-61`), the same
guard pattern as `OP_DEFINITIONS_BY_TYPE` (`registry.ts:155`). `pointwise` includes
position-dependent but texel-local ops (vignette, gradient-map, color fills); `spatial` carries
`padPx(node, layerSize)` derived from the op's own params (gaussian/box/unsharp radius,
motion-blur length, high-pass radius, glow size, oil-paint radius…); whole-image or
warp-domain ops (polar-coords, kaleidoscope, twirl, ripple, waves, pinch, lens-*, clouds,
glitch, tilt-shift…) are `unbounded`. When in doubt, classify `unbounded` — misclassifying
spatial-as-pointwise is a silent visual bug; the reverse merely costs a full recomposite.

### Region replay (inside `compositeVariant`)
No new FBO (constraint 7): start the replay with `read = cachedComposite` (it aliases
`accumulatorA` or `B`), `write =` the other. Enable `SCISSOR_TEST` on `docRect` for the whole
chain (with the layer-space carve-out of constraint 5 around `applyLayerEffects`), scissored
`clear` of `read`, run the existing `renderLayerSequence` **unchanged**, and afterwards: if the
final ping-pong result is not the FBO `cachedComposite` points at, do one **scissored** copy of
`docRect` back into it. Out-of-region texels of `cachedComposite` are preserved by the scissor
throughout, so the presented/readback texture is full-document correct. Disable scissor before
`present`. Wrap the whole replay so scissor state cannot leak on an exception (`withGlState`
idiom). Blend math, pass order, and uniforms are byte-identical — only the fragment coverage
shrinks.

### Instrumentation (the perf-evidence surface)
Additive fields on `PerfStats` (`src/lib/perfStats.ts:14-24`): running counters
`fullComposites` / `incrementalComposites` (+ optionally `lastCompositeMode`), fed by the
Compositor, surfaced as **one** new PerfHud line. `runBenchmark` untouched (constraint 8).
ADR Evidence section: the owner's methodology — PerfHud avg/last ms while brushing a
many-layer document, before/after, plus the counters proving the incremental path engaged.

### Stretch (only if the core lands cleanly; separate commits)
- **Undo-path regions:** `restoreDrawableTiles` (`:989-996`) already receives exact tile
  rects; route them through `bumpLayerSourceRevisionRegion` so stroke undo/redo is also
  regional. Same admission plan; zero new geometry. (Note: undo of a brush stroke on a layer
  mask has a known pre-existing defect on the tile-diff path — `.codex/imp17-c-undo-bytes.md`
  §D9; do not let the stretch entangle with that fix.)
- **Stroke-commit rects:** carry the stroke's final rect through the store commit so the
  stroke-end revision bump also replays regionally. Requires a store-visible seam — skip
  unless trivial; report the honest boundary instead.

## File ownership
**OWNED SURFACE (this lane may edit):**
- `docs/adr/0016-incremental-compositing.md` (new — first deliverable)
- `src/engine/Compositor.ts` — the seam + replay (**predicted-conflict file**: Lane C wires
  GPU byte admission through engine allocation seams, and Lane D's quick mask may touch
  selection-sync/paint entry points. Function-level ownership: this lane owns
  `compositeVariant` / `invalidate` / the two region drawable methods / the replay; additive
  edits, never reformat shared code.)
- `src/engine/compositeDirtyRegion.ts` (+ `.test.ts`) — new pure module
- `src/engine/ops/opSpatialClass.ts` (+ `.test.ts`) — new classification Record
- `src/engine/Compositor.incrementalComposite.test.ts` — new mock-GL test
- `src/lib/perfStats.ts` (+ test additions) — additive fields only
- `src/ui/canvas/PerfHud.tsx` — one additive line only
- `docs/ARCHITECTURE.md` — ONE append-shaped subsection in the rendering/compositor section

**Zero-edit boundaries:** `blendReference.ts`, `shaders/blend.ts`, `blend.parity.test.ts`,
`GIMP_ALGORITHMS.md`, `src/engine/gl/rawTextureTileSnapshot.ts` (import-only),
`src/engine/ops/executor.ts` (consume `markLayerStale` as-is; if you truly need an executor
change, minimal + prominently flagged), `ResourceManager.ts`, `scripts/check-bundle-budget.ts`,
`scripts/stats.ts`, `MenuBar`/keymap/command manifest (no new commands → no regeneration, no
parity rows), `src/state/editorStore.ts` and `useCanvasInteraction.ts` (the existing bridge
already carries the rect), `PLAN.md`, `CHANGELOG.md`,
`src/lib/automation/agentCommandParityDecisions.ts` (orchestrator-owned; this lane expects
**zero parity deltas** — say so in the report).

## Acceptance (this round's posture)
`npm run typecheck` MUST be clean from your worktree before the final commit. You MAY run
scoped vitest on **your own new test files only** (e.g. `npx vitest run
src/engine/compositeDirtyRegion.test.ts src/engine/ops/opSpatialClass.test.ts
src/engine/Compositor.incrementalComposite.test.ts`). Do NOT run the full suite, Playwright,
builds, or dev servers; never `npm install`. No command-surface change → `automation:manifest`
/ `agent-kit` regeneration is expected to be a provable no-op (skip it and record the proof).
WRITE these tests (run scoped where the harness allows):
- `compositeDirtyRegion.test.ts` — rect mapping under offset/rotation/quad (corner cases: 90°,
  quad corners), filter padding, spatial-pad accumulation, every bail reason reachable,
  tile snapping agrees with `tileRectsForDirtyRect` (same grid, same clamps), area-bail
  threshold edges, multi-edit union, mask-kind edits.
- `opSpatialClass.test.ts` — runtime exhaustiveness against `OP_DEFINITIONS` (every registered
  type classified), spot checks: gaussian-blur/motion-blur/oil-paint/high-pass/glow spatial
  with finite pads; curves/levels/hue-saturation/vibrance/vignette/gradient-map pointwise;
  polar-coords/kaleidoscope/clouds/glitch/tilt-shift unbounded; every `padPx` finite and
  monotone in its radius param.
- `Compositor.incrementalComposite.test.ts` (mock-GL, `Compositor.gpuState.test.ts` pattern) —
  scissor enabled exactly during the replay and restored after (including the throw path);
  scissor disabled around `applyLayerEffects`; region edits bump `contentGeneration` and
  `sourceRevisions` but not `cachedRevision`; `invalidate()` still forces the full path;
  pendingDirty consumed on every composite; final scissored copy-back targets the cached FBO;
  `runBenchmark` still calls full `invalidate()` per iteration.
- `perfStats` additions — counters accumulate and reset correctly; existing fields unchanged.

## Report (final message)
(1) status per work item (ADR / pure module / classification Record / seam / replay /
instrumentation / stretch: shipped / deviated / dropped + why); (2) DEVIATIONS summary, also
recorded as dated blockquotes below; (3) parity-decision deltas (expected: **none**); (4)
proposed CHANGELOG `[Unreleased]` entry text (the orchestrator applies it); (5) files touched;
(6) typecheck + scoped-vitest results. Lane-specific numbers: the shipped bail-reason union,
the pointwise/spatial/unbounded counts over the 61 ops, the area-bail ratio, and the measured
`docRect` behavior in your mock-GL tests (tile-snapped sizes for a sample stroke).

## DEVIATIONS

### Anchor re-verification (2026-08-06, spec authoring, before any implementation)
- `compositeVariant` cache + full replay: `Compositor.ts:808-844`; `invalidate()` `:907-910`;
  `bumpLayerSourceRevision` `:2488-2492` (rect discarded). Confirmed.
- Scissored drawable writes with caller-supplied rects: `applyCoverageRegionToDrawable`
  `:1337-1412`, `applyImageRegionToDrawable` `:1474+`; caller rect from
  `combinedStrokeDirtyRect` (`useCanvasInteraction.ts:1147`). Confirmed.
- Effect-stack LRU with byte budget + `markLayerStale`: `executor.ts:74-165,285`; cache key
  embeds `sourceRevision` + selection-clip key (`:97`). Confirmed.
- Tile geometry: `rawTextureTileSnapshot.ts:6` (`RASTER_HISTORY_TILE_SIZE = 256`), `:25-44`
  (`tileRectsForDirtyRect`). Confirmed shared with undo (`regionTileHistory.ts:116-118`).
- Parity canary: `shaders/blend.parity.test.ts` (four modes; GPU-gated pixel assertions).
  Confirmed.
- Perf surface: `perfStats.ts:14-24`, `Compositor.ts:763-802`, bridge `CanvasView.tsx:2439-2443`,
  `editorStore.ts:314`, `PerfHud.tsx:62-70`. Confirmed.
- ADR numbering: `docs/adr/` ends at 0015 → 0016 free. Confirmed.
- Mock-GL test pattern: `Compositor.gpuState.test.ts` (vi.fn GL stubs; scissor state modelled).
  Confirmed.

### Implementation deviations

> **DEVIATION (implementation, 2026-08-06): the op union has 60 members, not 61.**
> `src/model/AdjustmentNode.ts` lines 2–61 hold 60 union members (line 1 is the type header);
> `grep -c "^  | '"` = 60. `OP_SPATIAL_CLASS` is exhaustive over 60 ops, and the report's
> pointwise/spatial/unbounded counts sum to 60.

> **DEVIATION (implementation, 2026-08-06): effect-stack pads are applied in SOURCE space,
> before the doc-space mapping — not after, as the spec's step order (map, then pad) implies.**
> Effects run in layer texture space (`applyLayerEffects` passes `source.width/height`), so a
> 10-px gaussian on a layer displayed at 4× reach 40 document px. Padding the mapped doc AABB
> by the raw param value under-covers scaled layers. `planIncrementalComposite` expands the
> source rect by (stack pad + 1 texel LINEAR bleed), maps the expanded corners, then adds 1
> doc px of rasterization slack — strictly conservative for every scale/rotation/quad.

> **DEVIATION (implementation, 2026-08-06): admission scan is broader than the spec's (b)/(c).**
> (b) ANY drawn isolated group with an enabled effect bails (`'ancestor-group-effects'`), not
> only ancestor groups of the edit: `groupEffectSourceKey` may be unchanged for a non-ancestor
> group, but the byte-budgeted LRU (`executor.ts` `evictLayerCache`) can have evicted its
> entry, and a cold recompute would then run on the group's region-only accumulator and CACHE
> the poisoned result (constraint 6). Cache-hit-ness is not decidable in the pure planner, so
> the closed rule bails. Groups with zero enabled effects are admissible (`applyLayerEffects`
> returns the source uncached for an empty enabled list — verified at `executor.ts:87-93`).
> (c) ANY drawn adjustment layer with a non-pointwise op bails
> (`'backdrop-spatial-adjustment'`), not only ones that "can see the edit": during a replay
> the out-of-region texels of the read accumulator hold the PREVIOUS FINAL composite (or
> stale ping-pong garbage), not the backdrop-at-that-stack-position, so a spatial op below
> the edit would still convolve wrong neighbours into in-region output.

> **DEVIATION (implementation, 2026-08-06): op classification follows shader truth where the
> spec's suggested lists disagreed.** Every fragment shader was read. Reclassified
> pointwise (sample only their own texel; procedural terms deterministic in
> position/seed/resolution): `halftone` (own-luma dot mask, no neighbour reads), `clouds`,
> `film-grain`, `dither`, `lens-flare`, `light-leak` (procedural overlays reading only vUv).
> Reclassified spatial with finite, param-derived pads: `ripple`/`waves` (displacement <=
> `amplitude` px per axis), `tilt-shift` (gaussian(blur) + pointwise positional mix — bounded
> by the blur kernel, not whole-image), `chromatic-aberration` (<= `amount` px),
> `scanlines` (<= `rgbOffset` px), `emboss` (<= `depth` px), `pixelize`
> (<= max block edge), `spread` (<= max amount), `oil-paint` (<= radius). Kept unbounded:
> `glitch` (band offset is 0.15 x image WIDTH — image-proportional), `radial-blur`
> (displacement proportional to distance from centre), `twirl`, `pinch`, `polar-coords`,
> `kaleidoscope`, `lens-distortion`, `lens-correction`.

> **DEVIATION (implementation, 2026-08-06): `copyTexture` gains a replay-conditional scissor
> gate.** The pre-existing `copyTexture` unconditionally disables SCISSOR_TEST ("a dirty-rect
> scissor must never turn it into a partial history snapshot", `Compositor.ts:2237-2259`).
> But constraint 5 sanctions gating the sequence-internal doc-space pool copies (pass-through
> group entry/exit `copyTexture` calls, the clipping-run clip-base copy), and WITHOUT gating
> them the pass-through exit copy (`copyTexture(result.texture, target.texture)`) would write
> pool-garbage out-of-region texels into an accumulator, destroying the out-of-region
> invariant the copy-back depends on. A private `regionReplayActive` flag keeps the scissor
> only while `compositeRegion` runs; every other copy still force-disables it. During a
> replay, `copyTexture` is reachable only from the sequence's doc-space pool copies (verified:
> layer styles bail; the executor uses its own copy; readbacks never run inside
> `compositeVariant`).

> **DEVIATION (implementation, 2026-08-06): admission additionally requires
> `document.revision >= 0`.** Preview documents (layer-blend / effect-solo / look-preset
> hovers) render with transient NEGATIVE revisions (`layerBlendPreview.ts`; `-1` is reserved
> for `invalidate()`). A negative-revision doc could match the cache key while pending region
> edits exist; the planner refuses (`'unsupported-construct'`) so previews always take the
> full path.

> **DEVIATION (implementation, 2026-08-06): `perfStats.test.ts` empty-summary expectation
> updated.** The existing test asserts the empty `summarizePerf` shape with exact `toEqual`;
> the two additive counters (`fullComposites`/`incrementalComposites`) necessarily appear in
> that shape. The expectation gains the two zero fields — a shape-completion, not an
> assertion weakening; all other existing expectations are untouched.

> **DEVIATION (implementation, 2026-08-07): stretch A-3 (undo-path regional invalidation)
> does not engage under the current store contract — dropped with the honest boundary.**
> `commitCompletedResourceCommand` (`src/state/editorStore.ts:3484+`) wraps BOTH undo and redo
> of a raster tile command as `restoreDrawableTilesChecked(...)` followed by
> `bumpCurrentDocument(...)`: every undo/redo advances `document.revision`. The incremental
> admission requires `cachedRevision === document.revision`, so a region recorded by the tile
> restore would be consumed unused by the guaranteed cache-miss full composite. Making undo
> regional needs a store-visible seam proving "this revision bump carries exactly these tile
> rects and nothing else" — the same seam the spec's stroke-commit stretch bullet says to skip
> unless trivial (it is not: `bumpCurrentDocument` is shared by every resource command).
> Routing `restoreDrawableTiles`/`restoreDrawableTilesChecked` through the region seam anyway
> would be dead bookkeeping on the undo path and an UNPROVEN admission on any non-bumping
> caller (agent transactional restores), so both keep full `bumpLayerSourceRevision`.

> **DEVIATION (implementation, 2026-08-06): degenerate/off-document mapped edits bail rather
> than no-op.** An edit whose padded doc rect misses the document entirely (fully off-canvas
> layer) technically changes nothing visible; the plan vocabulary has no no-op mode, so it
> returns full (`'unsupported-construct'`). Rare and merely conservative.

