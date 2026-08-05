# IMP17 Lane B — interaction hot-path waste (sweep DO-NOW 5, 6, 7, 9 + B2)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §A 5/6/7/9, §B2.

## Owned surface — SHARED-FILE CONTRACT with Lane C (running in parallel)
You OWN, in the shared files: `runPicker`/eyedropper path, `getBoundingClientRect` call sites +
rect cache, the `previewDocument` scheduling path, `invalidateLayer`/`markLayerStale` in
`src/engine/ops/executor.ts`, plus all of `MenuBar.tsx`, `ToolOptionsBar.tsx`,
`LayersPanel.tsx`, HistoryPanel, `src/state/history.ts` (`redoCommand` disposal only), selector
subscriptions. Lane C OWNS (do not touch): the non-paint undo commit sites in
`useCanvasInteraction.ts`/`CanvasView.tsx` (the `8 * 2` full-layer estimator sites),
`Compositor.applyImage`/new `applyImageRegion`, executor's `layerCache` store/eviction,
`documentTabs.ts`, `tileStore.ts`, `useDocumentIO.ts`. Never refactor shared imports/types
broadly; additive edits in shared files only.

## Work items (re-verify anchors first — IMP16 C rewrote parts of useCanvasInteraction)
1. **markLayerStale ≠ free**: `bumpLayerSourceRevision` → `invalidateLayer` destroys and
   reallocates a full-layer RGBA16F effect-cache FBO on every pointermove dab (~96 MB
   alloc+free per frame at 4000×3000). Split "stale" from "free": revision-bearing cache key
   already forces recompute; `setSize` reuse exists; `''` key sentinel is safe. ~15 lines +
   unit test (written, unrun).
2. **Eyedropper tile readback**: `runPicker` reads back the full composite (hard-fails above
   ~11,585 px via MAX_RGBA8_BUFFER_BYTES on documents the app allows to 16,384). Switch to
   `captureCompositeRectSample` (existing, texel-exact, one caller) with clamp-then-offset
   coordinates. Unit-test the clamp arithmetic at 16,384 px corners with a mocked readback.
3. **Viewport selectors**: MenuBar + ToolOptionsBar subscribe the whole `viewport` object but
   read only `.zoom`; `setViewport` allocates fresh objects per pan frame. Narrow both to
   `.zoom`. Do NOT touch StatusBar (it consumes panX/panY legitimately).
4. **MenuBar memoization**: memoize the `menus` literal (~254 leaves) + `paletteCommands`
   (~330 built) — the dep audit over MenuBar's ~40 pieces of local state is the real work;
   miss a dep and menus go stale (catalog-pin tests gate structure, not staleness — be
   exhaustive, list the dep audit in your report). IMP16 C/F/D/E all added menu items —
   audit against the CURRENT file.
5. **previewDocument coalescing**: move-drag calls `previewDocument` per pointermove. Add a
   merging rAF scheduler that flushes synchronously before `commitEffectParamChange` reads
   `get().document`. IMP16 D's transform corner/edge submodes now also drive previewDocument —
   decide coverage (include if drop-in, else exclude explicitly) and record the decision.
   ResizeObserver-fed rect cache replaces per-event getBoundingClientRect.
6. **LayersPanel**: make the 78-item context menu lazy (currently eager prop); precompute
   per-document depth/children maps (`childrenByParent` pattern exists in Document.ts).
7. Riders: HistoryPanel useMemos; `effectsHash`/`groupEffectSourceKey` guard + parent-index
   maps; `redoCommand` retired-command disposal (3 lines + 2 tests — hardening; every in-app
   path is blocked by `assertHistoryTransactionIdle`).

## DEVIATIONS
(record here)
