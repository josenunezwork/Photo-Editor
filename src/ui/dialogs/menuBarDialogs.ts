/**
 * IMP19 Lane F — the MenuBar dialog group's chunk boundary.
 *
 * Every dialog re-exported here is MenuBar-exclusive: it opens only through
 * MenuBar (a menu item, the command palette, a keymap handler, or — for
 * `SavedSelectionDialog` and `ColorRangeDialog` — store-owned flags), yet
 * static imports pinned the group into the entry chunk parsed on every cold
 * boot of the PM-first hub. MenuBar `lazy()`-imports each name from this one
 * module, so Rollup emits a single shared chunk for the whole group; the
 * group mounts on first open and the chunk is idle-prefetched, so the
 * boundary moves parse/execute off the boot path without making any dialog
 * feel lazy in the user-visible sense. `ExportDialog` is deliberately NOT
 * here: it has carried its own lazy boundary since IMP13 Lane B and keeps it.
 * See `.codex/imp19-f-boot-set-tuning.md` (F2) and the `EditorChrome.tsx`
 * exemplar this barrel copies.
 */
export { AboutDialog } from '@/ui/dialogs/AboutDialog';
export { ColorRangeDialogHost as ColorRangeDialog } from '@/ui/dialogs/ColorRangeDialogHost';
export { DocumentSizeDialog } from '@/ui/dialogs/DocumentSizeDialog';
export { DuplicateLayerDialog } from '@/ui/dialogs/DuplicateLayerDialog';
export { EditorHandoffFallbackDialog } from '@/ui/dialogs/EditorHandoffFallbackDialog';
export { NewGroupDialog } from '@/ui/dialogs/NewGroupDialog';
export { NewGuideDialog } from '@/ui/dialogs/NewGuideDialog';
export { NewLayerDialog } from '@/ui/dialogs/NewLayerDialog';
export { LayerUngroupDialogHost } from '@/ui/dialogs/LayerUngroupDialogHost';
export { LayerMaskReviewDialogHost } from '@/ui/dialogs/LayerMaskReviewDialogHost';
export { PhotoActionDialog } from '@/ui/dialogs/PhotoActionDialog';
export { PreferencesDialog } from '@/ui/dialogs/PreferencesDialog';
export { RecentFilesDialog } from '@/ui/dialogs/RecentFilesDialog';
export { RenameLayerDialog } from '@/ui/dialogs/RenameLayerDialog';
export { SaveProjectAsDialog } from '@/ui/dialogs/SaveProjectAsDialog';
export { SavedSelectionDialog } from '@/ui/dialogs/SavedSelectionDialog';
export { SelectionAdjustDialog } from '@/ui/dialogs/SelectionAdjustDialog';
export { ShortcutsDialog } from '@/ui/dialogs/ShortcutsDialog';
export { SizeOnlyDialog } from '@/ui/dialogs/SizeOnlyDialog';
export { TextLayerDialog } from '@/ui/dialogs/TextLayerDialog';
