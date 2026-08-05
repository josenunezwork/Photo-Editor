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
(record here)
