# IMP17 Lane C — byte-bounded undo & GPU caches (sweep B1 + checkpoint riders; flagship)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B1, §B7 riders.

## Owned surface — SHARED-FILE CONTRACT with Lane B (running in parallel)
You OWN: the non-paint undo commit sites in `useCanvasInteraction.ts` and `CanvasView.tsx`
(grep `8 * 2` — the sweep counted 14 sites; re-verify, IMP16 added more),
`Compositor.applyImage` + a new `applyImageRegion`, `OpExecutor.layerCache` store/eviction in
`src/engine/ops/executor.ts`, `documentTabs.ts` (`estimateDocumentSessionBytes`),
`tileStore.ts`, `useDocumentIO.ts`, history command types for region diffs. Lane B OWNS (do
not touch): `runPicker`, rect-cache/gBCR sites, `previewDocument` scheduling,
`invalidateLayer`/`markLayerStale` in executor.ts, MenuBar/ToolOptionsBar/LayersPanel/
HistoryPanel, `redoCommand` disposal. Never refactor shared imports/types broadly; additive
edits in shared files only.

## Work items (re-verify anchors first — IMP16 D rewrote the transform commit path)
1. **Tile-diff undo, in this order** (order is load-bearing, from adversarial verification):
   a. clone/heal — genuine drop-in for the shipped tile-diff paint path.
   b. an `applyImageRegion` seam in Compositor BEFORE converting blur/sharpen/smudge: they
      call `applyImage(..., replace=true)` — a fullscreen pass rewriting the whole layer from
      an 8-bit readback; a naive tile diff would leave out-of-stroke pixels 8-bit-quantized
      on undo. Region-scope the rewrite first, then tile-diff those three.
   c. bucket + selection fills via selection bounds.
   d. SKIP gradient (full-layer by nature) and liquify — record as documented exclusions.
   Today each site pins two full-layer RGBA16F textures per gesture: 24 MP ⇒ undo depth 1 and
   a 384 MB command that trips the 512 MiB tab-switch gate.
2. **Cap `OpExecutor.layerCache`**: the genuinely unbounded VRAM store (one persistent
   full-layer FBO per effected layer, retained for background tabs). Byte/LRU eviction; add a
   `cacheUnits` term to `estimateDocumentSessionBytes` so the tab gate stops under-counting.
3. **Checkpoint riders** (same file surface): indexed loop in `tileFingerprint`;
   `sourceRevisionFor` change filter with `tiles: undefined` retention; gate
   `captureResourceSnapshot` (the dominant 16 B/px readback) on the same revision map.
4. Byte-accounting unit tests over the commit-site estimator (written, unrun). Undo must
   restore bit-exact pixels inside AND outside stroke bounds — write the pixel test even
   though it runs later. `consumesFreshCanvas` + resource-command lifecycle tests: never
   weakened.
5. History depth/memory user preference: SKIPPED this round (owner-gated rider not exercised).

## DEVIATIONS

### D1. Anchor drift (re-verified against the current tree, pre-implementation)
- `useCanvasInteraction.ts` is at **`src/ui/canvas/hooks/useCanvasInteraction.ts`** (brief cites the
  pre-split path); `documentTabs.ts` is at **`src/lib/documentTabs.ts`**, not `src/state/`.
- The `8 * 2` commit-site count is **still exactly 14** (7 + 7) — IMP16 D's transform work went
  through `commitDocumentChange`/`commitCompletedDocumentResourceCommand`, which never used this
  estimator, so the count did **not** grow. Every line number moved:
  - `useCanvasInteraction`: 1471/1569/1630/1753/1814/2145/1233 → **1322/1560/1658/1719/1842/1903/2545**
  - `CanvasView`: 4425/4568/4727/4873/5003/5150/5255 → **4691/4834/4993/5139/5269/5416/5521**
- `Compositor.applyImage` is `applyImageToDrawable`, declared at **1411** (the brief's `:1422` is its
  dimension guard); the fullscreen paint-image shader is at **:456**, as cited.
- `OpExecutor.layerCache` is at **executor.ts:70**, not `:67`.

### D2. Which of the 14 sites converted, and why the rest did not
Converted (spec order, unchanged): **clone/heal** → **`applyImageRegion` seam** → **blur/sharpen +
smudge** → **bucket fill, Cut pixels, selection fills (Content-Aware / Smooth)**. Six sites.
- **Skipped by spec:** gradient (full-layer by nature) and liquify — documented exclusions.
- **Left alone deliberately:** the three reviewed-spatial transactions (Content-Aware Fill via
  `commitSpatialContentAwareFillResourceTransaction`, Opaque cover, Regional Blur), the whole-layer
  CPU-filter transaction, and Match colour. The first three are fail-closed reviewed-mask commit
  paths whose integrity helpers verify a **whole-layer** readback against an expected buffer; the
  last two are whole-layer by construction. None is in the spec's ordered list, and converting a
  fail-closed transaction was out of scope for a verification-waived round.
All 14 sites (converted or not) now compute their fallback estimate through one
`fullLayerHistoryBytes(w, h)` helper instead of an inline `w * h * 8 * 2`, so the estimator has a
single definition the unit tests can pin.

### D3. The tile path is not unconditionally cheaper — added a byte guard
A retained tile pair is **32 B/px of CPU** (two float32 RGBA readbacks) against **16 B/px of GPU**
for the full-layer pair. For a brush-shaped gesture that is a rounding error, but bucket and
selection fills can cover most of a layer. `regionTilesAreCheaper` therefore keeps the full-layer
fallback once the covered tile area reaches half the drawable, so the worst case is never worse than
before. This guard is not in the spec; it is required for the byte claim to be honest.

