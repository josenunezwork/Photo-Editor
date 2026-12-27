/** The dialogs and hosts the menu bar opens, each loaded on first use. One copy only: each constant holds its own retry state. */
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { requirePhotoMenus } from '@/ui/layout/menuBar/lazyPhotoMenus';
import { OPEN_DOCUMENTS_COPY } from '@/ui/layout/openDocumentsCopy';
import { DIALOG_WIDTH_LG, DIALOG_WIDTH_MD, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';

export const MaskCommandDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/MaskCommandDialog')).MaskCommandDialog }), 'Mask Properties', 'dialog', { rows: 2, title: null });
export const ClearHistoryDialog = retryableLazy(async () => ({
  default: (await import('@/ui/dialogs/ClearHistoryDialog')).ClearHistoryDialog,
}));

// IMP13 Lane B — the export dialog mounts on first open instead of at boot, so
// its module graph stays out of the entry chunk. Once mounted it stays mounted
// (Radix keeps close animations and focus return intact that way).
export const ExportDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/ExportDialog')).ExportDialog }), 'Export', 'dialog', { widthClass: 'w-[min(1120px,calc(100vw-24px))]', rows: 8 });
export const LayeredExportDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/LayeredExportDialog')).LayeredExportDialog }), 'Layered Export', 'dialog', { widthClass: 'w-[min(560px,calc(100vw-32px))]', rows: 5 });

// The palette is stored in the background, not at install: this boundary removes
// palette-only ranking, favorites, agent-offer work, and dialog presentation
// from cold boot. `recentCommands.ts` intentionally remains eager because the
// next-steps strip shares its MRU persistence contract.
// Its list comes with the photo menus: both files are asked for at once, and the panel's outline shows meanwhile.
export const CommandPalette = retryableSurface(async () => ({ default: (await Promise.all([import('@/ui/layout/CommandPalette'), requirePhotoMenus()]))[0].CommandPalette }), 'Search Commands', 'dialog', { frameClass: 'fixed left-1/2 top-[12vh] z-dialog flex max-h-[70vh] w-[min(640px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)]', rows: 8, title: null });
export const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'dialog', { widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 6 });
export const OpenDocumentsHost = retryableSurface(async () => ({ default: (await import('@/ui/layout/OpenDocumentsHost')).OpenDocumentsHost }), 'Document Navigator', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5, title: OPEN_DOCUMENTS_COPY.title });

