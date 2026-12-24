import { DialogWait } from '@/ui/primitives/Waiting';
import { DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { appHeaderName, displayMenuItems, isDesktopAccountsHost, useOpenSettingsEvent } from '@/ui/dialogs/accounts/settingsEntry';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { closeMaskCommand, useMaskCommandStore, runMaskCommand } from '@/ui/dialogs/maskCommandStore';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { cropPresetCommands } from '@/lib/command/cropPresetCommands';
import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { IMAGE_SIZE_PACK_ENTRY } from '@/ui/projects/imageSizePackCopy';
import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { getHubFileMenuCommands, subscribeHubFileMenuCommands } from '@/ui/hub/hubFileMenuCommands';
import { getProjectUndoMenu, subscribeProjectUndoMenu } from '@/ui/projects/projectUndoMenu';
import { projectChangeName } from '@/lib/library/projectChangeNames';
import { useProjectSteps } from '@/state/projectChangeOrder';
import { samSelectionEntryCopy } from '@/lib/selection/samSelectionEntryCopy';
import type { LayeredExportMode } from '@/lib/project/layeredExportWorkflow';
import type { LayeredExportDialogRequest } from '@/ui/dialogs/useLayeredExportWorkflow';
import type { CommandPaletteSearchSnapshot } from '@/lib/command/commandPaletteSearchSnapshot';
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { useStableHandlers } from '@/ui/hooks/useStableHandlers';

import { ArrowLeft, ArrowRight, Box, Search } from 'lucide-react';

import { editorCommandAutomationMeta, isEditorCommandParameters, type EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { clipboardErrorMessage, copyPaletteToClipboard, copyTextToClipboard, readPaletteFromClipboard } from '@/lib/clipboard/clipboardText';
import { CLIPBOARD_IMAGE_DOWNSCALES, clipboardImageScalePercent } from '@/lib/clipboard/clipboardImage';
import { cropToSelectionSummary } from '@/lib/cropToSelection';
import { editorHandoffDownloadFilename, editorHandoffPayload } from '@/lib/shell/editorHandoff';
import { exportFileNameDraft, saveTextFile, sourcePhotoExportFormat, type ExportFormat } from '@/lib/export/encode';
import type { ExportSubmission } from '@/ui/dialogs/exportWorkspaceModel';
// Type-only: erased at build time, so the lazy ExportDialog chunk boundary and
// the entry-chunk budget are both untouched by naming its submit contract here.
import type { ExportBatchControls } from '@/ui/dialogs/exportBatchCopy';
import type { GuideLine } from '@/lib/shell/guideLayout';
import { NEW_GUIDE_ERROR_COPY } from '@/ui/dialogs/newGuideDialogCopy';
import { flattenImageSummary } from '@/lib/flattenImage';
import { effectComparisonControlMeta } from '@/lib/effect/effectComparison';
import { groupCollapseActionMeta } from '@/lib/shell/groupCollapse';
import { historySummaryPayload } from '@/lib/history/historySummary';
import { guidePositionInBounds } from '@/lib/shell/guides';
import { nextMenuBarIndex } from '@/lib/shell/menuBarNav';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import {
  SHORTCUTS,
  shortcutDisplayLabel,
  TOOL_LABELS,
  TOOL_SHORTCUTS,
  useGlobalKeymap,
} from '@/lib/shell/keymap';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { canvasDraftRedoLabel, canvasDraftUndoLabel, canvasPathIsOpen, redoCanvasDraft, subscribeCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { commandPaletteLauncherMeta, commandPaletteToolTitle, uniquePaletteActions, joinCommandKeywords, type PaletteCommand } from '@/lib/command/commandPaletteCore';
import {
  contextualActionBarVisibilityMeta,
  runContextualActionBarSuggestion,
  toolHidesContextualActionBar,
} from '@/lib/shell/contextualActionBar';
import { resolveContextualCommands, selectionCoversWholeCanvas } from '@/lib/shell/contextualCommands';
import { currentAppliedEffect } from '@/lib/shell/lastAppliedEffect';
import {
  colorContrastCopyText,
  colorContrastCssTokensText,
  colorContrastSummary,
  readableBackgroundSuggestionMeta,
  readableForegroundSuggestionMeta,
} from '@/lib/color/colorContrast';
import { colorCssTokenText, type ToolbarColorTarget } from '@/lib/shell/toolbarColors';
import { documentStatusCopyText } from '@/lib/document/documentStats';
import { emptyCanvasSampleTourItems, type EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { OP_PRESETS } from '@/engine/ops/presets';
import { croppedLayerRefusal, layerAlignTargetBounds, layerSetMoveEndRefusal, type LayerCommandBlock } from '@/lib/layer/layerAlign';
import { layerDeleteSummary } from '@/lib/layer/layerDelete';
import { layerClipboardPayload, type LayerClipboardFormat } from '@/lib/layer/layerCss';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { layerMaskApplyDisabledReason, layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { layerUngroupLockedReason } from '@/lib/layer/layerUngroup';
import { layerMergeDownActionMeta, layerMergeDownSummary } from '@/lib/layer/layerMerge';
import { layerMergeKeyMergesSelection, layerMergeSetMeta } from '@/lib/layer/layerMergeSet';
import { layerStackSummaryPayload } from '@/lib/layer/layerStackSummary';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { useLayerDuplicateWorkflow } from '@/ui/layout/menuBar/useLayerDuplicateWorkflow';
import { LayerDuplicateLoadBoundary } from '@/ui/layout/menuBar/LayerDuplicateLoadBoundary';
import { activeLayerStatusCopyText } from '@/lib/layer/layerMeta';
import { rasterizeVectorLayerDisabledReason, vectorPathToSelectionDisabledReason } from '@/lib/shell/propertiesPanelState';
import { getOpDefinition, opDefinitionsByCategory, type OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { getLayerAndDescendantIds } from '@/model/Document';
import type { GuideOrientation } from '@/model/Guide';
import { activeLayerOf, DEFAULT_TEXT_CONTENT, findLayerById, textLayerNameDraft, type LayerColorLabel, type TextContent } from '@/model/Layer';
// IMP30 Lane A — the Agent workspace's open/close state. Deliberately a tiny
// state-only module outside `src/ui/automation`: MenuBar is on the eager boot
// path, so a static edge into the agent graph would undo ADR 0024's on-demand
// segment for every cold boot.
import { agentWorkspaceLeavesDockShown, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { rememberAskTriageProject } from '@/lib/library/askProjectTriageContext';
import { openAskEntry, openHubProjectAskEntry } from '@/lib/shell/askEntryRouting';
import { useLibraryStore } from '@/state/libraryStore';
import { layerName } from '@/state/editorStateHelpers';
import { endPhotoActionApply, rememberedPhotoActionValues } from '@/ui/dialogs/photoActionSessionMemory';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { openCreativeStudio } from '@/lib/automation/studio/creativeStudioLayout';
import {
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  dispatchAutomationPanelCommand,
  essentialPanelDockPanelLabel,
  isAutomationPanelVisibilityEventDetail,
  isEssentialPanelDockPanelId,
  hasSavedProPanelDockSplit,
  loadAutomationPanelCollapsed,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  PRO_PANEL_DOCK_SPLIT_EVENT,
  visiblePanelDockPanelIds,
} from '@/lib/shell/panelDock';
import { APPEARANCE_CHOICES, APPEARANCE_COPY } from '@/lib/platform/appearanceCopy';
import { resolveThemeMode } from '@/lib/platform/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  type ExperienceMode,
} from '@/lib/shell/experienceMode';
import { hubMenuRows, hubPaletteCommandAvailability, menuItemRequiresInput, stripMenuCommandTitle } from '@/lib/shell/menuCommands';
import { useMenuEffectPreviewBindings } from '@/lib/shell/menuEffectPreview';
import { openNewAdjustmentLayer, openToneAdjustmentOfType, untouchedTopEffectId } from '@/lib/shell/toneAdjustmentEntry';
import { REPEAT_LAST_FILTER_COPY, recordAppliedPhotoAction, repeatLastFilter, repeatLastFilterLabel, useLastAppliedFilter } from '@/lib/shell/repeatLastFilter';
import { HISTOGRAM_COPY } from '@/lib/shell/autoEnhanceCopy';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { layerStylePresetPaletteCommandMeta, lookPresetPaletteCommandMeta, textStylePresetPaletteCommandMeta } from '@/lib/shell/presetPaletteCommands';
import { recentFilesClearSummary } from '@/lib/recent/recent';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import { RECENT_FILES_COPY } from '@/ui/layout/menuBar/recentFilesCopy';
import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, savedPaletteCssTokensText, savedPaletteReceiptMessage } from '@/lib/shell/savedColors';
import { type SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { SelectionCombineMode } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import { selectionStatusCopyText } from '@/lib/selection/selectionHud';
import { stampVisibleActionMeta } from '@/lib/stampVisible';
import { multiLayerMergeActionMeta } from '@/lib/multiLayerMerge';
import { textLayerClipboardPayload, type TextLayerClipboardFormat } from '@/lib/text/textCss';
import { DEFAULT_TEXT_FONT_FAMILY } from '@/lib/text/textOptions';
import { TEXT_STYLE_PRESETS } from '@/lib/text/textStylePresets';
import { pickerLastPickMeta } from '@/lib/shell/pickerLastPickMeta';
import { navigatorFitRectViewport, navigatorViewCopyPayload, type NavigatorRect } from '@/lib/shell/navigator';
import { stepViewportZoomAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { workspaceResetSummary, type WorkspaceResetSummary } from '@/lib/shell/workspaceReset';
import { workspaceSummaryPayload } from '@/lib/shell/workspaceSummary';
import { createOpenFileResult, useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { geometryEditNotReadyMessage, geometryEditRotate180Label } from '@/ui/canvas/geometryEditCopy';
import { ContextualActionBarMount } from '@/ui/canvas/overlay/ContextualActionBarMount';
import {
  openColorRangeDialog as requestColorRangeDialogOpen,
  useColorRangeDialogStore,
} from '@/ui/dialogs/colorRangeDialogStore';
import { HostedAccountButton } from '@/ui/hosted/HostedAccessGate';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { menuPhotoActionCommand } from './menuPhotoActionCommand';
import type { WholeLayerFilterActions } from '@/ui/canvas/pixelOps/wholeLayerFilterActions';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { DENOISE_PHOTO_ACTION_COPY } from '@/lib/wholeLayerFilterCopy';
import { PLAIN_MENU_LABEL_WORDS } from '@/lib/shell/plainMenuLabels';
import { rememberDialogOpener, withRememberedDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { useHistoryClearWorkflow } from '@/ui/hooks/useHistoryClearWorkflow';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { retryableSurface, SeparateSuspense } from './LazySurfaceBoundary';
import { HistoryClearLoadBoundary, HistoryClearLoadFailureNotice } from '@/ui/dialogs/HistoryClearLoadBoundary';
const MaskCommandDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/MaskCommandDialog')).MaskCommandDialog }), 'Mask Properties', 'dialog', { rows: 2, title: null });
const ClearHistoryDialog = retryableLazy(async () => ({
  default: (await import('@/ui/dialogs/ClearHistoryDialog')).ClearHistoryDialog,
}));
import { closeLayerUngroupReview, requestLayerUngroupReview, useLayerUngroupReviewStore } from '@/ui/dialogs/layerUngroupReviewStore';
import { closeLayerMaskReview, requestLayerMaskReview, useLayerMaskReviewStore } from '@/ui/dialogs/layerMaskReviewStore';
import { LayerMaskReviewLoadBoundary, LayerMaskReviewLoadFailureNotice } from '@/ui/dialogs/LayerMaskReviewLoadBoundary';
import { usePaletteHeadStart } from './menuBar/usePaletteHeadStart';
import { paletteDisabledReason as resolvePaletteDisabledReason, type PaletteDisabledReasonContext } from '@/ui/layout/menuBar/paletteDisabledReason';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerSetFixedReason } from '@/lib/shell/layerSetFixedReason';
import { flipLayerOrSet, rotateLayerOrSet } from '@/state/layerSetTransform';
import { LAYER_TRANSFORM_COPY, MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';
import { MENU_BAR_SELECTION_COPY } from '@/ui/layout/menuBarSelectionCopy';
import { useHorizontalOverflow } from '@/ui/layout/useHorizontalOverflow';
import { layerStyleTargetRefusal } from '@/state/slices/layerStyleSlice';
import { openTransformSelection } from '@/ui/canvas/transformSelectionState';
import { commandPublishedForDocument, normalizeLayerOperationIds, reselectableSelection, useEditorStore, type LayerAlignKind, type LayerAlignTarget, type LayerAnchor, type PanelId } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { canShowTwoUp, toggleTwoUp, useTwoUpStore } from '@/state/twoUpStore';
import { useRecoveryCheckpointsWaiting } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';
import { RECOVERY_NONE_WAITING } from '@/ui/canvas/recoverySessionCopy';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { REVERT_COPY, useRevertToSavedRefusal } from '@/ui/canvas/hooks/savedRevertSource';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { smartObjectPreviewCopy } from '@/ui/canvas/hooks/smartObjectPreviewCopy';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import type { DocumentTabSummary, SmartObjectContentsEdit } from '@/lib/document/documentTabs';
import type { LayerFill, MaskFill, NewDocumentFill, ToolId } from '@/model/EditorValueTypes';
import { openProjectHub } from '@/lib/shell/projectHub';
import { detachedProjectPhotos, useProjectDocumentLinkStore, getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { countNoun } from '@/lib/shell/copyFormat';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { DOCUMENT_NAVIGATOR_COPY } from './documentNavigatorCopy';
import { useDocumentNavigatorLauncher } from './useDocumentNavigatorLauncher';
import { DocumentNavigatorLoadBoundary, DocumentNavigatorLoadFailureNotice } from './DocumentNavigatorLoadBoundary';
import { usePanelNavigation } from './usePanelNavigation';
import { PANEL_NAVIGATION_COPY, panelNavigationLabel } from './panelNavigationCopy';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Deferred UI boundaries         — Agent Run, export, and palette code stay lazy while preload failures remain recoverable.
//   2. Dialog and recipe loaders      — Dialogs share a prefetched lazy barrel; recipe data loads only from invoked callbacks.
//   3. Catalog metadata and helpers   — Static tables and pure transforms keep menu-tree inputs deterministic.
//   4. Command and rendering closure  — Store and canvas bindings, keymap, menus, registry, submitters, and JSX remain together.
// Search for "── N." to jump.
// A chmod-000 audit (SHAPE1 S-B, 2026-09-15) put the real reader set at 30 files; the rest are repo-wide walkers that survive any move. One of them forbids this file
// from naming its own feature, so it is deliberately unnamed here: the agent-look feature boundary asserts that no eager shell file mentions it at all.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Deferred UI boundaries ────────────────────────────────────────────────

// The shipped keyless Agent Run shortcut is independently gated from the
// dev-only companion; its workspace boundary remains lazy in AutomationPanel.
const LocalAgentRunShortcut = __AGENT_RUNS__
  ? retryableSurface(async () => ({ default: (await import('@/ui/layout/LocalAgentRunShortcut')).LocalAgentRunShortcut }), 'Ask', 'inline')
  : null;

// IMP13 Lane B — the export dialog mounts on first open instead of at boot, so
// its module graph stays out of the entry chunk. Once mounted it stays mounted
// (Radix keeps close animations and focus return intact that way).
const ExportDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/ExportDialog')).ExportDialog }), 'Export', 'dialog', { widthClass: 'w-[min(860px,calc(100vw-24px))]', rows: 8 });
const LayeredExportDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/LayeredExportDialog')).LayeredExportDialog }), 'Layered Export', 'dialog', { widthClass: 'w-[min(560px,calc(100vw-32px))]', rows: 5 });

// The palette remains a normal standalone install asset: this boundary removes
// palette-only ranking, favorites, agent-offer work, and dialog presentation
// from cold boot. `recentCommands.ts` intentionally remains eager because the
// contextual action bar shares its MRU persistence contract.
const CommandPalette = retryableSurface(async () => ({ default: (await import('@/ui/layout/CommandPalette')).CommandPalette }), 'Search Commands', 'dialog', { frameClass: 'fixed left-1/2 top-[12vh] z-dialog flex max-h-[70vh] w-[min(640px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)]', rows: 8, title: null });
const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'dialog', { widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 6 });
const DocumentNavigatorHost = retryableSurface(async () => ({ default: (await import('@/ui/layout/DocumentNavigatorHost')).DocumentNavigatorHost }), 'Document Navigator', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5, title: DOCUMENT_NAVIGATOR_COPY.title });

// The curated synonym table is ~24 kB of pure search data that only ranks
// command palette matches — nothing renders it and nothing outside search reads
// it. It loads on the first palette open, and on idle before that, so a cold
// boot no longer carries it. Until it resolves, every command is still
// searchable by title, group and its own base keywords; `paletteCommands`
// recomputes with the synonyms the moment the table lands.
export type CommandAliasLookup = (title: string) => string | undefined;
const importCommandAliases = () => import('@/lib/command/commandAliases');

// ── 2. Dialog and recipe loaders ─────────────────────────────────────────────

// The MenuBar-owned dialogs resolve from one lazy barrel
// (`menuBarDialogs.ts`), so Rollup emits a single chunk for the group instead
// of pinning ~55 kB of dialog source into the entry chunk of every cold boot.
// Like ExportDialog above, the group mounts on first open and then stays
// mounted; unlike ExportDialog, several open paths flip flags inline and two
// dialogs are store-driven, so the render gate unions the mount latch with
// every open request rather than trusting callbacks alone.
const importMenuBarDialogs = () => import('@/ui/dialogs/menuBarDialogs');
// Warm the dialog chunk once the browser is idle so the first open resolves
// from cache (AppShell's `prefetchEditorChrome` precedent).
const prefetchMenuBarDialogs = (): void => {
  const warm = () => void importMenuBarDialogs().catch(() => undefined);
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 2000 });
  } else {
    window.setTimeout(warm, 300);
  }
};
const DocumentSizeDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).DocumentSizeDialog }), 'New Canvas', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5 });
const NewLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).NewLayerDialog }), 'New Layer', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]' });
const NewGroupDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).NewGroupDialog }), 'New Group', 'dialog', { rows: 1 });
const DuplicateLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).DuplicateLayerDialog }), 'Duplicate Layer', 'inline');
const RenameLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).RenameLayerDialog }), 'Rename Layer', 'dialog', { rows: 1 });
const TextLayerDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).TextLayerDialog }), 'Text Layer', 'dialog', { widthClass: 'w-[min(460px,calc(100vw-24px))]', rows: 5, title: 'Add Text Layer' });
const CanvasSizeDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).CanvasSizeDialog }), 'Canvas Size', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5 });
const RotateImageDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).RotateImageDialog }), 'Rotate Image', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 4 });
const TrimDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).TrimDialog }), 'Trim', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5 });
const SizeOnlyDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).SizeOnlyDialog }), 'Image Size');
const NewGuideDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).NewGuideDialog }), 'New Guide');
const PhotoActionDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PhotoActionDialog')).PhotoActionDialog }), 'Photo Action', 'dialog', { title: null });
const PhotoActionPreviewHost = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PhotoActionPreviewHost')).PhotoActionPreviewHost }), 'Photo Action Preview', 'inline');
const RecentFilesDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).RecentFilesDialog }), 'Recent Files', 'dialog', { widthClass: 'w-[min(560px,calc(100vw-24px))]', rows: 6, title: 'Open Recent' });
const ColorRangeDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/ColorRangeDialogHost')).ColorRangeDialogHost }), 'Color Range', 'dialog', { rows: 6 });
const SavedSelectionDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).SavedSelectionDialog }), 'Saved Selection', 'dialog', { title: null });
// First-use (`menu-rare-lazy/`, not precached, not idle-warmed): no offline path needs these three, so they load
// on their own first open, under their own Suspense and mount latch, never with the group above.
const EditorHandoffFallbackDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/EditorHandoffFallbackDialog')).EditorHandoffFallbackDialog }), 'Editor Handoff Fallback', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 5, title: 'Full Editor Report' });
const SaveProjectAsDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).SaveProjectAsDialog }), 'Save Project As');
const PreferencesDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/PreferencesDialog')).PreferencesDialog }), 'Preferences', 'dialog', { widthClass: 'w-[min(680px,calc(100vw-32px))]', rows: 8 });
const ShortcutsDialog = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).ShortcutsDialog }), 'Shortcuts', 'dialog', { widthClass: 'w-[min(720px,calc(100vw-24px))]', rows: 10, title: 'Keyboard Shortcuts' });
const AboutDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/AboutDialog')).AboutDialog }), 'About', 'dialog', { title: null });
const DocumentInfoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/info/DocumentInfoDialog')).DocumentInfoDialog }), 'Document Info', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 8 });
/** A logo lands as a mark on the photo, not over it: this share of its width or height, whichever fills first. */
const BRAND_LOGO_SHARE = 0.4;
const BrandKitsDialog = retryableSurface(async () => ({ default: (await import('@/ui/hub/BrandKitsDialog')).BrandKitsDialog }), 'Brand Kits', 'dialog', { widthClass: DIALOG_WIDTH_MD, rows: 4 });
const LayerUngroupDialogHost = retryableSurface(async () => ({ default: (await importMenuBarDialogs()).LayerUngroupDialogHost }), 'Layer Ungroup', 'dialog', { title: null });
// First-use (`mask-reuse-lazy/`), not part of the idle-warmed dialog group.
const LayerMaskReviewDialogHost = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/LayerMaskReviewDialogHost')).LayerMaskReviewDialogHost }), 'Layer Mask Review', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 2, title: null });

// The recipe catalog (~105 kB source) is menu-action data, not menu chrome:
// only the copy/download recipe-pack and LLM-prompt actions read it. Loading
// it inside those callbacks keeps `src/lib/automation/recipe/recipes` out of
// the entry chunk (the automation workspace chunk still owns it at runtime).
// The service worker precaches every chunk, so the awaited import resolves
// from cache well inside the browser's transient-activation window for
// clipboard writes.
const importAutomationRecipes = () => import('@/lib/automation/recipe/recipes');

// ── 3. Catalog metadata and helpers ──────────────────────────────────────────

const panelLabels: Record<PanelId, string> = {
  layers: 'Layers',
  properties: 'Adjust',
  history: 'History',
  color: 'Color',
  scopes: 'Scopes',
  navigator: 'Navigator',
  channels: 'Channels',
  project: 'Project',
};
const panelIds = Object.keys(panelLabels) as PanelId[];
// Mirrors PRO_ONLY_PANEL_DOCK_PANEL_IDS. A Set gets no exhaustiveness check from the compiler, so
// this one has to be kept in step by hand — the panelLabels Record above is what catches a new id.
const proOnlyPanelIds = new Set<PanelId>(['scopes', 'navigator', 'channels', 'project']);

const layerCanvasAlignItems: Array<{ kind: LayerAlignKind; label: string }> = [
  { kind: 'left', label: 'Align Layer Left' },
  { kind: 'horizontal-center', label: 'Align Layer Horizontal Center' },
  { kind: 'right', label: 'Align Layer Right' },
  { kind: 'top', label: 'Align Layer Top' },
  { kind: 'vertical-center', label: 'Align Layer Vertical Center' },
  { kind: 'bottom', label: 'Align Layer Bottom' },
];

const layerSelectionAlignItems: Array<{ kind: LayerAlignKind; label: string }> = [
  { kind: 'left', label: 'Align Layer to Selection Left' },
  { kind: 'horizontal-center', label: 'Align Layer to Selection Horizontal Center' },
  { kind: 'right', label: 'Align Layer to Selection Right' },
  { kind: 'top', label: 'Align Layer to Selection Top' },
  { kind: 'vertical-center', label: 'Align Layer to Selection Vertical Center' },
  { kind: 'bottom', label: 'Align Layer to Selection Bottom' },
];
const layerAnchorItems: Array<{ anchor: LayerAnchor; label: string }> = [
  { anchor: 'top-left', label: 'Top Left' },
  { anchor: 'top-center', label: 'Top Center' },
  { anchor: 'top-right', label: 'Top Right' },
  { anchor: 'center-left', label: 'Center Left' },
  { anchor: 'center', label: 'Center' },
  { anchor: 'center-right', label: 'Center Right' },
  { anchor: 'bottom-left', label: 'Bottom Left' },
  { anchor: 'bottom-center', label: 'Bottom Center' },
  { anchor: 'bottom-right', label: 'Bottom Right' },
];

const visibleDialogCommandTitles = new Set([
  'About GIMPshop Web',
  'Apply Layer Mask',
  'Clear History',
  'Crop to Selection',
  'Delete Layer',
  'Delete Layer Mask',
  'Flatten Image',
  'Keyboard Shortcuts',
  'Merge Down',
  'Reset Workspace',
]);

/**
 * On/off rows in View and Window read as a noun with a checkmark ("Rulers ✓"), the way desktop
 * menus show state. The palette, the automation catalog and saved recipes still need the verb the
 * row performs, so the title they register is the action: "Hide Rulers" while the check is on,
 * "Show Rulers" while it is off. Keyed by the declared command id, so only rows listed here (and
 * the per-panel Window rows) are rewritten.
 */
const CHECKED_TOGGLE_TITLES: Readonly<Record<string, readonly [whenOn: string, whenOff: string]>> = {
  'editor.view.toggle-rulers': ['Hide Rulers', 'Show Rulers'],
  'editor.view.toggle-annotations': ['Hide Annotations', 'Show Annotations'],
  'editor.view.toggle-guides': ['Hide Guides', 'Show Guides'],
  'editor.view.toggle-snap-to-guides': ['Disable Snap to Guides', 'Enable Snap to Guides'],
  'editor.view.toggle-pixel-grid': ['Hide Pixel Grid', 'Show Pixel Grid'],
  'editor.view.toggle-before-after-compare': ['Hide Before and After', 'Show Before and After'],
  'editor.view.toggle-panels': ['Hide Panels', 'Show Panels'],
  'editor.view.toggle-performance-hud': ['Hide Performance HUD', 'Show Performance HUD'],
  'editor.view.toggle-two-up': ['Single', 'Two Up'],
  'editor.view.toggle-zen-mode': ['Exit Zen Mode', 'Zen Mode'],
};
const PANEL_TOGGLE_ID = /^editor\.window\.toggle-[a-z-]+-panel$/;

function checkedToggleCommandTitle(item: Pick<DropdownItem, 'checked' | 'commandId' | 'label' | 'standaloneToggle'>): string | null {
  if (!item.standaloneToggle || typeof item.checked !== 'boolean' || !item.commandId) return null;
  const pair = CHECKED_TOGGLE_TITLES[item.commandId];
  if (pair) return item.checked ? pair[0] : pair[1];
  return PANEL_TOGGLE_ID.test(item.commandId) ? (item.checked ? 'Hide ' : 'Show ') + item.label + ' Panel' : null;
}

/**
 * The registered title behind a row: a plain-label row (see `PLAIN_MENU_LABELS`) answers with its original label, so
 * disabled reasons, the Hub allowlist and full-photo admission read the same title the palette and catalog use.
 */
function menuCommandTitle(item: DropdownItem): string {
  return checkedToggleCommandTitle(item) ?? item.commandTitle ?? stripMenuCommandTitle((item.menuOnly ? plainRowOriginalLabel(item.label) : undefined) ?? item.label);
}

/** Canonical palette command ID for a menu leaf, resolving plain-label `menuOnly` rows back to their registered ID. */
function menuLeafPaletteId(menuLabel: string, item: DropdownItem, automationId?: string): string {
  if (automationId) return automationId;
  const title = menuCommandTitle(item);
  if (item.humanOnly) return item.commandId ?? `human:${menuLabel}:${title}`;
  return editorCommandAutomationMeta(menuLabel, title, { id: item.commandId }).id;
}

function commandNeedsFullPhoto(group: string, id: string, sideEffect?: ReturnType<typeof editorCommandAutomationMeta>['sideEffect']): boolean {
  if (id.startsWith('preset:') || id.startsWith('tool-options:crop:')) return true;

  switch (group) {
    case 'Image':
    case 'Layer':
    case 'Select':
    case 'Filter':
      return sideEffect !== 'view' && sideEffect !== 'read';
    case 'Edit':
      if (id === 'editor.edit.paste-place-image') return true;
      if (id === 'editor.edit.command-palette' || id === 'editor.edit.preferences' || id === 'editor.edit.free-transform') return false;
      return sideEffect === 'reversible-edit' || sideEffect === 'destructive';
    case 'File':
      return id === 'editor.file.place-as-layer' || id === 'editor.file.replace-contents' || id === 'editor.file.revert-to-saved';
    case 'View':
      return sideEffect === 'reversible-edit' || id === 'editor.view.add-annotation';
    default:
      return false;
  }
}

function mapDropdownItems(
  items: DropdownItem[],
  transform: (item: DropdownItem) => DropdownItem,
): DropdownItem[] {
  return items.map((item) => {
    const withChildren = item.children
      ? { ...item, children: mapDropdownItems(item.children, transform) }
      : item;
    return transform(withChildren);
  });
}

function forEachDropdownLeaf(items: DropdownItem[], visit: (item: DropdownItem, path: string) => void, path = ''): void {
  for (const item of items) {
    if (item.children?.length) {
      forEachDropdownLeaf(item.children, visit, path + ' › ' + item.label);
      continue;
    }

    visit(item, path);
  }
}

const layerColorOptions: Array<{ value: LayerColorLabel; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'red', label: 'Red' },
  { value: 'orange', label: 'Orange' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
  { value: 'purple', label: 'Purple' },
  { value: 'gray', label: 'Gray' },
];

const pickerPaletteOptions = [
  { id: 'target-foreground', title: 'Color Picker: Sample Foreground', options: { pickerTarget: 'foreground' } },
  { id: 'target-background', title: 'Color Picker: Sample Background', options: { pickerTarget: 'background' } },
  { id: 'source-merged', title: 'Color Picker: Source Merged', options: { pickerSampleMerged: true } },
  { id: 'source-layer', title: 'Color Picker: Source Layer', options: { pickerSampleMerged: false } },
  { id: 'sample-point', title: 'Color Picker: Point Sample', options: { pickerSampleSize: 1 } },
  { id: 'sample-3x3', title: 'Color Picker: 3×3 Average', options: { pickerSampleSize: 3 } },
  { id: 'sample-5x5', title: 'Color Picker: 5×5 Average', options: { pickerSampleSize: 5 } },
] as const;

interface WorkspaceMenu { label: string; items: DropdownItem[]; paletteOnly?: DropdownItem[] }

/**
 * Menu rows whose shown label is plainer than the registered title (an algorithm name, a CW/CCW direction, an internal
 * pack name). The row becomes `menuOnly` and the original moves to the menu's palette-only list, so the registered
 * title and id do not change (saved recipes, Ask, automation). Search Commands prints the plain words too (the table
 * lives in `plainMenuLabels.ts`) and keeps the registered words as a search keyword, except where the plain words need
 * their submenu. The new words are also palette keywords in `commandAliases.ts`.
 */
const PLAIN_MENU_LABELS: Readonly<Record<string, Partial<DropdownItem>>> = Object.fromEntries(
  Object.entries(PLAIN_MENU_LABEL_WORDS).map(([original, label]) => [original, { label }]),
);

/** Essentials' "Go to Scopes Panel in Pro Workspace" rows read "Go to Scopes in Pro"; the registered title keeps the long form. */
const PRO_PANEL_ROW = /^(Go to) (.+) Panel in Pro Workspace$/u;

