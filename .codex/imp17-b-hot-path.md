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

> **DEVIATION (implementation, 2026-08-05): every brief anchor drifted; all findings still
> hold.** Re-verified against `4bf55bf`. Line drift only, no semantic drift:
> `Compositor.bumpLayerSourceRevision` 2332 → 2374; `OpExecutor.invalidateLayer` 194-203 → 199-208;
> `runPicker` `useCanvasInteraction.ts:2046` → `src/ui/canvas/hooks/useCanvasInteraction.ts:2434`
> (the file moved to `hooks/` at some point before this round — the brief's path is stale);
> `MenuBar.tsx:342` → `:366`; `ToolOptionsBar.tsx:95` → `:101`; `previewDocument` move-drag
> `:2937` → `:3538`; `getBoundingClientRect` `:209-212` → `:241`; LayersPanel eager context-menu
> prop `:2350` → `:2373`; `Document.ts:394` `childrenByParent` → `:399`; `history.ts:293-297` →
> `:288-311`. Menu-leaf and palette-command counts were not re-counted; the brief's ~254/~330 are
> quoted as approximations throughout.

> **DEVIATION (implementation, 2026-08-05): the MenuBar memo dependency list is 192 names, and
> it was derived mechanically, not by reading.** A hand audit over ~40 pieces of local state was
> the wrong frame — the menu literal captures 192 distinct component-scope bindings, including 20
> helper closures. Rather than hand-list them, the entire helper block (`addEffectItem` through
> `paletteDisabledReason`) moved *inside* the memo callback, so the only free variables the body
> can capture are component-scope bindings; those were extracted by parsing the file, then
> cross-checked against a naive word-boundary grep (a strict superset). The grep found exactly
> three extra names — `fill`, `setExperienceMode`, `zoom` — each verified a false positive (a
> string literal and two property accesses on `getState()`).
>
> A first pass **missed one dependency**, `sampleTourItems`: the extractor treated the `.` of a
> `...spread` as property access. This is precisely the failure mode the work order flagged, and
> it is why the audit now ships as a test — `src/ui/layout/MenuBar.memoDeps.test.ts` re-derives
> the captured bindings from the source and fails if any is absent from the dependency array,
> with a negative control proving it fails closed.
>
> Eight derived `…ActionMeta` values had to be memoized first (`effectComparisonMeta`,
> `mergeDownMeta`, `stampVisibleMeta`, `mergeSelectionIds`, `exposureFusionMeta`,
> `focusStackMeta`, `collapseAllGroupsMeta`, `expandAllGroupsMeta`): each returned a fresh object
> per render and would have defeated the memo outright. `changeExperienceMode` and
> `openAutomationPanel` are also called from the JSX, so they stayed outside as `useCallback`s.
> The two View-menu zoom steps were changed to read the live zoom from the store at click time
> rather than closing over the render-time value — otherwise item 3's narrowing would have put
> `zoom` in the dep list and rebuilt 254 leaves per zoom step.

> **DEVIATION (implementation, 2026-08-05): `previewDocument` coalescing needed three entry
> points, not one, and one edit lands next to Lane C's surface.** A single rAF wrapper is unsafe:
> `endPointer` reads `useEditorStore.getState().document` back out to build the move commit, and
> the terminal restore publishes (cancel, escape, unchanged-drag exits) must drop any pending
> frame or a stale preview lands on top of the restored document. Shipped
> `schedulePreviewDocument` (merging, per-pointermove only, 3 sites),
> `publishPreviewDocument` (immediate + cancels pending, 8 sites), and `flushPreviewDocument`
> (synchronous settle), with the flush called at the top of `endPointer`. That flush call sits in
> the same function as Lane C's move commit site, though it touches none of the `8 * 2` estimator
> expressions — flagged for merge.
>
> **IMP16 D's transform corner/edge submodes are INCLUDED**: they publish through the same
> `quadPreviewDocument` path per pointermove (`:3672`), so scheduling them was a drop-in.

> **DEVIATION (implementation, 2026-08-05): the rect cache has a one-frame expiry on top of the
> ResizeObserver.** A ResizeObserver fires after layout, asynchronously, so an event-driven cache
> can serve a stale origin for the events in the frame a layout change lands. The cache
> invalidates on the container's ResizeObserver, on window `resize`, and on capture-phase
> `scroll`, and additionally expires after one animation frame — which makes it a per-frame
> coalescer of `getBoundingClientRect` and nothing more, so anything the first three miss
> self-corrects on the next frame.

> **DEVIATION (implementation, 2026-08-05): the `effectsHash` half of rider 7 was dropped.**
> `effectsHash` is called from `OpExecutor.applyLayerEffects` on the *filtered* `enabled` array,
> which is freshly allocated per call, so a reference-keyed memo cannot hit; the only guards that
> work key off the `layerCache` entry itself, which the shared-file contract assigns to Lane C.
> Not worth a boundary crossing for a `stableParamHash` over a handful of nodes. The
> `groupEffectSourceKey` half shipped (parent-index map, replacing a `find`-per-ancestor walk).

> **DEVIATION (implementation, 2026-08-05): `redoCommand` returns its retired commands rather
> than disposing them, and the release is one addition in `editorStore.ts`.** Disposing inline
> would contradict `HistoryPushPlan`'s documented contract (`history.ts:134-139`): a resource
> disposer can free a GPU snapshot and then throw, so it must never run while the old timeline is
> still publicly reachable. `redoCommand` now returns `retiredCommands` (additive field, filtered
> through `uniqueDetachedCommands`), and the store's `redo` releases them in its `finally` after
> publication via the existing `disposeCommandsThatRemainDetached`, which re-checks reachability
> before each disposer. `src/state/editorStore.ts` is outside the owned surface — flagged.

> **DEVIATION (implementation, 2026-08-05): the eyedropper's non-merged (single-layer) path was
> left alone.** `readLayerPixelsSrgb` has the same full-readback shape, but there is no
> layer-scoped equivalent of `captureCompositeRectSample` to switch it to; adding one is a
> Compositor change outside this lane's scope. Follow-up, not half-landed here.
