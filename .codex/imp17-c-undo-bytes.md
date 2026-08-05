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
(record here)