const ORIGINAL_MENU_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries(PLAIN_MENU_LABELS).map(([original, plain]) => [plain.label!, original]),
);
const PLAIN_PRO_PANEL_ROW = /^(Go to) (.+) in Pro$/u;

/** The original label of a plain-label row, or undefined when `label` is not one. */
function plainRowOriginalLabel(label: string): string | undefined {
  const original = ORIGINAL_MENU_LABELS.get(label);
  if (original) return original;
  const pro = PLAIN_PRO_PANEL_ROW.exec(label);
  return pro ? pro[1]! + ' ' + pro[2]! + ' Panel in Pro Workspace' : undefined;
}

/** The plain label for a leaf row, if it has one. */
function plainMenuLabel(label: string): Partial<DropdownItem> | undefined {
  const plain = PLAIN_MENU_LABELS[label];
  if (plain) return plain;
  const pro = PRO_PANEL_ROW.exec(label);
  return pro ? { label: pro[1]! + ' ' + pro[2]! + ' in Pro' } : undefined;
}

/** A filter dialog's heading: the words its menu row shows, without the ellipsis. */
function photoActionTitle(label: string): string {
  return (plainMenuLabel(label + '…')?.label ?? label).replace(/…$/u, '');
}

/**
 * Developer readouts, specialist generators and sample tours that the Essentials menus leave out. They move to the
 * menu's palette-only list there (the same list retired rows use), so every command stays registered and searchable,
 * and Pro shows them in place as before.
 */
const ESSENTIALS_PALETTE_ONLY_LABELS = new Set([
  'Inspect Pixel Provenance', 'Copy Navigator View Summary', 'Copy Workspace Summary', 'Performance HUD',
  'Canny Edges…', 'Normal Map…', 'Stamp Visible', 'Specialist Tools', 'Export Layered File', 'Try Sample', 'Samples',
  'Cut Pixels at Scale', 'Copy Composite at Scale', 'Share Details', 'Color Palette',
]);

function essentialsPaletteOnlyRow(label: string): boolean {
  return ESSENTIALS_PALETTE_ONLY_LABELS.has(label) || label.startsWith('Try Sample:');
}

/** Drops leading, trailing and doubled separators left behind when rows leave a menu. */
function tidySeparators(items: DropdownItem[]): DropdownItem[] {
  const tidy = items.filter((item, index) => item.label !== '-' || (index > 0 && items[index - 1]!.label !== '-'));
  while (tidy[0]?.label === '-') tidy.shift();
  while (tidy[tidy.length - 1]?.label === '-') tidy.pop();
  return tidy;
}

/** Applies the plain labels everywhere and the Essentials row choices for `experienceMode`. */
function workspaceMenu(menu: WorkspaceMenu, experienceMode: ExperienceMode): WorkspaceMenu {
  const essentials = experienceMode === 'essentials';
  const moved: DropdownItem[] = [];
  const visit = (items: DropdownItem[]): DropdownItem[] => {
    let removed = false;
    const out: DropdownItem[] = [];
    for (const item of items) {
      if (essentials && essentialsPaletteOnlyRow(item.label)) {
        moved.push(item);
        removed = true;
        continue;
      }
      const plain = item.children ? undefined : plainMenuLabel(item.label);
      if (plain) {
        moved.push(item);
        out.push({ ...item, ...plain, menuOnly: true });
        continue;
      }
      out.push(item.children ? { ...item, children: visit(item.children) } : item);
    }
    return removed ? tidySeparators(out) : out;
  };
  const items = visit(menu.items);
  return moved.length ? { ...menu, items, paletteOnly: [...(menu.paletteOnly ?? []), ...moved] } : menu;
}

function projectFileNameDraft(documentName: string): string {
  const trimmed = documentName.trim() || 'Untitled';
  return /\.gimpshop$/i.test(trimmed) ? trimmed : trimmed + '.gimpshop';
}

function includeAutomationInWorkspaceReset(
  summary: WorkspaceResetSummary | null,
  automationPanelCollapsed: boolean,
): WorkspaceResetSummary | null {
  if (automationPanelCollapsed) {
    return summary;
  }

  if (summary) {
    return {
      ...summary,
      body: summary.body.replace(
        ' The current document, layers, and history stay unchanged.',
        ' This will also collapse the Automation panel. The current document, layers, and history stay unchanged.',
      ),
    };
  }

  return {
    body: 'Reset workspace layout? This will collapse the Automation panel. The current document, layers, and history stay unchanged.',
    collapsedPanelCount: 0,
    collapsedPanelLabels: [],
    confirmLabel: 'Reset Workspace',
    expandedPanelCount: 0,
    expandedPanelLabels: [],
    restoresPanelDock: false,
    restoresPanelWidth: false,
    restoresPerfHud: false,
    restoresPixelGrid: false,
    restoresRulers: false,
    restoresGuides: false,
    restoresGuideSnapping: false,
    restoresEssentialPanel: false,
    restoresEffectComparison: false,
    restoresEffectComparisonSplit: false,
    title: 'Reset Workspace',
  };
}

/**
 * Run a whole-document flip or rotate, or say why it cannot run.
 *
 * `flipDocument` and `rotateDocument` end in `geometryHost?.(…)`, so a missing
 * resource bridge — a compositor that never initialised, or a lost WebGL2
 * context — made all four menu items a complete no-op: no work, no toast, no
 * History entry, no explanation, while the items stay enabled on `hasDocument`
 * alone. The other five geometry commands reach the same operation through
 * `executeManualDocumentGeometry`, which refuses out loud; these four now say
 * the same sentence, taken from the same constant so the two cannot drift.
 *
 * Declared at module scope on purpose: a binding inside the component would owe
 * the menu memo a dependency-array entry it does not need.
 */
function runDocumentGeometryEdit(apply: () => void, actions: CanvasActions | null): void {
  if (useEditorStore.getState().resourceBridge?.executeManualDocumentGeometry) {
    apply();
    return;
  }

  actions?.showToast(geometryEditNotReadyMessage, 'error');
}

// ── 4. Command and rendering closure ─────────────────────────────────────────

/**
 * One menu of the bar. The trigger keeps its identity across renders, so the
 * closed menu's Radix tree skips the bar's re-renders (see Dropdown) and only
 * an open menu reads the rebuilt items.
 */
