/**
 * IMP19 Lane F — the MenuBar dialog group's chunk boundary.
 *
 * Every dialog re-exported here is MenuBar-exclusive: it opens only through
 * MenuBar (a menu item, the command palette or a keymap handler), yet
 * static imports pinned the group into the entry chunk parsed on every cold
 * boot of the PM-first hub. MenuBar `lazy()`-imports each name from this one
 * module, so Rollup emits a single shared chunk for the whole group; the
 * group mounts on first open and the chunk is idle-prefetched, so the
 * boundary moves parse/execute off the boot path without making any dialog
 * feel lazy in the user-visible sense. `ExportDialog` is deliberately NOT
 * here: it has carried its own lazy boundary since IMP13 Lane B and keeps it.
 * See `.codex/imp19-f-boot-set-tuning.md` (F2) and the `lazyEditorChrome.ts`
 * exemplar this barrel copies.
 *
 * u-raredialogs: About, Preferences and the handoff fallback are NOT here either. No offline path needs them, and
 * this chunk is install-precached and idle-warmed, so MenuBar imports each directly from the first-use
 * `menu-rare-dialogs` chunk (`menu-rare-lazy/`, never precached). Saved Selection and Keyboard
 * Shortcuts are likewise in `menu-rare-*` chunks, warmed beside this one, as is `rareMenuBarDialogs.ts`.
 * Recent Files stays: it reopens photos offline. Selection Adjust stays: it stands in when the refinement panel cannot load.
 */
export { CanvasSizeDialog } from '@/ui/dialogs/CanvasSizeDialog';
export { DocumentSizeDialog } from '@/ui/dialogs/DocumentSizeDialog';
export { NewGroupDialog } from '@/ui/dialogs/NewGroupDialog';
export { NewLayerDialog } from '@/ui/dialogs/NewLayerDialog';
export { RecentFilesDialog } from '@/ui/dialogs/RecentFilesDialog';
export { RenameLayerDialog } from '@/ui/dialogs/RenameLayerDialog';
export { SaveProjectAsDialog } from '@/ui/dialogs/SaveProjectAsDialog';
export { SelectionAdjustDialog } from '@/ui/dialogs/SelectionAdjustDialog';
export { SizeOnlyDialog } from '@/ui/dialogs/SizeOnlyDialog';
