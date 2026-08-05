# IMP17 Lane F — saved selections (sweep B5)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B5.

## Owned surface
Selection state + actions in `src/state/**` (a new slice on the presetSlices ports pattern —
do NOT grow editorStore.ts inline), `src/lib/menuCommands.ts` Select-menu additions, the
Select-menu region of `MenuBar.tsx` ONLY (Lane B owns the rest of MenuBar — additive entries
only, no restructuring), `editorCommandCatalogPin.ts` extension, palette synonyms
(`opSearch`/`commandAliases`), serialization of stored selections into `.gimpshop`
(additive field), and regenerated automation artifacts.

## Work items (re-verify anchors first — IMP16 C added Color Range + Magnetic Lasso)
1. The Select menu now has ~eight commands; Select ▸ Invert EXISTS (do not re-add). Selections
   are one-way into masks — nothing storable/recoverable. Add:
   - Save Selection… (named), Load Selection (replace), and composition against stored
     selections — add/subtract/intersect + inverted application — via the existing
     `combineSelections`.
   - Alpha to Selection (active layer's alpha as a selection).
2. **Storage mandate** (from adversarial verification — binding): bounds-cropped RLE-or-8-bit
   masks + a count cap. A full-document Float32 mask is 4 B/px = 33.7 MB at the Print preset
   and collides with the tab byte budgets. NOT the guides pattern.
3. Catalog: new command ids pinned in `editorCommandCatalogPin.ts` (extend deliberately);
   `sideEffect` declared at the definition site for anything destructive; palette synonyms.
   Regenerate `docs/generated/*` + `automation-agent-kit/*` via
   `npm run automation:manifest && npm run automation:agent-kit` — never hand-edit.
4. `.gimpshop` serialization: additive optional field; older archives load unchanged. Write
   round-trip unit tests (unrun).
5. Copy conventions bind all new strings (Title Case menu items, `…` for dialog openers).

## DEVIATIONS

### Anchor re-verification (2026-08-05, before any edit)
- **Select menu size.** Brief §B5 says "The Select menu is seven commands". It is now **eight**
  (`MenuBar.tsx` ~2927–2944): All, None, Invert, Color Range…, ── , Feather…, Grow…, Shrink…,
  Border…. IMP16 Lane C added Color Range. The lane spec's "~eight" is correct; the brief's
  "seven" is stale.
- **Select ▸ Invert EXISTS** (`editor.select.invert`, `editorStore.invertSelection`, backed by
  `invertSelection()` in `src/model/Selection.ts`). NOT re-added.
- **Catalog pin size.** Brief says "confirmed against the 395-command pin". The pin now holds
  **403** rows (`editorCommandCatalogPin.ts`), 8 of them `group: "Select"`. IMP16 added the
  difference. Extending, not regenerating.
- **`combineSelections` exists** at `src/model/Selection.ts:167` with signature
  `(current, addOn, mode, width, height)`. Reused unchanged, as mandated.
- **Magnetic Lasso is a tool, not a Select-menu command** (`src/tools/select/**`, palette alias
  `'magnetic lasso'` already in `commandAliases.ts`). It adds no menu row, so it does not widen
  this lane's surface.
- **Selections are one-way into masks** — confirmed. No save/load/alpha-to-selection anywhere in
  `src/**` (grep for `alphaToSelection` / "Alpha to Selection" returns nothing). Gap stands.
- **`parseGimpshopProject` drops the live selection on load** (`document.selection: null`) even
  though the manifest carries `selection`. Pre-existing; untouched by this lane.

### Implementation deviations
- **`opSearch.ts` not touched.** That table is keyed by `AdjustmentOpType` and only feeds the
  op-browser; menu-command synonyms live in `commandAliases.ts`. All palette synonyms for this
  lane went there. (Spec named both files; only one is applicable.)
- **Codec placed in `src/model/SavedSelection.ts`** (new file) rather than under `src/state/**`.
  Saved selections are document model data serialized into `.gimpshop`, and putting the codec in
  `state/` would force `src/lib/project/gimpshop.ts` to import from the store layer. New file, no
  conflict surface. Out of the literal owned-surface list; flagged.
- **Dialog open-state lives in the slice, not in `MenuBar`.** Every other dialog in `MenuBar`
  owns its own `useState`. Doing that here would have added ~5 edits outside the Select-menu
  region (import + state + callbacks + JSX). Putting `savedSelectionDialog` in the slice reduces
  the `MenuBar` footprint to **1 import + 1 self-contained `<SavedSelectionDialog />` element +
  the Select-menu region**. Deliberate deviation from the local convention to honour the harder
  constraint (Lane B owns the rest of `MenuBar`).
- **Load/compose is one dialog-driven command**, not four menu rows. Photoshop's Load Selection
  dialog shape (source + operation + invert) covers "replace / add / subtract / intersect +
  inverted application" behind one pinned, id-stable command instead of eight dynamic ones.
  Dynamic per-name menu rows were rejected because they would mint unstable command ids and
  break the catalog pin's identity contract.
- **`src/ui/canvas/hooks/useDocumentIO.ts` touched (2 additive lines)** — outside the owned
  surface, but without them the `.gimpshop` field is written by nothing and read by nothing.
  One line passes `savedSelections` into `createGimpshopArchive`, one hydrates the slice after
  `setLoadedDocument`. Flagged.
- **Alpha to Selection reads the layer's own alpha** (not `opacity`, not the layer mask), matching
  GIMP's Layer ▸ Transparency ▸ Alpha to Selection. It reads through the existing
  `LayerResourceBridge.captureDrawableTiles` in bounded chunks; no new bridge method and no
  change to `CanvasView`/`CanvasActionsContext`.
- **Stored selections are not counted by `estimateDocumentSessionBytes`** (`src/lib/documentTabs.ts`,
  outside surface). Their memory is bounded instead by the codec caps below.
- **`npm run automation:manifest` / `automation:agent-kit` not run.** Both scripts derive purely
  from `src/lib/automation/agent/agentKit.ts` → `recipe/commandManifest.ts`; neither artifact
  contains editor-command catalog rows (`grep editor.select docs/generated automation-agent-kit`
  → no matches). This lane changes no manifest input, so regeneration is a provable no-op, and
  running `vite-node` would write into the shared read-only `node_modules` junction that the
  round contract forbids.