### D4. `applyImageRegion` also fixes a live fidelity bug
The seam was specified as a prerequisite for tile-diffing blur/sharpen/smudge. Re-verification showed
it is independently a correctness fix: `applyImage(..., replace=true)` rewrote **every** texel of an
RGBA16F layer from an 8-bit buffer on every frame of those strokes (and once for each selection
fill), so a 300 px stroke silently requantised the whole layer even with today's full-layer undo.
Region-scoping removes that. A gesture that ever falls back to the whole-drawable rewrite records
`wholeDrawableRewrite` on its session and keeps full-layer history, so the two paths never disagree.

### D5. Checkpoint rider `sourceRevisionFor` + `tiles: undefined` retention — **DROPPED**
No sound per-resource change signal exists on the current tree, and this is the crash-recovery path,
where a false "unchanged" silently persists stale pixels. Specifically, `Compositor.sourceRevisions`:
- is **not bumped** by `createMask` (1141), `deleteMaskResource` (1011), or the mask branch of
  `duplicateLayerTexture` (1121-1136), so delete-then-recreate of a mask leaves the counter unchanged
  while the pixels differ;
- is **reset to 1 for every resource** by `restoreResourceSnapshot` (968-980), so a value can repeat
  across a context-loss restore with different content;
- is **deleted** by `disposeLayerResource` (996), so a re-created layer id restarts the counter and
  can climb back onto a previously-saved value.
Making it sound needs a globally-monotone counter inside `bumpLayerSourceRevision` (Compositor's hot
revision function — Lane B's A5 territory this round) plus a generation guard, and the caller is
`src/lib/sessionRecovery.ts`, which is **outside this lane's owned surface**. Recommended as a
follow-up with executable tests. The cheap sound half already ships: `lastSavedDocumentByTab` still
short-circuits an unchanged document wholesale.

### D6. Checkpoint rider `captureResourceSnapshot` gate — implemented on the existing signature
The spec says "gate on the same revision map"; that map is unsound (D5). Instead the autosave now
skips the capture when `resourceCheckpointRef.current.signature` already equals the live
`resourceCheckpointSignature(...)`. This is provably neutral: the context-restore path at
CanvasView:2300-2306 **refuses** any checkpoint whose signature does not match the live tabs, so a
checkpoint already held under this exact signature is precisely as restorable as a fresh one. The
per-tab tiled checkpoints below the gate still run on every tick.

### D7. Files touched outside the OWNED SURFACE list (all additive)
- `src/tools/paint/smudge.ts` — smudge strokes had no dirty-rect bookkeeping (brush strokes do), so
  both the region composite and the tile diff had nothing to scope to. Added an optional `bounds`
  field maintained where `applySmudgeDab` already computes its dab box, plus
  `smudgeStrokeDirtyRect()`. No behaviour change to the smudge math.
- `src/ui/canvas/hooks/interactionTypes.ts` — one optional `wholeDrawableRewrite?: boolean` on
  `ConvolveSession` / `SmudgeSession` (see D4).
- `src/ui/canvas/pixelOps/coverage.ts` — `fillSelectionRegion` now also returns the exact
  selected-pixel bounding box it may have rewritten, so the caller can scope the upload and history.
- `src/state/editorStore.ts` — one **optional** `applyImageRegion?` method on
  `LayerResourceBridge` (existing bridge stubs in tests keep compiling unchanged).
- `src/engine/ops/layerEffectCacheBudget.ts` (new leaf) — the cache budget constant and entry-size
  function, so `executor.ts` and `documentTabs.ts` share one number without either importing the
  other's graph (and without pulling the shader-heavy executor module into `src/lib`).

### D8. Cache accounting is summed, not tracked incrementally
`layerCacheRetainedBytes()` reduces over the map on demand rather than maintaining a running counter.
That deliberately avoids adding bookkeeping to `invalidateLayer` / `invalidateAll`, which Lane B owns
this round: every existing invalidation path stays correct with **zero** edits. The map holds one
entry per effected layer, so the sum is trivially cheap.

The `cacheUnits` term in `estimateDocumentSessionBytes` is derived from the **document model** (one
full-size framebuffer per layer with an enabled effect — raster at source size, groups at document
size), clamped to the cache budget, because the estimator is a pure function of a captured session
and background tabs have no compositor handle.

### D9. Pre-existing defect found while re-verifying the reference implementation — NOT fixed here
The shipped tile-diff **paint** path (`useCanvasInteraction` ~1252-1312, the drop-in template for
this lane) captures its "before" tiles from the gesture backup and its "after" tiles from the live
drawable. For a **mask** target those two resources have different storage: `createMaskTexture`
allocates `RGBA8` (ResourceManager:133-149) while `copyMask` → `copyMaskTexture` → `createLayerTexture`
allocates at `formats.internalFormat`, i.e. `RGBA16F` (ResourceManager:73-89). The pair therefore
never prunes (`rawTextureTilesEqual` compares `storage` first), and undo calls
`restoreDrawableTilesChecked` with `rgba16f-float32` tiles against an `rgba8` mask, where
`assertValidRawTextureTiles` throws *"Raster tile history is incompatible with its restore target."*
So **undoing a brush stroke made on a layer mask appears to throw** on the shipped path.

Not fixed here: the paint commit site is outside this lane's owned surface, the real fix is in the
mask-backup allocation (ResourceManager/Compositor), and it needs an executable regression test this
round cannot run. This lane's new module is **fail-closed** against it — `planRegionTileHistoryFromRects`
refuses any pair whose before/after storage or role disagree and falls back to the full-drawable
snapshot — so bucket fill on a mask is safe. Flagged for the orchestrator as its own item.

### D10. Work item 5 (history depth/memory preference) — skipped, per the spec.