// The MenuBar-owned dialogs resolve from one lazy barrel
// (`menuBarDialogs.ts`), so Rollup emits a single chunk for the group instead
// of pinning ~55 kB of dialog source into the entry chunk of every cold boot.
// Like ExportDialog above, the group mounts on first open and then stays
// mounted; unlike ExportDialog, several open paths flip flags inline and two
// dialogs are store-driven, so the render gate unions the mount latch with
// every open request rather than trusting callbacks alone.
const importMenuBarDialogs = () => import('@/ui/dialogs/menuBarDialogs');
// These three are stored in the background, not at install, so each has a file of its own. They are warmed with the group.
const importRareMenuBarDialogs = () => import('@/ui/dialogs/rareMenuBarDialogs');
const importSavedSelectionDialog = () => import('@/ui/dialogs/SavedSelectionDialog');
const importShortcutsDialog = () => import('@/ui/dialogs/ShortcutsDialog');
// Warm the dialog chunk once the browser is idle so the first open resolves
// from cache (AppShell's `warmEditorChrome` precedent).
export const prefetchMenuBarDialogs = (): void => {
  const warm = () => void Promise.allSettled([importMenuBarDialogs(), importRareMenuBarDialogs(), importSavedSelectionDialog(), importShortcutsDialog()]);
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 2000 });
  } else {
    window.setTimeout(warm, 300);
  }
};
export const DocumentSizeDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).DocumentSizeDialog }), 'New Canvas', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5 });
export const NewLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).NewLayerDialog }), 'New Layer', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]' });
export const NewGroupDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).NewGroupDialog }), 'New Group', 'dialog', { rows: 1 });
export const DuplicateLayerDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).DuplicateLayerDialog }), 'Duplicate Layer', 'inline');
export const RenameLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).RenameLayerDialog }), 'Rename Layer', 'dialog', { rows: 1 });
export const TextLayerDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).TextLayerDialog }), 'Text Layer', 'dialog', { widthClass: 'w-[min(460px,calc(100vw-24px))]', rows: 5, title: 'Add Text Layer' });
export const CanvasSizeDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).CanvasSizeDialog }), 'Canvas Size', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5 });
export const RotateImageDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).RotateImageDialog }), 'Rotate Image', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 4 });
export const TrimDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).TrimDialog }), 'Trim', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5 });
export const SizeOnlyDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).SizeOnlyDialog }), 'Image Size');
export const NewGuideDialog = retryableSurface(async () => ({ default: (await importRareMenuBarDialogs()).NewGuideDialog }), 'New Guide');
export const FilterDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/FilterDialog')).FilterDialog }), 'Photo Action', 'dialog', { title: null });
export const FilterGallery = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/FilterGallery')).FilterGallery }), 'All Filters', 'dialog', { widthClass: 'w-[min(820px,calc(100vw-24px))]', rows: 8 });
export const FilterPreviewHost = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/FilterPreviewHost')).FilterPreviewHost }), 'Photo Action Preview', 'inline');
export const RecentFilesDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).RecentFilesDialog }), 'Recent Files', 'dialog', { widthClass: 'w-[min(560px,calc(100vw-24px))]', rows: 6, title: 'Open Recent' });
// Search Commands and the Shape options ask for it through `badgePanelStore`.
export const BadgePanel = retryableSurface(async () => ({ default: (await import('@/ui/badges/BadgePanel')).BadgePanel }), 'Badges', 'dialog', { widthClass: 'w-[min(380px,calc(100vw-24px))]', rows: 6 });
export const CodeDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/codes/CodeDialog')).CodeDialog }), 'QR Code', 'dialog', { widthClass: 'w-[min(400px,calc(100vw-24px))]', rows: 7 });
export const WordsOnPhotoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/wordsOnPhoto/WordsOnPhotoDialog')).WordsOnPhotoDialog }), 'Words on Photo', 'dialog', { widthClass: 'w-[min(348px,calc(100vw-24px))]', rows: 8 });
export const ColorRangeDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/ColorRangeDialogHost')).ColorRangeDialogHost }), 'Color Range', 'dialog', { rows: 6 });
export const SavedSelectionDialog = retryableSurface(async () => ({ default: (await importSavedSelectionDialog()).SavedSelectionDialog }), 'Saved Selection', 'dialog', { title: null });
// First-use (`menu-rare-lazy/`, not precached, not idle-warmed): no offline path needs these three, so they load
// on their own first open, under their own Suspense and mount latch, never with the group above.
export const EditorHandoffFallbackDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/EditorHandoffFallbackDialog')).EditorHandoffFallbackDialog }), 'Editor Handoff Fallback', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5, title: 'Full Editor Report' });
export const SaveProjectAsDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).SaveProjectAsDialog }), 'Save Project As');
export const PreferencesDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PreferencesDialog')).PreferencesDialog }), 'Preferences', 'dialog', { widthClass: 'w-[min(680px,calc(100vw-32px))]', rows: 8 });
export const ShortcutsDialog = retryableSurface(async () => ({ default: (await importShortcutsDialog()).ShortcutsDialog }), 'Shortcuts', 'dialog', { widthClass: 'w-[min(720px,calc(100vw-24px))]', rows: 10, title: 'Keyboard Shortcuts' });
export const AboutDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/AboutDialog')).AboutDialog }), 'About', 'dialog', { title: null });
export const DocumentInfoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/info/DocumentInfoDialog')).DocumentInfoDialog }), 'Document Info', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 8 });
export const DesignPickerDialog = retryableSurface(async () => ({ default: (await import('@/ui/designs/DesignPickerDialog')).DesignPickerDialog }), 'New from a Design', 'dialog', { widthClass: 'w-[min(1060px,calc(100vw-24px))]', rows: 10, title: null });
export const PhotoLayoutDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PhotoLayoutDialog')).PhotoLayoutDialog }), 'Photo Layout', 'dialog', { widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 8, title: null });
export const PhotoMosaicDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/photoMosaic/PhotoMosaicDialog')).PhotoMosaicDialog }), 'Photo Mosaic', 'dialog', { widthClass: 'w-[min(1160px,calc(100vw-24px))]', rows: 8, title: null });
export const AddFromPhotoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/add-from-photo-lazy/AddFromPhotoDialog')).AddFromPhotoDialog }), 'Add from Another Photo', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 8 });
export const CombineGroupPhotosDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/CombineGroupPhotosDialog')).CombineGroupPhotosDialog }), 'Combine Group Photos', 'dialog', { widthClass: 'w-[min(680px,calc(100vw-32px))]', rows: 8, title: null });
export const PrintDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PrintDialog')).PrintDialog }), 'Print', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 8 });
export const HidePrivateDetailsDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/HidePrivateDetailsDialog')).HidePrivateDetailsDialog }), 'Hide Private Details', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 8 });
export const PanoramaDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PanoramaDialog')).PanoramaDialog }), 'Join into a Panorama', 'dialog', { widthClass: 'w-[min(680px,calc(100vw-32px))]', rows: 8, title: null });
export const ConvertPhotosDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/convertPhotos/ConvertPhotosDialog')).ConvertPhotosDialog }), 'Convert Photos', 'dialog', { widthClass: 'w-[min(1080px,calc(100vw-24px))]', rows: 8 });
export const PassportPhotoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PassportPhotoDialog')).PassportPhotoDialog }), 'Passport or ID Photo', 'dialog', { widthClass: 'w-[min(840px,calc(100vw-24px))]', rows: 8 });
export const MovingPictureDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/MovingPictureDialog')).MovingPictureDialog }), 'Export Moving Picture', 'dialog', { widthClass: 'w-[min(860px,calc(100vw-24px))]', rows: 8 });
export const BeforeAfterDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/BeforeAfterDialog')).BeforeAfterDialog }), 'Export Before and After', 'dialog', { widthClass: 'w-[min(880px,calc(100vw-24px))]', rows: 8 });
export const PhotoFilmDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/photoFilm/PhotoFilmDialog')).PhotoFilmDialog }), 'Make a Film', 'dialog', { widthClass: 'w-[min(1040px,calc(100vw-24px))]', rows: 8, title: null });
export const BrandKitsDialog = retryableSurface(async () => ({ default: (await import('@/ui/hub/BrandKitsDialog')).BrandKitsDialog }), 'Brand Kits', 'dialog', { widthClass: DIALOG_WIDTH_MD, rows: 4 });
export const PasteAdjustmentsDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PasteAdjustmentsDialog')).PasteAdjustmentsDialog }), 'Paste Adjustments', 'dialog', { widthClass: DIALOG_WIDTH_LG, rows: 8 });
// First-use (`mask-reuse-lazy/`), not part of the idle-warmed dialog group.
export const LayerMaskReviewDialogHost = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/LayerMaskReviewDialogHost')).LayerMaskReviewDialogHost }), 'Layer Mask Review', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 2, title: null });