const MenuBarMenu = memo(function MenuBarMenu({
  admit,
  index,
  isActive,
  isOpen,
  items,
  label,
  onHorizontalExit,
  onOpenChange,
  onTriggerFocus,
  onTriggerKeyDown,
  onTriggerPointerEnter,
  registerTrigger,
}: {
  admit: (group: string, item: DropdownItem) => boolean;
  index: number;
  isActive: boolean;
  isOpen: boolean;
  items: DropdownItem[];
  label: string;
  onHorizontalExit: (index: number, direction: -1 | 1) => void;
  onOpenChange: (label: string, index: number, open: boolean) => void;
  onTriggerFocus: (index: number) => void;
  onTriggerKeyDown: (index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onTriggerPointerEnter: (label: string, index: number) => void;
  registerTrigger: (label: string, node: HTMLButtonElement | null) => void;
}) {
  const triggerRef = useCallback((node: HTMLButtonElement | null) => {
    registerTrigger(label, node);
  }, [label, registerTrigger]);
  const handleOpenChange = useCallback((open: boolean) => {
    onOpenChange(label, index, open);
  }, [index, label, onOpenChange]);
  const handleHorizontalExit = useCallback((direction: -1 | 1) => {
    onHorizontalExit(index, direction);
  }, [index, onHorizontalExit]);
  const trigger = useMemo(() => (
    <button
      className="btn btn-ghost focus-ring mo-press h-7 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
      onFocus={() => onTriggerFocus(index)}
      onKeyDown={(event) => onTriggerKeyDown(index, event)}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') onTriggerPointerEnter(label, index); }}
      ref={triggerRef}
      role="menuitem"
      tabIndex={isActive ? 0 : -1}
      type="button"
    >
      {label}
    </button>
  ), [index, isActive, label, onTriggerFocus, onTriggerKeyDown, onTriggerPointerEnter, triggerRef]);
  const beforeSelect = useCallback((item: DropdownItem) => admit(label, item), [admit, label]);
  return (
    <Dropdown
      beforeSelect={beforeSelect}
      items={items}
      modal={false}
      onHorizontalExit={handleHorizontalExit}
      onOpenChange={handleOpenChange}
      open={isOpen}
      trigger={trigger}
      triggerRole="menuitem"
    />
  );
});

/**
 * Hands focus back to the Search Commands launcher after the palette closes. The focus is for the
 * keyboard, not a request to explain the button: its tooltip stays shut until the person moves the
 * pointer onto it or focus leaves it, so it is not left hanging over the bar after a command runs.
 */
export function focusPaletteLauncherQuietly(launcher: HTMLElement): void {
  launcher.dataset.tooltipQuiet = 'true';
  launcher.focus();
}

function wakePaletteLauncherTooltip(event: { currentTarget: HTMLElement }): void {
  delete event.currentTarget.dataset.tooltipQuiet;
}

/**
 * The bar's right-hand launchers, on plain props and stable handlers so a
 * document or colour change re-renders none of their tooltips.
 */
export const MenuBarLaunchers = memo(function MenuBarLaunchers({
  commandCount, experienceMode, hubOpen, launch, paletteLauncherRef, paletteOpen = false,
}: {
  commandCount: number;
  experienceMode: ExperienceMode;
  hubOpen: boolean;
  launch: { changeExperienceMode: (mode: ExperienceMode) => void; openCommandPalette: () => void };
  paletteLauncherRef: RefObject<HTMLButtonElement>;
  /** While the palette is open its tooltip stays shut: an open tooltip layer would take the palette's first Escape. */
  paletteOpen?: boolean;
}) {
  const paletteLauncher = commandPaletteLauncherMeta(commandCount, SHORTCUTS.commandPalette, experienceMode);
  // Each segment says what choosing it gives, whichever mode is current.
  const workspaceItems = EXPERIENCE_MODE_OPTIONS.map((option) => ({
    label: option.label,
    value: option.value,
    tooltip: option.value === 'essentials'
      ? 'Layers, Adjust, History and Color'
      : 'Every tool, plus Scopes, Navigator, Channels, Project and Automation',
  }));
  const [paletteTooltipOpen, setPaletteTooltipOpen] = useState(false);
  useEffect(() => { if (paletteOpen) setPaletteTooltipOpen(false); }, [paletteOpen]);
  return (
    <>
    {hubOpen ? null : (
      <div className="mr-2 shrink-0" data-experience-mode={experienceMode}>
        <ToggleGroup
          items={workspaceItems}
          label="Workspace"
          onValueChange={(value) => {
            if (value !== experienceMode) launch.changeExperienceMode(value as ExperienceMode);
          }}
          value={experienceMode}
        />
      </div>
    )}
    <Tooltip
      content={paletteLauncher.tooltip}
      onOpenChange={(next) => setPaletteTooltipOpen(next && paletteLauncherRef.current?.dataset.tooltipQuiet !== 'true')}
      open={paletteTooltipOpen && !paletteOpen}
      side="bottom"
    >
      <button
        aria-label={paletteLauncher.ariaLabel}
        onBlur={wakePaletteLauncherTooltip}
        onPointerMove={wakePaletteLauncherTooltip}
        className="btn btn-quiet focus-ring mo-press mr-2 flex h-7 shrink-0 items-center justify-center gap-2 rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover lg:min-w-[188px] lg:justify-between"
        onClick={launch.openCommandPalette}
        ref={paletteLauncherRef}
        type="button"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden truncate lg:inline">{paletteLauncher.label}</span>
          <span className="sr-only lg:hidden">{paletteLauncher.compactLabel}</span>
        </span>
        <kbd className="numeric hidden shrink-0 rounded-[6px] bg-control-fill px-1.5 py-0.5 text-[11px] leading-none text-secondary lg:inline">
          {shortcutGlyphLabel(paletteLauncher.shortcut)}
        </kbd>
      </button>
    </Tooltip>
    </>
  );
});

const NO_DOCUMENT_TABS: readonly DocumentTabSummary[] = [];

export function MenuBar() {
  const legacyRunActive = useAgentWorkspaceStore(state => state.liveRunGuard);
  const actions = useCanvasActions();
  const menuEffectPreview = useMenuEffectPreviewBindings((request) => actions?.previewLookPreset(request) ?? false);
  const commandRegistry = useEditorCommandRegistry();
  const document = useDocumentExceptEffectPreview();
  const projectLinked = useProjectDocumentLinkStore(() => !!document && !!getProjectDocumentLink(document.id));
  const detachedProjectName = useProjectDocumentLinkStore(() => document && detachedProjectPhotos.get(document.id)?.projectName);
  const revertRefusal = useRevertToSavedRefusal(document);
  const saveDestination = actions?.readProjectSaveDestination?.().kind;
  const hasOpenedProjectFile = saveDestination === 'opened-file' || saveDestination === 'correspondence-review';
  const fileCopyRequest = useProjectDocumentLinkStore(state => state.fileCopyRequest);
  const saveAsSource = useRef<ReturnType<NonNullable<typeof actions>['readProjectSaveDestination']> | null>(null);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  // A boolean, not the tool: the menu bar must not re-render on every tool switch.
  const activeToolHidesActionBar = useEditorStore((state) => toolHidesContextualActionBar(state.activeTool));
  const dirty = useEditorStore((state) => state.dirty);
  const documentStartContext = useEditorStore((state) => state.documentStartContext);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentColors = useEditorStore((state) => state.recentColors);
  const savedColors = useEditorStore((state) => state.savedColors);
  const savedPaletteUndo = useEditorStore((state) => state.savedPaletteUndo);
  const history = useEditorStore((state) => state.history);
  const activeEssentialPanel = useEditorStore((state) => state.activeEssentialPanel);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showGuides = useEditorStore((state) => state.showGuides);
  const showAnnotations = useEditorStore((state) => state.showAnnotations);
  const snapToGuides = useEditorStore((state) => state.snapToGuides);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const showPanels = useEditorStore((state) => state.showPanels);
  const showPerfHud = useEditorStore((state) => state.showPerfHud);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const undo = useEditorStore((state) => state.undo);
  // The same rule as Cmd/Ctrl+Z: an unfinished draft's step goes first when it is the newest thing done.
  const undoNewest = useCallback(() => { if (!undoCanvasDraft()) undo('press'); }, [undo]);
  const redo = useEditorStore((state) => state.redo);
  const redoNewest = useCallback(() => { if (!redoCanvasDraft()) redo('press'); }, [redo]);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addGroup = useEditorStore((state) => state.addGroup);
  const duplicateActiveLayer = useEditorStore((state) => state.duplicateActiveLayer);
  const deleteActiveLayer = useEditorStore((state) => state.deleteActiveLayer);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const moveActiveLayer = useEditorStore((state) => state.moveActiveLayer);
  const moveActiveLayerToBoundary = useEditorStore((state) => state.moveActiveLayerToBoundary);
  const setLayerVisibility = useEditorStore((state) => state.setLayerVisibility);
  const isolateLayerVisibility = useEditorStore((state) => state.isolateLayerVisibility);
  const showAllLayers = useEditorStore((state) => state.showAllLayers);
  const setLayerLocked = useEditorStore((state) => state.setLayerLocked);
  const setLayerName = useEditorStore((state) => state.setLayerName);
  const setLayerColorLabel = useEditorStore((state) => state.setLayerColorLabel);
  const setLayerBlendMode = useEditorStore((state) => state.setLayerBlendMode);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const selectFromActiveLayerMask = useEditorStore((state) => state.selectFromActiveLayerMask);
  const selectLuminosity = useEditorStore((state) => state.selectLuminosity);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const setAllGroupsCollapsed = useEditorStore((state) => state.setAllGroupsCollapsed);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const applyPreset = useEditorStore((state) => state.applyPreset);
  const customPresets = useEditorStore((state) => state.customPresets);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const applyAutoLevels = useEditorStore((state) => state.applyAutoLevels);
  const applyAutoColor = useEditorStore((state) => state.applyAutoColor);
  const applyAutoContrast = useEditorStore((state) => state.applyAutoContrast);
  const applyAutoWhiteBalance = useEditorStore((state) => state.applyAutoWhiteBalance);
  const flipDocument = useEditorStore((state) => state.flipDocument);
  const rotateDocument = useEditorStore((state) => state.rotateDocument);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const customLayerStylePresets = useEditorStore((state) => state.customLayerStylePresets);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const rasterizeTextLayer = useEditorStore((state) => state.rasterizeTextLayer);
  const textLayerToSelection = useEditorStore((state) => state.textLayerToSelection);
  const rasterizeVectorLayer = useEditorStore((state) => state.rasterizeVectorLayer);
  const convertToSmartObject = useEditorStore((state) => state.convertToSmartObject);
  const rasterizeSmartObject = useEditorStore((state) => state.rasterizeSmartObject);
  // A contents tab is the only place Commit Contents means anything, and the link lives on the tab.
  const editingSmartObjectContents = useDocumentTabsStore(
    (state) => Boolean(state.tabs.find((tab) => tab.id === state.activeTabId)?.smartObjectEdit),
  );
  const hasOtherPhotoTab = useDocumentTabsStore((state) => state.tabs.some(
    tab => tab.id !== state.activeTabId && tab.session?.document,
  ));
  const vectorLayerToSelection = useEditorStore((state) => state.vectorLayerToSelection);
  const centerTextLayer = useEditorStore((state) => state.centerTextLayer);
  const fitTextLayerToWidth = useEditorStore((state) => state.fitTextLayerToWidth);
  const fitTextLayerToBounds = useEditorStore((state) => state.fitTextLayerToBounds);
  const layerBoundsToSelection = useEditorStore((state) => state.layerBoundsToSelection);
  const alignLayer = useEditorStore((state) => state.alignLayer);
  const snapLayerToAnchor = useEditorStore((state) => state.snapLayerToAnchor);
  const centerLayer = useEditorStore((state) => state.centerLayer);
  const resetLayerTransform = useEditorStore((state) => state.resetLayerTransform);
  const fitLayerToBounds = useEditorStore((state) => state.fitLayerToBounds);
  const fillLayerToBounds = useEditorStore((state) => state.fillLayerToBounds);
  const cropLayerToBounds = useEditorStore((state) => state.cropLayerToBounds);
  const setLayerClipToBelow = useEditorStore((state) => state.setLayerClipToBelow);
  const setAdjustmentScope = useEditorStore((state) => state.setAdjustmentScope);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const selectAll = useEditorStore((state) => state.selectAll);
  const selectNone = useEditorStore((state) => state.selectNone);
  const canReselect = useEditorStore((state) => reselectableSelection(state) !== null);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const clearRecentFiles = useEditorStore((state) => state.clearRecentFiles);
  const clearRecentColors = useEditorStore((state) => state.clearRecentColors);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const toggleGuides = useEditorStore((state) => state.toggleGuides);
  const toggleAnnotations = useEditorStore((state) => state.toggleAnnotations);
  const toggleGuideSnapping = useEditorStore((state) => state.toggleGuideSnapping);
  const addGuide = useEditorStore((state) => state.addGuide);
  const addGuides = useEditorStore((state) => state.addGuides);
  const clearGuides = useEditorStore((state) => state.clearGuides);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const togglePerfHud = useEditorStore((state) => state.togglePerfHud);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const resetWorkspace = useEditorStore((state) => state.resetWorkspace);
  const setAllPanelsCollapsed = useEditorStore((state) => state.setAllPanelsCollapsed);
  const togglePanel = useEditorStore((state) => state.togglePanel);
  const appearance = useEditorStore((state) => state.appearance);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const setAppearanceTheme = useEditorStore((state) => state.setAppearanceTheme);
  const setExperienceMode = useEditorStore((state) => state.setExperienceMode);
  const zenMode = useEditorStore((state) => state.zenMode);
  const twoUpOpen = useTwoUpStore((state) => state.open);
  const twoUpPossible = useDocumentTabsStore(canShowTwoUp);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const hubFileCommands = useSyncExternalStore(subscribeHubFileMenuCommands, getHubFileMenuCommands);
  const projectUndoMenu = useSyncExternalStore(subscribeProjectUndoMenu, getProjectUndoMenu);
  const projectSteps = useProjectSteps(projectUndoMenu?.projectId ?? null, projectUndoMenu?.createdAt ?? null);
  const projectUndoName = projectSteps.undo && projectChangeName(projectSteps.undo);
  const projectRedoName = projectSteps.redo && projectChangeName(projectSteps.redo);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  // SavedSelectionDialog owns its open state in the store; the lazy dialog
  // group's mount gate must see it open even though no MenuBar callback runs.
  const savedSelectionDialogMode = useEditorStore((state) => state.savedSelectionDialog);
  const colorRangeDialogOpen = useColorRangeDialogStore((state) => state.open);
  const layerUngroupReviewOpen = useLayerUngroupReviewStore((state) => state.review !== null);
  const layerMaskReviewVisit = useLayerMaskReviewStore((state) => state.review?.visit ?? null);
  const layerUngroupHostAliveRef = useRef(false);
  useEffect(() => {
    layerUngroupHostAliveRef.current = true;
    return () => {
      layerUngroupHostAliveRef.current = false;
      const visit = useLayerUngroupReviewStore.getState().review;
      queueMicrotask(() => {
        if (!layerUngroupHostAliveRef.current && useLayerUngroupReviewStore.getState().review === visit) closeLayerUngroupReview();
      });
    };
  }, []);

  const [automationPanelCollapsed, setAutomationPanelCollapsed] = useState(loadAutomationPanelCollapsed);
  const [hasCustomProSplit, setHasCustomProSplit] = useState(hasSavedProPanelDockSplit);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const paletteTypedAhead = usePaletteHeadStart(commandPaletteOpen);
  const { visit: documentNavigatorVisit, openDocumentNavigator, closeDocumentNavigator,
    loadFailed: documentNavigatorLoadFailed, failDocumentNavigatorLoad, dismissDocumentNavigatorLoadFailure } = useDocumentNavigatorLauncher();
  const commandPaletteSearchRef = useRef<CommandPaletteSearchSnapshot | null>(null);
  const rememberCommandPaletteSearch = useCallback((snapshot: CommandPaletteSearchSnapshot | null) => {
    commandPaletteSearchRef.current = snapshot;
  }, []);
  const [commandAliasKeywords, setCommandAliasKeywords] = useState<CommandAliasLookup | null>(null);
  const [imageSizePackOpen, setImageSizePackOpen] = useState(false);
  const [marketplaceBatchOpen, setMarketplaceBatchOpen] = useState(false);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const exportVisitRef = useRef({ active: false });
  const [exportVisit, setExportVisit] = useState(exportVisitRef.current);
  const [layeredExportRequest, setLayeredExportRequest] = useState<LayeredExportDialogRequest | null>(null);
  const [layeredExportMounted, setLayeredExportMounted] = useState(false);
  // Latches on first open so the lazy dialog module only loads on demand, then
  // stays mounted for Radix close animations and focus return.
  const [exportDialogMounted, setExportDialogMounted] = useState(false);
  // Same latch for the `menuBarDialogs` group.
  const [menuDialogsMounted, setMenuDialogsMounted] = useState(false);
  const [rareDialogsMounted, setRareDialogsMounted] = useState(false);
  const [colorRangeDialogMounted, setColorRangeDialogMounted] = useState(false);
  const [canvasDialogOpen, setCanvasDialogOpen] = useState(false);
  const [trimDialogOpen, setTrimDialogOpen] = useState(false);
  const [rotateDialogOpen, setRotateDialogOpen] = useState(false);
  const [scaleDialogOpen, setScaleDialogOpen] = useState(false);
  const [newGuideDialogOpen, setNewGuideDialogOpen] = useState(false);
  const [smartObjectCommitReview, setSmartObjectCommitReview] = useState<{
    document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>;
    tabId: string;
    link: SmartObjectContentsEdit;
    sourceChanged?: boolean;
  } | null>(null);
  const openSmartObjectCommitReview = useCallback(() => {
    const { document } = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const tab = tabs.tabs.find(candidate => candidate.id === tabs.activeTabId);
    if (!document || !tab?.smartObjectEdit) return;
    const link = tab.smartObjectEdit;
    const sourceChanged = tabs.tabs.some(candidate => candidate.id === link.parentTabId) && !link.parentSourceMatches(true);
    setSmartObjectCommitReview({ document, tabId: tab.id, link, sourceChanged });
  }, []);
  const [newGuideOrientation, setNewGuideOrientation] = useState<GuideOrientation>('vertical');
  const [newGuidePosition, setNewGuidePosition] = useState(0);
  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [documentInfoOpen, setDocumentInfoOpen] = useState(false);
  const [brandKitsOpen, setBrandKitsOpen] = useState(false);
  const [brandKitsMounted, setBrandKitsMounted] = useState(false);
  const [recentDialogOpen, setRecentDialogOpen] = useState(false);
  const [preferencesDialogOpen, setPreferencesDialogOpen] = useState(false);
  // Each Settings… (Cmd+,) bumps the request so Accounts opens again even when nothing else changed. A pending
  // request (> 0) mounts the first-use rare dialogs; PreferencesDialog hands it back once Accounts is open, so a stale
  // request can never reopen Accounts over a later Edit › Preferences….
  const [accountsRequest, setAccountsRequest] = useState(0);
  const settingsSeq = useRef(0);
  useOpenSettingsEvent(() => { settingsSeq.current += 1; setAccountsRequest(settingsSeq.current); }, isDesktopAccountsHost(getPlatformHost()));
  const placeBrandLogo = useCallback(async (file: File) =>
    await actions?.openImageFile(file, 'place', { recordRecent: false, placeWithin: BRAND_LOGO_SHARE }) === true, [actions]);
  const handleAccountsRequest = useCallback((request: number) => {
    setAccountsRequest(current => (current === request ? 0 : current));
  }, []);
  const [newLayerDialogOpen, setNewLayerDialogOpen] = useState(false);
  const [newGroupDialogOpen, setNewGroupDialogOpen] = useState(false);
  const layerDuplicateWorkflow = useLayerDuplicateWorkflow();
  const [renameLayerDialogOpen, setRenameLayerDialogOpen] = useState(false);
  const [textLayerDialogOpen, setTextLayerDialogOpen] = useState(false);
  const [saveAsDialogOpen, setSaveAsDialogOpen] = useState(false);
  const saveAsVisitRef = useRef(0);
  const [saveAsVisit, setSaveAsVisit] = useState(0);
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const clearHistoryWorkflow = useHistoryClearWorkflow();
  const openClearHistoryReview = clearHistoryWorkflow.begin;
  const [clearRecentDialogOpen, setClearRecentDialogOpen] = useState(false);
  const [cropToSelectionDialogOpen, setCropToSelectionDialogOpen] = useState(false);
  const [flattenImageDialogOpen, setFlattenImageDialogOpen] = useState(false);
  const [pendingResetWorkspace, setPendingResetWorkspace] = useState<WorkspaceResetSummary | null>(null);
  const [handoffFallbackText, setHandoffFallbackText] = useState<string | null>(null);
  // A clipboard result may change the fallback only while its copy intent is current.
  const handoffCopyGenerationRef = useRef(0);
  useEffect(() => () => { handoffCopyGenerationRef.current += 1; }, []);
  const [deleteLayerId, setDeleteLayerId] = useState<string | null>(null);
  const [deleteLayerUsesSelection, setDeleteLayerUsesSelection] = useState(false);
  const [mergeDownLayerId, setMergeDownLayerId] = useState<string | null>(null);
  const [newWidth, setNewWidth] = useState(1600);
  const [newHeight, setNewHeight] = useState(1000);
  const [newDpi, setNewDpi] = useState(72);
  const [casDialogOpen, setCasDialogOpen] = useState(false);
  /**
   * The open parameterised photo action, or null (IMP32). One piece of state for all 21: the
   * dialog is descriptor-driven, so there is nothing filter-specific to hold here beyond which
   * filter it is and the values the operator has moved so far.
   */
  const [photoAction, setPhotoAction] = useState<{ method: string; label: string } | null>(null);
  const [photoActionValues, setPhotoActionValues] = useState<EditorCommandParameters>({});

  /** Opens the parameter dialog for one photo action, seeded with what was last applied for it this session, else its defaults. */
  const openPhotoAction = useCallback((method: string, label: string) => {
    setPhotoActionValues(rememberedPhotoActionValues(method) ?? { ...(WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {}) });
    setPhotoAction({ method, label });
  }, []);

  /**
   * Applies the open photo action with the operator's values.
   *
   * The dialog closes FIRST. These filters are synchronous CPU work behind a two-frame yield, so
   * leaving the dialog mounted would freeze it visibly mid-dismiss rather than handing the canvas
   * its spinner.
   */
  const submitPhotoAction = useCallback(() => {
    const open = photoAction;
    if (!open) return;
    const values = photoActionValues;
    setPhotoAction(null);
    const filterActions = actions as Partial<WholeLayerFilterActions> | null;
    const run = filterActions?.[open.method as keyof WholeLayerFilterActions];
    void Promise.resolve(run?.(undefined, values, 'selection')).then((outcome) => {
      if (outcome?.status === 'applied') recordAppliedPhotoAction(open.method, photoActionTitle(open.label), values);
    }).finally(endPhotoActionApply);
  }, [actions, photoAction, photoActionValues]);
  const [fill, setFill] = useState<NewDocumentFill>('transparent');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png');
  const [exportQuality, setExportQuality] = useState(0.92);
  const [exportBackground, setExportBackground] = useState<'transparent' | 'white' | 'black'>('transparent');
  const [exportFileName, setExportFileName] = useState('Untitled.png');
  const [newLayerName, setNewLayerName] = useState('Layer 1');
  const maskCommandRequest = useMaskCommandStore(state => state.request);
  const maskClipboard = useEditorStore(state => state.maskClipboard);
  const [newLayerFill, setNewLayerFill] = useState<LayerFill>('transparent');
  const [newGroupName, setNewGroupName] = useState('Group 1');
  const [renameLayerName, setRenameLayerName] = useState('');
  const [textLayerName, setTextLayerName] = useState('Text 1');
  const [textLayerContent, setTextLayerContent] = useState('New text');
  const [textLayerAlign, setTextLayerAlign] = useState<TextContent['align']>('left');
  const [textLayerBold, setTextLayerBold] = useState(true);
  const [textLayerFontFamily, setTextLayerFontFamily] = useState(DEFAULT_TEXT_FONT_FAMILY);
  const [textLayerFontSize, setTextLayerFontSize] = useState(48);
  const [textLayerItalic, setTextLayerItalic] = useState(false);
  const [textLayerLetterSpacing, setTextLayerLetterSpacing] = useState(0);
  const [textLayerLineHeight, setTextLayerLineHeight] = useState(1.25);
  const [textLayerColor, setTextLayerColor] = useState('#f2f2f4');
  const [saveAsName, setSaveAsName] = useState('Untitled.gimpshop');
  const commandPaletteLauncherRef = useRef<HTMLButtonElement>(null);
  const windowMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuTriggerElementsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [activeMenuIndex, setActiveMenuIndex] = useState(0);
  const [openMenuLabel, setOpenMenuLabel] = useState<string | null>(null);
  const openMenuLabelRef = useRef<string | null>(null);
  // Read only while File or Command Search is open: an always-on read would rerun on every autosave.
  const recoveryCheckpointsWaiting = useRecoveryCheckpointsWaiting(
    actions?.reviewRecoveryCheckpoints !== undefined && (openMenuLabel === 'File' || commandPaletteOpen),
    actions?.documentTabs ?? NO_DOCUMENT_TABS);
  const goToPanel = usePanelNavigation(actions?.showToast, windowMenuTriggerRef);
  const openHistogram = useCallback(() => {
    const { document, hubOpen, zenMode } = useEditorStore.getState();
    const layer = activeLayerOf(document);
    if (!document || !layer) return;
    if (__AGENT_RUNS__ && !hubOpen && !zenMode) {
      const ask = useAgentWorkspaceStore.getState();
      if (!agentWorkspaceLeavesDockShown(ask)) ask.showEditorPanels();
    }
    goToPanel('properties', { kind: 'disclosure', id: 'histogram', documentId: document.id, layerId: layer.id });
  }, [goToPanel]);
  const openLooks = useCallback(() => {
    const { document, hubOpen, zenMode } = useEditorStore.getState();
    const layer = activeLayerOf(document);
    if (!document || !layer) return;
    if (__AGENT_RUNS__ && !hubOpen && !zenMode) {
      const ask = useAgentWorkspaceStore.getState();
      if (!agentWorkspaceLeavesDockShown(ask)) ask.showEditorPanels();
    }
    goToPanel('properties', { kind: 'disclosure', id: 'looks', documentId: document.id, layerId: layer.id });
  }, [goToPanel]);
  const menuRowViewportRef = useRef<HTMLElement>(null);

  // Mount gate for the lazy `menuBarDialogs` group. The union
  // covers every open path that never runs a MenuBar open callback (the
  // `menus` literal's inline setters for Open Recent… / Image Size… /
  // Content-Aware Scale… / Canvas Size… and the store-driven saved-selection
  // flags); the latch effect then keeps the group mounted after close so Radix
  // close animations and focus return stay intact (the ExportDialog contract).
  const menuDialogOpenRequested = newDialogOpen || newLayerDialogOpen || newGroupDialogOpen
    || renameLayerDialogOpen || textLayerDialogOpen
    || canvasDialogOpen || trimDialogOpen || rotateDialogOpen || scaleDialogOpen || casDialogOpen || newGuideDialogOpen
    || colorRangeDialogOpen || recentDialogOpen || photoAction !== null
    || savedSelectionDialogMode !== null || saveAsDialogOpen
    || shortcutsDialogOpen || layerUngroupReviewOpen;
  const menuDialogsVisible = menuDialogsMounted || menuDialogOpenRequested;
  // The first-use dialogs outside the group (About, Preferences, the handoff fallback) have their own latch, so
  // opening one never loads the group and opening the group never fetches them.
  const rareDialogOpenRequested = handoffFallbackText !== null || preferencesDialogOpen || accountsRequest > 0 || aboutDialogOpen || documentInfoOpen;
  const rareDialogsVisible = rareDialogsMounted || rareDialogOpenRequested;

  useEffect(() => {
    if (colorRangeDialogOpen) setColorRangeDialogMounted(true);
  }, [colorRangeDialogOpen]);

  useEffect(() => {
    if (menuDialogOpenRequested) {
      setMenuDialogsMounted(true);
    }
  }, [menuDialogOpenRequested]);

  useEffect(() => {
    if (rareDialogOpenRequested) setRareDialogsMounted(true);
  }, [rareDialogOpenRequested]);

  // Warm the dialog chunk once per MenuBar lifetime; the callbacks and the
  // mount gate never wait on this — it only fills the HTTP/SW cache.
  useEffect(() => {
    prefetchMenuBarDialogs();
  }, []);

  // Resolve the palette's curated synonyms once: immediately when the palette
  // is opening, otherwise on idle so the first open already has them. A failed
  // fetch leaves title/group search intact rather than breaking the menu bar.
  useEffect(() => {
    if (commandAliasKeywords) {
      return;
    }

    let cancelled = false;
    const load = (): void => {
      void importCommandAliases()
        .then((module) => {
          if (!cancelled) {
            setCommandAliasKeywords(() => module.commandAliasKeywords);
          }
        })
        .catch(() => undefined);
    };

    if (commandPaletteOpen) {
      load();
      return () => { cancelled = true; };
    }

    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(load, { timeout: 2000 });
      return () => { cancelled = true; window.cancelIdleCallback(handle); };
    }

    const handle = window.setTimeout(load, 300);
    return () => { cancelled = true; window.clearTimeout(handle); };
  }, [commandAliasKeywords, commandPaletteOpen]);

  useEffect(() => {
    const syncAutomationPanelVisibility = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (isAutomationPanelVisibilityEventDetail(detail)) {
        setAutomationPanelCollapsed(detail.collapsed);
      }
    };

    // Reset Workspace clears the stored dock prefs without a visibility event; read them back.
    const syncDockPrefs = () => {
      setAutomationPanelCollapsed(loadAutomationPanelCollapsed());
      setHasCustomProSplit(hasSavedProPanelDockSplit());
    };

    window.addEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, syncAutomationPanelVisibility);
    window.addEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, syncDockPrefs);
    window.addEventListener(PRO_PANEL_DOCK_SPLIT_EVENT, syncDockPrefs);
    return () => {
      window.removeEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, syncAutomationPanelVisibility);
      window.removeEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, syncDockPrefs);
      window.removeEventListener(PRO_PANEL_DOCK_SPLIT_EVENT, syncDockPrefs);
    };
  }, []);

  const focusCommandPaletteLauncher = useCallback(() => {
    const launcher = commandPaletteLauncherRef.current;
    const canvasWorkspace = globalThis.document.getElementById('canvas-workspace');
    // Under the Project Hub the canvas is inert: focus sent there would be lost.
    const canvasTakesKeys = canvasWorkspace !== null && !canvasWorkspace.inert;
    // Transform Selection's box works from the keyboard, and the next arrow key must reach it.
    const selectionBox = canvasTakesKeys && canvasWorkspace.querySelector<HTMLElement>('[data-transform-selection="box"]');

    if (selectionBox) {
      selectionBox.focus({ preventScroll: true });
      return;
    }
    // An open path is finished with Enter, which the launcher would take for itself.
    if (canvasTakesKeys && canvasPathIsOpen()) {
      canvasWorkspace.focus({ preventScroll: true });
      return;
    }
    if (launcher && launcher.getClientRects().length > 0) {
      focusPaletteLauncherQuietly(launcher);
      return;
    }
    (canvasWorkspace ?? launcher)?.focus();
  }, []);

  const hasDocument = document !== null;
  // The `…Meta` values below are memoized because the menu memo depends on
  // them by reference: a fresh object per render would defeat it outright.
  const effectComparisonMeta = useMemo(
    () => effectComparisonControlMeta(document, compareEffectsEnabled, SHORTCUTS.compareEffects),
    [compareEffectsEnabled, document],
  );
  const activeLayer = activeLayerOf(document);
  const activeLayerIndex = activeLayer && document ? document.layers.findIndex((layer) => layer.id === activeLayer.id) : -1;
  const hasActiveLayer = activeLayer !== null;
  const activeLayerCanClip = Boolean(activeLayer && document && canLayerClipToBelow(document.layers, activeLayer.id));
  const activeLayerParentIsGroup = Boolean(
    activeLayer?.parentId
    && document?.layers.some((candidate) => candidate.id === activeLayer.parentId && candidate.type === 'group'),
  );
  const activeGroup = activeLayer?.type === 'group' ? activeLayer : null;
  const canCutPixels = activeLayer?.type === 'raster' && !activeLayer.locked;
  const canAddEffect = activeLayer !== null && activeLayer.type !== 'group';
  const lastFilter = useLastAppliedFilter();
  const canApplyLookPreset = canAddEffect;
  // Same sentence the store refuses with: only pixel and text layers can show layer styles.
  const layerStylePresetRefusal = activeLayer ? layerStyleTargetRefusal(activeLayer) : null;
  const canApplyLayerStylePreset = activeLayer !== null && layerStylePresetRefusal === null;
  const canApplyTextStylePreset = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const mergeDownMeta = useMemo(() => layerMergeDownActionMeta(document, activeLayer), [activeLayer, document]);
  const canMergeDown = !mergeDownMeta.disabled;
  const stampVisibleMeta = useMemo(() => stampVisibleActionMeta(document), [document]);
  const canStampVisible = !stampVisibleMeta.disabled;
  const mergeVisibleMeta = useMemo(() => layerMergeSetMeta(document, 'visible'), [document]);
  const mergeRootIds = useMemo(
    () => (document ? normalizeLayerOperationIds(document, selectedLayerIds, 'structural') : []),
    [document, selectedLayerIds],
  );
  const mergeLayersMeta = useMemo(() => layerMergeSetMeta(document, 'selected', mergeRootIds), [document, mergeRootIds]);
  const mergeKeyMergesSelection = document !== null && layerMergeKeyMergesSelection(document, mergeRootIds);
  // Both photographic merges read the same normalized multi-select set, so the two
  // menu items agree on eligibility and differ only in label and algorithm.
  const mergeSelectionIds = useMemo(
    () => (document ? normalizeLayerOperationIds(document, selectedLayerIds, 'property') : []),
    [document, selectedLayerIds],
  );
  const exposureFusionMeta = useMemo(
    () => multiLayerMergeActionMeta(document, mergeSelectionIds, 'exposure-fusion'),
    [document, mergeSelectionIds],
  );
  const focusStackMeta = useMemo(
    () => multiLayerMergeActionMeta(document, mergeSelectionIds, 'focus-stack'),
    [document, mergeSelectionIds],
  );
  const canSetGroupPassThrough = activeGroup !== null && activeGroup.blendMode !== 'pass-through';
  const canSetGroupNormal = activeGroup !== null && activeGroup.blendMode !== 'normal';
  const collapseAllGroupsMeta = useMemo(() => groupCollapseActionMeta(document, 'collapse'), [document]);
  const expandAllGroupsMeta = useMemo(() => groupCollapseActionMeta(document, 'expand'), [document]);
  const canRasterizeText = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const canCopyText = Boolean(activeLayer?.text);
  const canTextToSelection = Boolean(activeLayer?.text);
  const canRasterizeVector = rasterizeVectorLayerDisabledReason(activeLayer) === null;
  const canVectorPathToSelection = vectorPathToSelectionDisabledReason(activeLayer) === null;
  const canLayerBoundsToSelection = activeLayer !== null && activeLayer.type !== 'group';
  const canCenterText = Boolean(activeLayer?.text) && activeLayer?.locked !== true;
  const canFitText = canCenterText;
  const hasRasterBelow =
    activeLayer !== null && document !== null
      ? document.layers
          .slice(0, activeLayerIndex)
          .some((layer) => layer.parentId === activeLayer.parentId && layer.type === 'raster')
      : false;
  const hasMatchColorReference = hasOtherPhotoTab || Boolean(document?.layers.some(
    layer => layer.type === 'raster' && layer.id !== activeLayer?.id,
  ));
  const canApplyMask = !layerMaskApplyDisabledReason(activeLayer);
  const hasSelection = Boolean(document?.selection?.bounds);
  // A group or several selected layers turn and flip together, about their shared frame.
  const turnTarget = layerSetTarget(document, activeLayer?.id, selectedLayerIds);
  const turnSet = turnTarget !== null;
  const turnSetReason = turnTarget && layerSetFixedReason(turnTarget);
  const hasSavedSelection = useEditorStore((state) => (state.document ? (state.savedSelections[state.document.id]?.length ?? 0) > 0 : false));
  const canAlignLayer = activeLayer?.type === 'raster' && activeLayer.locked !== true;
  const canFitPixelLayer = activeLayer?.type === 'raster' && !activeLayer.text && activeLayer.locked !== true;
  const canCropPixelLayer = canFitPixelLayer && !activeLayer.vector;
  const layerBlocks = useMemo(() => {
    const crop = (target: LayerAlignTarget) => document && activeLayer && canCropPixelLayer
      ? croppedLayerRefusal(activeLayer, layerAlignTargetBounds(document, target), target)
      : null;
    // Arrange moves the whole selection when the active layer is in it (`moveActiveLayer`), so refuse only when none of it can move.
    const moving = activeLayer && selectedLayerIds.includes(activeLayer.id)
      ? (document?.layers ?? []).filter((layer) => selectedLayerIds.includes(layer.id))
      : activeLayer ? [activeLayer] : [];
    const move = (direction: -1 | 1) => document && activeLayer ? layerSetMoveEndRefusal(document.layers, moving, direction) : null;
    return { cropCanvas: crop('canvas'), cropSelection: crop('selection'), moveDown: move(-1), moveUp: move(1) };
  }, [activeLayer, canCropPixelLayer, document, selectedLayerIds]);
  const canFitViewToSelection = hasDocument && hasSelection;
  const canFitViewToActiveLayer = activeLayer !== null && activeLayer.type !== 'group';
  const canCombineTextWithSelection = canTextToSelection && hasSelection;
  const canCombineLayerBoundsWithSelection = canLayerBoundsToSelection && hasSelection;
  const canAlignLayerToSelection = canAlignLayer && hasSelection;
  const canFitPixelLayerToSelection = canFitPixelLayer && hasSelection;
  const canCropPixelLayerToSelection = canCropPixelLayer && hasSelection;
  const canFitTextToSelection = canFitText && hasSelection;
  const documentUndoLabel = history.undoStack[history.undoStack.length - 1]?.label ?? null;
  const draftUndoLabel = useSyncExternalStore(subscribeCanvasDraftUndo, canvasDraftUndoLabel);
  const undoLabel = draftUndoLabel ?? documentUndoLabel;
  const documentRedoLabel = history.redoStack[history.redoStack.length - 1]?.label ?? null;
  const draftRedoLabel = useSyncExternalStore(subscribeCanvasDraftUndo, canvasDraftRedoLabel);
  const redoLabel = draftRedoLabel ?? documentRedoLabel;
  // The menu tree needs three facts from `document` and `history`, not the objects.
  // Depending on the objects rebuilt the whole ~1,500-line tree on every pixel edit,
  // because an immutable store replaces both on any change; these scalars only move
  // when a menu row's enabled state or label actually changes.
  const canUndo = history.undoStack.length > 0;
  const canUndoStep = draftUndoLabel === null ? canUndo : draftUndoLabel !== '';
  const canRedo = history.redoStack.length > 0;
  const canRedoStep = draftRedoLabel === null ? canRedo : draftRedoLabel !== '';
  const hasGuides = (document?.guides.length ?? 0) > 0;
  const currentWorkspaceResetSummary = useMemo(
    () => includeAutomationInWorkspaceReset(
      workspaceResetSummary({ activeEssentialPanel, collapsedPanels, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, experienceMode, hasCustomProSplit, panelWidth, showAnnotations, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapToGuides }),
      automationPanelCollapsed,
    ),
    [activeEssentialPanel, automationPanelCollapsed, collapsedPanels, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, experienceMode, hasCustomProSplit, panelWidth, showAnnotations, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapToGuides],
  );
  const canResetWorkspace = currentWorkspaceResetSummary !== null;
  const pendingClearRecent = useMemo(
    () => (clearRecentDialogOpen ? recentFilesClearSummary(recentFiles) : null),
    [clearRecentDialogOpen, recentFiles],
  );
  const pendingDeleteLayer = useMemo(() => {
    const summary = layerDeleteSummary(document, deleteLayerId);

    if (!deleteLayerUsesSelection || !summary || !document || !deleteLayerId || !selectedLayerIds.includes(deleteLayerId) || selectedLayerIds.length <= 1) {
      return summary;
    }

    const rootIds = normalizeLayerOperationIds(document, selectedLayerIds, 'structural');
    const affectedIds = new Set<string>();

    for (const rootId of rootIds) {
      for (const layerId of getLayerAndDescendantIds(document, rootId)) {
        affectedIds.add(layerId);
      }
    }

    const nestedCount = Math.max(0, affectedIds.size - selectedLayerIds.length);
    return {
      ...summary,
      body: 'Delete ' + countNoun(selectedLayerIds.length, 'selected layer')
        + (nestedCount > 0 ? ' and ' + countNoun(nestedCount, 'nested layer') : '')
        + '? This can be undone from History.',
      confirmLabel: 'Delete Layers',
      title: 'Delete Selected Layers',
      totalLayerCount: affectedIds.size,
    };
  }, [deleteLayerId, deleteLayerUsesSelection, document, selectedLayerIds]);
  const pendingMergeDown = useMemo(() => layerMergeDownSummary(document, mergeDownLayerId), [document, mergeDownLayerId]);
  const pendingCropToSelection = useMemo(
    () => (cropToSelectionDialogOpen ? cropToSelectionSummary(document) : null),
    [cropToSelectionDialogOpen, document],
  );
  const pendingFlattenImage = useMemo(
    () => (flattenImageDialogOpen ? flattenImageSummary(document) : null),
    [document, flattenImageDialogOpen],
  );
  const visiblePanelIds = visiblePanelDockPanelIds(experienceMode);
  const essentialsFocusDock = experienceMode === 'essentials';
  const allPanelsCollapsed = !essentialsFocusDock
    && automationPanelCollapsed
    && visiblePanelIds.every((panel) => collapsedPanels[panel]);
  const allPanelsExpanded = !essentialsFocusDock
    && !automationPanelCollapsed
    && visiblePanelIds.every((panel) => !collapsedPanels[panel]);
  const automationPanelFocused = experienceMode === 'pro'
    && showPanels
    && !automationPanelCollapsed
    && visiblePanelIds.every((panel) => collapsedPanels[panel]);
  const openNewDialog = useCallback(() => {
    // Said before the form, not after it is filled in.
    if (actions?.canAddDocumentTab === false) {
      actions.showToast(documentTabLimitMessage(), 'error');
      return;
    }
    setMenuDialogsMounted(true);
    setNewDialogOpen(true);
  }, [actions]);
  const openNewGuideDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;

    if (!currentDocument) {
      return;
    }

    setNewGuideOrientation('vertical');
    setNewGuidePosition(Math.round(currentDocument.width / 2));
    setMenuDialogsMounted(true);
    setNewGuideDialogOpen(true);
  }, []);
  const openExportDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (currentDocument) {
      exportVisitRef.current.active = false;
      const visit = { active: true };
      exportVisitRef.current = visit;
      setExportVisit(visit);
      const hasTransparentCutout = currentDocument.layers.some(
        (layer) =>
          layer.visible &&
          (layer.blendMode === 'erase' ||
            layer.effects.some(
              (effect) => effect.enabled && effect.type === 'color-fill' && effect.params.transparent === true,
            )),
      );
      const offeredFormat = sourcePhotoExportFormat(currentDocument) ?? 'png';
      const nextFormat =
        hasTransparentCutout && (offeredFormat === 'jpeg' || offeredFormat === 'bmp') ? 'png' : offeredFormat;
      setExportFormat(nextFormat);
      setExportQuality(0.92);
      setExportBackground('transparent');
      setExportFileName(exportFileNameDraft(currentDocument.name, nextFormat));
      setExportDialogMounted(true);
      setExportDialogOpen(true);
    }
  }, []);

  const quickExportLast = useCallback(async () => {
    if (!actions) return;
    const { runQuickExport } = await import('@/ui/dialogs/quickExport');
    await runQuickExport(actions, openExportDialog);
  }, [actions, openExportDialog]);

  const openLayeredExport = useCallback((mode: LayeredExportMode) => {
    const source = useEditorStore.getState().document;
    if (!source) return;
    setLayeredExportRequest({ mode, fileName: mode === 'flattened-openraster' ? `${source.name || 'Untitled'}-flattened` : source.name || 'Untitled' });
    setLayeredExportMounted(true);
  }, []);
  const closeLayeredExport = useCallback(() => setLayeredExportRequest(null), []);

  const openNewLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setNewLayerName(layerName(currentDocument, 'Layer'));
    setNewLayerFill('transparent');
    setMenuDialogsMounted(true);
    setNewLayerDialogOpen(true);
  }, []);

  const openNewGroupDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setNewGroupName(layerName(currentDocument, 'Group'));
    setMenuDialogsMounted(true);
    setNewGroupDialogOpen(true);
  }, []);

  const openRenameLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!currentDocument || !layer) {
      return;
    }

    setRenameLayerName(layer.name);
    setMenuDialogsMounted(true);
    setRenameLayerDialogOpen(true);
  }, []);

  const beginLayerDuplicate = layerDuplicateWorkflow.begin;
  const openDuplicateLayerDialog = useCallback(() => beginLayerDuplicate({ wholeLayer: true }), [beginLayerDuplicate]);
  const openLayerViaCopy = useCallback(() => beginLayerDuplicate(), [beginLayerDuplicate]);
  const openDuplicateLayerOptionsDialog = useCallback(() => beginLayerDuplicate({ options: true }), [beginLayerDuplicate]);

  const openDeleteLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!layer) {
      return;
    }

    closeLayerMaskReview();
    setMergeDownLayerId(null);
    setDeleteLayerUsesSelection(false);
    setDeleteLayerId(layer.id);
  }, []);

  const openDeleteSelectedLayersDialog = useCallback(() => {
    const current = useEditorStore.getState();
    const layerId = current.document?.activeLayerId ?? null;

    if (!layerId || current.selectedLayerIds.length <= 1) {
      return;
    }

    closeLayerMaskReview();
    setMergeDownLayerId(null);
    setDeleteLayerUsesSelection(true);
    setDeleteLayerId(layerId);
  }, []);

  const openApplyLayerMaskDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!layer || layerMaskApplyDisabledReason(layer)) {
      return;
    }

    setDeleteLayerId(null);
    setMergeDownLayerId(null);
    requestLayerMaskReview('apply', layer.id, undefined, actions?.showToast);
  }, [actions?.showToast]);

  const openDeleteLayerMaskDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!layer?.hasMask) {
      return;
    }

    setDeleteLayerId(null);
    setMergeDownLayerId(null);
    requestLayerMaskReview('delete', layer.id, undefined, actions?.showToast);
  }, [actions?.showToast]);

  const openCropToSelectionDialog = useCallback(() => {
    if (!cropToSelectionSummary(useEditorStore.getState().document)) {
      actions?.cropToSelection();
      return;
    }

    setCropToSelectionDialogOpen(true);
  }, [actions]);

  const openClearRecentDialog = useCallback(() => {
    if (useEditorStore.getState().recentFiles.length === 0) {
      return;
    }

    setClearRecentDialogOpen(true);
  }, []);

  const openResetWorkspaceDialog = useCallback(() => {
    const state = useEditorStore.getState();
    const summary = includeAutomationInWorkspaceReset(
      workspaceResetSummary({
        activeEssentialPanel: state.activeEssentialPanel,
        collapsedPanels: state.collapsedPanels,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsPeek: state.compareEffectsPeek,
        compareEffectsSplit: state.compareEffectsSplit,
        experienceMode: state.experienceMode,
        hasCustomProSplit: hasSavedProPanelDockSplit(),
        panelWidth: state.panelWidth,
        showAnnotations: state.showAnnotations,
        showPanels: state.showPanels,
        showPerfHud: state.showPerfHud,
        showPixelGrid: state.showPixelGrid,
        showRulers: state.showRulers,
        showGuides: state.showGuides,
        snapToGuides: state.snapToGuides,
      }),
      loadAutomationPanelCollapsed(),
    );

    if (!summary) {
      return;
    }

    setPendingResetWorkspace(summary);
  }, []);

  const openFlattenImageDialog = useCallback(() => {
    setFlattenImageDialogOpen(true);
  }, []);

  const openMergeDownDialog = useCallback(() => {
    const { document: currentDocument, selectedLayerIds: selectedIds } = useEditorStore.getState();
    const activeLayerId = currentDocument?.activeLayerId ?? null;

    if (currentDocument && layerMergeKeyMergesSelection(currentDocument, normalizeLayerOperationIds(currentDocument, selectedIds, 'structural'))) {
      actions?.mergeLayers('selected');
      return;
    }

    if (!layerMergeDownSummary(currentDocument, activeLayerId)) {
      actions?.mergeDown();
      return;
    }

    setDeleteLayerId(null);
    closeLayerMaskReview();
    setMergeDownLayerId(activeLayerId);
  }, [actions]);

  const confirmDeleteLayer = () => {
    if (!pendingDeleteLayer) {
      return;
    }

    deleteActiveLayer(deleteLayerUsesSelection);
    setDeleteLayerUsesSelection(false);
    setDeleteLayerId(null);
  };

  const confirmMergeDown = () => {
    if (!pendingMergeDown) {
      return;
    }

    setActiveLayer(pendingMergeDown.activeLayerId);
    actions?.mergeDown();
    setMergeDownLayerId(null);
  };

  const confirmCropToSelection = () => {
    actions?.cropToSelection();
    setCropToSelectionDialogOpen(false);
  };

  const confirmClearRecent = async () => {
    const cleared = await clearRecentFiles();

    if (!cleared) {
      throw new Error(RECENT_FILES_COPY.clearFailure);
    }
  };

  const confirmResetWorkspace = () => {
    resetWorkspace();
    setPendingResetWorkspace(null);
  };

  const confirmFlattenImage = () => {
    actions?.flattenImage();
    setFlattenImageDialogOpen(false);
  };

  const openTextLayerDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    setTextLayerName(textLayerNameDraft(currentDocument.layers));
    // Empty, with the default words as a placeholder: prefilled real text
    // made a click-and-type give "New textHello".
    setTextLayerContent('');
    const editorState = useEditorStore.getState();
    setTextLayerAlign(editorState.toolOptions.textAlign);
    setTextLayerBold(editorState.toolOptions.textBold);
    setTextLayerFontFamily(editorState.toolOptions.textFontFamily);
    setTextLayerFontSize(editorState.toolOptions.textFontSize);
    setTextLayerItalic(editorState.toolOptions.textItalic);
    setTextLayerLetterSpacing(editorState.toolOptions.textLetterSpacing);
    setTextLayerLineHeight(editorState.toolOptions.textLineHeight);
    setTextLayerColor(editorState.foregroundColor);
    setMenuDialogsMounted(true);
    setTextLayerDialogOpen(true);
  }, []);

  const openSaveAsDialog = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    saveAsSource.current = actions?.readProjectSaveDestination?.() ?? null;
    setSaveAsName(savedProjectName ?? projectFileNameDraft(currentDocument.name));
    saveAsVisitRef.current += 1;
    setSaveAsVisit(saveAsVisitRef.current);
    setSaveAsDialogOpen(true);
  }, [actions, savedProjectName]);

  useEffect(() => {
    if (!fileCopyRequest || useProjectDocumentLinkStore.getState().fileCopyRequest !== fileCopyRequest) return;
    useProjectDocumentLinkStore.setState({ fileCopyRequest: null });
    if (fileCopyRequest === useEditorStore.getState().document) openSaveAsDialog();
  }, [fileCopyRequest, openSaveAsDialog]);

  const ownsSaveAsDestination = () => {
    const source = saveAsSource.current;
    const current = actions?.readProjectSaveDestination?.();
    return !source || !!current && source.tabId === current.tabId && source.documentId === current.documentId
      && source.documentEpoch === current.documentEpoch;
  };
  const saveAsVisitIsCurrent = saveAsDialogOpen && ownsSaveAsDestination();
  useEffect(() => {
    if (saveAsDialogOpen && !saveAsVisitIsCurrent) {
      saveAsVisitRef.current += 1;
      setSaveAsDialogOpen(false);
    }
  }, [saveAsDialogOpen, saveAsVisitIsCurrent]);

  const openColorRangeDialog = useCallback(() => {
    requestColorRangeDialogOpen();
  }, []);

  /**
   * The headless sibling of `submitColorRange`, for a `run-editor-command` call
   * that supplied the full `editor.select.color-range` parameters schema
   * (`EDITOR_COMMAND_PARAMETERS_V1`).
   *
   * It commits through the same `applySelection` and the same math, so the
   * dialog and the parameterized run cannot drift. Two deliberate differences:
   * the reference color is the caller's rather than the current foreground,
   * and the composite is sampled locally and dropped instead of being parked in
   * the dialog's composite cache — that cache is document-scoped and belongs
   * to the open live preview, so a headless run must never leave it warm.
   *
   * The parser upstream already proved every value is in range, so nothing here
   * clamps or defaults.
   *
   * Each refusal carries a code from `EDITOR_COMMAND_REFUSAL_CODES_V1` next to
   * its sentence, so a caller that sent a fully valid record can tell a refusal
   * from an internal crash without pattern-matching English.
   */
  const runColorRangeWithParameters = useCallback(async (parameters: EditorCommandParameters) => {
    const before = useEditorStore.getState().document;

    if (!before) {
      return { code: 'run-document-missing', reason: 'Color Range needs an open document.', status: 'no-op' } as const;
    }

    const { colorRangeSelectionFromPixels } = await import('@/ui/dialogs/colorRangeSelection');
    if (useEditorStore.getState().document !== before) {
      return { code: 'run-document-missing', reason: 'Color Range needs an open document.', status: 'no-op' } as const;
    }
    const pixels = actions?.sampleMergedPixels() ?? null;

    if (!pixels) {
      return { code: 'run-canvas-unavailable', reason: 'Color Range needs a rendered document to sample.', status: 'no-op' } as const;
    }

    const settings: ColorRangeSettings = {
      antialias: parameters.antialias as boolean,
      color: parameters.color as string,
      criterion: parameters.criterion as SelectCriterion,
      feather: parameters.feather as number,
      mode: parameters.mode as SelectionCombineMode,
      threshold: parameters.threshold as number,
    };
    const selection = colorRangeSelectionFromPixels(pixels, settings);

    useEditorStore.getState().applySelection(selection, settings.mode, 'Color range select');

    return {
      documentRevisionAfter: useEditorStore.getState().document?.revision ?? before.revision,
      documentRevisionBefore: before.revision,
      sideEffect: 'document',
      status: 'applied',
    } as const;
  }, [actions]);

  /**
   * One command, two entry points. A human picks it from the Select menu and
   * gets the dialog; an automation caller that supplied every declared
   * parameter gets the headless run. The zero-argument shape is what the menu,
   * the palette, and every other `run-editor-command` call still take.
   */
  const colorRangeCommand = useCallback((parameters?: unknown) => {
    // The menu primitive hands `onSelect` a DOM Event and the command palette
    // calls `run()` with nothing, so an argument alone proves nothing. Only the
    // frozen, prototype-less record minted by `parseEditorCommandParameters`
    // takes the headless path; everything else opens the dialog, as today.
    if (!isEditorCommandParameters(parameters)) {
      openColorRangeDialog();
      return undefined;
    }

    return runColorRangeWithParameters(parameters);
  }, [openColorRangeDialog, runColorRangeWithParameters]);

  const openSelectionAdjustDialog = useCallback((kind: SelectionAdjustKind) => {
    actions?.openSelectionRefinement(kind);
  }, [actions]);

  const copyActiveTextLayer = useCallback((format: TextLayerClipboardFormat) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!layer?.text) {
      actions?.showToast('Select an editable text layer first.', 'error');
      return;
    }

    const payload = textLayerClipboardPayload(format, layer.text, layer.name, layer.size.w, layer.size.h);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  }, [actions]);

  const copyActiveLayerHandoff = useCallback((format: LayerClipboardFormat) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = findLayerById(currentDocument?.layers, currentDocument?.activeLayerId);

    if (!layer) {
      actions?.showToast('Select a layer before copying layer CSS.', 'error');
      return;
    }

    const payload = layerClipboardPayload(format, layer);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
      });
  }, [actions]);

  const copyLayerStackSummary = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;

    if (!currentDocument) {
      actions?.showToast('Open or create a document before copying layer stack summary.', 'error');
      return;
    }

    const payload = layerStackSummaryPayload(currentDocument);

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy layer stack summary.'), 'error');
      });
  }, [actions]);

  const lastPickDisabledReason = 'Sample a color with the Color Picker first';
  const copyLastPickedColor = useCallback(() => {
    const meta = pickerLastPickMeta(useEditorStore.getState().lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    void copyTextToClipboard(meta.color)
      .then(() => actions?.showToast('Copied ' + meta.color, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy color.'), 'error');
      });
  }, [actions]);
  const saveLastPickedColor = useCallback(() => {
    const state = useEditorStore.getState();
    const meta = pickerLastPickMeta(state.lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    if (!actions) {
      return;
    }

    let receipt: ReturnType<typeof state.addSavedColor>;
    try {
      receipt = state.addSavedColor(meta.color);
    } catch {
      actions.showToast(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error');
      return;
    }
    actions.showToast(savedPaletteReceiptMessage(receipt), 'success');
  }, [actions]);
  const sendLastPickedColorToOppositeSwatch = useCallback(() => {
    const state = useEditorStore.getState();
    const meta = pickerLastPickMeta(state.lastPickedColor);

    if (!meta) {
      actions?.showToast(lastPickDisabledReason, 'error');
      return;
    }

    if (meta.oppositeTarget === 'foreground') {
      state.setForegroundColor(meta.color);
    } else {
      state.setBackgroundColor(meta.color);
    }

  }, [actions]);
  const setReadableForeground = useCallback(() => {
    const state = useEditorStore.getState();
    const suggestion = readableForegroundSuggestionMeta(state.backgroundColor);

    state.setForegroundColor(suggestion.color);
  }, []);
  const setReadableBackground = useCallback(() => {
    const state = useEditorStore.getState();
    const suggestion = readableBackgroundSuggestionMeta(state.foregroundColor);

    state.setBackgroundColor(suggestion.color);
  }, []);
  const copyContrastSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const contrast = colorContrastSummary(state.foregroundColor, state.backgroundColor);

    void copyTextToClipboard(colorContrastCopyText(state.foregroundColor, state.backgroundColor, contrast.ratioText, contrast.rating))
      .then(() => actions?.showToast('Copied contrast summary', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy contrast summary.'), 'error');
      });
  }, [actions]);
  const copyColorCssTokens = useCallback(() => {
    const state = useEditorStore.getState();
    const contrast = colorContrastSummary(state.foregroundColor, state.backgroundColor);

    void copyTextToClipboard(colorContrastCssTokensText(state.foregroundColor, state.backgroundColor, contrast.ratioText, contrast.rating))
      .then(() => actions?.showToast('Copied color CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy color CSS tokens.'), 'error');
      });
  }, [actions]);
  const copySingleColorCssToken = useCallback((target: ToolbarColorTarget) => {
    const state = useEditorStore.getState();
    const color = target === 'foreground' ? state.foregroundColor : state.backgroundColor;
    const text = colorCssTokenText(target, color);

    if (!text) {
      actions?.showToast('Could not copy ' + target + ' CSS token.', 'error');
      return;
    }

    void copyTextToClipboard(text)
      .then(() => actions?.showToast('Copied ' + target + ' CSS token', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy ' + target + ' CSS token.'), 'error');
      });
  }, [actions]);
  /** Says what changed in the saved palette, or that the browser refused to store it. */
  const reportPaletteChange = useCallback((change: () => string) => {
    let message: string;
    try { message = change(); }
    catch { actions?.showToast(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error'); return; }
    actions?.showToast(message, 'success');
  }, [actions]);
  const saveContrastPair = useCallback(() => {
    const state = useEditorStore.getState();

    reportPaletteChange(() => savedPaletteReceiptMessage(state.addSavedColors([state.foregroundColor, state.backgroundColor])));
  }, [reportPaletteChange]);
  const copySavedPaletteCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying palette CSS tokens.', 'error');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.savedColors))
      .then(() => actions?.showToast('Copied saved palette CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette CSS tokens.'), 'error');
      });
  }, [actions]);
  const copySavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length === 0) {
      actions?.showToast('Save colors before copying the saved palette.', 'error');
      return;
    }

    void copyPaletteToClipboard(state.savedColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' saved ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy saved palette.'), 'error');
      });
  }, [actions]);
  const pasteSavedPalette = useCallback(() => {
    void readPaletteFromClipboard()
      .then((colors) => {
        actions?.showToast(savedPaletteReceiptMessage(useEditorStore.getState().addSavedColors(colors)), 'success');
      })
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not paste HEX/CSS palette.'), 'error');
      });
  }, [actions]);
  const copyRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent colors.', 'error');
      return;
    }

    void copyPaletteToClipboard(state.recentColors)
      .then((count) => actions?.showToast('Copied ' + count.toString() + ' recent ' + (count === 1 ? 'color' : 'colors'), 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent colors.'), 'error');
      });
  }, [actions]);
  const copyRecentColorCssTokens = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before copying recent color CSS tokens.', 'error');
      return;
    }

    void copyTextToClipboard(savedPaletteCssTokensText(state.recentColors))
      .then(() => actions?.showToast('Copied recent color CSS tokens', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recent color CSS tokens.'), 'error');
      });
  }, [actions]);
  const saveRecentColors = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('Pick, paste, or edit colors before saving recent colors.', 'error');
      return;
    }

    reportPaletteChange(() => savedPaletteReceiptMessage(state.addSavedColors(state.recentColors)));
  }, [actions, reportPaletteChange]);
  const clearRecentColorsFromMenu = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.recentColors.length === 0) {
      actions?.showToast('No recent colors to clear.', 'error');
      return;
    }

    clearRecentColors();
    actions?.showToast('Cleared recent colors', 'success');
  }, [actions, clearRecentColors]);
  const sortSavedPalette = useCallback(() => {
    const state = useEditorStore.getState();

    if (state.savedColors.length <= 1) {
      actions?.showToast('Save at least 2 colors before sorting the palette.', 'error');
      return;
    }

    reportPaletteChange(() => {
      const { retained } = state.sortSavedColorsByHue();
      return retained.length.toString() + ' retained ' + (retained.length === 1 ? 'color' : 'colors') + ' sorted by hue';
    });
  }, [actions, reportPaletteChange]);
  const undoSavedPaletteChange = useCallback(() => {
    if (useEditorStore.getState().undoSavedPaletteChange()) {
      actions?.showToast('Restored the previous saved palette', 'success');
    }
  }, [actions]);
  const copyDocumentStatus = useCallback(() => {
    const state = useEditorStore.getState();

    if (!state.document) {
      actions?.showToast('Open or create a document before copying document status.', 'error');
      return;
    }

    void copyTextToClipboard(documentStatusCopyText(state.document, state.dirty, state.savedProjectName, state.viewport.zoom, state.history, state.savedProjectDestination))
      .then(() => actions?.showToast('Copied document status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy document status.'), 'error');
      });
  }, [actions]);
  const copyHistorySummary = useCallback(() => {
    const state = useEditorStore.getState();

    if (!state.document) {
      actions?.showToast('Open or create a document before copying history summary.', 'error');
      return;
    }

    const payload = historySummaryPayload(state.history, { documentName: state.document.name });

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy history summary.'), 'error');
      });
  }, [actions]);
  const copyEditorHandoffText = useCallback((text: string) => {
    if (!text.trim()) {
      return;
    }

    const generation = ++handoffCopyGenerationRef.current;
    void copyTextToClipboard(text)
      .then(() => {
        if (generation !== handoffCopyGenerationRef.current) return;
        setHandoffFallbackText(null);
        actions?.showToast('Copied the full editor report.', 'success');
      })
      .catch((error: unknown) => {
        if (generation !== handoffCopyGenerationRef.current) return;
        setHandoffFallbackText(text);
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy the full editor report.'), 'error');
      });
  }, [actions]);
  const saveEditorHandoffText = useCallback((text: string) => {
    if (!text.trim()) {
      return;
    }

    const state = useEditorStore.getState();
    saveTextFile(editorHandoffDownloadFilename(state.document?.name ?? null), text);
    actions?.showToast('Saved the full editor report', 'success');
  }, [actions]);
  const copyEditorHandoffPack = useCallback(() => {
    const state = useEditorStore.getState();
    const payload = editorHandoffPayload({
      canvasSize: state.canvasSize,
      dirty: state.dirty,
      document: state.document,
      history: state.history,
      savedProjectName: state.savedProjectName,
      savedProjectDestination: state.savedProjectDestination,
      viewport: state.viewport,
      workspace: {
        activeEssentialPanel: state.activeEssentialPanel,
        collapsedPanels: state.collapsedPanels,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsPeek: state.compareEffectsPeek,
        compareEffectsSplit: state.compareEffectsSplit,
        experienceMode: state.experienceMode,
        panelWidth: state.panelWidth,
        showPanels: state.showPanels,
        showPixelGrid: state.showPixelGrid,
        showRulers: state.showRulers,
        showPerfHud: state.showPerfHud,
        showGuides: state.showGuides,
        snapToGuides: state.snapToGuides,
      },
    });

    copyEditorHandoffText(payload.text);
  }, [copyEditorHandoffText]);
	  const automationRecipePackText = useCallback(async () => {
	    const { AUTOMATION_LLM_TOOL_MANIFEST, BUILT_IN_AUTOMATION_RECIPES, loadCustomAutomationRecipes } = await importAutomationRecipes();
	    return JSON.stringify(
	      {
	        recipes: [...BUILT_IN_AUTOMATION_RECIPES, ...loadCustomAutomationRecipes()],
	        toolManifest: AUTOMATION_LLM_TOOL_MANIFEST,
	      },
      null,
      2,
    );
  }, []);
  const copyAutomationRecipePack = useCallback(() => {
    void automationRecipePackText()
      .then((text) => copyTextToClipboard(text))
      .then(() => actions?.showToast('Copied recipes', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy recipes.'), 'error');
      });
  }, [actions, automationRecipePackText]);
  const copyLlmAutomationPrompt = useCallback(() => {
    void importAutomationRecipes()
      .then(({ AUTOMATION_LLM_TOOL_MANIFEST, automationLlmPrompt }) =>
        copyTextToClipboard(automationLlmPrompt() + '\n\n' + JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2)))
      .then(() => actions?.showToast('Copied AI prompt', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy AI prompt.'), 'error');
      });
  }, [actions]);
  const downloadAutomationRecipePack = useCallback(() => {
    void automationRecipePackText()
      .then((text) => {
        saveTextFile('gimpshop-automation-recipes.json', text);
        actions?.showToast('Downloaded recipes', 'success');
      })
      .catch(() => {
        actions?.showToast(EDITOR_ERROR.downloadRecipes, 'error');
      });
  }, [actions, automationRecipePackText]);
  const copyActiveLayerStatus = useCallback(() => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;
    const layer = activeLayerOf(currentDocument);

    if (!currentDocument || !layer) {
      actions?.showToast('Select a layer before copying layer status.', 'error');
      return;
    }

    const groupChildCount = layer.type === 'group'
      ? currentDocument.layers.filter((candidate) => candidate.parentId === layer.id).length
      : undefined;

    void copyTextToClipboard(activeLayerStatusCopyText(layer, groupChildCount))
      .then(() => actions?.showToast('Copied active layer status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy active layer status.'), 'error');
      });
  }, [actions]);
  const copySelectionStatus = useCallback(() => {
    const state = useEditorStore.getState();
    const selection = state.document?.selection ?? null;

    if (!selection?.bounds) {
      actions?.showToast('Make a selection before copying selection status.', 'error');
      return;
    }

    void copyTextToClipboard(selectionStatusCopyText(selection))
      .then(() => actions?.showToast('Copied selection status', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy selection status.'), 'error');
      });
  }, [actions]);

  const fitViewToTarget = useCallback((target: NavigatorRect | null) => {
    if (!target) {
      return;
    }

    const state = useEditorStore.getState();
    const currentDocument = state.document;
    if (!currentDocument) {
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      target,
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
    );
    if (!nextViewport) {
      return;
    }

    state.setViewport(nextViewport);
  }, []);

  const fitViewToSelection = useCallback(() => {
    fitViewToTarget(useEditorStore.getState().document?.selection?.bounds ?? null);
  }, [fitViewToTarget]);

  const fitViewToActiveLayer = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const layer = activeLayerOf(currentDocument);
    if (!layer || layer.type === 'group') {
      return;
    }

    fitViewToTarget(layerContentBounds(layer));
  }, [fitViewToTarget]);

  const copyNavigatorViewSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const currentDocument = state.document;

    if (!currentDocument) {
      actions?.showToast('Open or create a document before copying Navigator view summary.', 'error');
      return;
    }

    const payload = navigatorViewCopyPayload(
      currentDocument.width,
      currentDocument.height,
      state.canvasSize.width,
      state.canvasSize.height,
      state.viewport,
      { documentName: currentDocument.name },
    );

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy Navigator view summary.'), 'error');
      });
  }, [actions]);

  const copyWorkspaceSummary = useCallback(() => {
    const state = useEditorStore.getState();
    const payload = workspaceSummaryPayload({
      activeEssentialPanel: state.activeEssentialPanel,
      collapsedPanels: state.collapsedPanels,
      compareEffectsEnabled: state.compareEffectsEnabled,
      compareEffectsPeek: state.compareEffectsPeek,
      compareEffectsSplit: state.compareEffectsSplit,
      experienceMode: state.experienceMode,
      panelWidth: state.panelWidth,
      showPanels: state.showPanels,
      showPixelGrid: state.showPixelGrid,
      showRulers: state.showRulers,
      showPerfHud: state.showPerfHud,
      showGuides: state.showGuides,
      snapToGuides: state.snapToGuides,
    });

    void copyTextToClipboard(payload.text)
      .then(() => actions?.showToast(payload.successMessage, 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy workspace summary.'), 'error');
      });
  }, [actions]);

  const sampleTourItems = useMemo(() => emptyCanvasSampleTourItems(), []);
  const openSampleTourCommand = useCallback(async (item: EmptyCanvasSampleTourItem) => {
    const createSample = actions?.createSample;

    if (!createSample) {
      return;
    }

    try {
      const opened = await createSample();
      if (!opened) {
        return;
      }

      const state = useEditorStore.getState();
      if (!state.showPanels) {
        state.togglePanels();
      }
      state.focusPanel(item.targetPanel);
    } catch (error) {
      actions?.showToast(EDITOR_ERROR.openSample, 'error');
      throw error;
    }
  }, [actions]);

  /*
   * Agent Run has its own full-height workspace, so opening it changes exactly
   * one thing — this workspace opens — and closing it changes exactly that
   * thing back. It must not touch experience mode, panel visibility or the
   * dock split: Essentials stays Essentials.
   *
   * The *Automation panel* (recipes, jobs, handoffs) genuinely is Pro-only, so
   * `openAutomationPanel` below keeps its mode switch. That one stays honest
   * because its menu label says "in Pro Workspace" before you pick it, and the
   * Workspace menu reverses it.
   */
  const openAgentRunWorkspace = useCallback((): void => {
    // Ask mounts its composer a few frames after the store opens it (beside a project page it is not there
    // yet when this runs), so a single synchronous look misses it. Retry per frame until it is there, and give
    // up for any key or pointer press of the person's own so their focus is never taken back.
    const focusMountedComposer = () => {
      const tryFocus = (): boolean => {
        const composer = globalThis.document.querySelector<HTMLElement>('[data-ask-composer="true"]');
        if (!composer || !composer.isConnected || composer.closest('[inert], [hidden]')) return false;
        composer.focus({ preventScroll: true });
        return globalThis.document.activeElement === composer;
      };
      if (tryFocus()) return;
      let frames = 0;
      let frame = 0;
      const stop = () => {
        window.cancelAnimationFrame(frame);
        globalThis.document.removeEventListener('pointerdown', stop, true);
        globalThis.document.removeEventListener('keydown', stop, true);
      };
      const step = () => {
        if (tryFocus() || ++frames > 90) { stop(); return; }
        frame = window.requestAnimationFrame(step);
      };
      globalThis.document.addEventListener('pointerdown', stop, true);
      globalThis.document.addEventListener('keydown', stop, true);
      frame = window.requestAnimationFrame(step);
    };
    const editor = useEditorStore.getState();
    if (editor.hubOpen) {
      const library = useLibraryStore.getState();
      const askProjectId = library.hubSection === 'projects' ? library.hubProjectId : null;
      if (askProjectId !== null) {
        if (openHubProjectAskEntry(__AGENT_RUNS__, askProjectId)) focusMountedComposer();
        return;
      }
      if (openAskEntry(__AGENT_RUNS__)) {
        rememberAskTriageProject(library.hubProjectId, editor.document?.id ?? null);
        useEditorStore.getState().leaveHubForAsk();
        focusMountedComposer();
      }
      return;
    }
    if (openAskEntry(__AGENT_RUNS__)) focusMountedComposer();
  }, []);

  const desktopAccountsHost = isDesktopAccountsHost(getPlatformHost());
  const dialogActions = useMemo(
    () => ({
      toggleCommandPalette: () => setCommandPaletteOpen((open) => !open),
      toggleShortcuts: () => setShortcutsDialogOpen((open) => !open),
      openAsk: __AGENT_RUNS__ ? openAgentRunWorkspace : undefined,
      openPreferences: desktopAccountsHost ? undefined : () => setPreferencesDialogOpen(true),
      openNewDocument: openNewDialog,
      openNewLayer: openNewLayerDialog,
      openExport: openExportDialog,
      quickExport: () => { void quickExportLast(); },
      openMergeDown: openMergeDownDialog,
      openUngroupLayer: () => {
        const layer = activeLayerOf(useEditorStore.getState().document);
        if (layer?.type === 'group') requestLayerUngroupReview(layer.id);
      },
      openImageSize: () => setScaleDialogOpen(true),
      openCanvasSize: () => setCanvasDialogOpen(true),
      copyEditorHandoffPack,
    }),
    [copyEditorHandoffPack, desktopAccountsHost, openAgentRunWorkspace, openExportDialog, quickExportLast, openMergeDownDialog, openNewDialog, openNewLayerDialog],
  );

  useGlobalKeymap(actions, dialogActions);

  // These two are the only menu helpers the JSX below also calls, so they stay
  // outside the menu memo — as `useCallback`s, so they can be memo dependencies
  // without invalidating it every render.
  const changeExperienceMode = useCallback((mode: ExperienceMode): void => {
    if (mode === experienceMode) {
      return;
    }

    setExperienceMode(mode);
  }, [experienceMode, setExperienceMode]);

  const openAutomationPanel = useCallback((focus: boolean): void => {
    const state = useEditorStore.getState();

    if (state.experienceMode === 'essentials') {
      state.setExperienceMode('pro');
      actions?.showToast('Pro workspace on, for the Automation panel', 'success');
    }

    if (!state.showPanels) {
      state.togglePanels();
    }

    dispatchAutomationPanelCommand(focus ? 'focus' : 'show');
  }, [actions]);

  // The menu tree is ~250 leaves and every leaf is a fresh object; the palette
  // build below walks all of them again. Both used to re-run on every render of
  // this component, including renders driven by unrelated state. Memoizing them
  // is only safe if the dependency list is exhaustive, so the whole helper block
  // that builds the tree lives inside this callback: the only free variables it
  // can capture are component-scope bindings, and they are all listed below.
  // If you add a menu item that reads new local state, add that state here too —
  // `editorCommandCatalogPin` gates the command surface's shape, not its freshness.
  const menusWithDisabledReasons = useMemo(() => {
    const { runEdit } = inlineTextDraftAdmission(actions);
    const noDocumentReason = menuCommandsCopy.openOrCreateDocument;
    const noSavedSelectionReason = hasDocument ? MENU_BAR_SELECTION_COPY.noSavedSelection : noDocumentReason;
    // Spread last: a block replaces whatever the row's coarser gate said.
    const blockedRow = (block: LayerCommandBlock | null): Partial<DropdownItem> => block
      ? { disabled: true, disabledReason: block.reason, alreadySatisfied: block.alreadySatisfied }
      : {};
    const editActiveLayer = (edit: (layerId: string) => void) => {
      if (activeLayer) runEdit(() => edit(activeLayer.id));
    };
    const effectShortcuts: Partial<Record<AdjustmentOpType, string>> = {
      levels: SHORTCUTS.levels,
      curves: SHORTCUTS.curves,
      'hue-saturation': SHORTCUTS.hueSaturation,
      'color-balance': SHORTCUTS.colorBalance,
      'invert-perceptual': SHORTCUTS.invertColors,
      desaturate: SHORTCUTS.desaturate,
    };

    const addEffectItem = (label: string, type: AdjustmentOpType): DropdownItem => {
      const binding = menuEffectPreview({ type }, label, () => addEffectToActiveLayer(type));
      const item = { label, shortcut: effectShortcuts[type], disabled: !canAddEffect, ...binding };
      if (getOpDefinition(type).params.length === 0) return item;
      // Parameterised adjustments and filters reveal Inspector and reopen an untouched top effect instead of stacking.
      const onSelect = () => {
        if (untouchedTopEffectId(useEditorStore.getState().document, type)) binding.preview.hide();
        openToneAdjustmentOfType(type, binding.onSelect, true);
      };
      return { ...item, managesFocusOnClose: true, onSelect };
    };

    const addAdjustmentLayerItem = (label: string, type: AdjustmentOpType): DropdownItem => ({
      label,
      disabled: !hasDocument,
      managesFocusOnClose: true,
      onSelect: () => openNewAdjustmentLayer(() => addAdjustmentLayer(type)),
    });

    const opItemsForCategories = (
      categories: OpCategory[],
      additionalItems: Partial<Record<OpCategory, DropdownItem[]>> = {},
    ): DropdownItem[] => {
      const groups = opDefinitionsByCategory()
        .map((group) => ({ ...group, ops: group.ops.filter((op) => op.type !== '3d-lut') }))
        .filter((group) => categories.includes(group.category) && group.ops.length > 0);
      // One row per registry category, in registry order. The submenu boundary
      // is the grouping, so no separator is pushed between categories.
      //
      // A category holding a single op contributes that op inline instead: a
      // one-item submenu costs a hop and names nothing the leaf does not
      // already say. The wrapper carries no `onSelect`, `commandId` or
      // `disabled`, so an unavailable group still opens and each child keeps
      // explaining itself through its own disabled reason.
      return groups.map((group) => {
        const children = [...group.ops.map((op) => addEffectItem(op.label, op.type)), ...(additionalItems[group.category] ?? [])];
        return children.length === 1 ? children[0] : { children, label: group.category };
      });
    };

    // The Layers panel already derives these rows' availability AND their
    // reason from `layerMaskCreateOptions`; the menu derived only the
    // availability and left the reason to the generic dispatcher, which ordered
    // its branches differently. Reading the same function keeps one answer: a
    // layer that already has a mask says so, rather than asking for a selection
    // that would not help. The menu keeps its own Title Case labels — the panel
    // names a button, this names a menu command.
    const maskCreateOptions = layerMaskCreateOptions(activeLayer, hasSelection, document);
    // A lock on the layer or on a group it sits in refuses every mask edit;
    // view and read rows (Show Mask, Mask to Selection, Copy Mask) stay open.
    const maskLockedReason = layerMaskEditLockedReason(document, activeLayer);
    const ungroupLockedReason = layerUngroupLockedReason(document, activeLayer);
    const maskEditReason = !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : maskLockedReason;
    const maskEditDisabled = !activeLayer?.hasMask || maskLockedReason !== undefined;
    const maskItem = (label: string, fillMode: MaskFill): DropdownItem => {
      const option = maskCreateOptions.find((candidate) => candidate.fill === fillMode);

      return {
        label,
        disabled: option?.disabled ?? true,
        ...(!hasDocument
          ? { disabledReason: noDocumentReason }
          : option?.disabledReason ? { disabledReason: option.disabledReason } : {}),
        commandId: fillMode === 'white' ? 'editor.layer.add-white-layer-mask' : fillMode === 'black' ? 'editor.layer.add-black-layer-mask' : fillMode === 'selection' ? 'editor.layer.add-mask-from-selection' : 'editor.layer.add-mask-hide-selection',
        // Declared, not inferred: "Hide All" and "Hide Selection" start with a
        // camera verb, and the title rule would file an undoable document
        // change under 'view'.
        sideEffect: 'reversible-edit',
        onSelect: () => addLayerMask(fillMode),
      };
    };

    const layerColorItem = (colorLabel: LayerColorLabel, label: string): DropdownItem => ({
      label: 'Label: ' + label,
      checked: activeLayer?.colorLabel === colorLabel,
      disabled: !hasActiveLayer,
      onSelect: () => {
        if (activeLayer) {
          setLayerColorLabel(activeLayer.id, colorLabel);
        }
      },
    });

    const layerAlignmentDisabledReason = !hasDocument
      ? noDocumentReason
      : !activeLayer
        ? 'Select a raster or text layer before aligning it'
        : activeLayer.type !== 'raster'
          ? 'Select a raster or text layer before aligning it'
          : activeLayer.locked
            ? 'Unlock the active layer before aligning it'
            : undefined;
    // Transform rows share the align rows' gate but must not borrow their verb.
    const layerTransformDisabledReason = !hasDocument
      ? noDocumentReason
      : !activeLayer || activeLayer.type !== 'raster'
        ? LAYER_TRANSFORM_COPY.needsLayer
        : activeLayer.locked
          ? LAYER_TRANSFORM_COPY.unlockLayer
          : undefined;
    const selectionLayerAlignmentDisabledReason = !hasDocument
      ? noDocumentReason
      : !hasSelection
        ? 'Make a selection before aligning a layer to it'
        : layerAlignmentDisabledReason;

    const layerAlignItem = (
      item: { kind: LayerAlignKind; label: string },
      target: LayerAlignTarget,
    ): DropdownItem => ({
      label: item.label,
      disabled: target === 'selection' ? !canAlignLayerToSelection : !canAlignLayer,
      disabledReason: target === 'selection' ? selectionLayerAlignmentDisabledReason : layerAlignmentDisabledReason,
      onSelect: () => editActiveLayer((layerId) => alignLayer(layerId, item.kind, target)),
    });
    const layerAnchorItem = (
      item: { anchor: LayerAnchor; label: string },
      target: LayerAlignTarget,
    ): DropdownItem => {
      const label = 'Snap Layer to ' + (target === 'selection' ? 'Selection ' : 'Canvas ') + item.label;

      return {
        label,
        disabled: target === 'selection' ? !canAlignLayerToSelection : !canAlignLayer,
        disabledReason: target === 'selection' ? selectionLayerAlignmentDisabledReason : layerAlignmentDisabledReason,
        onSelect: () => editActiveLayer((layerId) => snapLayerToAnchor(layerId, item.anchor, target)),
      };
    };

    const openProPanel = (panel: PanelId, focus: boolean): void => {
      const state = useEditorStore.getState();

      if (state.experienceMode === 'essentials') {
        state.setExperienceMode('pro');
        actions?.showToast('Pro workspace on, for the ' + panelLabels[panel] + ' panel', 'success');
      }

      if (!state.showPanels) {
        state.togglePanels();
      }

      if (focus) {
        dispatchAutomationPanelCommand('hide');
        state.focusPanel(panel);
        state.requestPanelDockFocus(panel);
      } else if (state.collapsedPanels[panel]) {
        state.togglePanel(panel);
      }
    };

    const focusDockPanel = (panel: PanelId, moveDomFocus = false): void => {
      const state = useEditorStore.getState();

      if (!state.showPanels) {
        state.togglePanels();
      }

      if (state.experienceMode === 'pro') {
        dispatchAutomationPanelCommand('hide');
      }
      state.focusPanel(panel);
      if (moveDomFocus) {
        state.requestPanelDockFocus(panel);
      }
    };

    const automationPanelItem = (): DropdownItem => {
      if (experienceMode === 'essentials') {
        return {
          commandAliasTitle: 'Toggle Automation Panel',
          commandId: 'editor.window.toggle-automation-panel',
          commandTitle: 'Open Automation Panel in Pro Workspace',
          actionKey: 'panel:automation',
          label: 'Automation in Pro',
          onSelect: () => openAutomationPanel(false),
        };
      }

      return {
        commandAliasTitle: 'Toggle Automation Panel',
        commandId: 'editor.window.toggle-automation-panel',
        ...(automationPanelCollapsed ? { actionKey: 'panel:automation' } : {}),
        label: 'Automation',
        checked: !automationPanelCollapsed,
        standaloneToggle: true,
        onSelect: () => automationPanelCollapsed ? openAutomationPanel(false) : dispatchAutomationPanelCommand('hide'),
      };
    };

    const focusAutomationPanelItem = (): DropdownItem => ({
      commandAliasTitle: 'Focus Automation Panel',
      actionKey: 'panel:automation',
      commandId: 'editor.window.focus-automation-panel',
      managesFocusOnClose: __AGENT_RUNS__,
      disabled: automationPanelFocused,
      disabledReason: automationPanelFocused ? 'Automation is already focused' : undefined,
      label: experienceMode === 'essentials'
        ? 'Focus Automation Panel in Pro Workspace'
        : 'Focus Automation Panel',
      onSelect: () => openAutomationPanel(true),
    });

    // The keyless local planner ships in Agent Run. Its optional companion is
    // separately dev-only, so this menu never authorizes a provider transport.
    const agentRunItem = (): DropdownItem => ({
      commandId: 'editor.window.agent-run',
      commandAliasTitle: 'Agent Run',
      label: ASK_ENTRY_COPY.menu,
      shortcut: SHORTCUTS.ask,
      disabled: legacyRunActive,
      disabledReason: legacyRunActive ? ASK_ENTRY_COPY.legacyBusy : undefined,
      // The Agent sheet isolates every sibling branch with `inert`, this menu's
      // trigger included, and focuses its own root. Let it keep that focus.
      managesFocusOnClose: true,
      onSelect: openAgentRunWorkspace,
    });
    const creativeStudioItem = (): DropdownItem => ({
      commandId: 'editor.window.creative-studio',
      label: 'Creative Studio',
      disabled: !hasDocument,
      disabledReason: !hasDocument ? noDocumentReason : undefined,
      // Studio marks the whole app chrome `inert` and focuses its own stage
      // title; Radix's default restore would target this now-inert trigger and
      // drop focus on <body>.
      managesFocusOnClose: true,
      // Radix moves focus into the portalled menu before invoking onSelect;
      // that item is detached when the menu closes. Retain the stable trigger
      // so Studio can return focus to an element that is still connected.
      onSelect: () => openCreativeStudio(windowMenuTriggerRef.current),
    });

    const panelItem = (panel: PanelId): DropdownItem => {
      if (experienceMode === 'essentials' && proOnlyPanelIds.has(panel)) {
        return {
          commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
          commandId: 'editor.window.toggle-' + panel + '-panel',
          commandTitle: 'Open ' + panelLabels[panel] + ' Panel in Pro Workspace',
          actionKey: 'panel:' + panel,
          label: panelLabels[panel] + ' in Pro',
          onSelect: () => openProPanel(panel, false),
        };
      }

      if (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)) {
        const label = essentialPanelDockPanelLabel(panel);

        return {
          commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
          commandId: 'editor.window.toggle-' + panel + '-panel',
          // One dock, one panel: a tick marks the one showing, and choosing it again just goes to it.
          checked: showPanels && activeEssentialPanel === panel,
          commandTitle: 'Open ' + label + ' Panel',
          actionKey: 'panel:' + panel,
          label,
          onSelect: () => focusDockPanel(panel),
        };
      }

      // The check means "visible now". The dock folds an open History while Color is open
      // (PanelDock's colorPriority, off under a saved divider); showing it closes Color.
      const folded = panel === 'history' && !collapsedPanels.history && !collapsedPanels.color && !hasCustomProSplit;
      const visible = showPanels && !collapsedPanels[panel] && !folded;
      return {
        commandAliasTitle: 'Toggle ' + panelLabels[panel] + ' Panel',
        commandId: 'editor.window.toggle-' + panel + '-panel',
        // Showing a hidden panel and going to it are one act; hiding it is another.
        ...(visible ? {} : { actionKey: 'panel:' + panel }),
        label: panelLabels[panel],
        checked: visible,
        standaloneToggle: true,
        onSelect: () => {
          if (visible) {
            togglePanel(panel);
            return;
          }
          openProPanel(panel, false);
          if (folded) togglePanel('color');
        },
      };
    };

    const setAllProPanelsCollapsed = (collapsed: boolean): void => {
      setAllPanelsCollapsed(collapsed);
      dispatchAutomationPanelCommand(collapsed ? 'hide' : 'show');
    };

    // Palette-only: the title (and command id) of the retired Focus Panel row,
    // so saved recipes and searches keep working; it runs Go to Panel.
    const focusPanelAlias = (panel: PanelId): DropdownItem => {
      const label = experienceMode === 'essentials' && proOnlyPanelIds.has(panel)
        ? panelLabels[panel] + ' Panel in Pro Workspace'
        : (experienceMode === 'essentials' && isEssentialPanelDockPanelId(panel)
          ? essentialPanelDockPanelLabel(panel)
          : panelLabels[panel]) + ' Panel';

      return {
        commandAliasTitle: 'Focus ' + panelLabels[panel] + ' Panel',
        actionKey: 'panel:' + panel,
        commandId: 'editor.window.focus-' + panel + '-panel',
        label: 'Focus ' + label,
        managesFocusOnClose: true,
        onSelect: () => goToPanel(panel),
      };
    };

    const goToPanelItem = (panel: PanelId): DropdownItem => ({
      actionKey: 'panel:' + panel,
      commandId: 'editor.window.go-to-' + panel + '-panel',
      label: panelNavigationLabel(panel, experienceMode),
      sideEffect: 'view',
      managesFocusOnClose: true,
      onSelect: () => goToPanel(panel),
    });

    // Explicit capture list: the dispatcher is pure, so every binding it reads is
    // named here rather than closed over. Two arrive narrowed — the group as a
    // presence flag, the merge meta as its reason string — because nothing else
    // of those values is consulted.
    const paletteDisabledReasonContext: PaletteDisabledReasonContext = {
      activeLayer,
      hasActiveGroup: activeGroup !== null,
      hasDocument,
      hasRasterBelow,
      hasSelection,
      mergeDownReason: mergeDownMeta.disabledReason,
    };
    const paletteDisabledReason = (menuLabel: string, title: string): string =>
      resolvePaletteDisabledReason(menuLabel, title, paletteDisabledReasonContext);

    const bakedFilterRefusal = canCutPixels ? bakedFilterSourceRefusal(activeLayer) : undefined;
    const bakedFilterAvailability = {
      disabled: !canCutPixels || Boolean(bakedFilterRefusal),
      disabledReason: bakedFilterRefusal,
    };
    const denoiseItem: DropdownItem = {
      label: DENOISE_PHOTO_ACTION_COPY.title + '…',
      opensDialog: true,
      ...bakedFilterAvailability,
      disabledReason: bakedFilterRefusal ?? (canCutPixels ? undefined : paletteDisabledReason('Image', DENOISE_PHOTO_ACTION_COPY.title)),
      onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'denoiseImage', DENOISE_PHOTO_ACTION_COPY.title),
    };

    const allPanelsItem: DropdownItem = { commandId: 'editor.view.toggle-panels', label: 'All Panels', checked: showPanels, standaloneToggle: true, onSelect: togglePanels };

    const toggleClippingMaskItem: DropdownItem = {
      commandId: 'editor.layer.create-clipping-mask',
      disabled: !activeLayer || (!activeLayer.clipToBelow && !activeLayerCanClip),
      disabledReason: !hasDocument
        ? noDocumentReason
        : !activeLayer
        ? 'Select a layer first'
        : !activeLayer.clipToBelow && !activeLayerCanClip
          ? 'Place the layer above a raster layer or group first'
          : undefined,
      label: activeLayer?.clipToBelow ? 'Release Clipping Mask' : 'Create Clipping Mask',
      shortcut: SHORTCUTS.toggleClippingMask,
      onSelect: () => activeLayer && setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow),
    };

    // Layer ▸ Masks follows the layer's mask as the Layers right-click does: with none, the rows that can start one;
    // with one, the rows that work on it. The rest stay registered through the menu's palette-only list.
    const maskCreateRows: DropdownItem[] = [
      maskItem('Add Mask', 'white'),
      maskItem('Hide All', 'black'),
      maskItem('Reveal Selection', 'selection'),
      maskItem('Hide Selection', 'selection-inverted'),
    ];
    const pasteMaskItem: DropdownItem = { commandId: 'editor.layer.mask-paste', label: MASK_COMMAND_COPY.paste, sideEffect: 'reversible-edit', disabled: !activeLayer || maskLockedReason !== undefined || !maskClipboard,
      disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : activeLayer.locked ? MASK_COMMAND_COPY.locked : maskLockedReason ?? MASK_COMMAND_COPY.noClipboard,
      onSelect: () => activeLayer && useEditorStore.getState().pasteLayerMask(activeLayer.id) };
    const featherSelectionItem: DropdownItem = { commandId: 'editor.layer.mask-refine-selection', label: MASK_COMMAND_COPY.refineCommand, sideEffect: 'view', opensDialog: true, managesFocusOnClose: true,
      disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection, onSelect: () => openSelectionAdjustDialog('feather') };
    const maskStateRows: DropdownItem[] = [
      {
        commandId: 'editor.layer.toggle-layer-mask',
        label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
        sideEffect: 'reversible-edit',
        disabledReason: maskEditReason,
        disabled: maskEditDisabled,
        onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
      },
      { commandId: 'editor.layer.toggle-mask-link', label: activeLayer?.maskLinked === false ? 'Link Mask' : 'Unlink Mask', sideEffect: 'reversible-edit', disabledReason: maskEditReason, disabled: maskEditDisabled, onSelect: () => activeLayer && useEditorStore.getState().toggleLayerMaskLinked(activeLayer.id) },
      { commandId: 'editor.layer.invert-mask', label: 'Invert Mask', sideEffect: 'reversible-edit', disabledReason: maskEditReason, disabled: maskEditDisabled, onSelect: () => activeLayer && useEditorStore.getState().setLayerMaskProperties(activeLayer.id, { inverted: !activeLayer.maskProperties?.inverted }) },
    ];
    const maskSelectionRows: DropdownItem[] = [
      {
        label: MASK_COMMAND_COPY.selection,
        commandId: 'editor.layer.mask-to-selection',
        sideEffect: 'reversible-edit',
        disabled: !activeLayer?.hasMask,
        // 'Mask to Selection' matches neither of the mask branches in
        // paletteDisabledReason (it is the one row in this submenu whose
        // title says "Mask" without "Layer Mask"), so it fell through to
        // the Layer-menu generic while the three rows below it said the
        // true thing. Same predicate, same sentence.
        disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? 'Select a layer first' : 'Add a layer mask first',
        // An all-black mask used to REPLACE the current selection with
        // nothing — no HUD, a History entry, and not a word said. The
        // store now refuses before committing; this reports the refusal,
        // exactly as Alpha to Selection has always done.
        onSelect: async () => {
          const result = await selectFromActiveLayerMask();

          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error');
          }
        },
      },
      ...(['add', 'subtract', 'intersect'] as const).map(mode => ({
        commandId: 'editor.layer.mask-selection-' + mode,
        label: MASK_COMMAND_COPY[mode], sideEffect: 'reversible-edit' as const,
        // Subtract and intersect act on the current selection: without one they do nothing or act as Replace.
        disabled: !activeLayer?.hasMask || (mode !== 'add' && !hasSelection),
        disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noSelection,
        onSelect: async () => {
          const result = await selectFromActiveLayerMask(mode);

          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.maskUnavailable, 'error');
          }
        },
      })),
    ];
    const copyMaskItem: DropdownItem = { commandId: 'editor.layer.mask-copy', label: MASK_COMMAND_COPY.copy, sideEffect: 'read', disabled: !activeLayer?.hasMask,
      disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask,
      onSelect: () => activeLayer && useEditorStore.getState().copyLayerMaskToClipboard(activeLayer.id) };
    const copyMaskToLayerItem: DropdownItem = { commandId: 'editor.layer.mask-copy-to-layer', label: MASK_COMMAND_COPY.copyTo, sideEffect: 'reversible-edit', opensDialog: true, managesFocusOnClose: true,
      disabled: !activeLayer?.hasMask || !document?.layers.some(layer => layer.id !== activeLayer.id && !layerMaskEditLockedReason(document, layer)),
      disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noDestination,
      onSelect: (parameters?: unknown) => activeLayer && runMaskCommand('copyTo', activeLayer.id, parameters) };
    const maskEdgeRows: DropdownItem[] = [
      ...(['feather', 'density'] as const).map(kind => ({ commandId: 'editor.layer.mask-' + kind,
        label: MASK_COMMAND_COPY[kind], sideEffect: 'reversible-edit' as const, opensDialog: true, managesFocusOnClose: true,
        disabled: maskEditDisabled, disabledReason: maskEditReason,
        onSelect: (parameters?: unknown) => activeLayer && runMaskCommand(kind, activeLayer.id, parameters) })),
    ];
    const maskViewRows: DropdownItem[] = [
      { commandId: 'editor.layer.show-mask-alone', label: 'Show Mask Alone', sideEffect: 'view', disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask, disabled: !activeLayer?.hasMask, onSelect: () => document && activeLayer && useMaskViewStore.getState().toggle(document.id, activeLayer.id, 'alone') },
      { commandId: 'editor.layer.show-mask-overlay', label: 'Show Mask Overlay', sideEffect: 'view', disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask, shortcut: SHORTCUTS.peekBeforeEffects, disabled: !activeLayer?.hasMask, onSelect: () => document && activeLayer && useMaskViewStore.getState().toggle(document.id, activeLayer.id, 'overlay') },
    ];
    const maskFinishRows: DropdownItem[] = [
      { label: 'Apply Layer Mask', sideEffect: 'destructive', managesFocusOnClose: true, disabled: !canApplyMask || maskLockedReason !== undefined,
        ...(activeLayer?.hasMask && maskLockedReason ? { disabledReason: maskLockedReason } : {}), onSelect: openApplyLayerMaskDialog },
      { label: 'Delete Layer Mask', sideEffect: 'destructive', tone: 'danger', managesFocusOnClose: true, disabled: maskEditDisabled,
        ...(activeLayer?.hasMask && maskLockedReason ? { disabledReason: maskLockedReason } : {}), onSelect: openDeleteLayerMaskDialog },
    ];
    const rule: DropdownItem = { label: '-' };
    const layerHasMask = activeLayer?.hasMask === true;
    const maskRows: DropdownItem[] = layerHasMask
      ? [
          ...maskStateRows, rule, ...maskSelectionRows, rule, copyMaskItem, pasteMaskItem, copyMaskToLayerItem, rule,
          ...maskEdgeRows, featherSelectionItem, ...maskViewRows, rule, ...maskFinishRows,
        ]
      : [...maskCreateRows, rule, pasteMaskItem, featherSelectionItem];
    const hiddenMaskRows: DropdownItem[] = layerHasMask
      ? maskCreateRows
      : [...maskStateRows, ...maskSelectionRows, copyMaskItem, copyMaskToLayerItem, ...maskEdgeRows, ...maskViewRows, ...maskFinishRows];

    // `paletteOnly` rows never render in the menu; they register in the palette
    // and automation catalog under their menu's group, keeping older command
    // ids (saved recipes, palette searches) working after a row leaves the menu.
    const menus: WorkspaceMenu[] = [
      {
        label: 'File',
        items: [
          // The Hub's own two actions, built only while it is open; they run the handlers Start's buttons run.
          ...(hubOpen && hubFileCommands ? [
            { label: START_SECTION_COPY.newProject, humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: () => { rememberDialogOpener(null); hubFileCommands.newProject(); } },
            ...(hubFileCommands.importFolder ? [{ label: START_SECTION_COPY.importFolderAsProject, humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: () => { rememberDialogOpener(null); hubFileCommands.importFolder?.(); } } satisfies DropdownItem] : []),
          ] satisfies DropdownItem[] : []),
          { label: 'New…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.newDocument, onSelect: openNewDialog },
          // Native file pickers never mount a React Dialog using useDialogFocusRestore,
          // so clear the opener captured by withRememberedDialogOpener to avoid hijacking
          // focus return of the next unrelated dialog.
          { label: 'Open…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.open, onSelect: () => { rememberDialogOpener(null); actions?.openFilePicker(); } },
          { label: 'Open Recent…', sideEffect: 'external', opensDialog: true, onSelect: () => setRecentDialogOpen(true) },
          { label: START_SECTION_COPY.openFolderInTabs + '…', sideEffect: 'external', opensDialog: true, commandId: 'editor.file.open-folder', onSelect: () => { rememberDialogOpener(null); actions?.openFolderPicker(); } },
          { label: '-' },
          { label: 'Place as Layer…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => { rememberDialogOpener(null); actions?.placeFilePicker(); } },
          {
            label: 'Replace Contents…',
            sideEffect: 'external',
            opensDialog: true,
            disabled: !hasDocument || activeLayer?.type !== 'raster' || Boolean(activeLayer?.locked) || Boolean(activeLayer?.text) || Boolean(activeLayer?.vector),
            disabledReason: paletteDisabledReason('File', 'Replace Contents'),
            onSelect: () => { rememberDialogOpener(null); actions?.replaceContentsFilePicker(); },
          },
          { label: '-' },
          { commandId: 'editor.file.review-recovery-checkpoints', humanOnly: true, label: 'Review Recovery Copies…', opensDialog: true, sideEffect: 'view', disabled: !recoveryCheckpointsWaiting, disabledReason: RECOVERY_NONE_WAITING, onSelect: () => actions?.reviewRecoveryCheckpoints?.() },
          { commandId: 'editor.file.document-info', humanOnly: true, label: 'Document Info…', opensDialog: true, sideEffect: 'view', disabled: !hasDocument, onSelect: () => setDocumentInfoOpen(true) },
          { commandId: 'editor.file.duplicate-document', humanOnly: true, label: 'Duplicate Document', sideEffect: 'external',
            disabled: !hasDocument || actions?.canAddDocumentTab === false,
            disabledReason: hasDocument && actions?.canAddDocumentTab === false ? documentTabLimitMessage() : undefined,
            onSelect: () => { void actions?.duplicateDocumentTab?.(actions.activeDocumentTabId); } },
          { commandId: 'editor.file.brand-kits', humanOnly: true, label: 'Brand Kits…', opensDialog: true, sideEffect: 'view', onSelect: () => { setBrandKitsMounted(true); setBrandKitsOpen(true); } },
          // Discards the open document with its layers and undo history. It was
          // gated only as a side effect of living in the File menu, whose group
          // rule classifies everything as external; the loss is the point here.
          {
            label: 'Close Document',
            sideEffect: 'destructive',
            commandId: 'editor.file.close-document',
            disabled: !hasDocument,
            // No literal here: the dispatcher below answers with
            // paletteDisabledReason('File', 'Close Document'), which is the
            // settled, period-free spelling. The literal was a fourth spelling
            // of the same sentence AND rode on the row even when it was enabled.
            onSelect: () => actions?.closeDocumentTab(actions.activeDocumentTabId),
          },
          { label: '-' },
          { label: projectLinked || detachedProjectName ? PROJECT_LINKED_COPY.saveMenu
              : hasOpenedProjectFile ? PROJECT_LINKED_COPY.saveOpenedProjectFile : PROJECT_LINKED_COPY.saveToProjects,
            commandId: 'editor.file.save-project', commandAliasTitle: PROJECT_LINKED_COPY.saveOpenedProjectFile, sideEffect: 'external',
            shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => (actions?.saveCurrentDocument ?? actions?.saveProject)?.() },
          ...(!hasOpenedProjectFile ? [{ label: PROJECT_LINKED_COPY.saveProjectFile, humanOnly: true,
            commandAliasTitle: 'Save Project', sideEffect: 'external' as const, disabled: !hasDocument, onSelect: () => actions?.saveProject() }] : []),
          { label: projectLinked || detachedProjectName ? PROJECT_LINKED_COPY.saveCopy : PROJECT_LINKED_COPY.saveProjectAs, commandId: 'editor.file.save-project-as',
            commandAliasTitle: 'Save Project As', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: openSaveAsDialog },
          // One undoable History step, so it asks nothing first. Human-only: an agent has no reason to drop the person's edits.
          { label: REVERT_COPY.menu, commandId: 'editor.file.revert-to-saved', humanOnly: true, sideEffect: 'reversible-edit',
            disabled: revertRefusal !== null, disabledReason: revertRefusal ?? undefined, onSelect: () => { void actions?.revertToSaved?.(); } },
          { label: '-' },
          { commandId: 'editor.file.quick-export', label: 'Quick Export', sideEffect: 'external', shortcut: SHORTCUTS.quickExport, disabled: !hasDocument, onSelect: () => { void quickExportLast(); } },
          { label: 'Quick Export PNG', sideEffect: 'external', disabled: !hasDocument, onSelect: () => actions?.quickExportPng() },
          {
            commandAliasTitle: 'Export As',
            commandId: 'editor.file.export-as',
            label: EXPORT_IMAGE_COPY.menu,
            sideEffect: 'external',
            opensDialog: true,
            shortcut: SHORTCUTS.export,
            disabled: !hasDocument,
            onSelect: openExportDialog,
          },
          {
            label: 'Export Layered File',
            children: [
              { label: 'Export OpenRaster (.ora)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('openraster') },
              { label: 'Export OpenRaster — Flattened (.ora)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('flattened-openraster') },
              { label: 'Export Photoshop (.psd)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('photoshop') },
            ],
          },
          { label: '-' },
          { label: IMAGE_SIZE_PACK_ENTRY.menu, commandId: 'editor.file.prepare-image-sizes', sideEffect: 'external', opensDialog: true, managesFocusOnClose: true, onSelect: () => setImageSizePackOpen(true) },
          { label: START_SECTION_COPY.marketplace + '…', commandId: 'editor.file.make-marketplace-ready-images', sideEffect: 'external', opensDialog: true, onSelect: () => setMarketplaceBatchOpen(true) },
          {
            label: 'Samples',
            children: [
              { label: 'Try Sample', sideEffect: 'external', onSelect: () => actions?.createSample() },
              // Each sample tour item replaces the open document with a fetched
              // sample, so they carry File's external class explicitly rather than
              // inheriting it from a group-name regex.
              ...sampleTourItems.map((item) => ({
                label: item.commandTitle,
                sideEffect: 'external' as const,
                onSelect: () => openSampleTourCommand(item),
              })),
            ],
          },
        ],
        // Copy Composite (Edit) is the same action under another name.
        paletteOnly: [
          { label: '-' },
          {
            commandId: 'editor.file.copy-to-clipboard',
            label: 'Copy to Clipboard',
            sideEffect: 'external',
            disabled: !hasDocument,
            onSelect: () => actions?.copyCompositeToClipboard(),
          },
          {
            label: 'Copy to Clipboard at Scale',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.file.copy-to-clipboard-at-' + percent.toString() + '-percent',
                label: 'Copy to Clipboard at ' + percent.toString() + '%',
                sideEffect: 'external' as const,
                disabled: !hasDocument,
                onSelect: () => actions?.copyCompositeToClipboard(scale),
              };
            }),
          },
        ],
      },
      {
        label: 'Edit',
        items: [
          // The open project page's Undo and Redo, built only while it shows. `menuOnly`: the palette and agents keep the
          // document's own Undo under its command id, and these rows never stand in for it.
          ...(hubOpen && projectUndoMenu ? [
            { label: projectUndoName ? 'Undo ' + projectUndoName : 'Undo', commandTitle: 'Undo Project Change', humanOnly: true, menuOnly: true, shortcut: SHORTCUTS.undo,
              disabled: projectUndoMenu.busy || !projectUndoName, disabledReason: projectUndoMenu.busy ? menuCommandsCopy.projectBusy : menuCommandsCopy.nothingToUndoInProject, onSelect: projectUndoMenu.undo },
            { label: projectRedoName ? 'Redo ' + projectRedoName : 'Redo', commandTitle: 'Redo Project Change', humanOnly: true, menuOnly: true, shortcut: SHORTCUTS.redo,
              disabled: projectUndoMenu.busy || !projectRedoName, disabledReason: projectUndoMenu.busy ? menuCommandsCopy.projectBusy : menuCommandsCopy.nothingToRedoInProject, onSelect: projectUndoMenu.redo },
          ] satisfies DropdownItem[] : []),
          // CommandPalette manages its own focus return via onReturnFocus instead of
          // useDialogFocusRestore, so clear pendingDialogOpener right away.
          { label: 'Command Palette…', opensDialog: true, shortcut: SHORTCUTS.commandPalette, onSelect: () => { rememberDialogOpener(null); setCommandPaletteOpen(true); } },
          { label: '-' },
          { commandId: 'editor.edit.undo', label: undoLabel ? 'Undo ' + undoLabel : 'Undo', shortcut: SHORTCUTS.undo, disabled: !canUndoStep, onSelect: undoNewest },
          { commandId: 'editor.edit.redo', label: redoLabel ? 'Redo ' + redoLabel : 'Redo', shortcut: SHORTCUTS.redo, disabled: !canRedoStep, onSelect: redoNewest },
          { label: 'Clear History', sideEffect: 'destructive', tone: 'danger', disabled: !canUndo && !canRedo, onSelect: () => openClearHistoryReview() },
          { label: '-' },
          {
            commandId: 'editor.edit.cut-pixels',
            label: 'Cut Pixels',
            sideEffect: 'destructive',
            shortcut: SHORTCUTS.cut,
            disabled: !canCutPixels,
            onSelect: () => actions?.cutPixelsToClipboard(),
          },
          {
            label: 'Cut Pixels at Scale',
            disabled: !canCutPixels,
            disabledReason: paletteDisabledReason('Edit', 'Cut Pixels'),
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.edit.cut-pixels-at-' + percent.toString() + '-percent',
                label: 'Cut Pixels at ' + percent.toString() + '%',
                sideEffect: 'destructive' as const,
                disabled: !canCutPixels,
                onSelect: () => actions?.cutPixelsToClipboard(scale),
              };
            }),
          },
          {
            commandId: 'editor.edit.copy-composite',
            label: 'Copy Composite',
            sideEffect: 'external',
            shortcut: SHORTCUTS.copy,
            disabled: !hasDocument,
            onSelect: () => actions?.copyCompositeToClipboard(),
          },
          {
            label: 'Copy Composite at Scale',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
              const percent = clipboardImageScalePercent(scale);
              return {
                commandId: 'editor.edit.copy-composite-at-' + percent.toString() + '-percent',
                label: 'Copy Composite at ' + percent.toString() + '%',
                sideEffect: 'external' as const,
                disabled: !hasDocument,
                onSelect: () => actions?.copyCompositeToClipboard(scale),
              };
            }),
          },
          // The one hard-coded Cmd chord left in src/ui and src/lib. On Windows
          // and Linux it named a key the keyboard does not have — in the row,
          // in the palette result, and in the palette option's own aria-label —
          // while the cheat sheet's row for the same action already read Ctrl+V.
          // No SHORTCUTS entry: keymap.test.ts requires every SHORTCUTS value to
          // appear as a cheat-sheet row, this chord already has one, and paste
          // is the browser's own event with no keymap branch.
          { commandId: 'editor.edit.paste-place-image', label: 'Paste Photo', sideEffect: 'external', shortcut: shortcutDisplayLabel('Cmd+V'), onSelect: () => actions?.pasteImageFromClipboard() },
          {
            label: 'Share Details',
            children: [
              { label: 'Copy Editor Handoff Pack', sideEffect: 'external', shortcut: SHORTCUTS.copyEditorHandoffPack, onSelect: copyEditorHandoffPack },
              { label: 'Copy Automation Recipe Pack', sideEffect: 'external', onSelect: copyAutomationRecipePack },
              { label: 'Copy LLM Automation Prompt', sideEffect: 'external', onSelect: copyLlmAutomationPrompt },
              { label: 'Download Automation Recipe Pack', sideEffect: 'external', onSelect: downloadAutomationRecipePack },
              { label: '-' },
              { label: 'Copy Document Status', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyDocumentStatus },
              { label: 'Copy History Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyHistorySummary },
              { label: 'Copy Active Layer Status', sideEffect: 'external', disabled: !hasActiveLayer, disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer status', onSelect: copyActiveLayerStatus },
              { label: 'Copy Selection Status', sideEffect: 'external', disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : 'Make a selection before copying selection status', onSelect: copySelectionStatus },
            ],
          },
          {
            label: 'Color Palette',
            children: [
              { label: 'Set Readable Foreground', onSelect: setReadableForeground },
              { label: 'Set Readable Background', onSelect: setReadableBackground },
              { label: 'Copy Contrast Summary', sideEffect: 'external', onSelect: copyContrastSummary },
              { label: 'Save Contrast Pair', sideEffect: 'external', onSelect: saveContrastPair },
              { label: '-' },
              { label: 'Copy Color CSS Tokens', sideEffect: 'external', onSelect: copyColorCssTokens },
              { label: 'Copy Foreground CSS Token', sideEffect: 'external', onSelect: () => copySingleColorCssToken('foreground') },
              { label: 'Copy Background CSS Token', sideEffect: 'external', onSelect: () => copySingleColorCssToken('background') },
              { label: '-' },
              { label: 'Paste Saved Palette', sideEffect: 'external', onSelect: pasteSavedPalette },
              {
                label: 'Copy Saved Palette',
                sideEffect: 'external',
                disabled: savedColors.length === 0,
                disabledReason: 'Save colors before copying the saved palette',
                onSelect: copySavedPalette,
              },
              {
                label: 'Copy Saved Palette CSS Tokens',
                sideEffect: 'external',
                disabled: savedColors.length === 0,
                disabledReason: 'Save colors before copying palette CSS tokens',
                onSelect: copySavedPaletteCssTokens,
              },
              // Reorders the saved palette in localStorage. Not on the undo stack —
              // the same persistent store as Save Contrast Pair / Save Recent Colors
              // to Palette (external) and Clear Recent Colors (destructive), all of
              // which are gated. Inference let this one through only because its
              // title happens to say 'Sort' instead of 'Save' or 'Clear'.
              {
                label: 'Sort Saved Palette by Hue',
                sideEffect: 'external',
                disabled: savedColors.length <= 1,
                disabledReason: 'Save at least 2 colors before sorting the palette',
                onSelect: sortSavedPalette,
              },
              {
                label: 'Undo Saved Palette Change',
                sideEffect: 'external',
                disabled: savedPaletteUndo === null,
                disabledReason: 'Change the saved palette before undoing it',
                onSelect: undoSavedPaletteChange,
              },
              { label: '-' },
              {
                label: 'Recent Colors',
                children: [
                  {
                    label: 'Copy Recent Colors',
                    sideEffect: 'external',
                    disabled: recentColors.length === 0,
                    disabledReason: 'Pick, paste, or edit colors before copying recent colors',
                    onSelect: copyRecentColors,
                  },
                  {
                    label: 'Copy Recent Colors CSS Tokens',
                    sideEffect: 'external',
                    disabled: recentColors.length === 0,
                    disabledReason: 'Pick, paste, or edit colors before copying recent color CSS tokens',
                    onSelect: copyRecentColorCssTokens,
                  },
                  {
                    label: 'Save Recent Colors to Palette',
                    sideEffect: 'external',
                    disabled: recentColors.length === 0,
                    disabledReason: 'Pick, paste, or edit colors before saving recent colors',
                    onSelect: saveRecentColors,
                  },
                  {
                    label: 'Clear Recent Colors',
                    sideEffect: 'destructive',
                    tone: 'danger',
                    disabled: recentColors.length === 0,
                    disabledReason: 'No recent colors to clear',
                    onSelect: clearRecentColorsFromMenu,
                  },
                ],
              },
              { label: '-' },
              {
                label: 'Last Picked Color',
                children: [
                  { label: 'Copy Last Picked Color', sideEffect: 'external', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: copyLastPickedColor },
                  { label: 'Save Last Picked Color', sideEffect: 'external', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: saveLastPickedColor },
                  { label: 'Send Last Pick to Opposite Swatch', disabled: !lastPickedColor, disabledReason: lastPickDisabledReason, onSelect: sendLastPickedColorToOppositeSwatch },
                ],
              },
            ],
          },
          { label: '-' },
          { label: 'Content-Aware Fill', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.contentAwareFill() },
          { commandId: 'editor.edit.smooth-fill-poisson', label: 'Smooth Fill', disabled: !canCutPixels || !hasSelection, onSelect: () => actions?.smoothFill() },
          { label: 'Remove Red-eye', sideEffect: 'destructive', disabled: !canCutPixels || !hasSelection, disabledReason: !hasDocument ? noDocumentReason : !canCutPixels ? 'Select an unlocked raster layer first' : !hasSelection ? 'Make a selection around the eye first' : undefined, onSelect: () => actions?.redEyeRemoval() },
          { label: '-' },
          { label: 'Free Transform', shortcut: TOOL_SHORTCUTS.transform, disabled: !hasActiveLayer, onSelect: () => setActiveTool('transform') },
          { label: '-' },
          { label: 'Preferences…', opensDialog: true, shortcut: SHORTCUTS.preferences, onSelect: () => setPreferencesDialogOpen(true) },
        ],
        // Step Backward and Step Forward run the same handlers as Undo and Redo; Ctrl+Y is bound in keymap.ts.
        paletteOnly: [
          { label: 'Step Backward', disabled: !canUndoStep, onSelect: undoNewest },
          { label: 'Step Forward', shortcut: SHORTCUTS.redoAlt, disabled: !canRedoStep, onSelect: redoNewest },
        ],
      },
      {
        label: 'Image',
        items: [
          { label: 'Auto Levels', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'levels' }, 'Auto Levels', applyAutoLevels) },
          { label: 'Auto Color', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'color' }, 'Auto Color', applyAutoColor) },
          { label: 'Auto Contrast', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'contrast' }, 'Auto Contrast', applyAutoContrast) },
          { label: 'Auto White Balance', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'white-balance' }, 'Auto White Balance', applyAutoWhiteBalance) },
          { label: '-' },
          ...opItemsForCategories(['Tone', 'Color']),
          { label: '-' },
          { label: 'Image Size…', opensDialog: true, shortcut: SHORTCUTS.imageSize, disabled: !hasDocument, onSelect: () => setScaleDialogOpen(true) },
          { label: 'Content-Aware Scale…', opensDialog: true, disabled: !hasDocument, onSelect: () => setCasDialogOpen(true) },
          { label: 'Canvas Size…', opensDialog: true, shortcut: SHORTCUTS.canvasSize, disabled: !hasDocument, onSelect: () => setCanvasDialogOpen(true) },
          { label: '-' },
          { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('horizontal'), actions) },
          { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('vertical'), actions) },
          { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(true), actions) },
          { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(false), actions) },
          { label: geometryEditRotate180Label, commandId: 'editor.image.rotate-180', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument('half'), actions) },
          { label: 'Rotate Image by Angle…', commandId: 'editor.image.rotate-by-angle', humanOnly: true, opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => setRotateDialogOpen(true) },
          { label: '-' },
          { label: 'Crop to Selection', sideEffect: 'destructive', disabled: !hasSelection, onSelect: openCropToSelectionDialog },
          { label: 'Trim…', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => setTrimDialogOpen(true) },
          { label: 'Reveal All', commandId: 'editor.image.reveal-all', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => actions?.revealAll?.() },
          { label: '-' },
          { label: 'Flatten Image', sideEffect: 'destructive', disabled: !hasDocument, onSelect: openFlattenImageDialog },
          { label: '-' },
          {
            label: 'Repair & Detail',
            children: [
              { label: 'Adaptive Equalize (CLAHE)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'adaptiveEqualize', 'Adaptive Equalize (CLAHE)') },
              { label: 'Dehaze…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'dehazeImage', 'Dehaze') },
              { label: MATCH_COLOR_COPY.menu, commandId: 'editor.image.match-color-to-reference', sideEffect: 'reversible-edit', opensDialog: true,
                disabled: !canCutPixels || !hasMatchColorReference,
                disabledReason: !canCutPixels ? paletteDisabledReason('Image', 'Match Color to Layer Below') : !hasMatchColorReference ? MATCH_COLOR_COPY.needsReference : undefined,
                onSelect: () => actions?.openMatchColorReference() },
              { label: 'Match Color to Layer Below', ...bakedFilterAvailability, disabled: bakedFilterAvailability.disabled || !hasRasterBelow, onSelect: () => actions?.matchColorToBelow() },
              { label: 'Surface Blur…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'surfaceBlur', 'Surface Blur') },
              denoiseItem,
              { label: 'Retinex (MSRCR)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'retinexImage', 'Retinex (MSRCR)') },
              { label: 'Edge-Preserving Smooth (Anisotropic)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'anisotropicSmooth', 'Edge-Preserving Smooth (Anisotropic)') },
              { label: 'Total Variation Denoise…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'tvDenoise', 'Total Variation Denoise') },
              { label: 'Median Filter…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'medianDenoise', 'Median Filter') },
              { label: 'Equalize', ...bakedFilterAvailability, onSelect: () => actions?.equalizeImage() },
            ],
          },
          {
            label: 'Artistic',
            children: [
              { label: 'Pixel Sort…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'pixelSortImage', 'Pixel Sort') },
              { label: 'Quantize Colors…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'quantizeColors', 'Quantize Colors') },
              { label: 'Superpixel Mosaic…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'superpixelMosaic', 'Superpixel Mosaic') },
              { label: 'Low Poly…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'lowPolyImage', 'Low Poly') },
              { label: 'Ink Sketch (XDoG)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'inkSketch', 'Ink Sketch (XDoG)') },
              { label: 'Stipple (Weighted Voronoi)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'stippleImage', 'Stipple (Weighted Voronoi)') },
              { label: 'Painterly (Anisotropic Kuwahara)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'oilPaintImage', 'Painterly (Anisotropic Kuwahara)') },
              { label: 'CMYK Halftone…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'halftoneImage', 'CMYK Halftone') },
              { label: 'Crosshatch Sketch…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'crosshatchImage', 'Crosshatch Sketch') },
              { label: 'Pixel Art…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'pixelArtImage', 'Pixel Art') },
            ],
          },
          { label: 'Canny Edges…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'cannyEdges', 'Canny Edges') },
          { label: 'Normal Map…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'generateNormalMap', 'Normal Map') },
        ],
        paletteOnly: [
          // Filter ▸ Stylize ▸ Dither is the one Dither row in the menus; the baked Floyd–Steinberg
          // pass keeps its command id for the palette, search and saved recipes.
          { label: 'Dither (Floyd–Steinberg)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuPhotoActionCommand(actions, openPhotoAction, 'ditherImage', 'Dither (Floyd–Steinberg)') },
        ],
      },
      {
        label: 'Layer',
        items: [
          { label: 'New Layer…', opensDialog: true, shortcut: SHORTCUTS.newLayer, disabled: !hasDocument, onSelect: openNewLayerDialog },
          // Cmd/Ctrl+J: the selected pixels on a new layer, or the whole layer when nothing is selected.
          { label: 'Layer via Copy', commandId: 'editor.layer.layer-via-copy', shortcut: SHORTCUTS.duplicateLayer, disabled: !hasActiveLayer, onSelect: openLayerViaCopy },
          { label: 'Add Text Layer…', opensDialog: true, disabled: !hasDocument, onSelect: openTextLayerDialog },
          { label: CONTACT_SHADOW_COPY.menu, commandId: 'editor.layer.add-contact-shadow', sideEffect: 'reversible-edit',
            disabled: !canCutPixels || activeLayer.clipToBelow || !activeLayer.visible,
            disabledReason: !hasDocument ? noDocumentReason : !canCutPixels || activeLayer.clipToBelow ? CONTACT_SHADOW_COPY.needsLayer : !activeLayer.visible ? CONTACT_SHADOW_COPY.hiddenLayer : undefined,
            onSelect: () => actions?.addContactShadow() },
          {
            label: 'New Adjustment Layer',
            children: [
              addAdjustmentLayerItem('New Curves Adjustment Layer', 'curves'),
              addAdjustmentLayerItem('New Levels Adjustment Layer', 'levels'),
              addAdjustmentLayerItem('New Exposure Adjustment Layer', 'exposure'),
              addAdjustmentLayerItem('New Hue-Saturation Adjustment Layer', 'hue-saturation'),
              addAdjustmentLayerItem('New White Balance Adjustment Layer', 'color-temperature'),
            ],
          },
          { label: '-' },
          { label: 'Duplicate Layer', commandId: 'editor.layer.duplicate-layer', disabled: !hasActiveLayer, onSelect: openDuplicateLayerDialog },
          { label: 'Duplicate Layer With Options…', commandId: 'editor.layer.duplicate-layer-with-options', opensDialog: true, disabled: !hasActiveLayer, onSelect: openDuplicateLayerOptionsDialog },
          { label: 'Delete Layer', sideEffect: 'destructive', tone: 'danger', disabled: !hasActiveLayer, onSelect: openDeleteLayerDialog },
          { label: 'Rename Layer…', opensDialog: true, disabled: !hasActiveLayer, onSelect: openRenameLayerDialog },
          {
            label: 'Visibility & Locking',
            children: [
              // Layer visibility is document state: these add no History step, but they are
              // saved, mark the photo unsaved, and change what exports.
              // Inference read the leading Show/Hide as a View-menu camera verb and
              // reported them to agents as 'view' — i.e. as changing nothing.
              {
                commandId: 'editor.layer.toggle-layer',
                label: activeLayer?.visible === false ? 'Show Layer' : 'Hide Layer',
                sideEffect: 'reversible-edit',
                disabled: !hasActiveLayer,
                onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible, false),
              },
              { commandId: 'editor.layer.toggle-only-this-layer', label: 'Show Only This Layer', sideEffect: 'reversible-edit', disabled: !hasActiveLayer, onSelect: () => activeLayer && isolateLayerVisibility(activeLayer.id) },
              { commandId: 'editor.layer.toggle-all-layers', label: 'Show All Layers', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: showAllLayers },
              {
                commandId: 'editor.layer.toggle-layer-lock',
                label: activeLayer?.locked ? 'Unlock Layer' : 'Lock Layer',
                disabled: !hasActiveLayer,
                onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked, false),
              },
            ],
          },
          {
            label: 'Selected Layers',
            children: [
              {
                commandId: 'editor.layer.duplicate-selected-layers',
                label: 'Duplicate Selected Layers',
                disabled: selectedLayerIds.length <= 1,
                disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
                onSelect: () => duplicateActiveLayer(),
              },
              {
                commandId: 'editor.layer.delete-selected-layers',
                label: 'Delete Selected Layers',
                sideEffect: 'destructive',
                tone: 'danger',
                disabled: selectedLayerIds.length <= 1,
                disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
                onSelect: openDeleteSelectedLayersDialog,
              },
              {
                commandId: 'editor.layer.toggle-selected-layers',
                label: activeLayer?.visible === false ? 'Show Selected Layers' : 'Hide Selected Layers',
                sideEffect: 'reversible-edit',
                disabled: selectedLayerIds.length <= 1,
                disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
                onSelect: () => activeLayer && setLayerVisibility(activeLayer.id, !activeLayer.visible),
              },
              {
                commandId: 'editor.layer.toggle-selected-layer-locks',
                label: activeLayer?.locked ? 'Unlock Selected Layers' : 'Lock Selected Layers',
                disabled: selectedLayerIds.length <= 1,
                disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
                onSelect: () => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked),
              },
              {
                commandId: 'editor.layer.merge-exposure-fusion',
                label: exposureFusionMeta.label,
                sideEffect: 'reversible-edit',
                disabled: exposureFusionMeta.disabled,
                disabledReason: !hasDocument ? noDocumentReason : exposureFusionMeta.disabledReason,
                onSelect: () => void actions?.runMultiLayerMerge('exposure-fusion'),
              },
              {
                commandId: 'editor.layer.focus-stack',
                label: focusStackMeta.label,
                sideEffect: 'reversible-edit',
                disabled: focusStackMeta.disabled,
                disabledReason: !hasDocument ? noDocumentReason : focusStackMeta.disabledReason,
                onSelect: () => void actions?.runMultiLayerMerge('focus-stack'),
              },
            ],
          },
          {
            label: 'Arrange',
            children: [
              { label: 'Move Layer Up', shortcut: SHORTCUTS.moveLayerUp, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveUp), onSelect: () => moveActiveLayer(1) },
              { label: 'Move Layer Down', shortcut: SHORTCUTS.moveLayerDown, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveDown), onSelect: () => moveActiveLayer(-1) },
              { label: 'Move Layer to Top', shortcut: SHORTCUTS.moveLayerToTop, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveUp), onSelect: () => moveActiveLayerToBoundary(1) },
              { label: 'Move Layer to Bottom', shortcut: SHORTCUTS.moveLayerToBottom, disabled: !hasActiveLayer, ...blockedRow(layerBlocks.moveDown), onSelect: () => moveActiveLayerToBoundary(-1) },
              { label: '-' },
              {
                label: 'Stamp Visible',
                disabled: !canStampVisible,
                disabledReason: stampVisibleMeta.disabledReason,
                onSelect: () => actions?.stampVisible(),
              },
            ],
          },
          {
            label: 'Merge Down',
            sideEffect: 'destructive',
            shortcut: mergeKeyMergesSelection ? undefined : SHORTCUTS.mergeDown,
            disabled: !canMergeDown,
            disabledReason: mergeDownMeta.disabledReason,
            onSelect: openMergeDownDialog,
          },
          {
            commandId: 'editor.layer.merge-layers',
            humanOnly: true,
            label: mergeLayersMeta.label,
            sideEffect: 'destructive',
            shortcut: mergeKeyMergesSelection ? SHORTCUTS.mergeDown : undefined,
            disabled: !mergeLayersMeta.plan,
            disabledReason: mergeLayersMeta.disabledReason,
            onSelect: () => actions?.mergeLayers('selected'),
          },
          {
            commandId: 'editor.layer.merge-visible',
            humanOnly: true,
            label: mergeVisibleMeta.label,
            sideEffect: 'destructive',
            disabled: !mergeVisibleMeta.plan,
            disabledReason: mergeVisibleMeta.disabledReason,
            onSelect: () => actions?.mergeLayers('visible'),
          },
          { label: '-' },
          // Only an adjustment layer has more than one choice here; any other layer gets the clipping toggle itself.
          activeLayer?.type === 'adjustment' ? {
            label: 'Adjustment Scope',
            children: [
              {
                checked: activeLayer.adjustmentScope === 'backdrop',
                disabled: activeLayer.adjustmentScope === 'backdrop',
                disabledReason: activeLayer.adjustmentScope === 'backdrop' ? 'Current scope' : undefined,
                label: 'Backdrop',
                onSelect: () => setAdjustmentScope(activeLayer.id, 'backdrop'),
              },
              {
                checked: activeLayer.adjustmentScope === 'group',
                disabled: !activeLayerParentIsGroup || activeLayer.adjustmentScope === 'group',
                disabledReason: !activeLayerParentIsGroup
                  ? 'Move the adjustment into a group first'
                  : activeLayer.adjustmentScope === 'group'
                    ? 'Current scope'
                    : undefined,
                label: 'Parent Group',
                onSelect: () => setAdjustmentScope(activeLayer.id, 'group'),
              },
              {
                checked: activeLayer.adjustmentScope === 'clipping-base',
                disabled: !activeLayerCanClip || activeLayer.adjustmentScope === 'clipping-base',
                disabledReason: !activeLayerCanClip
                  ? 'Place the adjustment above a raster layer or group first'
                  : activeLayer.adjustmentScope === 'clipping-base'
                    ? 'Current scope'
                    : undefined,
                label: 'Clipping Base',
                onSelect: () => setAdjustmentScope(activeLayer.id, 'clipping-base'),
              },
            ],
          } : toggleClippingMaskItem,
          {
            label: 'Transform',
            children: [
              // 'Fit ...' scales the layer here rather than moving the camera,
              // so these are document mutations, not View-menu zoom commands.
              {
                label: 'Fit Layer to Canvas',
                sideEffect: 'reversible-edit',
                disabled: !canFitPixelLayer,
                disabledReason: paletteDisabledReason('Layer', 'Fit Layer to Canvas'),
                onSelect: () => editActiveLayer((layerId) => fitLayerToBounds(layerId)),
              },
              {
                label: 'Fit Layer to Selection',
                sideEffect: 'reversible-edit',
                disabled: !canFitPixelLayerToSelection,
                disabledReason: paletteDisabledReason('Layer', 'Fit Layer to Selection'),
                onSelect: () => editActiveLayer((layerId) => fitLayerToBounds(layerId, 'selection')),
              },
              {
                label: 'Fill Layer to Canvas',
                disabled: !canFitPixelLayer,
                disabledReason: paletteDisabledReason('Layer', 'Fill Layer to Canvas'),
                onSelect: () => editActiveLayer((layerId) => fillLayerToBounds(layerId)),
              },
              {
                label: 'Fill Layer to Selection',
                disabled: !canFitPixelLayerToSelection,
                disabledReason: paletteDisabledReason('Layer', 'Fill Layer to Selection'),
                onSelect: () => editActiveLayer((layerId) => fillLayerToBounds(layerId, 'selection')),
              },
              {
                label: 'Crop Layer to Canvas',
                sideEffect: 'destructive',
                disabled: !canCropPixelLayer,
                disabledReason: paletteDisabledReason('Layer', 'Crop Layer to Canvas'),
                ...blockedRow(layerBlocks.cropCanvas),
                onSelect: () => editActiveLayer((layerId) => cropLayerToBounds(layerId)),
              },
              {
                label: 'Crop Layer to Selection',
                sideEffect: 'destructive',
                disabled: !canCropPixelLayerToSelection,
                disabledReason: paletteDisabledReason('Layer', 'Crop Layer to Selection'),
                ...blockedRow(layerBlocks.cropSelection),
                onSelect: () => editActiveLayer((layerId) => cropLayerToBounds(layerId, 'selection')),
              },
              { label: '-' },
              {
                label: 'Reset Layer Transform',
                disabled: !canAlignLayer,
                disabledReason: layerTransformDisabledReason,
                onSelect: () => editActiveLayer((layerId) => resetLayerTransform(layerId)),
              },
              {
                label: 'Flip Layer Horizontal',
                disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
                disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
                onSelect: () => editActiveLayer((layerId) => flipLayerOrSet(layerId, 'horizontal')),
              },
              {
                label: 'Flip Layer Vertical',
                disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
                disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
                onSelect: () => editActiveLayer((layerId) => flipLayerOrSet(layerId, 'vertical')),
              },
              {
                label: 'Rotate Layer 90° CCW',
                disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
                disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
                onSelect: () => editActiveLayer((layerId) => rotateLayerOrSet(layerId, -90)),
              },
              {
                label: 'Rotate Layer 90° CW',
                disabled: turnSet ? turnSetReason !== null : !canAlignLayer,
                disabledReason: turnSet ? turnSetReason ?? undefined : layerTransformDisabledReason,
                onSelect: () => editActiveLayer((layerId) => rotateLayerOrSet(layerId, 90)),
              },
            ],
          },
          {
            label: 'Align & Snap',
            children: [
              {
                label: 'Center Layer in Canvas',
                disabled: !canAlignLayer,
                disabledReason: layerAlignmentDisabledReason,
                onSelect: () => editActiveLayer((layerId) => centerLayer(layerId)),
              },
              { label: 'Align to Canvas', children: layerCanvasAlignItems.map((item) => layerAlignItem(item, 'canvas')) },
              { label: 'Snap to Canvas', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'canvas')) },
              { label: '-' },
              {
                label: 'Center Layer in Selection',
                disabled: !canAlignLayerToSelection,
                disabledReason: selectionLayerAlignmentDisabledReason,
                onSelect: () => editActiveLayer((layerId) => centerLayer(layerId, 'selection')),
              },
              { label: 'Align to Selection', children: layerSelectionAlignItems.map((item) => layerAlignItem(item, 'selection')) },
              { label: 'Snap to Selection', children: layerAnchorItems.map((item) => layerAnchorItem(item, 'selection')) },
            ],
          },
          {
            label: 'Selection',
            children: [
              {
                label: 'Layer Bounds to Selection',
                disabled: !canLayerBoundsToSelection,
                disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before selecting its bounds',
                onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id),
              },
              {
                label: 'Add Layer Bounds to Selection',
                disabled: !canLayerBoundsToSelection,
                disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before adding its bounds to the selection',
                onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'add'),
              },
              {
                label: 'Subtract Layer Bounds from Selection',
                disabled: !canCombineLayerBoundsWithSelection,
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : !hasSelection
                    ? 'Make a selection before subtracting layer bounds from it'
                    : 'Select a non-group layer before subtracting its bounds from the selection',
                onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'subtract'),
              },
              {
                label: 'Intersect Layer Bounds with Selection',
                disabled: !canCombineLayerBoundsWithSelection,
                disabledReason: !hasDocument
                  ? noDocumentReason
                  : !hasSelection
                    ? 'Make a selection before intersecting layer bounds with it'
                    : 'Select a non-group layer before intersecting its bounds with the selection',
                onSelect: () => activeLayer && layerBoundsToSelection(activeLayer.id, 'intersect'),
              },
            ],
          },
          {
            label: 'Specialist Tools',
            children: [
              {
                label: 'Text',
                children: [
                  { label: 'Center Text in Canvas', disabled: !canCenterText, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId)) },
                  { label: 'Center Text Horizontally', disabled: !canCenterText, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId, 'horizontal')) },
                  { label: 'Center Text Vertically', disabled: !canCenterText, onSelect: () => editActiveLayer((layerId) => centerTextLayer(layerId, 'vertical')) },
                  // Resizes the text layer — a document mutation, despite the
                  // 'Fit' prefix the View menu uses for camera framing.
                  { label: 'Fit Text to Canvas', sideEffect: 'reversible-edit', disabled: !canFitText, onSelect: () => editActiveLayer((layerId) => fitTextLayerToBounds(layerId)) },
                  { label: 'Fit Text to Selection', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, onSelect: () => editActiveLayer((layerId) => fitTextLayerToBounds(layerId, 'selection')) },
                  { label: 'Fit Text to Canvas Width', sideEffect: 'reversible-edit', disabled: !canFitText, onSelect: () => editActiveLayer((layerId) => fitTextLayerToWidth(layerId)) },
                  { label: 'Fit Text to Selection Width', sideEffect: 'reversible-edit', disabled: !canFitTextToSelection, onSelect: () => editActiveLayer((layerId) => fitTextLayerToWidth(layerId, 'selection')) },
                  { label: '-' },
                  { label: 'Text to Selection', disabled: !canTextToSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId)) },
                  { label: 'Add Text to Selection', disabled: !canTextToSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'add')) },
                  { label: 'Subtract Text from Selection', disabled: !canCombineTextWithSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'subtract')) },
                  { label: 'Intersect Text with Selection', disabled: !canCombineTextWithSelection, onSelect: () => editActiveLayer((layerId) => textLayerToSelection(layerId, 'intersect')) },
                  { label: '-' },
                  { label: 'Rasterize Text Layer', sideEffect: 'destructive', disabled: !canRasterizeText, onSelect: () => editActiveLayer((layerId) => rasterizeTextLayer(layerId)) },
                ],
              },
              {
                label: 'Smart Object',
                children: [
                  {
                    label: 'Convert to Smart Object',
                    sideEffect: 'reversible-edit',
                    disabled: !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked
                      || Boolean(activeLayer.smartObject) || Boolean(activeLayer.text) || Boolean(activeLayer.vector),
                    disabledReason: !hasDocument
                      ? noDocumentReason
                      : !activeLayer
                      ? 'Select a layer first'
                      : activeLayer.smartObject
                        ? 'This layer is already a Smart Object'
                        : activeLayer.text || activeLayer.vector
                          ? 'Text and shape layers already re-draw from their own contents'
                          : activeLayer.type !== 'raster'
                            ? 'Only raster layers can become Smart Objects'
                            : activeLayer.locked ? 'This layer is locked' : undefined,
                    onSelect: () => activeLayer && convertToSmartObject(activeLayer.id),
                  },
                  {
                    label: 'Edit Contents',
                    sideEffect: 'external',
                    disabled: !activeLayer?.smartObject || activeLayer.locked,
                    disabledReason: !hasDocument
                      ? noDocumentReason
                      : !activeLayer?.smartObject
                      ? 'The selected layer is not a Smart Object'
                      : activeLayer.locked ? 'This layer is locked' : undefined,
                    onSelect: () => actions?.editSmartObjectContents(),
                  },
                  {
                    label: smartObjectPreviewCopy.commitMenu,
                    commandId: 'editor.layer.commit-contents',
                    opensDialog: true,
                    sideEffect: 'reversible-edit',
                    disabled: !editingSmartObjectContents,
                    disabledReason: !hasDocument
                      ? noDocumentReason
                      : editingSmartObjectContents
                      ? undefined
                      : 'This tab is not editing Smart Object contents',
                    onSelect: openSmartObjectCommitReview,
                  },
                  {
                    // Undo restores the marker and the pixels never changed, so this is reversible.
                    label: 'Rasterize Smart Object',
                    sideEffect: 'reversible-edit',
                    disabled: !activeLayer?.smartObject || activeLayer.locked,
                    disabledReason: !hasDocument
                      ? noDocumentReason
                      : !activeLayer?.smartObject
                      ? 'The selected layer is not a Smart Object'
                      : activeLayer.locked ? 'This layer is locked' : undefined,
                    onSelect: () => activeLayer && rasterizeSmartObject(activeLayer.id),
                  },
                ],
              },
              {
                label: 'Vector',
                children: [
                  {
                    label: 'Vector Path to Selection',
                    sideEffect: 'reversible-edit',
                    disabled: !canVectorPathToSelection,
                    disabledReason: !hasDocument ? noDocumentReason : vectorPathToSelectionDisabledReason(activeLayer) ?? undefined,
                    onSelect: () => activeLayer && vectorLayerToSelection(activeLayer.id),
                  },
                  {
                    // Undo restores the sidecar, so this is reversible rather than
                    // destructive — the classification is declared here, not inferred.
                    label: 'Rasterize Vector Layer',
                    sideEffect: 'reversible-edit',
                    disabled: !canRasterizeVector,
                    disabledReason: !hasDocument ? noDocumentReason : rasterizeVectorLayerDisabledReason(activeLayer) ?? undefined,
                    onSelect: () => activeLayer && rasterizeVectorLayer(activeLayer.id),
                  },
                ],
              },
              {
                label: 'Copy as Code',
                children: [
                  { label: 'Copy Layer Stack Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyLayerStackSummary },
                  {
                    label: 'Copy Layer Position CSS',
                    sideEffect: 'external',
                    disabled: !hasActiveLayer,
                    disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer CSS',
                    onSelect: () => copyActiveLayerHandoff('css'),
                  },
                  {
                    label: 'Copy Layer Position HTML',
                    sideEffect: 'external',
                    disabled: !hasActiveLayer,
                    disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer HTML',
                    onSelect: () => copyActiveLayerHandoff('html'),
                  },
                  {
                    label: 'Copy Layer Position HTML and CSS',
                    sideEffect: 'external',
                    disabled: !hasActiveLayer,
                    disabledReason: !hasDocument ? noDocumentReason : 'Select a layer before copying layer HTML and CSS',
                    onSelect: () => copyActiveLayerHandoff('html-css'),
                  },
                  { label: '-' },
                  { label: 'Copy Text Content', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('text') },
                  { label: 'Copy Text CSS', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('css') },
                  { label: 'Copy Text HTML', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html') },
                  { label: 'Copy Text HTML and CSS', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('html-css') },
                  { label: 'Copy Text SVG', sideEffect: 'external', disabled: !canCopyText, onSelect: () => copyActiveTextLayer('svg') },
                ],
              },
            ],
          },
          {
            label: 'Groups',
            children: [
              { label: 'New Group…', opensDialog: true, disabled: !hasDocument, onSelect: openNewGroupDialog },
              { label: 'Group Layer', disabled: !hasActiveLayer, onSelect: () => groupActiveLayer(false) },
              {
                commandId: 'editor.layer.group-selected-layers',
                label: 'Group Selected Layers',
                shortcut: SHORTCUTS.groupLayer,
                disabled: selectedLayerIds.length <= 1,
                disabledReason: !hasDocument ? noDocumentReason : menuCommandsCopy.selectMultipleLayers,
                onSelect: () => groupActiveLayer(),
              },
              { label: 'Ungroup Layer', opensDialog: true, shortcut: SHORTCUTS.ungroupLayer, disabled: activeLayer?.type !== 'group' || ungroupLockedReason !== undefined,
                ...(activeLayer?.type === 'group' && ungroupLockedReason ? { disabledReason: ungroupLockedReason } : {}), onSelect: () => activeLayer && requestLayerUngroupReview(activeLayer.id) },
              {
                label: collapseAllGroupsMeta.label,
                sideEffect: 'view',
                disabled: collapseAllGroupsMeta.disabled,
                disabledReason: collapseAllGroupsMeta.disabledReason,
                onSelect: () => setAllGroupsCollapsed(true),
              },
              {
                label: expandAllGroupsMeta.label,
                sideEffect: 'view',
                disabled: expandAllGroupsMeta.disabled,
                disabledReason: expandAllGroupsMeta.disabledReason,
                onSelect: () => setAllGroupsCollapsed(false),
              },
              {
                label: 'Set Group Pass-through',
                disabled: !canSetGroupPassThrough,
                onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'pass-through', false),
              },
              {
                label: 'Set Group Normal',
                disabled: !canSetGroupNormal,
                onSelect: () => activeGroup && setLayerBlendMode(activeGroup.id, 'normal', false),
              },
            ],
          },
          {
            label: 'Labels',
            children: layerColorOptions.map((option) => layerColorItem(option.value, option.label)),
          },
          { label: 'Masks', children: maskRows },
        ],
        // Adjustment layers show Backdrop / Parent Group / Clipping Base in the
        // Adjustment Scope submenu, so keep the pinned clipping-mask toggle
        // registered for Command Palette and saved recipes.
        paletteOnly: [...(activeLayer?.type === 'adjustment' ? [toggleClippingMaskItem] : []), ...hiddenMaskRows],
      },
      {
        label: 'Select',
        items: [
          { label: 'All', shortcut: SHORTCUTS.selectAll, disabled: !hasDocument, onSelect: selectAll },
          // Satisfied, not refused: a recipe that deselects with nothing selected still runs.
          { label: 'None', shortcut: SHORTCUTS.selectNone, disabled: !document?.selection, disabledReason: !hasDocument ? noDocumentReason : MENU_BAR_SELECTION_COPY.nothingSelected, alreadySatisfied: hasDocument, onSelect: selectNone },
          { label: 'Reselect', shortcut: SHORTCUTS.reselect, disabled: !canReselect, disabledReason: !hasDocument ? noDocumentReason : MENU_BAR_SELECTION_COPY.nothingToReselect, onSelect: () => useEditorStore.getState().reselect() },
          { label: 'Invert', shortcut: SHORTCUTS.selectInvert, disabled: !document?.selection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection, onSelect: invertSelection },
          {
            label: 'Luminosity',
            disabled: activeLayer?.type !== 'raster',
            // Without this the Select menu's catch-all answers "Open or create a
            // document first" for a command whose blocker is the active layer's
            // type — a sentence that is false with a document already open. The
            // wording is Alpha to Selection's, three rows below.
            disabledReason: !hasDocument
              ? noDocumentReason
              : 'Select a pixel layer before selecting its luminosity',
            // A fully dark or fully transparent layer yields no luma coverage;
            // the store refuses it rather than committing an empty selection.
            onSelect: async () => {
              const result = await selectLuminosity();

              if (result === 'empty') {
                actions?.showToast(MENU_BAR_SELECTION_COPY.luminosityEmpty, 'info');
              } else if (result !== 'applied' && result !== 'superseded') {
                actions?.showToast(MENU_BAR_SELECTION_COPY.luminosityUnavailable, 'error');
              }
            },
          },
          {
            label: 'Color Range…',
            // Declared rather than inferred: the id keys this command's
            // automation parameters schema, and slug('Color Range…') already
            // produces exactly this, so the pinned catalog row does not move.
            commandId: 'editor.select.color-range',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: colorRangeCommand,
          },
          { label: '-' },
          {
            commandId: 'editor.select.subject',
            label: 'Subject',
            sideEffect: 'reversible-edit',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.openLocalSegmentationSelection('subject'),
          },
          {
            commandId: 'editor.select.background',
            label: 'Background',
            sideEffect: 'reversible-edit',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.openLocalSegmentationSelection('background'),
          },
          {
            commandId: 'editor.select.sky',
            label: 'Sky…',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.openLocalSegmentationSelection('sky-estimate'),
          },
          ...(__AGENTIC_PROVIDERS__ ? [{
            // The id predates SAM 3.1 and stays: recipes, shortcuts and pins store it (ADR 0098).
            commandId: 'editor.select.sam2',
            label: samSelectionEntryCopy.menu,
            sideEffect: 'reversible-edit' as const,
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.openSamSelection(),
          }] : []),
          // It changes the photo, so it stands apart from the rows that only select.
          { label: '-' },
          {
            commandId: 'editor.select.replace-background',
            label: BACKGROUND_REPLACEMENT_COPY.menu,
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !canCutPixels || activeLayer.clipToBelow || (activeLayer.hasMask && !activeLayer.maskEnabled),
            disabledReason: !hasDocument ? noDocumentReason
              : !canCutPixels ? BACKGROUND_REPLACEMENT_COPY.needsLayer
              : activeLayer.clipToBelow ? BACKGROUND_REPLACEMENT_COPY.clipped
              : activeLayer.hasMask && !activeLayer.maskEnabled ? BACKGROUND_REPLACEMENT_COPY.disabledMask : undefined,
            onSelect: () => actions?.openBackgroundReplacement(),
          },
          { label: '-' },
          { label: 'Transform Selection', commandId: 'editor.select.transform-selection', sideEffect: 'reversible-edit',
            disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection, onSelect: openTransformSelection },
          { label: SELECTION_REFINEMENT_COPY.edgeMenu, commandId: 'editor.select.refine-edge', sideEffect: 'reversible-edit',
            opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection,
            onSelect: () => actions?.openSelectionRefinement('edge') },
          { label: 'Feather…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('feather') },
          { label: 'Grow…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('grow') },
          { label: 'Shrink…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('shrink') },
          { label: 'Border…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, onSelect: () => openSelectionAdjustDialog('border') },
          { label: 'Smooth…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, onSelect: () => actions?.openSelectionRefinement('smooth') },
          { label: '-' },
          {
            label: 'Alpha to Selection',
            commandId: 'editor.select.alpha-to-selection',
            disabled: activeLayer?.type !== 'raster',
            disabledReason: !hasDocument
              ? noDocumentReason
              : 'Select a pixel layer before selecting its alpha',
            // The store reports why it could not build a selection; without this
            // an empty layer or a torn-down compositor would look like a menu
            // item that simply does nothing.
            onSelect: async () => {
              const result = await useEditorStore.getState().alphaToSelection();

              if (result === 'empty') {
                actions?.showToast(MENU_BAR_SELECTION_COPY.alphaEmpty, 'info');
              } else if (result !== 'applied' && result !== 'superseded') {
                actions?.showToast(MENU_BAR_SELECTION_COPY.alphaUnavailable, 'error');
              }
            },
          },
          {
            label: 'Toggle Quick Mask',
            // Declared rather than inferred: a toggle's pinned id must never
            // re-key when its label changes (slug inference happens to produce
            // exactly this string today).
            commandId: 'editor.select.toggle-quick-mask',
            shortcut: SHORTCUTS.quickMask,
            checked: quickMaskActive,
            // An independent on/off switch, not one option of a group: nothing
            // in this menu is mutually exclusive with it. Without this the item
            // would be announced as a radio option of a set that does not exist.
            standaloneToggle: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => useEditorStore.getState().toggleQuickMask(),
          },
          { label: '-' },
          // 'reversible-edit' is DECLARED, not inferred: the title inference rule
          // matches /\bsave\b/ and would class these as 'external', which is
          // wrong — a stored selection never leaves the device. It lives beside
          // the document in memory and, once saved, inside the .gimpshop archive.
          // Declaring the honest class here is what keeps the confirmation ladder
          // meaningful instead of noisy.
          {
            label: 'Save Selection…',
            commandId: 'editor.select.save-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasSelection,
            disabledReason: !hasDocument
              ? noDocumentReason
              : 'Make a selection before saving it',
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('save'),
          },
          {
            label: 'Load Selection…',
            commandId: 'editor.select.load-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('load'),
          },
          {
            label: MENU_BAR_COPY.manageSavedSelections,
            commandId: 'editor.select.manage-saved-selections',
            sideEffect: 'view',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('manage'),
          },
          // Deletion requires explicit review even though History can restore the stored record.
          {
            label: 'Delete Saved Selection…',
            commandId: 'editor.select.delete-saved-selection',
            sideEffect: 'destructive',
            tone: 'danger',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('delete'),
          },
        ],
      },
      {
        label: 'Filter',
        // Denoise lives once, in Image ▸ Repair & Detail beside the other noise removers; the
        // palette and search still find it from anywhere.
        items: [
          {
            label: repeatLastFilterLabel(lastFilter),
            commandId: 'editor.filter.repeat-last-filter',
            shortcut: SHORTCUTS.repeatLastFilter,
            disabled: !lastFilter || (lastFilter.kind === 'photo-action' ? bakedFilterAvailability.disabled : !canAddEffect),
            disabledReason: !hasDocument ? noDocumentReason
              : lastFilter?.kind === 'photo-action' ? bakedFilterRefusal ?? REPEAT_LAST_FILTER_COPY.noPhotoLayer
              : !canAddEffect ? REPEAT_LAST_FILTER_COPY.noLayer : REPEAT_LAST_FILTER_COPY.noFilter,
            onSelect: () => { repeatLastFilter(actions); },
          },
          { label: '-' },
          ...opItemsForCategories(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']),
        ],
      },
      {
        label: 'View',
        items: [
          // Read the live zoom at click time rather than closing over it: the
          // menu literal is memoized below, and a stale closure would step from
          // whatever zoom the menu was last built at.
          { label: 'Zoom In', shortcut: SHORTCUTS.zoomIn, disabled: !hasDocument, onSelect: () => { stepViewportZoomAtCenter(useEditorStore.getState, 'in'); } },
          { label: 'Zoom Out', shortcut: SHORTCUTS.zoomOut, disabled: !hasDocument, onSelect: () => { stepViewportZoomAtCenter(useEditorStore.getState, 'out'); } },
          { label: 'Fit on Screen', shortcut: SHORTCUTS.fit, disabled: !hasDocument, onSelect: () => actions?.fitToWindow() },
          { label: 'Actual Size', shortcut: SHORTCUTS.actualSize, disabled: !hasDocument, onSelect: () => actions?.actualSize() },
          {
            label: 'Fit Selection',
            disabled: !canFitViewToSelection,
            disabledReason: !hasDocument ? noDocumentReason : 'Make a selection before fitting the view to it',
            onSelect: fitViewToSelection,
          },
          {
            label: 'Fit Active Layer',
            disabled: !canFitViewToActiveLayer,
            disabledReason: !hasDocument ? noDocumentReason : 'Select a non-group layer before fitting the view to it',
            onSelect: fitViewToActiveLayer,
          },
          { label: '-' },
          { commandId: 'editor.view.toggle-rulers', label: 'Rulers', checked: showRulers, standaloneToggle: true, shortcut: SHORTCUTS.showRulers, onSelect: toggleRulers },
          {
            label: 'Guides',
            children: [
              { commandId: 'editor.view.toggle-guides', label: 'Guides', checked: showGuides, standaloneToggle: true, shortcut: SHORTCUTS.showGuides, disabled: !hasDocument, onSelect: toggleGuides },
              { commandId: 'editor.view.toggle-snap-to-guides', label: 'Snap to Guides', checked: snapToGuides, standaloneToggle: true, disabled: !hasDocument, onSelect: toggleGuideSnapping },
              { label: 'New Guide…', opensDialog: true, disabled: !hasDocument, onSelect: openNewGuideDialog },
              {
                label: 'Clear Guides',
                disabled: !hasDocument || !hasGuides,
                disabledReason: !hasDocument ? noDocumentReason : 'Add a guide before clearing guides',
                onSelect: clearGuides,
              },
            ],
          },
          { commandId: 'editor.view.toggle-pixel-grid', label: 'Pixel Grid', checked: showPixelGrid, standaloneToggle: true, shortcut: SHORTCUTS.showPixelGrid, disabled: !hasDocument, onSelect: togglePixelGrid },
          {
            commandId: 'editor.view.toggle-annotations',
            humanOnly: true,
            label: 'Annotations',
            checked: showAnnotations,
            standaloneToggle: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: toggleAnnotations,
          },
          {
            commandId: 'editor.view.add-annotation',
            humanOnly: true,
            label: 'Add Annotation',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.beginAnnotationPlacement(),
          },
          {
            commandAliasTitle: 'Compare Effects',
            commandId: 'editor.view.toggle-before-after-compare',
            label: 'Before and After',
            checked: compareEffectsEnabled,
            standaloneToggle: true,
            shortcut: SHORTCUTS.compareEffects,
            disabled: effectComparisonMeta.disabled,
            disabledReason: !hasDocument ? noDocumentReason : effectComparisonMeta.disabledReason ?? undefined,
            onSelect: toggleCompareEffects,
          },
          { label: '-' },
          {
            commandId: 'editor.view.toggle-two-up',
            humanOnly: true,
            label: 'Two Up',
            checked: twoUpOpen,
            standaloneToggle: true,
            shortcut: SHORTCUTS.twoUp,
            disabled: !twoUpPossible,
            disabledReason: 'Open another document to see two at once',
            onSelect: toggleTwoUp,
          },
          { commandId: 'editor.view.toggle-zen-mode', label: 'Zen Mode', checked: zenMode, standaloneToggle: true, shortcut: SHORTCUTS.zenMode, onSelect: () => useEditorStore.getState().toggleZenMode() },
          { commandId: 'editor.view.toggle-performance-hud', label: 'Performance HUD', checked: showPerfHud, standaloneToggle: true, onSelect: togglePerfHud },
          {
            commandId: 'editor.view.inspect-pixel-provenance',
            humanOnly: true,
            label: 'Inspect Pixel Provenance',
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => actions?.beginPixelProvenanceInspection(),
          },
          { label: 'Copy Navigator View Summary', sideEffect: 'external', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: copyNavigatorViewSummary },
          { label: '-' },
          {
            label: APPEARANCE_COPY.menu,
            children: APPEARANCE_CHOICES.map(({ value, label }) => ({
              actionKey: 'appearance:' + value,
              humanOnly: true,
              label,
              checked: appearance.theme === value,
              onSelect: () => setAppearanceTheme(value),
            })),
          },
        ],
        paletteOnly: [
          // Window shows this row; it registers here so its id, group and title stay the ones recipes store.
          allPanelsItem,
          // The bar's Essentials | Pro toggle and Preferences ▸ Workspace are the workspace controls.
          {
            checked: experienceMode === 'essentials',
            label: 'Use Essentials Workspace',
            disabled: experienceMode === 'essentials',
            disabledReason: 'Essentials workspace is already active',
            onSelect: () => changeExperienceMode('essentials'),
          },
          {
            checked: experienceMode === 'pro',
            label: 'Use Pro Workspace',
            disabled: experienceMode === 'pro',
            disabledReason: 'Pro workspace is already active',
            onSelect: () => changeExperienceMode('pro'),
          },
          // Appearance above is the one theme control in the menu; this quick
          // flip stays for the palette and recipes.
          {
            actionKey: 'appearance:' + (resolveThemeMode(appearance.theme) === 'light' ? 'dark' : 'light'),
            commandId: 'editor.view.toggle-theme',
            label: resolveThemeMode(appearance.theme) === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
            onSelect: () => useEditorStore.getState().toggleAppearanceTheme(),
          },
        ],
      },
      {
        label: 'Window',
        items: [
          ...(__AGENT_RUNS__ ? [agentRunItem()] : []),
          {
            commandId: 'editor.window.project-hub',
            label: 'Project Hub',
            shortcut: SHORTCUTS.projectHub,
            onSelect: () => actions?.leaveEditorForProjectHub ? void actions.leaveEditorForProjectHub() : openProjectHub(),
          },
          {
            commandId: 'editor.window.open-documents',
            label: DOCUMENT_NAVIGATOR_COPY.menuLabel,
            opensDialog: true,
            sideEffect: 'view',
            onSelect: openDocumentNavigator,
          },
          creativeStudioItem(),
          { label: '-' },
          {
            label: 'Panels',
            children: [
              panelItem('layers'),
              panelItem('properties'),
              panelItem('history'),
              panelItem('color'),
              automationPanelItem(),
              panelItem('scopes'),
              panelItem('navigator'),
              panelItem('channels'),
              panelItem('project'),
            ],
          },
          {
            label: PANEL_NAVIGATION_COPY.submenu,
            children: panelIds.map(goToPanelItem),
          },
          { label: '-' },
          { ...allPanelsItem, menuOnly: true },
          {
            label: 'Collapse All Panels',
            disabled: essentialsFocusDock || allPanelsCollapsed,
            disabledReason: essentialsFocusDock ? menuCommandsCopy.essentialsFocusesOnePanel : undefined,
            onSelect: () => setAllProPanelsCollapsed(true),
          },
          {
            label: 'Expand All Panels',
            disabled: essentialsFocusDock || allPanelsExpanded,
            disabledReason: essentialsFocusDock ? menuCommandsCopy.essentialsFocusesOnePanel : undefined,
            onSelect: () => setAllProPanelsCollapsed(false),
          },
          { label: 'Copy Workspace Summary', sideEffect: 'external', onSelect: copyWorkspaceSummary },
          { label: '-' },
          // Declared 'destructive': unlike the incremental panel toggles above
          // (each trivially re-toggleable, so 'view'), this wholesale discards the
          // user's persisted workspace customization with no way back. Automation
          // gating now matches the confirm dialog the UI already shows.
          { label: 'Reset Workspace', sideEffect: 'destructive', disabled: !canResetWorkspace, onSelect: openResetWorkspaceDialog },
        ],
        // Go to Panel replaced the Focus Panel submenu; the old Focus commands
        // stay searchable and run the same Go to navigation.
        paletteOnly: [...panelIds.map(focusPanelAlias), focusAutomationPanelItem()],
      },
      {
        label: 'Help',
        items: [
          { label: 'Keyboard Shortcuts', opensDialog: true, shortcut: SHORTCUTS.keyboardShortcuts, onSelect: () => setShortcutsDialogOpen(true) },
          { label: 'About GIMPshop Web', opensDialog: true, onSelect: () => setAboutDialogOpen(true) },
        ],
      },
    ];

    const withMenuMetadata = (menuLabel: string, items: DropdownItem[]): DropdownItem[] => mapDropdownItems(items, (item) => {
        /*
         * Record the menu's trigger at OPEN INTENT, before Radix closes the menu.
         *
         * A dialog can only ask who opened it when it mounts, and the lazy ones
         * (Preferences, Export Image, every other member of the
         * `menuBarDialogs` chunk) mount an `import()` later — by which time the
         * menu has unmounted and its trigger reports `aria-expanded="false"`, so
         * Escape dropped the user on the canvas instead of back on `Edit`. This
         * wrapper runs inside the item's own handler, which is the last instant
         * the answer still exists, and it is applied here rather than at the ~90
         * definition sites so every dialog-opening item gets it.
         */
        const recorded = item.label === '-' || !item.opensDialog || !item.onSelect
          ? item
          : { ...item, onSelect: withRememberedDialogOpener(item.onSelect) };

        if (recorded.label === '-' || !recorded.disabled || (!recorded.onSelect && !recorded.children?.length) || recorded.disabledReason) {
          return recorded;
        }

        return {
          ...recorded,
          disabledReason: paletteDisabledReason(menuLabel, menuCommandTitle(recorded)),
        };
      });

    return menus.map((spec) => workspaceMenu(spec, experienceMode)).map((menu) => ({
      label: menu.label,
      items: withMenuMetadata(menu.label, menu.items),
      ...(menu.paletteOnly ? { paletteOnly: withMenuMetadata(menu.label, menu.paletteOnly) } : {}),
    }));
  }, [
    actions, document, activeEssentialPanel, activeGroup, activeLayer, activeLayerCanClip, activeLayerParentIsGroup,
    menuEffectPreview, addAdjustmentLayer, addEffectToActiveLayer, addLayerMask, alignLayer, allPanelsCollapsed,
    allPanelsExpanded, appearance, setAppearanceTheme, applyAutoColor, applyAutoContrast, applyAutoLevels, applyAutoWhiteBalance,
    automationPanelCollapsed, automationPanelFocused, legacyRunActive, canAddEffect,
    canAlignLayer, turnSet, turnSetReason, canAlignLayerToSelection, canApplyMask, canCenterText,
    canCombineLayerBoundsWithSelection, canCombineTextWithSelection, canCopyText, canCropPixelLayer,
    canCropPixelLayerToSelection, canCutPixels,
    canFitPixelLayer, canFitPixelLayerToSelection, canFitText, canFitTextToSelection, canFitViewToActiveLayer,
    canFitViewToSelection, canLayerBoundsToSelection, canMergeDown, canRasterizeText, hasMatchColorReference,
    canRasterizeVector, canResetWorkspace, canSetGroupNormal, canSetGroupPassThrough, canStampVisible,
    canRedo, canRedoStep, canReselect, canTextToSelection, canUndo, canUndoStep, canVectorPathToSelection, centerLayer, centerTextLayer, changeExperienceMode,
    clearGuides, clearRecentColorsFromMenu, collapseAllGroupsMeta, collapsedPanels, compareEffectsEnabled,
    copyActiveLayerHandoff, copyActiveLayerStatus, copyActiveTextLayer, copyAutomationRecipePack,
    copyColorCssTokens, copyContrastSummary, copyDocumentStatus, copyEditorHandoffPack, copyHistorySummary,
    copyLastPickedColor, copyLayerStackSummary, copyLlmAutomationPrompt, copyNavigatorViewSummary,
    copyRecentColorCssTokens, copyRecentColors, copySavedPalette, copySavedPaletteCssTokens,
    copySelectionStatus, copySingleColorCssToken, copyWorkspaceSummary, cropLayerToBounds,
    downloadAutomationRecipePack, duplicateActiveLayer, effectComparisonMeta, essentialsFocusDock,
    expandAllGroupsMeta, experienceMode, exposureFusionMeta, fillLayerToBounds, fitLayerToBounds,
    fitTextLayerToBounds, fitTextLayerToWidth, fitViewToActiveLayer, fitViewToSelection, flipDocument,
    focusStackMeta, groupActiveLayer, hasActiveLayer, hasCustomProSplit, hasDocument, hasGuides, hasRasterBelow, hasSavedSelection, hasSelection,
    goToPanel, invertSelection, isolateLayerVisibility, lastFilter, lastPickDisabledReason, lastPickedColor,
    layerBlocks, layerBoundsToSelection, mergeDownMeta, mergeKeyMergesSelection, mergeLayersMeta, mergeVisibleMeta, moveActiveLayer, moveActiveLayerToBoundary,
    colorRangeCommand, openAgentRunWorkspace, openApplyLayerMaskDialog, openAutomationPanel, openCropToSelectionDialog,
    openDeleteLayerDialog, openDeleteLayerMaskDialog, openDeleteSelectedLayersDialog, openDuplicateLayerDialog, openDuplicateLayerOptionsDialog, openLayerViaCopy,
    openExportDialog, quickExportLast, openLayeredExport, openFlattenImageDialog, openMergeDownDialog, openNewDialog, openNewGroupDialog, openPhotoAction,
    openNewGuideDialog, openNewLayerDialog, openRenameLayerDialog, openResetWorkspaceDialog, openSmartObjectCommitReview,
    openSampleTourCommand, openSaveAsDialog, openSelectionAdjustDialog, openTextLayerDialog, pasteSavedPalette, detachedProjectName, projectLinked, hasOpenedProjectFile,
    openDocumentNavigator,
    maskClipboard, quickMaskActive,
    convertToSmartObject, editingSmartObjectContents, rasterizeSmartObject,
    rasterizeTextLayer, rasterizeVectorLayer, recentColors, recoveryCheckpointsWaiting, redoLabel, redoNewest, resetLayerTransform, revertRefusal,
    rotateDocument, sampleTourItems, saveContrastPair, saveLastPickedColor,
    saveRecentColors, savedColors, savedPaletteUndo, selectAll, selectFromActiveLayerMask, selectLuminosity, selectNone, selectedLayerIds,
    sendLastPickedColorToOppositeSwatch, setAboutDialogOpen, setDocumentInfoOpen, setActiveTool, setAdjustmentScope,
    setAllGroupsCollapsed, setAllPanelsCollapsed, setBrandKitsMounted, setBrandKitsOpen, setCanvasDialogOpen, setTrimDialogOpen, setRotateDialogOpen, setCasDialogOpen, setImageSizePackOpen, setMarketplaceBatchOpen,
    openClearHistoryReview, setCommandPaletteOpen, setLayerBlendMode, setLayerClipToBelow,
    setLayerColorLabel, setLayerLocked, setLayerVisibility, setPreferencesDialogOpen, setReadableBackground,
    setReadableForeground, setRecentDialogOpen, setScaleDialogOpen, setShortcutsDialogOpen, showAllLayers,
    showAnnotations, showGuides, showPanels, showPerfHud, showPixelGrid, showRulers, snapLayerToAnchor, snapToGuides,
    sortSavedPalette, stampVisibleMeta, textLayerToSelection, toggleCompareEffects, toggleGuideSnapping,
    toggleAnnotations, toggleGuides, toggleLayerMaskEnabled, togglePanel, togglePanels, togglePerfHud, togglePixelGrid,
    toggleRulers, twoUpOpen, twoUpPossible, undoLabel, undoNewest, undoSavedPaletteChange, vectorLayerToSelection, windowMenuTriggerRef, zenMode,
    hubOpen, hubFileCommands, projectUndoMenu, projectUndoName, projectRedoName,
  ]);

  // Use the same Hub menu allowlist for rendering and command availability so
  // workspace preferences stay reachable without exposing document actions.
  const visibleMenus = useMemo(() => (hubOpen
    ? menusWithDisabledReasons
        .map((menu) => ({
          ...menu,
          items: hubMenuRows(menu.label, menu.items, menuCommandTitle, { label: '-' }),
        }))
        .filter((menu) => menu.items.length > 0)
    : menusWithDisabledReasons), [hubOpen, menusWithDisabledReasons]);

  const visibleMenusRef = useRef(visibleMenus);
  visibleMenusRef.current = visibleMenus;
  const effectiveOpenMenuLabel = openMenuLabel !== null && visibleMenus.some((menu) => menu.label === openMenuLabel)
    ? openMenuLabel
    : null;
  openMenuLabelRef.current = effectiveOpenMenuLabel;

  // Switching between Editor and Project Hub (or hiding a menu from visibleMenus)
  // can unmount an open dropdown without Radix firing onOpenChange(false); reset
  // openMenuLabel so hovering in Hub never pops menus open and returning never
  // reopens the previous menu.
  useEffect(() => {
    setOpenMenuLabel(null);
  }, [hubOpen]);

  useEffect(() => {
    if (openMenuLabel !== null && effectiveOpenMenuLabel === null) {
      setOpenMenuLabel(null);
    }
  }, [effectiveOpenMenuLabel, openMenuLabel]);

  const effectiveActiveMenuIndex = visibleMenus.length > 0
    ? Math.min(activeMenuIndex, visibleMenus.length - 1)
    : 0;

  const registerMenuTrigger = useCallback((label: string, node: HTMLButtonElement | null) => {
    if (node) menuTriggerElementsRef.current.set(label, node);
    else menuTriggerElementsRef.current.delete(label);
    if (label === 'Window') windowMenuTriggerRef.current = node;
  }, []);

  const handleMenuOpenChange = useCallback((label: string, index: number, open: boolean) => {
    if (open) {
      setActiveMenuIndex(index);
      setOpenMenuLabel(label);
    } else {
      setOpenMenuLabel((current) => (current === label ? null : current));
    }
  }, []);

  const handleMenuHorizontalExit = useCallback((index: number, direction: -1 | 1) => {
    const menus = visibleMenusRef.current;
    const nextIndex = nextMenuBarIndex(direction === 1 ? 'ArrowRight' : 'ArrowLeft', index, menus.length);
    if (nextIndex === null) return;
    const nextLabel = menus[nextIndex]?.label;
    if (!nextLabel) return;
    setActiveMenuIndex(nextIndex);
    setOpenMenuLabel(nextLabel);
  }, []);

  const handleMenuTriggerFocus = useCallback((index: number) => {
    setActiveMenuIndex(index);
  }, []);

  const handleMenuTriggerKeyDown = useCallback((index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const menus = visibleMenusRef.current;
    const nextIndex = nextMenuBarIndex(event.key, index, menus.length);
    if (nextIndex === null) return;
    const nextLabel = menus[nextIndex]?.label;
    if (!nextLabel) return;
    event.preventDefault();
    setActiveMenuIndex(nextIndex);
    if (openMenuLabelRef.current !== null) {
      setOpenMenuLabel(nextLabel);
    } else {
      menuTriggerElementsRef.current.get(nextLabel)?.focus();
    }
  }, []);

  const handleMenuTriggerPointerEnter = useCallback((label: string, index: number) => {
    if (openMenuLabelRef.current === null || openMenuLabelRef.current === label) return;
    setActiveMenuIndex(index);
    setOpenMenuLabel(label);
  }, []);

  // ~330 commands, every one a fresh object with derived automation metadata.
  // Keyed on the memoized menu tree plus the four preset lists and the
  // eligibility flags the non-menu commands read.
  const paletteCommands = useMemo(() => {
    const paletteCommands: PaletteCommand[] = [];
    const { runEdit } = inlineTextDraftAdmission(actions);

    for (const menu of menusWithDisabledReasons) {
      // A plain-label row is `menuOnly` and its command sits in `paletteOnly`, so the place comes from the row and is read by title.
      const places = new Map<string, string>();
      forEachDropdownLeaf(menu.items, (item, path) => {
        if (item.label === '-') return;
        const place = menu.label + path;
        places.set(menuCommandTitle(item), place);
        const original = item.menuOnly ? plainRowOriginalLabel(item.label) : undefined;
        if (original) places.set(menuCommandTitle({ ...item, label: original }), place);
      });
      forEachDropdownLeaf([...menu.items, ...(menu.paletteOnly ?? [])], (item) => {
        const onSelect = item.onSelect;

        if (item.label === '-' || !onSelect || item.menuOnly) {
          return;
        }

        const title = menuCommandTitle(item);

        const automation = item.humanOnly ? undefined : editorCommandAutomationMeta(menu.label, title, {
          id: item.commandId,
          requiresInput: menuItemRequiresInput(item.opensDialog, title, visibleDialogCommandTitles),
          // Declared at the definition site above when the command is destructive
          // or externally visible; undeclared items fall back to title inference.
          ...(item.sideEffect ? { sideEffect: item.sideEffect } : {}),
        });

        const menuPath = places.get(title);
        const appearanceInUse = item.actionKey?.startsWith('appearance:') === true && item.checked === true;

        paletteCommands.push({
          ...(automation ? { automation } : {}),
          ...(item.humanOnly ? { humanOnly: true } : {}),
          ...(item.managesFocusOnClose ? { managesFocusOnClose: true } : {}),
          id: menuLeafPaletteId(menu.label, item, automation?.id),
          title,
          ...(menu.label === 'Edit' && title === 'Free Transform' ? { actionKey: 'tool:transform' } : item.actionKey ? { actionKey: item.actionKey } : {}),
          group: menu.label,
          ...(menuPath ? { menuPath } : {}),
          shortcut: item.shortcut,
          keywords: joinCommandKeywords(
            item.commandId === 'editor.window.agent-run' ? 'agent run local automation ai assistant prompt engine'
              : item.commandId === 'editor.view.toggle-theme' ? 'dark mode light mode theme appearance'
              : item.actionKey?.startsWith('appearance:') ? 'theme appearance mode color scheme'
              : item.commandId === 'editor.file.review-recovery-checkpoints' ? 'recovery autosave crash restore checkpoints'
              : item.commandAliasTitle ? commandAliasKeywords?.(item.commandAliasTitle) : undefined,
            commandAliasKeywords?.(title),
          ),
          enabled: !item.disabled && !appearanceInUse,
          ...(appearanceInUse ? { disabledReason: APPEARANCE_COPY.alreadyOn } : item.disabledReason ? { disabledReason: item.disabledReason } : {}),
          ...(item.alreadySatisfied ? { alreadySatisfied: true } : {}),
          run: onSelect,
        });
      });
    }

    paletteCommands.push({
      id: 'human:inspector:histogram',
      title: HISTOGRAM_COPY.title,
      group: 'View',
      keywords: 'tone readout',
      humanOnly: true,
      managesFocusOnClose: true,
      enabled: hasActiveLayer,
      ...(hasActiveLayer ? {} : { disabledReason: hasDocument ? HISTOGRAM_COPY.needsLayer : menuCommandsCopy.openOrCreateDocument }),
      run: openHistogram,
    });

    paletteCommands.push({
      id: 'human:inspector:looks',
      title: 'Browse Looks',
      group: 'Looks',
      keywords: 'looks effect presets styles filter gallery preview audition',
      humanOnly: true,
      managesFocusOnClose: true,
      enabled: hasActiveLayer,
      ...(hasActiveLayer ? {} : { disabledReason: hasDocument ? 'Select a layer to browse looks' : menuCommandsCopy.openOrCreateDocument }),
      run: openLooks,
    });

    for (const toolId of Object.keys(TOOL_LABELS) as ToolId[]) {
      paletteCommands.push({
        id: `tool:${toolId}`,
        actionKey: `tool:${toolId}`,
        title: commandPaletteToolTitle(toolId, TOOL_LABELS[toolId]),
        group: 'Tools',
        shortcut: TOOL_SHORTCUTS[toolId],
        keywords: joinCommandKeywords('tool select', commandAliasKeywords?.(TOOL_LABELS[toolId])),
        enabled: true,
        run: () => setActiveTool(toolId),
      });
    }

    paletteCommands.push(...cropPresetCommands(actions?.startCropPreview, hasDocument, commandAliasKeywords ?? undefined));

    for (const option of pickerPaletteOptions) {
      paletteCommands.push({
        id: `tool-options:picker:${option.id}`,
        title: option.title,
        group: 'Tool Options',
        keywords: commandAliasKeywords?.(option.title),
        enabled: true,
        run: () => {
          setActiveTool('picker');
          updateToolOptions(option.options);
        },
      });
    }

    for (const preset of [...OP_PRESETS, ...customPresets]) {
      const meta = lookPresetPaletteCommandMeta(preset, canApplyLookPreset);

      paletteCommands.push({
        ...meta,
        run: () => applyPreset(preset.id),
      });
    }

    for (const preset of [...LAYER_STYLE_PRESETS, ...customLayerStylePresets]) {
      const meta = layerStylePresetPaletteCommandMeta(preset, canApplyLayerStylePreset);

      paletteCommands.push({
        ...meta,
        disabledReason: layerStylePresetRefusal ?? meta.disabledReason,
        run: () => runEdit(() => applyLayerStylePreset(preset.id)),
      });
    }

    for (const preset of [...TEXT_STYLE_PRESETS, ...customTextStylePresets]) {
      const meta = textStylePresetPaletteCommandMeta(preset, canApplyTextStylePreset);

      paletteCommands.push({
        ...meta,
        run: () => runEdit(() => applyTextStylePreset(preset.id)),
      });
    }

    // Menu rows write their reason unconditionally beside `disabled`. A command that can run has none: every
    // reader (palette, Ask's tool buttons, the automation descriptor) may then show a reason whenever it has one.
    return paletteCommands.map((command): PaletteCommand => {
      if (!command.enabled || command.disabledReason === undefined) return command;
      const { disabledReason: _unused, ...runnable } = command;
      return runnable;
    });
  }, [
    applyLayerStylePreset, applyPreset, applyTextStylePreset, canApplyLayerStylePreset, canApplyLookPreset, layerStylePresetRefusal,
    canApplyTextStylePreset, commandAliasKeywords, customLayerStylePresets, customPresets, customTextStylePresets,
    hasActiveLayer, menusWithDisabledReasons, openHistogram, openLooks, setActiveTool, updateToolOptions, actions, hasDocument,
  ]);

  const hubScopedPaletteCommands = useMemo(() => (hubOpen
    ? paletteCommands.map((command) => {
        const availability = hubPaletteCommandAvailability(command, true, hasDocument);

        return availability.enabled === command.enabled
          && availability.disabledReason === command.disabledReason
          ? command
          // Blocked by the Hub, whatever the layer's own state: that is a refusal, not a satisfied request.
          : { ...command, ...availability, alreadySatisfied: false };
      })
    : paletteCommands), [hasDocument, hubOpen, paletteCommands]);
  const searchPaletteCommands = useMemo(() => uniquePaletteActions(hubScopedPaletteCommands), [hubScopedPaletteCommands]);
  // Annotation placement and visibility deliberately stay out of the
  // agent-facing catalog. They remain in this palette list for the operator.
  const agentSafePaletteCommands = useMemo(
    () => hubScopedPaletteCommands.filter((command) => !command.humanOnly).map(command => {
      // The bridge keeps the file command even when the operator's Save targets the Library.
      if (command.id === 'editor.file.save-project') return { ...command, title: 'Save Project', run: () => actions?.saveProject() };
      if (command.id === 'editor.file.save-project-as') return { ...command, title: 'Save Project As' };
      if (command.id === 'editor.file.export-as') return { ...command, title: 'Export for Web' };
      if (command.id === 'editor.window.project-hub') return { ...command, run: openProjectHub };
      // Automation steps through the document's History, never through a draft the person is drawing. Open text needs that document as it is.
      if (command.id === 'editor.edit.undo' || command.id === 'editor.edit.step-backward') return {
        ...command,
        ...(command.id === 'editor.edit.undo' ? { title: documentUndoLabel ? 'Undo ' + documentUndoLabel : 'Undo' } : {}),
        ...(canUndo || !command.enabled ? {} : { enabled: false, disabledReason: 'Nothing to undo' }),
        run: () => { if (!openTextEditRefusesUndo()) undo('press'); },
      };
      if (command.id === 'editor.edit.redo' || command.id === 'editor.edit.step-forward') return {
        ...command,
        ...(command.id === 'editor.edit.redo' ? { title: documentRedoLabel ? 'Redo ' + documentRedoLabel : 'Redo' } : {}),
        ...(canRedo || !command.enabled ? {} : { enabled: false, disabledReason: 'Nothing to redo' }),
        run: () => { if (!openTextEditRefusesUndo()) redo('press'); },
      };
      // Automation awaits the whole selection in one call; only manual entry points offer a choice.
      if (command.id === 'editor.select.subject') return { ...command, run: () => actions?.openLocalSegmentationSelection('subject', undefined, false) };
      return command;
    }),
    [actions, canRedo, canUndo, documentRedoLabel, documentUndoLabel, hubScopedPaletteCommands, redo, undo],
  );

  // MAGIC2 N1 — the newest change, read off History (the top entry, only while
  // it produced the document on screen), so a suggestion just run is not
  // offered again until an undo or another edit; and whether the selection
  // leaves nothing to sample from, so a fill that would refuse is not offered.
  const newestChangeLabel = useEditorStore((state) => {
    const newest = state.history.undoStack[state.history.undoStack.length - 1];
    return currentAppliedEffect(state)?.originatingCommandLabel
      ?? (newest && commandPublishedForDocument(state.document) === newest ? newest.label : null);
  });
  const documentSelection = document?.selection;
  const selectionCoversCanvas = useMemo(() => selectionCoversWholeCanvas(documentSelection), [documentSelection]);
  // Also memoized: it scans the whole ~330-command list, and a fresh array
  // every render would make the suggestion strip re-render for nothing.
  const contextualSuggestions = useMemo(() => (experienceMode === 'essentials'
    ? resolveContextualCommands({
        activeLayerLocked: activeLayer?.locked ?? false,
        activeLayerType: activeLayer?.text ? 'text' : activeLayer?.vector ? 'vector' : (activeLayer?.type ?? null),
        dirty,
        hasDocument,
        hasSelection,
        isFreshBlankCanvas: documentStartContext === 'blank-canvas',
        newestChangeLabel,
        selectionCoversCanvas,
      }, hubScopedPaletteCommands)
    : []), [
    activeLayer, dirty, documentStartContext, experienceMode, hasDocument, hasSelection, hubScopedPaletteCommands,
    newestChangeLabel, selectionCoversCanvas,
  ]);
  const contextualActionBarVisible = contextualActionBarVisibilityMeta({
    activeToolHidesBar: activeToolHidesActionBar,
    commandCenterOpen: commandPaletteOpen,
    experienceMode,
    hasDocument,
    suggestionCount: contextualSuggestions.length,
    zenMode,
  }).visible;

  const admitPhotoCommand = (needsFullPhoto: () => boolean) => {
    const blocked = fullResolutionBlockReason(useEditorStore.getState().document?.id);
    if (!blocked || !needsFullPhoto()) return true;
    actions?.showToast(blocked, 'info');
    return false;
  };
  const admitMenuItem = (group: string, item: DropdownItem) => {
    if (!admitPhotoCommand(() => {
      const command = editorCommandAutomationMeta(group, menuCommandTitle(item), { id: item.commandId, sideEffect: item.sideEffect });
      return commandNeedsFullPhoto(group, command.id, command.sideEffect);
    })) {
      return false;
    }
    if (item.onSelect) {
      const id = menuLeafPaletteId(group, item);
      if (id !== 'editor.edit.command-palette') {
        persistRecentCommands(recentCommandsWith(loadRecentCommands(), id));
      }
    }
    return true;
  };
  const admitPaletteCommand = (command: PaletteCommand) => admitPhotoCommand(
    () => commandNeedsFullPhoto(command.group, command.id, command.automation?.sideEffect),
  );
  const menuAdmission = useStableHandlers({ admitMenuItem });
  const runContextualAction = (suggestion: (typeof contextualSuggestions)[number]) => {
    if (admitPaletteCommand(suggestion.command)) runContextualActionBarSuggestion(suggestion);
  };

  // Register the Hub-scoped list so automation can describe commands even when
  // the Hub prevents them from running. Release is token-keyed so an unmount
  // that lands after another registration still retires only its own entry.
  useLayoutEffect(() => {
    const registration = commandRegistry.registerCommands(agentSafePaletteCommands, {
      surfaceScope: hubOpen ? 'project-hub' : 'editor',
    });

    return () => registration.release();
  }, [agentSafePaletteCommands, commandRegistry, hubOpen]);

  const launcherHandlers = useStableHandlers({
    changeExperienceMode,
    openCommandPalette: () => setCommandPaletteOpen(true),
  });

  const submitNewDocument = () => {
    void actions?.createNewDocument({ width: newWidth, height: newHeight, dpi: newDpi, fill });
    setNewDialogOpen(false);
  };

  const submitExport = async (
    submission: ExportSubmission,
    controls: ExportBatchControls,
  ) => {
    if (!actions) {
      throw new Error('The export tools are still loading. Your photo is unchanged. Try again in a moment.');
    }

    const { scope, sourceExpectation, targets } = submission;
    const documentId = sourceExpectation.document.deref()?.id;

    let completed = 0;

    for (const [index, target] of targets.entries()) {
      // The worker can be terminated before delivery; already requested downloads remain counted.
      if (controls.signal.aborted) {
        break;
      }

      controls.onProgress(completed, targets.length, index);
      if (controls.signal.aborted) break;
      const delivery = await actions.exportCompositeWithMetadata({
        background: target.background,
        bitDepth: target.bitDepth,
        fileName: target.fileName,
        format: target.format,
        ...(target.maxBytes !== undefined ? { maxBytes: target.maxBytes } : {}),
        ...(target.metadata ? { metadata: target.metadata } : {}),
        quality: target.quality ?? submission.quality,
        scale: target.scale,
        ...(target.squareSize !== undefined ? { squareSize: target.squareSize } : {}),
        ...(target.metadataPolicy ? { metadataPolicy: target.metadataPolicy } : {}),
        signal: controls.signal,
        scope,
        sourceExpectation,
        outcomeShown: true,
      });
      controls.onDelivery(index, delivery);
      if (delivery.status !== 'download-requested') return;
      if (completed === 0) {
        const { quickExportSizeForTarget, saveLastExportPreset } = await import('@/lib/export/quickPresets');
        const repeatLongEdge = scope === 'document' ? target.repeatLongEdge
          : target.scale === 1 ? undefined : Math.max(target.width, target.height);
        saveLastExportPreset({ id: 'last-used', name: 'Last used', format: target.format,
          quality: target.quality ?? submission.quality, background: target.background, metadataPolicy: target.metadataPolicy ?? 'strip-location',
          fileName: target.fileName, sourceName: useEditorStore.getState().document?.name, maxBytes: target.maxBytes,
          scope, bitDepth: target.bitDepth,
          ...(scope !== 'document' ? { scopedScale: target.scale } : {}),
          size: quickExportSizeForTarget({ ...target, repeatLongEdge }) },
        documentId !== undefined && target.metadata ? {
          documentId, replacementEpoch: sourceExpectation.replacementEpoch, values: target.metadata,
        } : undefined);
      }
      completed += 1;
      controls.onProgress(completed, targets.length, null);
    }

    controls.onProgress(completed, targets.length, null);
  };

  const changeExportFormat = (format: ExportFormat) => {
    setExportFormat(format);
    setExportFileName((current) => exportFileNameDraft(current, format));
  };

  const submitNewGuide = (position: number): string | undefined => {
    if (!document || !guidePositionInBounds(newGuideOrientation, position, document)) {
      return NEW_GUIDE_ERROR_COPY.invalidPosition;
    }

    const duplicate = document.guides.some((guide) => (
      guide.orientation === newGuideOrientation && Math.abs(guide.position - position) < 1e-6
    ));

    if (duplicate) {
      return NEW_GUIDE_ERROR_COPY.duplicate;
    }

    const guideId = addGuide(newGuideOrientation, position);

    if (!guideId) {
      return NEW_GUIDE_ERROR_COPY.addFailed;
    }

    showAddedGuides();
  };

  const submitGuideLayout = (lines: readonly GuideLine[]): string | undefined => {
    if (addGuides(lines) === 0) return NEW_GUIDE_ERROR_COPY.layoutExists;
    showAddedGuides();
  };

  const showAddedGuides = () => {
    setNewGuideDialogOpen(false);
    // An added guide is always seen, even if guides were hidden, so it is its own confirmation.
    if (!useEditorStore.getState().showGuides) toggleGuides();
  };

  // Nine triggers need more label width than a 375 px row has, and the row's own
  // scrollbar is hidden, so without this overflow control Window, Help, View and
  // Filter scroll off-screen with nothing on screen saying they are there.
  const { overflow: menuRowOverflow, scrollByPage: scrollMenuRow } = useHorizontalOverflow(menuRowViewportRef);

  return (
    <>
      {maskCommandRequest ? <Suspense fallback={null}><MaskCommandDialog key={maskCommandRequest.kind + maskCommandRequest.layerId} request={maskCommandRequest} onLoadClose={closeMaskCommand} /></Suspense> : null}
      {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
      {marketplaceBatchOpen ? <Suspense fallback={null}><MarketplaceBatchDialog onClose={() => setMarketplaceBatchOpen(false)} sourceDocument={document} canvasActions={actions} /></Suspense> : null}
      {documentNavigatorVisit ? (
        <DocumentNavigatorLoadBoundary key={documentNavigatorVisit.id} visit={documentNavigatorVisit} onFailure={failDocumentNavigatorLoad}>
          <Suspense fallback={null}>
            <DocumentNavigatorHost onLoadClose={() => closeDocumentNavigator(documentNavigatorVisit)} visit={documentNavigatorVisit} onClose={closeDocumentNavigator} />
          </Suspense>
        </DocumentNavigatorLoadBoundary>
      ) : null}
      {documentNavigatorLoadFailed ? <DocumentNavigatorLoadFailureNotice onDismiss={dismissDocumentNavigatorLoadFailure} /> : null}
      {commandPaletteOpen ? (
          <Suspense fallback={null}>
            <CommandPalette
              beforeRun={admitPaletteCommand}
              commands={searchPaletteCommands}
              contextualSuggestions={contextualSuggestions}
              experienceMode={experienceMode}
              hasDocument={hasDocument}
              isFreshBlankCanvas={documentStartContext === 'blank-canvas'}
              onOpenChange={setCommandPaletteOpen}
              onReturnFocus={focusCommandPaletteLauncher}
              previousSearch={commandPaletteSearchRef.current}
              typedAhead={paletteTypedAhead}
              onSearchSnapshotChange={rememberCommandPaletteSearch}
              open
            />
          </Suspense>
      ) : null}
      {/* Mount, placement and persistence live with the strip; MenuBar hands over what only the catalog knows. */}
      <ContextualActionBarMount
        commandCount={searchPaletteCommands.length}
        onMoreActions={() => setCommandPaletteOpen(true)}
        onRun={runContextualAction}
        suggestions={contextualSuggestions}
        visible={contextualActionBarVisible}
      />
      <header className="flex graphite-top h-topbar w-full min-w-0 items-center overflow-hidden border-b border-strong bg-app" data-editor-menu-bar="true">
        <button
          aria-current={hubOpen ? 'page' : undefined}
          aria-disabled={hubOpen}
          aria-label={hubOpen ? 'GIMPshop Web, Project Hub' : 'GIMPshop Web, open the Project Hub'}
          className="focus-ring flex h-full w-11 shrink-0 items-center justify-center border-r border-border px-2 transition-colors duration-150 ease-pro hover:bg-hover aria-disabled:pointer-events-none aria-disabled:cursor-default xl:w-[172px] xl:justify-start xl:gap-2 xl:px-3"
          onClick={() => {
            if (hubOpen) {
              return;
            }
            if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub();
            else openProjectHub();
          }}
          type="button"
        >
          <div className="grid h-6 w-6 place-items-center rounded bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="hidden min-w-0 leading-none xl:block">
            <div className="truncate text-[13px] font-semibold tracking-normal text-primary">{appHeaderName(getPlatformHost())}</div>
          </div>
        </button>
        {menuRowOverflow.present ? (
          <Tooltip content={MENU_BAR_COPY.earlierMenus} side="bottom">
            <button
              aria-label={MENU_BAR_COPY.earlierMenus}
              className="btn btn-ghost focus-ring mo-press ml-1 grid h-7 w-7 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              disabled={menuRowOverflow.atStart}
              onClick={() => scrollMenuRow('previous')}
              type="button"
            >
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip>
        ) : null}
        <nav
          aria-label="Application menus"
          className="flex h-full min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          ref={menuRowViewportRef}
        >
          {/* One measurable child, so the overflow observer sees the row's own
              width change when a mode switch adds or removes a menu. */}
          <div aria-label="Application menus" className="flex min-w-max items-center" role="menubar">
            {visibleMenus.map((menu, index) => (
              <MenuBarMenu
                admit={menuAdmission.admitMenuItem}
                index={index}
                isActive={effectiveActiveMenuIndex === index}
                isOpen={effectiveOpenMenuLabel === menu.label}
                items={displayMenuItems(menu.items, isDesktopAccountsHost(getPlatformHost()))}
                key={menu.label}
                label={menu.label}
                onHorizontalExit={handleMenuHorizontalExit}
                onOpenChange={handleMenuOpenChange}
                onTriggerFocus={handleMenuTriggerFocus}
                onTriggerKeyDown={handleMenuTriggerKeyDown}
                onTriggerPointerEnter={handleMenuTriggerPointerEnter}
                registerTrigger={registerMenuTrigger}
              />
            ))}
          </div>
        </nav>
        {menuRowOverflow.present ? (
          <Tooltip content={MENU_BAR_COPY.laterMenus} side="bottom">
            <button
              aria-label={MENU_BAR_COPY.laterMenus}
              className="btn btn-ghost focus-ring mo-press mr-1 grid h-7 w-7 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              disabled={menuRowOverflow.atEnd}
              onClick={() => scrollMenuRow('next')}
              type="button"
            >
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip>
        ) : null}
        <div className="ml-auto flex h-full shrink-0 items-center">
          {LocalAgentRunShortcut && !hubOpen ? (
            <Suspense fallback={null}>
              <LocalAgentRunShortcut onOpen={openAgentRunWorkspace} disabled={legacyRunActive} />
            </Suspense>
          ) : null}
          {import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true' ? <HostedAccountButton /> : null}
          <MenuBarLaunchers
            commandCount={searchPaletteCommands.length}
            experienceMode={experienceMode}
            hubOpen={hubOpen}
            launch={launcherHandlers}
            paletteLauncherRef={commandPaletteLauncherRef}
            paletteOpen={commandPaletteOpen}
          />
        </div>
      </header>

      <LayerDuplicateLoadBoundary workflow={layerDuplicateWorkflow}>
        {layerDuplicateWorkflow.review ? <DuplicateLayerDialog workflow={layerDuplicateWorkflow} onLoadClose={() => { if (layerDuplicateWorkflow.review) layerDuplicateWorkflow.close(layerDuplicateWorkflow.review.admission.visit); }} /> : null}
      </LayerDuplicateLoadBoundary>

      {/* The MenuBar dialogs resolve from the lazy `menuBarDialogs` chunk;
          `menuDialogsVisible` above states the mount-and-latch rule. */}
      {menuDialogsVisible ? (
        <SeparateSuspense>
          <LayerUngroupDialogHost loadOpen={layerUngroupReviewOpen} onLoadClose={closeLayerUngroupReview} />
          <DocumentSizeDialog
            actionLabel="Create Canvas"
            fill={fill}
            height={newHeight}
            includeDpi
            onFillChange={setFill}
            onHeightChange={setNewHeight}
            onOpenChange={setNewDialogOpen}
            onSubmit={submitNewDocument}
            onWidthChange={setNewWidth}
            open={newDialogOpen}
            setDpi={setNewDpi}
            title="New Canvas"
            width={newWidth}
            dpi={newDpi}
          />
          <NewLayerDialog
            documentHeight={document?.height ?? null}
            documentWidth={document?.width ?? null}
            fill={newLayerFill}
            name={newLayerName}
            onFillChange={setNewLayerFill}
            onNameChange={setNewLayerName}
            onOpenChange={setNewLayerDialogOpen}
            onSubmit={() => {
              addLayer({ fill: newLayerFill, name: newLayerName });
              setNewLayerDialogOpen(false);
            }}
            open={newLayerDialogOpen}
          />
          <NewGroupDialog
            documentHeight={document?.height ?? null}
            documentWidth={document?.width ?? null}
            name={newGroupName}
            onNameChange={setNewGroupName}
            onOpenChange={setNewGroupDialogOpen}
            onSubmit={() => {
              addGroup({ name: newGroupName });
              setNewGroupDialogOpen(false);
            }}
            open={newGroupDialogOpen}
          />
          <RenameLayerDialog
            name={renameLayerName}
            onNameChange={setRenameLayerName}
            onOpenChange={setRenameLayerDialogOpen}
            onSubmit={() => {
              if (activeLayer) {
                setLayerName(activeLayer.id, renameLayerName);
              }

              setRenameLayerDialogOpen(false);
            }}
            open={renameLayerDialogOpen}
            sourceLayer={activeLayer}
          />
          <TextLayerDialog
            align={textLayerAlign}
            bold={textLayerBold}
            color={textLayerColor}
            content={textLayerContent}
            defaultContent={DEFAULT_TEXT_CONTENT}
            fontFamily={textLayerFontFamily}
            fontSize={textLayerFontSize}
            italic={textLayerItalic}
            letterSpacing={textLayerLetterSpacing}
            lineHeight={textLayerLineHeight}
            name={textLayerName}
            onAlignChange={setTextLayerAlign}
            onBoldChange={setTextLayerBold}
            onColorChange={setTextLayerColor}
            onContentChange={setTextLayerContent}
            onFontFamilyChange={setTextLayerFontFamily}
            onFontSizeChange={setTextLayerFontSize}
            onItalicChange={setTextLayerItalic}
            onLetterSpacingChange={setTextLayerLetterSpacing}
            onLineHeightChange={setTextLayerLineHeight}
            onNameChange={setTextLayerName}
            onOpenChange={setTextLayerDialogOpen}
            onSubmit={() => {
              addTextLayer({
                align: textLayerAlign,
                bold: textLayerBold,
                color: textLayerColor,
                content: textLayerContent.trim() ? textLayerContent : DEFAULT_TEXT_CONTENT,
                fontFamily: textLayerFontFamily,
                fontSize: textLayerFontSize,
                italic: textLayerItalic,
                letterSpacing: textLayerLetterSpacing,
                lineHeight: textLayerLineHeight,
                name: textLayerName,
              });
              setTextLayerDialogOpen(false);
            }}
            open={textLayerDialogOpen}
          />
          <CanvasSizeDialog onOpenChange={setCanvasDialogOpen} open={canvasDialogOpen} />
          <RotateImageDialog onOpenChange={setRotateDialogOpen} open={rotateDialogOpen} />
          <TrimDialog onOpenChange={setTrimDialogOpen} open={trimDialogOpen} />
          <SizeOnlyDialog kind="image" onOpenChange={setScaleDialogOpen} onSubmit={(size) => actions?.scaleImage(size)} open={scaleDialogOpen} />
          <SizeOnlyDialog kind="content-aware" onOpenChange={setCasDialogOpen} onSubmit={(size) => actions?.contentAwareScale(size)} open={casDialogOpen} />
          <PhotoActionDialog
            label={photoAction?.label ?? ''}
            method={photoAction?.method ?? ''}
            onOpenChange={(next) => { if (!next) setPhotoAction(null); }}
            onSubmit={submitPhotoAction}
            onValuesChange={setPhotoActionValues}
            open={photoAction !== null}
            preview={photoAction ? (
              <PhotoActionPreviewHost
                label={photoActionTitle(photoAction.label)}
                method={photoAction.method}
                values={photoActionValues}
              />
            ) : null}
            title={photoAction ? photoActionTitle(photoAction.label) : undefined}
            values={photoActionValues}
          />
          <NewGuideDialog
            documentHeight={document?.height ?? null}
            documentWidth={document?.width ?? null}
            onOpenChange={setNewGuideDialogOpen}
            onOrientationChange={setNewGuideOrientation}
            onSubmitLayout={submitGuideLayout}
            onPositionChange={setNewGuidePosition}
            onSubmit={submitNewGuide}
            open={newGuideDialogOpen}
            orientation={newGuideOrientation}
            position={newGuidePosition}
          />
          {colorRangeDialogOpen || colorRangeDialogMounted ? <ColorRangeDialog loadOpen={colorRangeDialogOpen} onLoadClose={() => useColorRangeDialogStore.getState().closeDialog()} /> : null}
          <SavedSelectionDialog loadOpen={savedSelectionDialogMode !== null} onLoadClose={() => useEditorStore.getState().openSavedSelectionDialog(null)} />
          <RecentFilesDialog
            entries={recentFiles}
            onClear={openClearRecentDialog}
            onOpenChange={setRecentDialogOpen}
            onOpenFile={async (file, handle) => {
              if (!actions) {
                return createOpenFileResult(false);
              }

              if (!actions.canAddDocumentTab) {
                actions.showToast(documentTabLimitMessage(), 'error');
                return createOpenFileResult(false);
              }

              return actions.openFileByMode(file, 'open', { goToOpenTab: true }, handle);
            }}
            onPickFile={() => {
              setRecentDialogOpen(false);
              void actions?.openFilePicker();
            }}
            open={recentDialogOpen}
          />
          <SaveProjectAsDialog
            key={saveAsVisit}
            fileName={saveAsName}
            isCurrentVisit={() => saveAsVisitRef.current === saveAsVisit && ownsSaveAsDestination()}
            onFileNameChange={setSaveAsName}
            onOpenChange={(open) => {
              if (saveAsVisitRef.current !== saveAsVisit) return;
              if (!open) saveAsVisitRef.current += 1;
              setSaveAsDialogOpen(open);
            }}
            onSubmit={async (onRefusal, onOutcome) =>
              actions && ownsSaveAsDestination() ? actions.saveProject(saveAsName, onRefusal, onOutcome) : false}
            open={saveAsVisitIsCurrent}
            projectCopy={projectLinked || !!detachedProjectName}
            replacesOpenedFile={hasOpenedProjectFile}
            copyReason={detachedProjectName ? PROJECT_LINKED_COPY.photoRemoved(detachedProjectName) : undefined}
          />
          <ShortcutsDialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen} />
        </SeparateSuspense>
      ) : null}
      {rareDialogsVisible ? (
        <SeparateSuspense>
          <EditorHandoffFallbackDialog
            onDownload={() => saveEditorHandoffText(handoffFallbackText ?? '')}
            onCopyAgain={() => copyEditorHandoffText(handoffFallbackText ?? '')}
            onOpenChange={(open) => {
              if (!open) {
                handoffCopyGenerationRef.current += 1;
                setHandoffFallbackText(null);
              }
            }}
            open={handoffFallbackText !== null}
            text={handoffFallbackText ?? ''}
          />
          <PreferencesDialog
            accountsRequest={accountsRequest}
            onAccountsRequestHandled={handleAccountsRequest}
            appearance={appearance}
            experienceMode={experienceMode}
            canResetWorkspace={canResetWorkspace}
            onExperienceModeChange={changeExperienceMode}
            onOpenChange={setPreferencesDialogOpen}
            onThemeChange={setAppearanceTheme}
            onResetWorkspace={openResetWorkspaceDialog}
            onTogglePixelGrid={togglePixelGrid}
            open={preferencesDialogOpen}
            showPixelGrid={showPixelGrid}
          />
          <AboutDialog open={aboutDialogOpen} onOpenChange={setAboutDialogOpen} />
          <DocumentInfoDialog open={documentInfoOpen} onOpenChange={setDocumentInfoOpen} />
        </SeparateSuspense>
      ) : null}
      {brandKitsMounted ? (
        <Suspense fallback={null}>
          <BrandKitsDialog open={brandKitsOpen} onOpenChange={setBrandKitsOpen} onPlaceLogo={hasDocument && !hubOpen && actions ? placeBrandLogo : undefined} />
        </Suspense>
      ) : null}
      {clearHistoryWorkflow.review ? (
        <HistoryClearLoadBoundary onFailure={(visit) => {
          ClearHistoryDialog.retry();
          clearHistoryWorkflow.failLoad(visit);
        }} visit={clearHistoryWorkflow.review.visit}>
          <Suspense fallback={<DialogWait name="Clear History" shape={{ rows: 2, title: null }} onClose={() => { if (clearHistoryWorkflow.review) clearHistoryWorkflow.close(clearHistoryWorkflow.review.visit); }} />}>
            <ClearHistoryDialog workflow={clearHistoryWorkflow} />
          </Suspense>
        </HistoryClearLoadBoundary>
      ) : null}
      {clearHistoryWorkflow.loadFailure ? (
        <HistoryClearLoadFailureNotice
          focusId={clearHistoryWorkflow.focusId}
          onDismiss={clearHistoryWorkflow.dismissLoadFailure}
          visit={clearHistoryWorkflow.loadFailure.visit}
        />
      ) : null}
      {pendingDeleteLayer ? (
        <ConfirmDialog
          body={pendingDeleteLayer.body}
          confirmLabel={pendingDeleteLayer.confirmLabel}
          onConfirm={confirmDeleteLayer}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteLayerUsesSelection(false);
              setDeleteLayerId(null);
            }
          }}
          open={true}
          title={pendingDeleteLayer.title}
        />
      ) : null}
      <LayerMaskReviewLoadBoundary visit={layerMaskReviewVisit}>
        <Suspense fallback={null}><LayerMaskReviewDialogHost loadOpen={layerMaskReviewVisit !== null} onLoadClose={closeLayerMaskReview} /></Suspense>
      </LayerMaskReviewLoadBoundary>
      <LayerMaskReviewLoadFailureNotice />
      {pendingMergeDown ? (
        <ConfirmDialog
          body={pendingMergeDown.body}
          confirmLabel={pendingMergeDown.confirmLabel}
          onConfirm={confirmMergeDown}
          onOpenChange={(open) => {
            if (!open) {
              setMergeDownLayerId(null);
            }
          }}
          open={true}
          title={pendingMergeDown.title}
        />
      ) : null}
      {pendingCropToSelection ? (
        <ConfirmDialog
          body={pendingCropToSelection.body}
          confirmLabel={pendingCropToSelection.confirmLabel}
          onConfirm={confirmCropToSelection}
          onOpenChange={(open) => {
            if (!open) {
              setCropToSelectionDialogOpen(false);
            }
          }}
          open={true}
          title={pendingCropToSelection.title}
        />
      ) : null}
      {pendingFlattenImage ? (
        <ConfirmDialog
          body={pendingFlattenImage.body}
          confirmLabel={pendingFlattenImage.confirmLabel}
          onConfirm={confirmFlattenImage}
          onOpenChange={(open) => {
            if (!open) {
              setFlattenImageDialogOpen(false);
            }
          }}
          open={true}
          title={pendingFlattenImage.title}
        />
      ) : null}
      {smartObjectCommitReview?.sourceChanged ? (
        <ConfirmDialog
          key="smart-object-source-conflict"
          open
          title={smartObjectPreviewCopy.conflictTitle}
          body={smartObjectPreviewCopy.conflictBody(smartObjectCommitReview.link.layerName)}
          cancelLabel={smartObjectPreviewCopy.conflictKeepEditing}
          confirmLabel={smartObjectPreviewCopy.conflictViewParent}
          onOpenChange={open => { if (!open) setSmartObjectCommitReview(null); }}
          onConfirm={async () => {
            const parentTabId = smartObjectCommitReview.link.parentTabId;
            await actions?.switchDocumentTab(parentTabId);
            if (useDocumentTabsStore.getState().activeTabId !== parentTabId) throw new Error(smartObjectPreviewCopy.changed);
          }}
        />
      ) : smartObjectCommitReview && (
        <ConfirmDialog
          open
          title={smartObjectPreviewCopy.commitTitle}
          body={smartObjectPreviewCopy.commitBody}
          confirmLabel={smartObjectPreviewCopy.commitConfirm}
          onOpenChange={open => {
            if (!open) setSmartObjectCommitReview(current => current === smartObjectCommitReview ? null : current);
          }}
          onConfirm={async () => {
            const tabs = useDocumentTabsStore.getState();
            const tab = tabs.tabs.find(candidate => candidate.id === smartObjectCommitReview.tabId);
            if (!actions || tabs.activeTabId !== smartObjectCommitReview.tabId || tab?.smartObjectEdit !== smartObjectCommitReview.link
              || useEditorStore.getState().document !== smartObjectCommitReview.document) throw new Error(smartObjectPreviewCopy.changed);
            if (await actions.commitSmartObjectContents() === 'parent-source-changed') {
              setSmartObjectCommitReview(current => current === smartObjectCommitReview ? { ...current, sourceChanged: true } : current);
            }
          }}
        />
      )}
      {layeredExportMounted ? (
        <Suspense fallback={null}>
          <LayeredExportDialog request={layeredExportRequest} onClose={closeLayeredExport} />
        </Suspense>
      ) : null}
      {exportDialogMounted ? (
        <Suspense fallback={null}>
          <ExportDialog
            exportBackground={exportBackground}
            exportFileName={exportFileName}
            exportFormat={exportFormat}
            exportQuality={exportQuality}
            onBackgroundChange={setExportBackground}
            onFileNameChange={setExportFileName}
            onFormatChange={changeExportFormat}
            onOpenChange={(open) => {
              if (exportVisitRef.current !== exportVisit) return;
              if (!open) exportVisit.active = false;
              setExportDialogOpen(open);
            }}
            onQualityChange={setExportQuality}
            onSubmit={submitExport}
            open={exportDialogOpen}
            visit={exportVisit}
          />
        </Suspense>
      ) : null}
      {pendingClearRecent ? (
        <ConfirmDialog
          body={pendingClearRecent.body}
          confirmLabel={pendingClearRecent.confirmLabel}
          failureMessage={RECENT_FILES_COPY.clearFailure}
          onConfirm={confirmClearRecent}
          onOpenChange={(open) => {
            if (!open) {
              setClearRecentDialogOpen(false);
            }
          }}
          open={true}
          title={pendingClearRecent.title}
        />
      ) : null}
      {pendingResetWorkspace ? (
        <ConfirmDialog
          body={pendingResetWorkspace.body}
          confirmLabel={pendingResetWorkspace.confirmLabel}
          onConfirm={confirmResetWorkspace}
          onOpenChange={(open) => {
            if (!open) {
              setPendingResetWorkspace(null);
            }
          }}
          open={true}
          title={pendingResetWorkspace.title}
        />
      ) : null}
    </>
  );
}
