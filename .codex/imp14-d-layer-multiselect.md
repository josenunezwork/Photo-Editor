# IMP14 Lane D — Layers-panel multi-select, plus clipboard copy scale

READ FIRST: `AGENTS.md`, `PLAN.md` (IMP14), `docs/agents/e2e-discipline.md`, and
`docs/architecture` context for the store: `docs/ARCHITECTURE.md`. This is the **largest lane of
the round** — the multi-select chunk changes a model assumption that a lot of code leans on.

Two chunks, serial, in one lane because both touch `MenuBar.tsx`. Do D2 (the small one) **first**
so the lane lands something verified early.

## Chunk D2 — Copy to clipboard at a scale (do this first)

`encode.ts` already has a `scale` option (`encode.ts:17-18, 168-170`) and the Export dialog uses
it through `ExportSizeTarget`. The two clipboard paths in `CanvasView.tsx`
(`copyCompositeToClipboard` ~4063 and the selected-layer copy ~4130) call `encodePixelsToBlob`
with **no** scale, so "Copy image" on a 6000 px document puts a 6000 px PNG on the clipboard —
frequently far more than the user wants to paste.

Add a scale to both copy paths. Keep it small:
- Default stays `1` (no behaviour change unless asked).
- Expose it where the command lives (a submenu of scales, or a remembered preference — pick one,
  justify it, and keep it consistent between the two copy paths).
- The existing byte-length guard (`checkedRgba8BufferByteLength`) must run against the **scaled**
  target, not the source, or the guard rejects copies that would now succeed.
- Toast copy states the scale when it is not 1 ("Copied image to clipboard at 50%"), following the
  AGENTS.md copy conventions (sentence case, standalone toast ends with a period — match the
  surrounding strings rather than inventing a style).

> **DEVIATION (implementation, 2026-08-04):** The scaled-target preflight can replace the
> clipboard action's source-sized guard, but it cannot make a source that exceeds the existing
> RGBA8 safety cap succeed end to end as the planning premise implied. Both current compositor
> paths first allocate a full-source CPU readback (`Compositor.readCompositePixelsSrgb` and
> `readLayerPixelsSrgb` through `CompositorReadback.readTextureSrgb`), and `encodePixelsToBlob`
> then validates and constructs a source-sized `ImageData`/canvas before applying its scale.
> Lane D therefore validates the exact rounded clipboard target and passes the requested scale
> for every supported source readback, while over-cap sources continue to fail safely. Removing
> that source limit would require new export-quality bounded GPU readback APIs for both the
> composite and raw selected-layer semantics, crossing Lane D's file ownership; it is reported
> rather than silently approximated with the existing scopes-sampling path.

## Chunk D1 — Layers-panel multi-select

**Today:** selection is a single `activeLayerId` in `editorStore` (`LayersPanel.tsx:756, 814,
1493`). Every layer command reads it.

**Goal:** select multiple layers (click, shift-click for a range, cmd/ctrl-click to toggle) and
act on the set.

This is the chunk with real design risk. Constraints, in priority order:

1. **`activeLayerId` does not go away.** Add a selection set alongside it, with the invariant that
   the active layer is always a member of the set (and the set is never empty when a document has
   layers). Every existing single-layer path keeps working unchanged. A refactor that replaces
   `activeLayerId` everywhere is out of scope and will not be accepted.
2. **History is per-user-action, not per-layer.** "Delete 5 layers" must be **one** undo step, not
   five. This is the reason the item has sat in the backlog — decide the pattern (a composite
   command wrapping N inverse ops) and prove it with tests that undo/redo a multi-layer action
   round-trips exactly.
3. **Decide, per command, whether it is set-aware** — and write the list down in the report.
   Suggested first set: delete, duplicate, visibility toggle, lock toggle, group into new group,
   reorder/drag, opacity and blend-mode change. Commands that are inherently single-target
   (rename, merge-down, adjustment-layer scoping) stay single and must operate on the *active*
   layer, not silently on the set.
4. **Groups and clipping runs.** Selecting a group plus one of its children, or a clipping base
   plus its dependents, must not produce contradictory operations. Normalize the set before acting
   (e.g. drop descendants when an ancestor is selected) and test that normalization directly.
5. **Automation surface.** Any new or changed editor command must go through
   `src/lib/automation/recipe/commandManifest.ts` and update
   `editorCommandCatalogPin.ts` — read `docs/agents/automation-contracts.md` first. A changed
   command **id** breaks saved recipes; prefer adding commands over re-keying existing ones.
6. **Keyboard and a11y.** The panel is a list; shift/cmd-click needs a keyboard equivalent
   (shift+arrow to extend). Radix/aria selection semantics — `aria-multiselectable` on the list,
   `aria-selected` per row.

## File ownership

Lane D owns `src/state/editorStore.ts`, `src/ui/panels/LayersPanel.tsx`, `src/ui/layout/MenuBar.tsx`,
and the clipboard region of `src/ui/canvas/CanvasView.tsx`. Lane B owns `ToolOptionsBar.tsx` and
`useCanvasInteraction.ts`; Lane A owns `src/lib/export/**` and `ExportDialog.tsx`. If you need a
change in another lane's file, report it rather than reaching in.

## Acceptance

- `npm run typecheck`, `npm run build` clean; full `npx vitest run` green.
- Store tests: set/active invariant, set normalization (ancestor/descendant, clipping runs),
  and **single-undo-step** round-trips for every set-aware command.
- `npm run test:e2e` green. Real-input verification is mandatory here: shift-click and cmd-click
  inside the panel, and a multi-layer drag — synthetic `.click()` will not exercise the modifier
  and pointer-capture paths (`docs/agents/e2e-discipline.md` §3).
- `npm run automation:check`, `npm run automation:artifacts:check` green; the catalog-pin test
  green with any new commands pinned.
- `docs/USER_GUIDE.md` + `CHANGELOG.md` updated.

## Report

The exact command→set-aware/single-target table you settled on, the history-composition pattern
with the test that proves one undo step, the set-normalization rules, and the real-input evidence.
State plainly anything you scoped out.
