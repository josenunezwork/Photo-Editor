import { storeText } from '@/lib/platform/storedList';
import { WaitRows } from '@/ui/primitives/Waiting';
import { FoldMotion } from '@/ui/primitives/layoutMotion';
import { ProjectGridWait } from './ProjectWait';
import type { RestoreProjectDocumentVersionExpectationV1 } from '@/lib/library/libraryDb';
import { publishedAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { earlierVersionCount, hasLinkedOriginal, projectPhotoProductLabel } from './projectPhotoCardMeta';
import { activeProjectMethodRun, ProjectJobOutcome } from './ProjectJobOutcome';
import { ProjectWaitingNotice } from './ProjectWaitingNotice';
import { ProjectQualityChoiceLazy } from './quality/ProjectQualityChoiceLazy';
import { ProjectStatusBand, CatalogueBeforeButton, CatalogueInlineNotice, catalogueDeliveryStageInput, interruptedExportRequest, useCatalogueDelivery, type CatalogueBefore } from './catalogue-flow/ProjectStatusBand';
import { ASK_SET_KEEP_SETTLE_MS, askSetKeepFocusOwed, oweAskSetKeepFocus, payAskSetKeepFocus } from './askSetKeepFocus';
import { askSetBarLine, askSetGridFor, askSetGridKeep, askSetGridOrder, askSetGridResultsFor, askSetGridSnapshot, askSetTileWord, hostAskSetGrid, subscribeAskSetGrid,
  askSetHiddenDrafts, publishShownGridPhotos, type AskSetGridPublication, type AskSetGridResults } from './askSetGridBridge';
import { ASK_SET_GRID_COPY } from './askSetGridCopy';
import { askSetDoubtGroups, askSetOnly, type AskSetShow } from './askSetDoubts';
import { aimAskSet } from './askSetAim';
import { GHOST as ASK_GRID_GHOST, PRIMARY as ASK_GRID_PRIMARY } from './projectButtonStyles';
import { useCatalogueQuickExport } from './catalogue-flow/useCatalogueQuickExport';
import { projectDeliverableDocuments, quickExportScopeKind, withoutCulledRejects } from './projectDeliverableDocuments';
import { bandExport, exportSplit, finishedPhotos, ownFixPhotoIds, withoutLeftOut } from './projectExportPlan';
import { projectStatusBandFillsPrimary, projectStatusBandOffersExport, projectStatusBandShown, catalogueHeaderLooksFills, catalogueExportBatch, catalogueStage, type CataloguePrimary, type CatalogueStageInputs } from './catalogue-flow/catalogueStage';
import { useProvideAskProjectStanding } from './askProjectStanding';
import { photoDecidedCounts } from './overview/photoDecided';
import { runPhotoCounts } from './catalogue-flow/runPhotoCounts';
import { CATALOGUE_LOOK_PROPOSAL_COPY } from './catalogue-flow/catalogueLookProposalCopy';
import type { HandBuiltMethodSettings } from './project-methods-lazy/projectMethodHandBuilt';
import { lookProposalDismissed, setLookProposalDismissed, subscribeLookProposalDismissals } from './catalogue-flow/catalogueLookProposalMemory';
import { finishSampleTourStep, useSampleTourHint } from './sampleTourSteps';
import { finishFirstRunHint, shouldShowFirstRunHint } from '@/ui/hub/hubFirstRun';
import { PROJECT_STATUS_BAND_COPY, RESULT_GRID_COPY } from './catalogue-flow/projectStatusBandCopy';
import { resultBeforeKey, resultGridOrder, resultGridShown } from './catalogue-flow/resultGridOrder';
import { SECONDARY as RESULT_FULL_REVIEW_BUTTON } from './projectButtonStyles';
import { sameNameNumbers } from './sameNameNumbers';
import { BAND_LINE_PACKED, SECONDARY, SECTION_HEADING, TEXT_LINK } from './projectButtonStyles';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { projectResultRun, useProjectResultRunOrdinal, useProjectRunDone } from './catalogue-flow/useProjectRunTileState';
import { beginCatalogueKeepAll, catalogueKeepAllEndToast, catalogueKeepAllProgress, endCatalogueKeepAll, reportCatalogueKeepAll, stopCatalogueKeepAll, subscribeCatalogueKeepAll } from './catalogue-flow/catalogueKeepAllState';
import { projectCullWaiting, projectWaitingCullQuery, projectWaitingMethodsFlow, type ProjectWaitingDestination } from './projectWaitingModel';
import { useProjectWaiting, type ProjectWaitingInputs } from './useProjectWaiting';
import { projectMethodRunEndedAt } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { reviewedExportKeepsRequest } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, peekLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { projectPhotoSelection, rememberProjectPhotoSelection, selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { requestProjectMethodReview, subscribeProjectInstructionsRequest, subscribeProjectMethodReview, subscribeProjectRunAutomation, takeProjectInstructionsRequest, takeProjectMethodReview, takeProjectRunAutomation } from './projectMethodsRequest';
import { PROJECT_RUN_AUTOMATION_MENU_COPY } from './recorded-lazy/projectRunAutomationMenuCopy';
import { openProjectMethodsFlow, PROJECT_LOOKS_LAUNCH, PROJECT_METHODS_LAUNCH, PROJECT_METHODS_LAUNCH_HINT, registerProjectMethodImportGuard, rememberClosedProjectMethodRun, rememberProjectMethodFocusReturn, rememberProjectMethodsFlow, subscribeProjectMethodsRequest, takeClosedProjectMethodRun, takeProjectMethodsRequest, type OpenProjectMethodsFlow } from './projectMethodsRequest';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import { clearProjectTriage } from './projectTriageActions';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { ProjectTriageResults } from './ProjectTriageResults';
import { ORIGINAL_FILE_COPY, ProjectEditSaveDialog, SaveOriginalFileButton, useOriginalFileConsent } from './ProjectEditDialogs';
import { useUnsavedProjectPhotoIds } from './useUnsavedProjectPhotoIds';
import { usePhotosBeingRedone } from '@/state/photosBeingRedone';
import { projectEditorSession, projectSessionHasUnsavedEdit, projectUnsavedPhotoIds, projectUnsavedSessionPreview } from './projectEditorSession';
import { projectDocumentHasEdits, projectEditExportFile, projectExportOriginalSource } from './projectEditExport';
import { useProjectBatchExportReview } from './useProjectBatchExportReview';
import type { BatchExportReviewRequest, ConfirmedBatchExportReview } from './batch-export-review-lazy/ProjectBatchExportReviewDialog';
import type { ExportReviewedSelection } from './project-methods-lazy/projectMethodGroupDecisions';
import type { BatchExportSettings } from '@/lib/library/batchExportSettings';
import { batchExportResumeOf, captureProjectDocumentTargets, isRetryableProjectDocumentOutcome, type ProjectDocumentBatchOperation } from './projectDocumentBatch';
import { projectLinkedFailureMessage, PROJECT_LINKED_COPY } from './projectLinkedCopy';
import { hasProjectContinueHistory, projectContinueTarget, projectContinueSources, reopenProjectSources } from './projectContinueModel';
import { useProjectEditingSession } from './useProjectEditingSession';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { hubKeepRunning, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { openHubAskEntry, registerHubAskPhotoOpener } from '@/lib/shell/askEntryRouting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { AskMark } from '@/ui/primitives/AskMark';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  PROJECT_BUSY_REFUSAL, PROJECT_CHANGE_STILL_FINISHING, PROJECT_EDITOR_NOT_READY_REFUSAL, PROJECT_PLACEHOLDER_REFUSAL, refusedProjectControlName,
} from '@/ui/projects/refusedProjectControlCopy';

import * as Popover from '@radix-ui/react-popover';
import { Archive, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Flag, FolderOpen, FolderPlus, HardDrive, History, Info, LifeBuoy, Pin, ScanSearch, Star, SwatchBook, Upload, X } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { DownloadNotSavedError, saveToDownloads } from '@/lib/export/saveToDownloads';
import type { Document as EditorDocument } from '@/model/Document';
import {
  PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
  pickDirectory,
  pickOpenFiles,
  scanOpenableFilesInDirectory,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
  getHandleFromDataTransferItem,
  type UnreadableDirectoryFile,
} from '@/lib/platform/fsAccess';
import { canImportFromPhotos, importFromPhotos, type PersonEvent } from '@/lib/platform/photosLibraryImport';
import type { IngestSource } from '@/lib/library/bulkIngest';
import { MAX_LIBRARY_PROJECT_NOTES_CHARS } from '@/lib/library/libraryDb';
import { sharedMenuMarks } from './projectMenuMarks';
import { ProjectSelectionAnnouncer } from './ProjectSelectionAnnouncer';
import { ProjectGridRow, projectGridCellId } from './ProjectGridRow';
import { ProjectGridTile, projectMenuMarkRoute, type ProjectGridTileHost } from './ProjectGridTile';
import { ProjectQuickLook } from './ProjectQuickLook';
import { useProjectGridMetadata } from './useProjectGridMetadata';
import { useProjectGridUndo, type ProductFamilyUndoPort } from './useProjectGridUndo';
import { publishProjectUndoMenu, type ProjectUndoMenu } from './projectUndoMenu';
import { useProjectGridInteraction } from './useProjectGridInteraction';
import { useProjectGridMarquee } from './useProjectGridMarquee';
import { useProjectPhotoRename } from './ProjectPhotoRename';
import { PROJECT_PRODUCT_LIST_MENU_COPY, useProjectProductListWorkflow } from './useProjectProductListWorkflow';
import { PROJECT_GRID_COPY, projectLookStateWord } from './projectGridCopy';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { goThroughProjectShopReady } from './projectGoThrough';
import { dismissProjectShopReady, isAnyProjectShopReadyRunning, isProjectShopReadyRunning, ProjectShopReadyLine, refuseIfShopReadyRunning, SHOP_READY_RUNNING_REFUSAL, useProjectShopReadyState } from './ProjectShopReadyLine';
import { rememberProjectShownOrder } from './projectShownOrder';
import { assessProjectSnapshotCapacity, projectDocumentToFile, snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import { isAnyLinkedSource, linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import { folderSourceFailureReason, pickFolderSource } from '@/lib/platform/folderSource';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import {
  editsSinceAdded,
  formatMegapixels,
  formatProjectBytes,
  projectRollup,
} from '@/lib/library/projectStats';
import { hasProjectStart } from '@/lib/library/projectsHomePrefs';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { exactTimeTitle } from '@/lib/shell/timeFormat';
import {
  browserStoragePersisted,
  estimateBrowserStorage,
  storageMeterMeta,
  type BrowserStorageEstimate,
} from '@/lib/library/storageUsage';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
} from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { setHubOpenTransitionFrame, warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { getProjectSyncBackend, refreshCachedProjectFromStorage, useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { canvasIsHere } from '@/ui/canvas/earlyCanvasActions';
import { openLinkedProjectPhoto } from '@/ui/canvas/openLinkedProjectPhoto';
import { useHostedAccess } from '@/ui/hosted/HostedAccessGate';
import { ConfirmDialog, Dialog, Select, Tooltip } from '@/ui/primitives';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { ConfirmDialogRefusal, refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { ExportDepartureConfirm } from './ExportDepartureConfirm';
import { guardExportDeparture } from './exportDepartureGuard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { partitionChangedDelivery, sortingIsNext, type ProjectStageSet } from './overview/projectOverview';
import { useProjectOverview } from './overview/useProjectOverview';
import { type CardIngestPhase, type CardIngestProgress } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { useProjectsHome } from './useProjectsHome';
import { UNDOABLE_NOTIFICATION_DELAY_MS } from '@/lib/platform/notifications';

import { addCurrentDocument } from './addCurrentDocument';
import {
  documentFlag,
  documentRating,
  projectCardDocumentSummary,
  sortDocuments,
  type DocumentSortOrder,
} from './browserModel';
import { useProjectPhotoQuery } from './useProjectPhotoQuery';
import { useProjectRecord } from './useProjectRecord';
import { useKeepJoin } from './keep-join/useKeepJoin';
import { spotCheckWait } from './keep-join/spotCheckWait';
import { useKeepSettle } from './catalogue-flow/useKeepSettle';
import { joinable } from '@/lib/automation/project/keepJoin/keepJoinPick';
import { useProjectFullSizePass } from './catalogue-flow/useProjectFullSizePass';
import { FIRST_ROW_COPY } from './first-row/firstRowCopy';
import { COMMAND_LINE_MENU_COPY } from './command-line/commandLineMenuCopy';
import { COMMAND_LINE_RESULTS_MENU_COPY } from './command-line-results/commandLineResultsMenuCopy';
import { useRememberedChoices } from './useRememberedChoices';
import { usualChoiceFirst } from './usualChoiceOrder';
import type { ForgetOpening } from './remember/forgetRuntime';
import type { RememberOfferV1, RememberedOverride } from '@/lib/automation/project/record/rememberLedger';
import { KeptFilesLine } from './away/KeptFilesLine';
import { keepAndSave } from './away/keptFiles';
import { KEPT_FILES_COPY } from './away/keptFilesCopy';
import { useObjectModelAsk } from './away/objectModelAsk';
import { endObjectModelVisit } from './away/objectModelNotNow';
import { ReshotQuestion } from './away/ReshotQuestion';
import { useReshotOutcome, useReshots } from './away/reshot';
import { RoomLine, useRoom } from './away/RoomLine';
import { awaySummary, newSince, sinceWords, useAwayStamp } from './away/since';
import { SINCE_COPY } from './away/sinceCopy';
import { settleUnattendedRuns, watchedFolderIdentity } from './away/unattended';
import { UNATTENDED_COPY } from './away/unattendedCopy';
import { UnattendedTick, useUnattendedTick } from './away/UnattendedTick';
import { recheckWatchedFolder, useWatchedFolder } from './away/watchRuntime';
import { openProjectHub } from '@/lib/shell/projectHub';
import { SET_ASIDE_COPY } from './first-row/setAsideCopy';
import { useFirstRow } from './first-row/useFirstRow';
import { useSetAside } from './first-row/useSetAside';
import { useSpotCheckCounts } from './first-row/useSpotCheckCounts';
import { restStops, walkStops, type WalkStop } from './first-row/walkOrder';
import { useLookScope } from './catalogue-flow/useLookScope';
import { projectMethodReviewIsLive } from './projectMethodReviewModel';
import { usePageSeats } from './page-frame/pageSeats';
import type { QuickLookResultSource } from './page-frame/useQuickLookResult';
import type { RunDetailsInput } from './catalogue-flow/RunDetails';
import { loadFixes } from './projectMethodFixes';
import { useProjectPhotoLookSnapshot } from './useProjectPhotoLookStates';
import { ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { ProjectPhotoFilterEmpty } from './ProjectPhotoFilterEmpty';
import { ProjectGridShortcutsButton, ProjectGridViewControls } from './ProjectGridViewControls'; import { ProjectSimilarShotsSeat } from './ProjectSimilarShotsSeat';
import { ProjectAddMenu, type ProjectAddAction } from './ProjectAddMenu';
import { PHOTOS_IMPORT_COPY, photosImportNotice } from '@/ui/hub/startSectionCopy';
import { StartMoon } from '@/ui/hub/StartMoon';
import {
  PROJECT_HEADER_GHOST_ICON as HEADER_GHOST_ICON, PROJECT_HEADER_PRIMARY as HEADER_PRIMARY,
  PROJECT_HEADER_SECONDARY as HEADER_SECONDARY, PROJECT_TOOLBAR_GHOST as TOOLBAR_GHOST,
} from './projectToolbarStyles';
import { EMPTY_PROJECT_PHOTO_QUERY, projectPhotoHitNeedsReset, projectPhotoQueryActive, projectStageOfFilter, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY, projectPhotoRemoveRejectsBody } from './projectPhotoQueryCopy';
import { CloudBackupSection, PlaceholderDownloadButton } from './SyncControls';
import { PROJECT_CLEANUP_COPY } from './projectCleanupCopy';
import { PROJECT_CONTEXT_RETURN_COPY } from './projectContextReturnCopy';
import { PROJECT_DELETE_FACTS, projectDeleteConfirmationBody } from './projectDeleteCopy';
import {
  DROP_SOURCE_READ_FAILED,
  PROJECT_FOLDER_SCAN_MAX_FILES,
  PROJECT_INGEST_BUSY,
  PROJECT_INGEST_PREPARING,
  PROJECT_INGEST_PREPARING_STOP_TOOLTIP,
  PROJECT_INGEST_STOPPED_BEFORE_ADDING,
  PROJECT_INGEST_STOP_TOOLTIP,
  PROJECT_INGEST_STOPPING,
  addFolderTooltip,
  folderScanDepthNotice,
  folderScanLimitNotice,
  folderScanUnreadableSubfoldersNotice,
  folderScanWasTruncated,
  projectIngestAdding,
  projectIngestScanning,
  projectIngestStoppedOnLeave,
} from './folderScanCopy';
import { ProjectArchiveResultDialog } from './ProjectArchiveResultDialog';
import { useProjectArchiveWorkflow } from './useProjectArchiveWorkflow';
import { ProjectArchiveReceiptNotice } from './ProjectArchiveReceiptNotice';
import { PROJECT_ARCHIVE_RECEIPT_COPY, projectArchiveReceiptSummary, projectArchiveRequestCopy } from './projectArchiveReceiptCopy';
import { ProjectRejectRemovalResultDialog } from './ProjectRejectRemovalResultDialog';
import { ProjectSnapshotFallbackDialog } from './ProjectSnapshotFallbackDialog';
import { ProjectDocumentOpenStatus } from './ProjectDocumentOpenStatus';
import { ProjectOpenSessionActions, ProjectOpenSessionStatus } from './ProjectOpenSessionActions';
import { useProjectOpenSessionWorkflow } from './useProjectOpenSessionWorkflow';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { ProjectTileCullStatus } from './ProjectTileCullStatus';
import { useProjectTileCullWorkflow } from './useProjectTileCullWorkflow';
import { useLostFocusLanding } from './useLostFocusLanding';
import { lastProjectTileSpot, nearestShownPhoto, projectFocusUnclaimed, projectPageLanding, projectSpotLanding, projectTileSpot, projectTileTarget,
  type ProductFamilyFocusPort, type ProjectTileSpot } from './projectTileSpot';
import { useProjectDocumentOpenWorkflow } from './useProjectDocumentOpenWorkflow';
import { useProjectRenameWorkflow } from './useProjectRenameWorkflow';
import { handRenameFocus, ProjectRenameOutcome } from './ProjectRenameDialog';
import { PROJECT_RENAME_COPY } from './projectRenameCopy';
import { projectBandExportRun, useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';
import { ProjectBatchExportStatus, projectBatchExportStatusShown } from './ProjectBatchExportStatus';
import { PROJECT_DELIVERY_LEDGER_COPY } from './projectDeliveryLedgerCopy';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { useProjectDocumentSelection, type ProjectSelectionExport } from './useProjectDocumentSelection';
import { ProjectShownActionsBar } from './ProjectShownActionsBar';
import { ProjectFooterLine } from './ProjectFooterLine';
import { ProjectDocumentSelectionToggle, ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { useProjectFilmEntry } from './useProjectHasSavedFilm';
import { ProjectOptionsMenu, type ProjectOptionsAction } from './ProjectOptionsMenu';
import { useProjectTitleRow } from './useProjectTitleRow';
import { hotFolderAvailable, scheduleRunAvailable } from './desktopRunsAvailable';
import { HOT_FOLDER_COPY } from './hotFolderCopy';
import { openFromProjectMenu, type ProjectMenuOpener } from './projectMenuOpener';
import { SCHEDULE_RUN_COPY } from './scheduleRunCopy';
import { useProjectSubsetWorkflow } from './useProjectSubsetWorkflow';
import { useProjectCollectionAppendWorkflow } from './useProjectCollectionAppendWorkflow';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { useProjectSnapshotOpenWorkflow } from './useProjectSnapshotOpenWorkflow';
import { useProjectVersionReviewWorkflow } from './useProjectVersionReviewWorkflow';
import { PROJECT_VERSION_REVIEW_COPY } from './projectVersionReviewCopy';
import { UNREADABLE_PHOTOS_COPY, unreadablePhotosRefusal } from '@/ui/projects/unreadable-photos/unreadablePhotosCopy';
import type { VersionReviewTarget } from '@/ui/projects/version-review-lazy/versionReviewModel';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { useProjectSourceRecoveryWorkflow } from './useProjectSourceRecoveryWorkflow';
import { PROJECT_SOURCE_RECOVERY_COPY } from './projectSourceRecoveryCopy';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { getProjectVersionInspectionRequest, subscribeProjectVersionInspectionRequest, consumeProjectVersionInspectionRequest } from './projectVersionInspectionRequest';
import { PROJECT_VERSION_SAVE_COPY } from './projectVersionSaveCopy';
import { ProjectVersionRestoreDialog, type ProjectVersionRestoreTarget, type ProjectVersionRestoreOutcome, type ProjectVersionViewOutcome } from './ProjectVersionRestoreDialog';
import { rejectRemovalSummary, removeRejectedDocumentsInBatches, type RejectRemovalResult } from './rejectRemovalResultModel';
import { getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { openProjectPhotoWithGuard } from './openProjectPhotoGuard';
import { openProjectPhotoTab } from './openProjectPhotoTab';
import { showProjectPhotoTabForOpen } from './showProjectPhotoTab';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY, PROJECT_FOOTER_COPY, LINKED_FILE_PERMISSION_DENIED_ERROR, projectLedgerSavedSummary, projectSavedResult, projectVersionDescription, versionHistoryLabel } from './projectDetailCopy';
import {
  editProjectNotesDraft,
  flushProjectNotesDraft,
  getProjectNotesDraft,
  retryProjectNotesDraft,
  subscribeProjectNotesDraft,
} from './projectNotesDraftSession';
import { readProjectBriefDraftStatus, subscribeProjectBriefDrafts } from './projectBriefDrafts';
import { editableSnapshotDecision, pendingSnapshotMatches } from './projectSnapshotModel';
import {
  photoQueryBatchExportLabel,
  photoQueryBatchExportButtonLabel,
  buildMetadataRows,
  showLayerCountRow,
  captureLine,
  photoQueryCullTooltip,
  documentSourceBadge,
  firstTextLine,
  notesDefaultOpen,
  projectBriefMoreCount,
  projectBriefPreview,
  projectContainsOnlyPhotos,
  projectFooterSummary,
  shouldShowNotesCounter,
  shouldShowSourceBadge,
  showProjectStorageMeter,
  projectStorageEvictionPlacement,
} from './detailModel';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ProjectImportResultPublisher } from './useProjectImportResults';
import { useProjectNewPhotos, type ProjectShowPhotosRequest } from './useProjectNewPhotos';
import { PROJECT_IMPORT_RESULT_COPY } from './projectImportResultCopy';
import { FOREIGN_IMAGE_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
import { PROJECT_FILE_EXTENSIONS } from '@/lib/project/projectFileKinds';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { type PreSkippedImportFile, type ProjectImportResultTicket, type ProjectImportRoute, type ProjectImportSettlement } from './projectImportResultModel';
import { mergePreSkippedSummary, projectImportFeedback } from './projectImportResult';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

/** The receipt's scope name for a one-click export of every deliverable photo. */
const QUICK_EXPORT_SCOPE_NAMES = {
  all: PROJECT_BATCH_EXPORT_COPY.photoScopes.all,
  'except-rejects': PROJECT_BATCH_EXPORT_COPY.photoScopes['except-rejects'],
  finished: PROJECT_STATUS_BAND_COPY.exportFinishedScope,
} as const;
/** The "Add files…" picker: the shared single-image list, HEIC/HEIF, plus the layered formats project import reads. */
export const PROJECT_FILE_INPUT_ACCEPT = [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS, '.psd', '.psb', '.ora', ...PROJECT_FILE_EXTENSIONS].join(',');

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Lazy Brief and Disabled Controls — Brief loading failure and disabled-action wrappers guard optional project actions.
//   2. Project Constants and Visibility — Copy, color, cull, automation, and snapshot-link helpers share project semantics.
//   3. Project Detail Workspace Closure — Store mutations, ingest, snapshots, culling, dialogs, notes, and JSX share project state.
//   4. Ingest and Filename Helpers       — Drop-source resolution and safe archive names stay next to their workspace callers.
//   5. Summary Primitive                 — Compact project statistics retain the local detail-view presentation contract.
// Search for "── N." to jump. Readers that parse this file as text: ProjectDetail.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Lazy Brief and Disabled Controls ───────────────────────────────────────

/** How long a section that opens at the end of the page is followed while its lazy content loads and unfolds. */
const HOLD_AT_TOP_MS = 2000;

/**
 * Scrolls `section` to the top, and again as it grows: until its content is in, the page is too short to bring it there.
 * The person's first wheel, press or key ends it.
 */
function holdAtTop(section: HTMLElement): () => void {
  const scroll = () => section.scrollIntoView({ block: 'start' });
  scroll();
  const growth = new ResizeObserver(scroll);
  growth.observe(section);
  const view = section.ownerDocument;
  const stop = () => {
    window.clearTimeout(timer);
    growth.disconnect();
    for (const type of ['wheel', 'pointerdown', 'keydown']) view.removeEventListener(type, stop, true);
  };
  const timer = window.setTimeout(stop, HOLD_AT_TOP_MS);
  for (const type of ['wheel', 'pointerdown', 'keydown']) view.addEventListener(type, stop, { capture: true, passive: true });
  return stop;
}

const AgentProjectBriefEditor = retryableSurface(async () => (await import('@/ui/projects/agentProjectBriefEditorLazyEntry')).loadAgentProjectBriefEditorV1(), 'Instructions for Ask', 'inline');

const ProjectContextReturnMount = retryableSurface(async () => (await import('@/ui/projects/projectContextReturnMountLazyEntry')).loadProjectContextReturnMountV1(), 'Project Context', 'inline');

const ProjectDuplicatesDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/duplicates-lazy/ProjectDuplicatesDialog')).ProjectDuplicatesDialog }), PROJECT_DETAIL_COPY.findDuplicates, 'dialog', { widthClass: 'w-[min(440px,calc(100vw-2rem))]', rows: 4 });

const ProjectShopReadyDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/shop-ready-lazy/ProjectShopReadyDialog')).ProjectShopReadyDialog }), PROJECT_DETAIL_COPY.shopReady, 'dialog', { widthClass: 'w-[min(920px,calc(100vw-2rem))]', rows: 6 });
const ConsistencyDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/consistency/ConsistencyDialog')).ConsistencyDialog }), PROJECT_DETAIL_COPY.checkConsistencyShort, 'dialog', { widthClass: 'w-[min(920px,calc(100vw-2rem))]', rows: 6 });

const UnreadablePhotosNotice = retryableSurface(async () => ({ default: (await import('@/ui/projects/unreadable-photos/UnreadablePhotosNotice')).UnreadablePhotosNotice }), UNREADABLE_PHOTOS_COPY.tiles, 'inline');
const ProjectOverviewStrip = retryableSurface(() => import('@/ui/projects/overview-lazy/ProjectOverviewStrip'), PROJECT_DETAIL_COPY.overview, 'inline');
const ProjectDeliverables = retryableSurface(async () => ({ default: (await import('@/ui/projects/destinations/ProjectDeliverables')).ProjectDeliverables }), 'Destinations', 'inline');
const ProjectProductFamiliesGrid = retryableSurface(async () => ({ default: (await import('@/ui/projects/families-lazy/ProjectProductFamiliesGrid')).ProjectProductFamiliesGrid }), PROJECT_GRID_COPY.groupByProduct, 'inline');
const ProjectProductsView = retryableSurface(async () => ({ default: (await import('@/ui/projects/products-lazy/ProjectProductsView')).ProjectProductsView }), PROJECT_GRID_COPY.products, 'inline');

const ProjectDocumentSelectionInspector = retryableSurface(() => import('@/ui/projects/ProjectDocumentSelectionInspector'), PROJECT_SELECTION_INSPECTOR_COPY.title, 'inline');

const ProjectDocumentSelectionResults = retryableSurface(() => import('@/ui/projects/ProjectDocumentSelectionResults'), PROJECT_DOCUMENT_SELECTION_COPY.results, 'inline');

// Saved project methods: sample proof, detached runs and per-photo Keep load on first use.
const ProjectLooksDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/project-methods-lazy/ProjectLooksDialog')).ProjectLooksDialog }), PROJECT_METHODS_LAUNCH, 'dialog', { widthClass: 'w-[min(1120px,calc(100vw-32px))] h-[min(820px,calc(100vh-24px))]', rows: 8, title: null });
// Saved recorded automations: the picker and its routing load on first use.
const ProjectRunAutomationPicker = retryableSurface(async () => ({ default: (await import('@/ui/projects/recorded-lazy/ProjectRunAutomationPicker')).ProjectRunAutomationPicker }), PROJECT_RUN_AUTOMATION_MENU_COPY.label);
// Photos that need the person, grouped by reason with their decisions; it shares Review's chunk, so it loads on first use.
const BrandKitsDialog = retryableSurface(async () => ({ default: (await import('@/ui/hub/BrandKitsDialog')).BrandKitsDialog }), 'Brand Kits', 'dialog', { widthClass: DIALOG_WIDTH_MD, rows: 4 });
const CatalogueNeedYouRuns = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/CatalogueNeedYouRuns')).CatalogueNeedYouRuns }), PROJECT_STATUS_BAND_COPY.checksSurface, 'inline');
const CatalogueRunningDetails = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/CatalogueCheckStrip')).CatalogueRunningDetails }), PROJECT_STATUS_BAND_COPY.runSection, 'inline');
// The suggested look is loaded only on a project with photos and no look; it shares the authoring code with the dialog.
const AskSetDoubtRow = retryableSurface(async () => ({ default: (await import('@/ui/projects/ask-set-lazy/AskSetDoubtRow')).AskSetDoubtRow }), ASK_SET_GRID_COPY.region, 'inline');
const CatalogueLookProposal = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/CatalogueLookProposal')).CatalogueLookProposal }), CATALOGUE_LOOK_PROPOSAL_COPY.region, 'inline');
/** Details' two sections about the newest run, and the left-alone line: each loads with the project-methods chunk. */
const RunSummary = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/RunDetails')).RunSummary }), PROJECT_STATUS_BAND_COPY.runSection, 'inline');
const NotLookedAfter = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/RunDetails')).NotLookedAfter }), PROJECT_STATUS_BAND_COPY.notLookedAfterSection, 'inline');
const LeftAloneLine = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/LeftAloneLine')).LeftAloneLine }), CATALOGUE_LOOK_PROPOSAL_COPY.region, 'inline');
// The first row after a run, the look-through at full size and Details' spot-check counts: each on demand with the Looks chunk.
const NeedYouThumb = retryableSurface(async () => ({ default: (await import('@/ui/projects/catalogue-flow/NeedYouRow')).NeedYouThumb }), PROJECT_STATUS_BAND_COPY.checksSurface, 'inline');
const SampleTourHint = retryableSurface(async () => ({ default: (await import('./SampleTourHint')).SampleTourHint }), 'Tip', 'inline');
// The model question loads with the line it asks on; the page holds the one state it shares with the look proposal.
const ObjectModelAsk = retryableSurface(async () => ({ default: (await import('@/ui/projects/away/ObjectModelAskLine')).ObjectModelAsk }), 'Look model', 'inline');
// Remember this, its band lines, the Remembered list and Forget: region names are literals, never an import from the
// pinned folder, so the page carries none of it until a line is drawn.
const RememberLine = retryableSurface(async () => ({ default: (await import('@/ui/projects/remember/RememberLine')).RememberLine }), 'Remember this', 'inline');
const AskAgainLine = retryableSurface(async () => ({ default: (await import('@/ui/projects/remember/AskAgainLine')).AskAgainLine }), 'Remember this', 'inline');
const RememberedBandLine = retryableSurface(async () => ({ default: (await import('@/ui/projects/remember/RememberedBandLine')).RememberedBandLine }), 'Remembered', 'inline');
const RememberedList = retryableSurface(async () => ({ default: (await import('@/ui/projects/remember/RememberedList')).RememberedList }), 'Remembered', 'inline');
const ForgetDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/remember/ForgetDialog')).ForgetDialog }), 'Forget', 'dialog', { rows: 1, title: null });
// The two command-line cards under Project options. They know nothing of the project: no names, photos or looks.
const CommandLineCard = retryableSurface(async () => ({ default: (await import('@/ui/projects/command-line/CommandLineCard')).CommandLineCard }), 'Copy the Command', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-32px))]', title: null });
const CommandLineResultsCard = retryableSurface(async () => ({ default: (await import('@/ui/projects/command-line-results/CommandLineResultsCard')).CommandLineResultsCard }), 'Command-Line Results', 'dialog', { widthClass: 'w-[min(520px,calc(100vw-32px))]', title: null });
const FirstRow = retryableSurface(async () => ({ default: (await import('@/ui/projects/first-row/FirstRow')).FirstRow }), 'First row', 'inline');
const ResultWalk = retryableSurface(async () => ({ default: (await import('@/ui/projects/first-row/ResultWalk')).ResultWalk }), 'Look through results', 'dialog', { frameClass: 'fixed inset-4 z-dialog flex min-h-0 flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)]', rows: 12, title: null });
const PhotoInfoDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/info/PhotoInfoDialog')).PhotoInfoDialog }), 'Photo Info', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 8 });
// Desktop app only, so a browser never fetches them; the desktop app reads them from its own files.
const HotFolderPanel = retryableSurface(async () => ({ default: (await import('@/ui/projects/HotFolderPanel')).HotFolderPanel }), HOT_FOLDER_COPY.launch, 'inline');
const ScheduleRunDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/ScheduleRunDialog')).ScheduleRunDialog }), SCHEDULE_RUN_COPY.launch, 'inline');
const SpotCheckCounts = retryableSurface(async () => ({ default: (await import('@/ui/projects/first-row/SpotCheckCounts')).SpotCheckCounts }), 'Your spot checks', 'inline');


// ── 2. Project Constants and Visibility ───────────────────────────────────────

const PROJECT_DETAILS_STORAGE_KEY = 'gimpshop:projectDetailsOpen';

function readProjectDetailsOpen(): boolean {
  try {
    return localStorage.getItem(PROJECT_DETAILS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Documents-grid sort options (`data-doc-sort`) in brief order (Added default).
 * "Captured" orders by EXIF capture time oldest-first, so a shoot reads in the
 * order it was taken; documents with no capture metadata fall to the end.
 */
const DOCUMENT_SORT_OPTIONS: { value: DocumentSortOrder; label: string }[] = [
  { value: 'added', label: 'Added' },
  { value: 'capture', label: 'Captured' },
  { value: 'rating', label: 'Rating' },
  { value: 'title', label: 'Name' },
];

export const EMPTY_PROJECT_PRIMARY_MESSAGE = PROJECT_DETAIL_COPY.emptyDropTitle;
export const EMPTY_PROJECT_SECONDARY_MESSAGE = PROJECT_DETAIL_COPY.emptyDropBody;
export const PROJECT_BRIEF_CONSENT_COPY = PROJECT_DETAIL_COPY.projectBriefStorage;

/**
 * Project automation snapshots the selected project documents for its review
 * flow. Keep its entry point closed while bulk ingest can still add documents,
 * otherwise that snapshot could omit late-arriving files.
 */
function recipeRefusalReason(documentCount: number, ingestBusy: boolean, keepingDrafts: boolean): string | null {
  if (keepingDrafts) return PROJECT_BUSY_REFUSAL;
  if (ingestBusy) return PROJECT_DETAIL_COPY.recipeIngestBusy;
  return documentCount === 0 ? PROJECT_DETAIL_COPY.recipeNeedsPhotos : null;
}

// Reconstruct a document ref into a File. Snapshot refs rebuild their composite
// from the durable tile database; linked refs (browser file handles and desktop
// folder-grant files) read the original file losslessly through `readLinkedFile`.
export async function resolveProjectDocumentFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (isAnyLinkedSource(ref.source)) {
    const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
    if (read.ok) return read.file;
    if ('error' in read) throw read.error;
    throw new Error(LINKED_FILE_PERMISSION_DENIED_ERROR);
  }
  return projectDocumentToFile(ref);
}

/** Records a project association only after native opening accepts the photo. */
export function rememberHubSnapshotOpenLink(
  projectId: string,
  ref: LibraryDocumentRef,
  openedDocumentId: string | undefined,
  rememberLink: typeof rememberProjectDocumentLink = rememberProjectDocumentLink,
  projectCreatedAt?: number,
): void {
  if (ref.source.kind !== 'placeholder' && openedDocumentId) {
    const live = useEditorStore.getState().document;
    rememberLink(openedDocumentId, projectDocumentLink(projectId, ref, live?.id === openedDocumentId ? live.revision : undefined, projectCreatedAt));
  }
}

export interface ProjectDetailCardIngest {
  readonly hasRequest: (projectId: string) => boolean;
  readonly current: {
    readonly projectId: string;
    readonly phase: CardIngestPhase;
    readonly progress: CardIngestProgress | null;
    readonly stop: () => void;
  } | null;
}

interface ReviewExportReturn {
  readonly jobId: string;
  /** The card before the one that had focus; null when no card had it. */
  readonly afterRefId: string | null;
  readonly ready: number;
  readonly kept: number;
}

interface ReviewedExportGuard {
  readonly lookName: string;
  readonly namingUniverse: readonly LibraryDocumentRef[];
  readonly recheck: () => Promise<() => boolean>;
  readonly refuse: () => void;
}

interface ProjectDetailProps {
  initialCullQuery?: ProjectPhotoQuery;
  focusAfterCreation?: boolean;
  waitingInputs?: ProjectWaitingInputs;
  onLooksChanged?: () => void;
  cardIngest?: ProjectDetailCardIngest;
  importResults?: ProjectImportResultPublisher;
  importNotice?: ReactNode;
  /** What `importNotice` is showing. One that needs a look stands on the page above the band; a plain receipt lives in the band's Details. */
  importStatus?: ProjectDetailImportStatus | null;
  /** Photos the person asked to be taken to, from an import summary; taken once. */
  showPhotos?: ProjectShowPhotosRequest | null;
  onShowPhotosTaken?: () => void;
  project: LibraryProject;
  /** Returns to the projects grid (`selectHubProject(null)`). */
  onBack: () => void;
  /** Reports a committed deletion before the parent restores grid focus. */
  onDeleted?: (result: ProjectDetailDeletionResult) => void;
  /**
   * Notifies the parent section whether a confirm dialog owned by this view is
   * open. Retained from the overlay era for API stability; the hub shell owns Esc
   * now, so the flag is informational (each dialog owns its own Esc via Radix).
   */
  onDialogOpenChange: (open: boolean) => void;
}

export interface ProjectDetailImportStatus {
  /** The newest import result needs a look (files skipped, stopped, incomplete). */
  readonly needsLook: boolean;
  /** A hub drop still adding photos to this project, as its progress line. */
  readonly landing: string | null;
}

/** Identity passed to the grid only after this project's deletion committed. */
export interface ProjectDetailDeletionResult {
  deletedProjectId: string;
}

interface AddCurrentRequest {
  document: EditorDocument;
  phase: 'assessing' | 'capturing';
  projectId: string;
  revision: number;
}

interface DetailIngestOwner {
  controller: AbortController;
  phase: 'preparing' | 'adding';
  projectId: string;
  resultTicket: ProjectImportResultTicket | null;
  scanLimitReached: boolean;
  /** Set once files are known, so a picker closed with nothing chosen is never reported as a stopped import. */
  hasFiles: boolean;
  /** Set when the person left the page mid-import; the import's own end then says how far it got. */
  left: boolean;
  /** What the folder scan left out, kept for the one summary at the end. */
  folderNotes: string[];
}

/** A tooltip opened by focus the screen set itself (not a hover, not keyboard focus) is not wanted. */
function backTipWanted(button: HTMLElement | null): boolean {
  if (!button) return false;
  try { return button.matches(':hover') || button.matches(':focus-visible'); } catch { return true; }
}

/**
 * `ProjectDetail` — the interior of the Projects hub section shown when a project
 * is selected (`hubProjectId`). Free in both editions. It renders the project
 * header (inline title, color swatches, delete), an autosaved Notes textarea, a
 * Metadata row, an honest local Analytics strip, and the documents grid with
 * per-tile Open / Remove / Export. Split behind its own `lazy()` boundary in
 * {@link ProjectsSection} (it pulls in SyncControls + detailModel).
 *
 * All heavy state lives in {@link useLibraryStore}; snapshot capture and file
 * re-open reuse the pre-existing {@link CanvasActions} and library lib modules.
 */
// ── 3. Project Detail Workspace Closure ───────────────────────────────────────

const NO_DOCUMENTS: readonly LibraryDocumentRef[] = [];
const NO_ORDINALS: readonly number[] = [];
/** Forget could not start (the plan or its code did not load); nothing changed. */
const REMEMBER_FORGET_FAILED = 'This choice could not be forgotten. Press Forget again.';
/** Every Forget refuses while remembered drafts are being made, so its count names every photo the choice touched. */
export const REMEMBER_FORGET_WAIT = 'Drafts with your remembered choices are still being made. Press Forget when they finish.';
const NO_TARGET_IDS: readonly string[] = [];
const NO_JOBS: NonNullable<ProjectWaitingInputs['jobs']> = [];
const NO_LOOKED: ReadonlySet<string> = new Set();
/** The first row's tiles are this wide whatever the grid's View size, so the row and its policy never depend on the window. */
const FIRST_ROW_TILE = 104;
/** What the band's Keep names: Keep N first, or Keep N beside Look Through the Rest; nothing else keeps. */
const bandKeepCount = (primary: CataloguePrimary | undefined): number =>
  primary?.kind === 'keep-ready' ? primary.count : primary?.kind === 'look-through' ? primary.keep.count : 0;
/** The look-through, opened from a row tile, the row's button or the band's Look Through the Rest; its stops are fixed when it opens. */
interface ResultWalkOpen { readonly at: string | null; readonly stops: readonly WalkStop[]; readonly opener: HTMLElement | null }

/**
 * The full-size pass's `measuredBefore`: ordinals of `jobId` whose full-size row on this device reads ready. A row for
 * a result that then failed or was refused does not count, so a reload never takes it as measured.
 */
async function measuredAtFullSize(jobId: string): Promise<ReadonlySet<number>> {
  const [{ projectRecord }, { readinessOf }] = await Promise.all([
    import('@/lib/automation/project/record/projectRecordHandle'), import('@/lib/automation/project/record/verifierResult')]);
  const { rows } = await projectRecord().readResultEvidenceOfJob(jobId);
  return new Set(rows.flatMap(row => row.stage === 'full-size' && row.ordinal !== null && readinessOf(row.verifiers) === 'ready' ? [row.ordinal] : []));
}

/**
 * The photos that need the person, pinned as the grid's first row under a small heading. `pinned` is the row's
 * content (tiles today); it is one boundary so grouped headers per reason can take its place. A function, because the
 * page holds this row as a Suspense fallback: built up front, every pinned tile would be made on every render and dropped.
 */
function ProjectResultPinnedRow({ count, columns, pinned }: { count: number; columns: string; pinned: () => ReactNode }) {
  return <section aria-label={RESULT_GRID_COPY.needYouRegion} className="mt-2" data-project-result-pinned="true">
    <h2 className="sr-only numeric text-[11px] font-semibold uppercase leading-5 tracking-wide text-primary" data-project-result-pinned-heading="true">{RESULT_GRID_COPY.needYou(count)}</h2>
    <div className="grid items-start gap-2" style={{ gridTemplateColumns: columns }}>{pinned()}</div>
  </section>;
}

/**
 * A project Ask result's one bar, in the band's seat across the top of the grid: what was made, Keep All (the ticked
 * drafts) and Discard, both the set's own handlers. Busy buttons refuse with aria-disabled, as the band's do.
 */
function AskSetGridBar({ set, results, shownIds, before, notice = null, noticeKey = 0, onNoticeDone }: {
  set: AskSetGridPublication;
  results: AskSetGridResults;
  /** The photos a filter leaves on the grid: Keep still takes the drafts it hides, so the bar counts those. */
  shownIds: readonly string[];
  before: CatalogueBefore | null;
  notice?: string | null;
  noticeKey?: number;
  onNoticeDone?: () => void;
}) {
  const keeping = set.keepingAll, undoing = Boolean(set.undoingAll), busy = keeping || undoing;
  const hiddenDrafts = useMemo(() => askSetHiddenDrafts(results, shownIds), [results, shownIds]);
  const line = set.preparing ? ASK_SET_GRID_COPY.preparingCheck(ASK_SET_GRID_COPY.preparing(set.preparedCount, set.tiles.length), results.toCheck)
    : undoing && set.undoProgress ? ASK_SET_GRID_COPY.undoing(set.undoProgress.done, set.undoProgress.total)
    : keeping && set.keepProgress ? ASK_SET_GRID_COPY.keeping(set.keepProgress.done, set.keepProgress.total) : askSetBarLine(results, set.label, hiddenDrafts);
  // Nothing ticked: Keep All ticks every draft and keeps them. Some ticked: it keeps those and reads "Keep N".
  const keep = askSetGridKeep(results);
  const keepRefused = busy || set.preparing || keep.count === 0;
  const drafting = results.drafts > 0 || set.preparing;
  // Keep and Done share a seat: a late press on Done must not keep drafts that have just arrived. Done only closes.
  const seatHeld = useHeldAfterSwap(drafting ? 'keep' : 'done'), undoHeld = useHeldAfterSwap(set.preparing || busy ? 'stop' : (set.undoAllCount ?? 0) > 0 ? 'undo' : null);
  const keepHeld = keepRefused || seatHeld !== false;
  const bar = useRef<HTMLElement | null>(null);
  // Drafts can arrive while the page is scrolled, which would leave their bar, with Keep and Discard, under the pinned
  // header (the page's scroll padding). It comes into view once; scrolling on after that is the person's.
  useEffect(() => { bar.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  // Kept: the pressed button is gone, so the bar, which now says what was kept, takes its focus. The bar itself comes
  // and goes once per photo, so it waits until it has stayed.
  useEffect(() => {
    if (busy) return undefined;
    const settle = window.setInterval(() => { if (payAskSetKeepFocus(set.projectId, bar.current)) window.clearInterval(settle); }, ASK_SET_KEEP_SETTLE_MS);
    return () => { window.clearInterval(settle); };
  }, [busy, set.projectId]);
  return <section ref={bar} aria-label={`${ASK_SET_GRID_COPY.region}: ${line}`} tabIndex={-1}
    className="focus-ring mt-2 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary"
    data-ask-set-grid-bar="true">
    <AskMark size={14} live={{ working: set.preparing || busy }} />
    <ProgressStatus className="min-w-0 flex-1 truncate" title={line} text={line}
      phase={set.preparing ? 'preparing' : undoing ? 'undoing' : keeping ? 'keeping' : null}
      done={set.preparing ? set.preparedCount : undoing ? set.undoProgress?.done : set.keepProgress?.done} total={set.preparing ? set.tiles.length : undoing ? set.undoProgress?.total : set.keepProgress?.total} />
    <CatalogueInlineNotice notice={notice} noticeKey={noticeKey} onDone={onNoticeDone} wide />
    <span className="flex shrink-0 items-center gap-1">
      {before && results.drafts > 0 ? <CatalogueBeforeButton before={before} /> : null}
      {set.preparing || busy ? <button type="button" className={ASK_GRID_GHOST} data-ask-set-grid-stop="true" onClick={set.onStop}>{ASK_SET_GRID_COPY.stop}</button> : null}
      {!busy && (set.undoAllCount ?? 0) > 0 && set.onUndoAll ? <button type="button" className={ASK_GRID_GHOST} title={ASK_SET_GRID_COPY.undoAllMeaning(set.undoAllCount!)} aria-disabled={undoHeld ? 'true' : undefined} data-swap-held={undoHeld ? 'true' : undefined} data-ask-set-grid-undo-all={set.undoAllCount} onClick={event => { if (undoHeld) { event.preventDefault(); return; } set.onUndoAll?.(); }}>{ASK_SET_GRID_COPY.undoAll}</button> : null}
      {drafting ? <>
        <button type="button" className={ASK_GRID_GHOST} aria-disabled={busy || undefined} title={ASK_SET_GRID_COPY.discardMeaning}
          data-ask-set-grid-discard="true" onClick={() => { if (!busy) set.onDiscard(); }}>{ASK_SET_GRID_COPY.discard}</button>
        <button type="button" className={ASK_GRID_PRIMARY} aria-disabled={keepHeld || undefined} data-swap-held={seatHeld && !keepRefused ? 'true' : undefined}
          title={keep.meaning} data-ask-set-grid-keep-all={keep.count}
          onClick={() => { if (keepHeld) return; for (const id of keep.tickFirst) set.onToggle(id, true); oweAskSetKeepFocus(set.projectId); set.onKeepAll(); }}>{keep.label}</button>
      </> : busy ? null : <button type="button" className={ASK_GRID_GHOST} data-ask-set-grid-done="true" onClick={set.onDiscard}>{ASK_SET_GRID_COPY.done}</button>}
    </span>
  </section>;
}

/** How long a mark may take before the page shows itself busy. */
const QUICK_WORK_SHOWN_AFTER_MS = 200;

export function ProjectDetail({ project, cardIngest, focusAfterCreation, importResults, importNotice, importStatus, showPhotos, onShowPhotosTaken, initialCullQuery, onBack, onDeleted, onDialogOpenChange, waitingInputs, onLooksChanged }: ProjectDetailProps) {
  const setProjectNotes = useLibraryStore((state) => state.setProjectNotes);
  const setProjectColor = useLibraryStore((state) => state.setProjectColor);
  const deleteProject = useLibraryStore((state) => state.deleteProject);
  const addDocumentToProject = useLibraryStore((state) => state.addDocumentToProject);
  const addDocumentsToProject = useLibraryStore((state) => state.addDocumentsToProject);
  const removeDocumentFromProject = useLibraryStore((state) => state.removeDocumentFromProject);
  const removeDocumentsFromProject = useLibraryStore((state) => state.removeDocumentsFromProject);
  const culling = useLibraryStore((state) => state.cullRequest !== null);
  const cullExitAction = useLibraryStore((state) => state.cullExitAction);
  const openCull = useLibraryStore((state) => state.openCull);
  const closeCull = useLibraryStore((state) => state.closeCull);
  const [cullTooltipOpen, setCullTooltipOpen] = useState(false);
  const openProjectAutomation = useLibraryStore((state) => state.openProjectAutomation);
  const searchHitRefId = useLibraryStore((state) => state.hubSearchHitRefId);
  const restoreDocumentVersion = useLibraryStore((state) => state.restoreDocumentVersion);
  const setDocumentVersionPinned = useLibraryStore((state) => state.setDocumentVersionPinned);
  const touchProjectOpened = useLibraryStore((state) => state.touchProjectOpened);

  const actions = useCanvasActions();
  const unreadableRefusal = unreadablePhotosRefusal(project);
  const activeDocument = useEditorStore((state) => state.document);
  // A run or a Keep may open a set photo behind this page for a moment: it is not the person's open photo, so Add waits.
  const photoBorrowed = useEditorStore((state) => state.automationDocumentIsolationActive);
  const editorTabs = useDocumentTabsStore(state => state.tabs);
  const editorActiveTabId = useDocumentTabsStore(state => state.activeTabId);
  const [saveEditRefId, setSaveEditRefId] = useState<string | null>(null);
  const [methodsOpen, setMethodsOpenState] = useState<OpenProjectMethodsFlow | null>(() => openProjectMethodsFlow(project.id));
  const methodsFlowRevision = useRef(0);
  const [methodReviewVisit, setMethodReviewVisit] = useState(0);
  // Templates: the setup dialog, and the look this project was started with (`home-lazy/`).
  const [setupDialog, setSetupDialog] = useState<'template' | 'project' | null>(null);
  const [startGoneFor, setStartGoneFor] = useState<string | null>(null);
  const forgetStart = useCallback(() => setStartGoneFor(project.id), [project.id]);
  const startKept = startGoneFor !== project.id && hasProjectStart(project);
  const { home: projectsHome } = useProjectsHome(startKept || setupDialog !== null);
  const [methodsTooltipOpen, setMethodsTooltipOpen] = useState(false);
  // Closing the dialog returns focus to its button; that focus must not reopen the hint over the photos.
  const methodsHintAfterClose = useRef(false);
  const methodsTriggerRef = useRef<HTMLButtonElement | null>(null);
  // Export Kept / Export Reviewed close Review first. This remembers where the person was so a cancelled export can offer the way back.
  const lastReviewCardBefore = useRef<string | null>(null);
  // A queued Looks… request (from Ask's saved-look line) runs the header's own handler, defined further down.
  const openLooksDialogRef = useRef<() => void>(() => undefined);
  const exportReturnRef = useRef<ReviewExportReturn | null>(null);
  const [reviewReturn, setReviewReturn] = useState<ReviewExportReturn | null>(null);
  /** Ask is writing these photos behind the page: anything else that would write them says so and waits. */
  const waitsForKeep = useCallback((): boolean => {
    if (refuseIfShopReadyRunning(project.id, actions?.showToast)) return true;
    if (!hubKeepRunning()) return false;
    actions?.showToast(PROJECT_BUSY_REFUSAL, 'info');
    return true;
  }, [actions, project.id]);
  const setMethodsOpen = useCallback((value: OpenProjectMethodsFlow | null): boolean => {
    if (value && waitsForKeep()) return false;
    methodsFlowRevision.current++;
    rememberProjectMethodsFlow(project.id, value);
    if (value) setReviewReturn(null);
    setMethodsOpenState(value);
    return true;
  }, [project.id, waitsForKeep]);
  const seats = usePageSeats(project.id, {
    openMethods: flow => { const opened = setMethodsOpen(flow); if (opened) setMethodReviewVisit(visit => visit + 1); return opened; },
    openRunFolder: () => setCommandLine('results'),
    sayAskPhotosGone: () => actions?.showToast(PROJECT_DOCUMENT_SELECTION_COPY.askPhotosUnavailable, 'error'),
  });
  const focusProjectStatusBand = useCallback(() => {
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]')?.focus({ preventScroll: true }));
  }, []);
  const keepingReady = useSyncExternalStore(subscribeCatalogueKeepAll, () => catalogueKeepAllProgress(project.id));
  // The suggested look: put away per project with Not Now; whether this project can have one is learned when it mounts.
  const lookProposalPutAway = useSyncExternalStore(subscribeLookProposalDismissals, () => lookProposalDismissed(project.id));
  // `available: null` is a suggestion the person asked for that has not answered yet.
  const [lookProposalFound, setLookProposalFound] = useState<{ readonly projectId: string; readonly available: boolean | null } | null>(null);
  const lookProposalAsked = useRef(false);
  // Settings the full dialog held when it closed without saving; the suggestion (kept mounted beneath it) adopts them.
  const [lookProposalAdopt, setLookProposalAdopt] = useState<{ readonly id: number; readonly settings: HandBuiltMethodSettings } | null>(null);
  const lookProposalAvailable = lookProposalFound?.projectId === project.id ? lookProposalFound.available : null;
  const lookProposalPending = lookProposalFound?.projectId === project.id && lookProposalFound.available === null;
  const askForLookProposal = () => {
    if (waitsForKeep()) return;
    lookProposalAsked.current = true;
    setLookProposalFound({ projectId: project.id, available: null });
    setLookProposalDismissed(project.id, false);
  };
  useEffect(() => {
    if (!methodsOpen) return;
    const onFocusIn = (event: FocusEvent) => {
      const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-project-method-result]') : null;
      if (!card) return;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-result]'));
      // Review focuses the card after the one it is given, so give it the one before.
      lastReviewCardBefore.current = cards[cards.indexOf(card) - 1]?.dataset.projectMethodResult ?? '';
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [methodsOpen]);
  const openMethods = useCallback(() => {
    const closedRun = takeClosedProjectMethodRun(project.id);
    const activeRun = activeProjectMethodRun(useAutomationJobsStore.getState().jobs, project.id);
    setMethodsOpen({ reviewJobId: activeRun?.id ?? closedRun, makeConsistent: true });
  }, [project.id, setMethodsOpen]);
  useEffect(() => {
    const openRequestedMethods = () => {
      const request = takeProjectMethodsRequest(project.id);
      if (!request) return;
      if (request.repeatGoal) {
        setMethodReviewVisit(visit => visit + 1);
        setMethodsOpen({ reviewJobId: null, repeatGoal: request.repeatGoal });
      } else if (request.targetPhotoIds?.length) seats.runLookOn({ photoIds: request.targetPhotoIds });
      else if (request.looks) openLooksDialogRef.current();
      else openMethods();
    };
    openRequestedMethods();
    return subscribeProjectMethodsRequest(openRequestedMethods);
  }, [project.id, openMethods, seats, setMethodsOpen]);
  useEffect(() => {
    const openRequestedReview = () => {
      const reviewJobId = takeProjectMethodReview(project.id);
      if (reviewJobId === null) return;
      setMethodReviewVisit(visit => visit + 1);
      setMethodsOpen({ reviewJobId });
    };
    openRequestedReview();
    return subscribeProjectMethodReview(openRequestedReview);
  }, [project.id, setMethodsOpen]);
  useEffect(() => {
    const openRequestedRun = () => {
      const automationId = takeProjectRunAutomation(project.id);
      if (automationId === null) return;
      setRunAutomationPreselect(automationId);
      setRunAutomationOpen(true);
    };
    openRequestedRun();
    return subscribeProjectRunAutomation(openRequestedRun);
  }, [project.id]);
  const originalFile = useOriginalFileConsent(project.id);
  const editSession = (ref: LibraryDocumentRef) => projectEditorSession(project.id, ref.id, editorTabs, editorActiveTabId, activeDocument);
  const activeTabTitle = useDocumentTabsStore((state) => (
    state.activeTabId === null ? null : state.tabs.find((tab) => tab.id === state.activeTabId)?.title ?? null
  ));
  const hosted = useHostedAccess();

  const rename = useProjectRenameWorkflow('detail', project.id, project.name);
  const shownProjectIdRef = useRef<string | null>(null);
  const suppressTitleBlurRef = useRef(false);
  const notesSession = useSyncExternalStore(
    useCallback((listener) => subscribeProjectNotesDraft(project.id, listener), [project.id]),
    useCallback(() => getProjectNotesDraft(project.id), [project.id]),
  );
  const briefDraftStatus = useSyncExternalStore(subscribeProjectBriefDrafts, () => readProjectBriefDraftStatus(project.id));
  const notesDraft = notesSession?.notes ?? project.notes ?? '';
  const notesInputRef = useRef<HTMLTextAreaElement>(null);
  // The optional Agent graph is on-demand and intentionally absent from the
  // offline precache. Keep it unmounted until the operator opens this row so
  // cold-offline Project Detail remains fully usable.
  const [briefOpen, setBriefOpen] = useState(false);
  const briefFoldRef = useRef<HTMLDivElement>(null);
  const notesFoldRef = useRef<HTMLDivElement>(null);
  const detailsFoldRef = useRef<HTMLElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [duplicateReview, setDuplicateReview] = useState<LibraryProject | null>(null);
  const [runAutomationOpen, setRunAutomationOpen] = useState(false);
  const [brandKits, setBrandKits] = useState<'unopened' | 'open' | 'closed'>('unopened');
  // Set by "Run on this project" after a recording is saved: the picker opens with this automation chosen.
  const [runAutomationPreselect, setRunAutomationPreselect] = useState<string | null>(null);
  const duplicatesOpen = duplicateReview?.id === project.id;
  const [consistencyCheck, setConsistencyCheck] = useState<{ projectId: string; selectedIds: readonly string[] } | null>(null);
  const consistencyOpen = consistencyCheck?.projectId === project.id;
  const [shopReady, setShopReady] = useState<{ projectId: string; refIds: readonly string[]; start: boolean } | null>(null);
  const { elsewhere: shopReadyElsewhere, refusal: shopReadyRefusal, running: shopReadyRunning, showing: shopReadyShowing } = useProjectShopReadyState(project.id);
  const [contextOpenFor, setContextOpenFor] = useState<string | null>(null);
  const [savedContextFor, setSavedContextFor] = useState<string | null>(null);
  const contextOpen = contextOpenFor === project.id;
  // An unsaved session draft opens Notes on return even when the stored note is empty.
  const [notesOpen, setNotesOpen] = useState(() => getProjectNotesDraft(project.id) !== null || notesDefaultOpen(project.notes));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<LibraryDocumentRef | null>(null);
  // The tile being removed and the ones beside it: its ✕ opener is gone once the remove lands.
  const removeSpotRef = useRef<ProjectTileSpot | null>(null);
  const beginRemoveOne = (ref: LibraryDocumentRef) => {
    const page = document.querySelector('[data-project-detail]');
    removeSpotRef.current = lastProjectTileSpot(page, ref.id) ?? projectTileSpot(page && projectTileTarget(page, ref.id));
    setRemoveTarget(ref);
  };
  const [deleteBusy, setDeleteBusy] = useState(false);
  // True while the Cloud-backup section's disable dialog is open (Esc-guard coord).
  const [cloudDialogOpen, setCloudDialogOpen] = useState(false);
  // Single in-flight flag: snapshotting, reopening, and export read the compositor
  // / IndexedDB and must not overlap. Disables every document action while any runs.
  const [pageWorking, setWorkingState] = useState(false);
  // While Ask keeps this page's drafts, every action that writes or opens a photo waits, as for the page's own work.
  const keepingDrafts = useAgentWorkspaceStore(state => state.hubKeepCount > 0);
  const working = pageWorking || keepingDrafts;
  const pageWorkRef = useRef(false);
  const [documentWorkRef] = useState(() => ({ get current() { return pageWorkRef.current || hubKeepRunning(); } }));
  const selectionTriggerRef = useRef<HTMLButtonElement>(null);
  const addPhotosRef = useRef<HTMLButtonElement>(null);
  const quickWorkTimer = useRef<number | undefined>(undefined);
  const setWorking = useCallback((value: boolean) => {
    window.clearTimeout(quickWorkTimer.current);
    pageWorkRef.current = value;
    setWorkingState(value);
  }, []);
  // A rating or flag is saved in a few milliseconds. Showing the page busy for it re-rendered every tile and control
  // twice per key press; the reservation holds at once either way, so nothing else can start meanwhile.
  const beginQuickWork = useCallback(() => {
    window.clearTimeout(quickWorkTimer.current);
    pageWorkRef.current = true;
    quickWorkTimer.current = window.setTimeout(() => setWorkingState(true), QUICK_WORK_SHOWN_AFTER_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(quickWorkTimer.current), []);
  const documentOpenWorkflow = useProjectDocumentOpenWorkflow(project.id);
  // Reserve Add Current before its asynchronous capacity check; the phase keeps
  // an already-started capture busy while a stale preflight can be discarded.
  const addCurrentRequestRef = useRef<AddCurrentRequest | null>(null);

  const [snapshotBytes, setSnapshotBytes] = useState<{ key: string; bytes: number | null } | null>(null);
  const [storage, setStorage] = useState<BrowserStorageEstimate | null>(null);
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  const [projectDetailsOpen, setProjectDetailsOpen] = useState(readProjectDetailsOpen);

  // Project view preferences stay local and survive editor visits.
  const [docSort, setDocSort] = useState<DocumentSortOrder>(() => readProjectGridView(project.id).sort);
  const photoLookSnapshot = useProjectPhotoLookSnapshot(project);
  const photoLookStates = photoLookSnapshot.states;
  // The grid, its filters and the search-hit check show a fix as `fixed`; exports keep the recorded states.
  const photoResolvedStates = photoLookSnapshot.resolvedStates;
  const photoFixKinds = photoLookSnapshot.fixKinds;
  const photoDecisions = useMemo(() => ({ lookStates: photoLookStates, fixKinds: photoFixKinds }), [photoFixKinds, photoLookStates]);
  /** The photo's look state in the grid's own word, or null when it has none. */
  const photoStatusWord = (id: string): string | null => {
    const state = photoResolvedStates.get(id) ?? 'none';
    return state === 'none' ? null : projectLookStateWord(state, photoFixKinds.get(id));
  };
  const exportFixedPhotoIds = useMemo(() => ownFixPhotoIds(photoFixKinds), [photoFixKinds]);
  // The newest look run on this project: its record, its full-size pass and the photos left out of its look.
  const resultRunJob = useAutomationJobsStore(state => projectResultRun(state.jobs, project.id));
  // Remember this: offers, asked-again lines, active choices and the results they made (all from the record).
  const remembered = useRememberedChoices(project, resultRunJob ?? null);
  // "Show the 2": the grid narrowed to the results one remembered choice made, through the look filter's id set.
  const [usualShownFix, setUsualShownFix] = useState<string | null>(null);
  const usualShownIds = useMemo(() => usualShownFix
    ? new Set(remembered.touches.filter(touch => touch.fixId === usualShownFix).map(touch => touch.refId)) : null,
  [usualShownFix, remembered.touches]);
  // Each Remember this line's own state, by look and reason: saving while the tick is written, then on or failed.
  const [rememberStates, setRememberStates] = useState<ReadonlyMap<string, 'saving' | 'on' | 'failed'>>(() => new Map());
  const rememberKey = (offer: Pick<RememberOfferV1, 'lookMethodId' | 'reason'>) => `${offer.lookMethodId}:${offer.reason}`;
  const rememberOffer = useCallback((offer: RememberOfferV1) => {
    const key = `${offer.lookMethodId}:${offer.reason}`;
    setRememberStates(states => new Map(states).set(key, 'saving'));
    void remembered.turnOn(offer).then(on => on, () => false)
      .then(on => setRememberStates(states => new Map(states).set(key, on ? 'on' : 'failed')));
  }, [remembered]);
  // Forget: the plan from every result the choice still carries; an empty one forgets at once, otherwise the dialog asks.
  const [commandLine, setCommandLine] = useState<'copy' | 'results' | null>(null);
  const [forgetting, setForgetting] = useState<{ readonly choice: RememberedOverride; readonly opening: ForgetOpening;
    readonly progress: { readonly done: number; readonly total: number } | null } | null>(null);
  const forgetBusy = useRef(false);
  const settleForget = useCallback(async (opening: ForgetOpening, putBack: boolean, onProgress?: (done: number, total: number) => void) => {
    if (!actions) return;
    const [runtime, copy] = await Promise.all([import('@/ui/projects/remember/forgetRuntime'), import('@/ui/projects/remember/forgetCopy')]);
    const outcome = await runtime.runForget(project, actions, opening.plan, putBack, onProgress);
    actions.showToast(copy.forgetResultSentence(outcome, putBack), outcome.forgotten ? 'info' : 'error');
    remembered.refresh();
    void useAutomationJobsStore.getState().refresh();
  }, [actions, project, remembered]);
  const startForget = useCallback((fixId: string) => {
    const choice = remembered.active.find(entry => entry.fixId === fixId)?.override ?? null;
    if (!actions || !choice || forgetBusy.current || waitsForKeep()) return;
    if (remembered.applying) { actions.showToast(REMEMBER_FORGET_WAIT, 'info'); return; }
    forgetBusy.current = true;
    void (async () => {
      const [runtime, touches] = await Promise.all([import('@/ui/projects/remember/forgetRuntime'), remembered.touchesOfFix(fixId)]);
      const opening = runtime.openForget(project, fixId, touches);
      if (opening.plan.drafts.length === 0 && opening.plan.kept.length === 0) await settleForget(opening, false);
      else setForgetting({ choice, opening, progress: null });
    })().catch(() => actions.showToast(REMEMBER_FORGET_FAILED, 'error')).finally(() => { forgetBusy.current = false; });
  }, [actions, project, remembered, settleForget, waitsForKeep]);
  const runForgetChoice = (putBack: boolean) => {
    const current = forgetting;
    if (!current || current.progress || waitsForKeep()) return;
    setForgetting({ ...current, progress: { done: 0, total: current.opening.plan.drafts.length + current.opening.plan.kept.length } });
    void settleForget(current.opening, putBack, (done, total) => setForgetting(open => open ? { ...open, progress: { done, total } } : open))
      .catch(() => actions?.showToast(REMEMBER_FORGET_FAILED, 'error'))
      .finally(() => setForgetting(null));
  };
  // The need-you row's second line for one reason: the offer to remember, else the question asking an earlier answer again.
  const needYouSecondLine = (_reason: string, row: { readonly photos: number; readonly applying: boolean;
    readonly holds: (holdReason: string) => boolean; readonly again: (outcome: 'original' | 'omit') => void }) => {
    const offer = remembered.offers.find(entry => row.holds(entry.reason));
    if (offer) {
      const active = remembered.active.find(entry => entry.reason === offer.reason);
      return <Suspense fallback={null}><RememberLine choice={offer.override} photos={offer.photos} runs={offer.runs}
        state={rememberStates.get(rememberKey(offer)) ?? 'offered'} onRemember={() => rememberOffer(offer)}
        onForget={() => { if (active) startForget(active.fixId); }} /></Suspense>;
    }
    const asked = remembered.askAgain.find(entry => row.holds(entry.reason));
    return asked ? <Suspense fallback={null}><AskAgainLine outcome={asked.outcome} photos={row.photos} disabled={row.applying}
      onAgain={() => row.again(asked.outcome)} /></Suspense> : null;
  };
  const lookScope = useLookScope(project, resultRunJob?.plan.recipeId ?? null, photoResolvedStates);
  // The photos left alone as every count on the page reads them: still in the project and still with no result. The
  // record is add-only, so a photo removed since, or one a later run gave a result, stays in it; it is not left out.
  const leftAloneIds = useMemo(() => {
    const inProject = new Set(project.documents.map(ref => ref.id));
    const current = [...lookScope.leftAloneIds].filter(id => inProject.has(id) && (photoResolvedStates.get(id) ?? 'none') === 'none');
    return current.length === lookScope.leftAloneIds.size ? lookScope.leftAloneIds : new Set(current);
  }, [lookScope.leftAloneIds, project.documents, photoResolvedStates]);
  const exportableProjectDocuments = useMemo(
    () => sortDocuments(project.documents, docSort).filter(ref => ref.source.kind !== 'placeholder'),
    [project.documents, docSort],
  );
  const delivery = useCatalogueDelivery(project, exportableProjectDocuments, photoDecisions);
  const { overview, receipt: overviewReceipt } = useProjectOverview(project, photoLookSnapshot, delivery?.sameContent, delivery?.writtenByReceipt);
  const changedDelivery = useMemo(() => partitionChangedDelivery(delivery?.changed, overview), [delivery?.changed, overview]);
  const unsavedIds = useUnsavedProjectPhotoIds(project);
  const [destinationsOpen, setDestinationsOpen] = useState(false);
  const [destinationShownIds, setDestinationShownIds] = useState<ReadonlySet<string> | null>(null);
  const photoQuery = useProjectPhotoQuery(project.id, project.documents, docSort, initialCullQuery, photoResolvedStates, destinationShownIds ?? usualShownIds ?? leftAloneIds, changedDelivery.ids, overview.ids);
  const showingDestination = photoQuery.query.lookState === 'destination';
  useEffect(() => {
    // Both end together: the filter without its set, or the set after another look filter was chosen.
    if (showingDestination && !destinationShownIds) photoQuery.change({ lookState: 'any' });
    else if (!showingDestination && destinationShownIds) setDestinationShownIds(null);
  }, [showingDestination, destinationShownIds, photoQuery]);
  const shownStage = projectStageOfFilter(photoQuery.query.lookState);
  useEffect(() => {
    if (shownStage && overview.ids[shownStage].size === 0) photoQuery.change({ lookState: 'any' });
  }, [shownStage, overview.ids, photoQuery]);
  const showingChanged = photoQuery.query.lookState === 'changed-since-export';
  useEffect(() => {
    if (showingChanged && changedDelivery.ids.size === 0) photoQuery.change({ lookState: 'any' });
  }, [showingChanged, changedDelivery.ids.size, photoQuery]);
  const showingUsualChoice = photoQuery.query.lookState === 'usual-choice';
  useEffect(() => {
    // The narrowed grid ends with its set: nothing left to show, or the person chose another look filter.
    if (showingUsualChoice && (!usualShownIds || usualShownIds.size === 0)) { setUsualShownFix(null); photoQuery.change({ lookState: 'any' }); }
    else if (!showingUsualChoice && usualShownFix !== null) setUsualShownFix(null);
  }, [showingUsualChoice, usualShownIds, usualShownFix, photoQuery]);
  // "Show Them" narrows the grid to the left-alone photos; once none is left alone the filter has nothing to show.
  const showingLeftAlone = photoQuery.query.lookState === 'left-alone';
  useEffect(() => {
    // Only once the record has answered: on a return to the page the set is empty until then, and a saved Show Them
    // view would be lost on every editor visit.
    if (showingLeftAlone && lookScope.known && leftAloneIds.size === 0) photoQuery.change({ lookState: 'any' });
  }, [showingLeftAlone, lookScope.known, leftAloneIds, photoQuery]);
  const [removeRejectsOpen, setRemoveRejectsOpen] = useState(false);
  const [rejectRemovalProgress, setRejectRemovalProgress] = useState<{ done: number; total: number; stopping: boolean } | null>(null);
  const [rejectRemovalError, setRejectRemovalError] = useState<string | null>(null);
  const rejectRemovalStopRef = useRef(false);
  const removeRejectsCancelRef = useRef<HTMLButtonElement>(null);
  const [rejectRemovalResult, setRejectRemovalResult] = useState<RejectRemovalResult | null>(null);
  // --- IMP9 bulk ingest (pillar 1) + portable export (pillar 5) ---
  // The owner reserves picker/scan/drop preparation before its first await.
  // Only that owner may start or clear the later file-boundary ingest.
  const ingestOwnerRef = useRef<DetailIngestOwner | null>(null);
  const reportImportLeftRef = useRef<(owner: DetailIngestOwner, added: number) => void>(() => undefined);
  // The page may already be unmounting: the toast is raised after that commit, and never for a project that was deleted.
  reportImportLeftRef.current = (owner, added) => {
    if (!owner.left) return;
    owner.left = false;
    queueMicrotask(() => {
      const left = useLibraryStore.getState().projects.find(entry => entry.id === owner.projectId && entry.deletedAt === undefined);
      if (left) projectImportFeedback(() => actions?.showToast(projectIngestStoppedOnLeave(left.name, added), 'info'));
    });
  };
  const [localIngestPhase, setIngestPhase] = useState<'preparing' | 'adding' | 'stopping' | null>(null);
  const [localIngestProgress, setIngestProgress] = useState<CardIngestProgress | null>(null);
  const borrowedIngest = ingestOwnerRef.current?.projectId === project.id
    ? null
    : cardIngest?.current?.projectId === project.id ? cardIngest.current : null;
  const ingestPhase = borrowedIngest ? borrowedIngest.phase : localIngestPhase;
  const ingestProgress = borrowedIngest ? borrowedIngest.progress : localIngestProgress;
  // Stop aborts a prepared batch at file boundaries and discards unfinished
  // source preparation before it can begin writing.
  const [dragActive, setDragActive] = useState(false);
  const archiveExportTriggerRef = useRef<HTMLButtonElement>(null);
  const hotFolderOpenRef = useRef<(() => void) | null>(null);
  const scheduleOpenRef = useRef<(() => void) | null>(null);
  const hotFolderOpener = useMemo<ProjectMenuOpener>(() => ({ openRef: hotFolderOpenRef, menuTriggerRef: archiveExportTriggerRef }), []);
  const scheduleOpener = useMemo<ProjectMenuOpener>(() => ({ openRef: scheduleOpenRef, menuTriggerRef: archiveExportTriggerRef }), []);
  // Hidden multi-file <input> — the Safari/Firefox fallback for "Add files…"
  // (no File System Access picker), routing plain File objects to the snapshot path.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerProjectEpochRef = useRef(0);
  const filePickerIntentRef = useRef<{ projectEpoch: number; projectId: string } | null>(null);
  const detailBackRef = useRef<HTMLButtonElement>(null);
  // The screen focuses Back itself on entry; that focus must not open its tooltip (only hover or keyboard focus does).
  const [backTipOpen, setBackTipOpen] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<ProjectVersionRestoreTarget | null>(null);
  const [photoDetailsRefId, setPhotoDetailsRefId] = useState<string | null>(null);
  const mountedDetailsRef = useRef<string | null>(null);
  const [versionsPopover, setVersionsPopover] = useState<{ projectId: string; refId: string } | null>(null);
  const versionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [pendingVersionOpen, setPendingVersionOpen] = useState<
    | { kind: 'inspection'; refId: string }
    | { kind: 'restore'; refId: string; target: ProjectVersionRestoreTarget; resolve: (outcome: ProjectVersionViewOutcome) => void }
    | null
  >(null);
  const pendingVersionOpenRef = useRef(pendingVersionOpen);
  pendingVersionOpenRef.current = pendingVersionOpen;
  const restoreVisitRef = useRef<{ target: ProjectVersionRestoreTarget; expected: RestoreProjectDocumentVersionExpectationV1; trigger: HTMLButtonElement | null;
    active: boolean; focusOwner?: Element | null; reviewTarget?: VersionReviewTarget } | null>(null);
  const [flattenedAddPending, setFlattenedAddPending] = useState<{
    document: EditorDocument;
    documentId: string;
    projectId: string;
    revision: number;
  } | null>(null);

  const rollup = useMemo(() => projectRollup(project), [project]);
  const hasProductMatches = useMemo(
    () => project.documents.some(ref => projectPhotoProductLabel(ref) !== null),
    [project.documents],
  );

  const triageView = useProjectTriageStore(state => state.view);
  const triageResult = triageView?.projectId === project.id && triageView.createdAt === project.createdAt && triageView.phase === 'ready' ? triageView.result : null;
  const triageReasons = useMemo(() => new Map(triageResult?.photos.map(photo => [photo.id, photo.reason]) ?? []), [triageResult]);
  // A triage result lists picks in its own order; one id index keeps the projection linear for a 5,000-photo project.
  const visibleDocuments = useMemo(() => {
    if (!triageResult || triageResult.request.kind === 'eyes') return photoQuery.visibleDocuments;
    // "Which ones" has no ranking to show: its finds keep the grid's order, so "the first one" stays the first one.
    if (triageResult.request.kind === 'dark' || triageResult.request.kind === 'bright' || triageResult.request.kind === 'blur') {
      const found = new Set(triageResult.photos.map(pick => pick.id));
      return photoQuery.visibleDocuments.filter(ref => found.has(ref.id));
    }
    const shownById = new Map<string, LibraryDocumentRef>();
    for (const photo of photoQuery.visibleDocuments) if (!shownById.has(photo.id)) shownById.set(photo.id, photo);
    return triageResult.photos.flatMap(pick => { const ref = shownById.get(pick.id); return ref ? [ref] : []; });
  }, [triageResult, photoQuery.visibleDocuments]);
  // What the grid would show under another query, counted inside the same triage list `visibleDocuments` keeps to.
  const matchingPhotos = photoQuery.matching;
  const countPhotos = useCallback((query: ProjectPhotoQuery) => {
    const matching = matchingPhotos(query);
    if (!triageResult || triageResult.request.kind === 'eyes') return matching.length;
    const listed = new Set(triageResult.photos.map(photo => photo.id));
    return matching.filter(ref => listed.has(ref.id)).length;
  }, [matchingPhotos, triageResult]);
  // With a filter on, Cull takes only the shown photos; the button says how many.
  const cullFilterOn = projectPhotoQueryActive(photoQuery.query);
  const cullLabel = cullFilterOn ? PROJECT_DETAIL_COPY.cullShown(visibleDocuments.length) : 'Cull';
  // After a Look run the grid is the result: photos that need the person pinned first, then the ready ones, then the
  // rest. A triage pick list keeps its own order. `gridDocuments` is the order the page shows (and ranges select over).
  const resultRunOrdinal = useProjectResultRunOrdinal(project.id);
  const resultRunId = resultRunJob?.id ?? null;
  const projectRecordView = useProjectRecord(project, resultRunId);
  // Which ready results may join Keep N: a result waiting for its spot check, or one the record says not to join, waits.
  const [spotCheckVersion, setSpotCheckVersion] = useState(0);
  const keepJoin = useKeepJoin(project, resultRunId, spotCheckVersion);
  // The run's photos by ordinal, stable while the run's targets are the same.
  const resultRunTargetKey = (resultRunJob?.plan.projectMethod?.targets ?? []).map(target => target.documentRefId).join('\n');
  const resultRunTargetIds = useMemo(() => resultRunTargetKey ? resultRunTargetKey.split('\n') : NO_TARGET_IDS, [resultRunTargetKey]);
  const projectDocumentsById = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const projectPhotoOf = useCallback((id: string) => projectDocumentsById.get(id), [projectDocumentsById]);
  // "Not This One": a Review Hold set from the grid, which Keep already skips; the record row is written behind it.
  const setAside = useSetAside({ project, jobId: resultRunId, targetIds: resultRunTargetIds, photoOf: projectPhotoOf,
    states: photoResolvedStates, ownStates: photoLookStates, evidence: projectRecordView.evidence });
  const spotChecks = useSpotCheckCounts({ project, jobId: resultRunId, evidence: projectRecordView.evidence, version: spotCheckVersion });
  const [resultWalk, setResultWalk] = useState<ResultWalkOpen | null>(null);
  // Away: the watched folder, the person's tick for it, re-shot files, room and when the person left this project.
  const watched = useWatchedFolder(project.id);
  const recheckWatched = useCallback(() => recheckWatchedFolder(project.id), [project.id]);
  const unattendedTick = useUnattendedTick({ projectId: project.id, projectCreatedAt: project.createdAt }, watched?.grantId ?? null,
    watchedFolderIdentity, recheckWatched);
  const reshots = useReshots(project);
  const reshotOutcome = useReshotOutcome(project.id);
  const modelAsk = useObjectModelAsk();
  // A Not Now to the look model's download holds for this visit only.
  useEffect(() => () => endObjectModelVisit(project.id), [project.id]);
  // The folder does not look again by itself, so photos that waited for the look model would sit once it is here.
  const modelWasMissing = useRef(false);
  useEffect(() => {
    if (modelAsk.state === 'on-device' && modelWasMissing.current) recheckWatched();
    if (modelAsk.state !== 'unknown') modelWasMissing.current = modelAsk.state !== 'on-device';
  }, [modelAsk.state, recheckWatched]);
  const away = useAwayStamp(project.id);
  // The page's last Keep, for the kept-files line: which photos, and whether it was Keep and Save.
  const [lastKeep, setLastKeep] = useState<{ readonly ids: readonly string[]; readonly saving: boolean } | null>(null);
  // A run nobody started that has ended gets its run-ended row while the page is open (the record says it ran unseen).
  const projectJobsKey = useAutomationJobsStore(state => JSON.stringify(state.jobs
    .filter(job => job.plan.target.kind === 'project' && job.plan.target.projectId === project.id)
    .map(job => ({ id: job.id, status: job.status, updatedAt: job.updatedAt }))));
  useEffect(() => {
    const jobs = JSON.parse(projectJobsKey) as { id: string; status: string; updatedAt: number }[];
    if (!jobs.length) return;
    void settleUnattendedRuns({ projectId: project.id, projectCreatedAt: project.createdAt }, jobs, () => document.hasFocus());
  }, [projectJobsKey, project.id, project.createdAt]);
  // The run's ready drafts by ordinal, as one stable array: the full-size pass restarts only when a new one appears.
  const readyOrdinalKey = (resultRunJob?.plan.projectMethod?.targets ?? [])
    .flatMap((target, ordinal) => photoResolvedStates.get(target.documentRefId) === 'ready' ? [ordinal] : []).join(',');
  const readyOrdinals = useMemo(() => readyOrdinalKey ? readyOrdinalKey.split(',').map(Number) : NO_ORDINALS, [readyOrdinalKey]);
  // Keep's look rule for the whole run, read once per run and whenever the saved looks change: drafts Keep would
  // refuse are neither measured nor counted as ready. Until it answers, the pass waits.
  const resultRunPlan = useRef(resultRunJob?.plan);
  resultRunPlan.current = resultRunJob?.plan;
  const [runLookRefusal, setRunLookRefusal] = useState<{ readonly jobId: string; readonly refused: boolean } | null>(null);
  const savedLooksSignal = waitingInputs?.looks;
  useEffect(() => {
    const plan = resultRunPlan.current;
    if (!resultRunId || !plan) return undefined;
    let live = true;
    void import('@/lib/automation/project/jobs/projectMethodKeep')
      .then(({ projectMethodRunLookRefusal }) => projectMethodRunLookRefusal(plan))
      .then(refusal => refusal !== null, () => true)
      .then(refused => { if (live) setRunLookRefusal({ jobId: resultRunId, refused }); });
    return () => { live = false; };
  }, [resultRunId, savedLooksSignal]);
  const runLookKnown = runLookRefusal?.jobId === resultRunId;
  const fullSize = useProjectFullSizePass(project, resultRunJob, readyOrdinals, {
    recordPassed: projectRecordView.recordMeasured,
    measuredBefore: measuredAtFullSize,
  }, {
    // The Looks dialog (Review and its Keep) or the band's own Keep All measure their photos themselves.
    paused: !runLookKnown || methodsOpen !== null || keepingReady !== null || resultWalk !== null,
    lookChanged: runLookKnown && runLookRefusal.refused,
  });
  // Keep N's one list: what the full-size pass passed (or every ready draft), less what may not join yet.
  const keepSource = useMemo(() => joinable([...fullSize.keepAllOrdinals ?? readyOrdinals], keepJoin), [fullSize.keepAllOrdinals, readyOrdinals, keepJoin]);
  // A project Ask set paints its drafts on this grid while the page is on screen (askSetGridBridge); it takes the
  // grid's result seat ahead of a finished look run, which comes back once the set is kept or discarded.
  useEffect(() => triageResult ? undefined : hostAskSetGrid(project.id), [project.id, triageResult]);
  // Ask numbers its photos as this grid shows them, and offers a filter's photos as a choice.
  const shownPhotoIds = useMemo(() => visibleDocuments.map(ref => ref.id), [visibleDocuments]);
  useEffect(() => { publishShownGridPhotos(project.id, shownPhotoIds); }, [project.id, shownPhotoIds]);
  useEffect(() => () => publishShownGridPhotos(project.id, null), [project.id]);
  const askGridBridge = useSyncExternalStore(subscribeAskSetGrid, askSetGridSnapshot, askSetGridSnapshot);
  const askSet = triageResult ? null : askSetGridFor(project.id, askGridBridge);
  const askResults = triageResult ? null : askSetGridResultsFor(project.id, askGridBridge);
  // Kept photos go after the drafts. During a Keep All they stay where they are, so no tile moves once per photo.
  const askOrderResults = useRef(askResults);
  if (!(askSet?.keepingAll || askSet?.undoingAll) || !askResults) askOrderResults.current = askResults;
  const askOrderFrom = askOrderResults.current;
  // The project whose look proposal is folded: Ask drafts on the grid fold it, until Show or until the drafts are
  // gone (kept or discarded), when it opens again by itself. It used to stay folded for good after a Discard.
  const [lookFoldedFor, setLookFoldedFor] = useState<string | null>(null);
  const askedHere = askSet !== null || askGridBridge.live === project.id;
  // Which photos of the set the grid shows: all, or those with one reason to look at them. A chip without photos left shows all.
  const askGroups = useMemo(() => askResults ? askSetDoubtGroups(askResults.byRef.values()) : [], [askResults]);
  const [askShown, setAskShown] = useState<AskSetShow>('all');
  useEffect(() => { if (!askedHere) { setAskShown('all'); aimAskSet(null); } }, [askedHere]);
  useEffect(() => () => aimAskSet(null), [project.id]);
  const askShow: AskSetShow = askShown === 'check' ? (askGroups.some(group => group.kind !== 'set-aside') ? 'check' : 'all') : askGroups.some(group => group.kind === askShown) ? askShown : 'all';
  useEffect(() => { setLookFoldedFor(askedHere ? project.id : null); }, [askedHere, project.id]);
  const lookFolded = lookFoldedFor === project.id;
  const resultGrid = useMemo(() => {
    if (triageResult) return null;
    if (askSet && askOrderFrom) {
      const askOrder = askSetGridOrder(visibleDocuments, ref => ref.id, askSet.tiles, askOrderFrom, askSet.preparing);
      if (resultGridShown(askOrder)) return askSetOnly(askOrder, ref => ref.id, askOrderFrom, askShow);
    }
    const order = resultGridOrder({ photos: visibleDocuments, idOf: ref => ref.id, states: photoResolvedStates, runOrdinal: resultRunOrdinal });
    if (!resultGridShown(order)) return null;
    // Results a remembered choice made come first among the ready ones; the first row still takes its spot checks out.
    const ready = usualChoiceFirst(order.ready, ref => ref.id, remembered.touchedRefIds);
    return ready === order.ready ? order : { ...order, ready, order: [...order.pinned, ...ready, ...order.rest] };
  }, [triageResult, visibleDocuments, photoResolvedStates, resultRunOrdinal, askSet, askOrderFrom, askShow, remembered.touchedRefIds]);
  const gridDocuments = resultGrid?.order ?? visibleDocuments;
  const nameNumbers = useMemo(() => sameNameNumbers(gridDocuments), [gridDocuments]);
  const resultPinned = resultGrid?.pinned ?? NO_DOCUMENTS;
  const beingRedone = usePhotosBeingRedone(state => state.ids);
  // Once the need-you row has shown for a run it stays mounted for that run: its sentence and Undo for the last
  // decision (Use Originals, Leave Out) must outlive the photos that decision took off the row.
  const [needYouRunShown, setNeedYouRunShown] = useState<string | null>(null);
  useEffect(() => { if (resultRunId && resultPinned.length > 0) setNeedYouRunShown(resultRunId); }, [resultRunId, resultPinned.length]);
  const needYouMounted = resultPinned.length > 0 || (resultRunId !== null && needYouRunShown === resultRunId);
  // The results to look at first: the record's first-row policy picks them from the run; the page only draws them.
  const visibleById = useMemo(() => new Map(visibleDocuments.map(ref => [ref.id, ref])), [visibleDocuments]);
  const firstRow = useFirstRow({
    jobId: resultRunId, defined: resultGrid !== null && !askedHere && resultRunJob != null && !projectMethodReviewIsLive(resultRunJob),
    targetIds: resultRunTargetIds, photoOf: id => visibleById.get(id), states: photoResolvedStates, evidence: projectRecordView.evidence, counted: keepJoin.status === 'ready' ? keepJoin.counted : undefined,
  });
  // The windowed grid holds everything below the pinned row and the first row.
  const windowedDocuments = useMemo(() => resultGrid
    ? [...firstRow.rowIds.size ? resultGrid.ready.filter(ref => !firstRow.rowIds.has(ref.id)) : resultGrid.ready, ...resultGrid.rest]
    : visibleDocuments, [resultGrid, visibleDocuments, firstRow.rowIds]);
  // Only some rows are mounted, so each tile says its own place and the full count to a screen reader.
  const gridId = useId();
  const isResultReady = useCallback((id: string) => photoResolvedStates.get(id) === 'ready', [photoResolvedStates]);
  /**
   * Opens the look-through on the first row's walk (or, with `rest`, on the ready results not yet looked at). Returns
   * false, and opens nothing, while the plan is unknown or no stop is left.
   */
  const openResultWalk = (open: { readonly at: string | null; readonly rest?: boolean; readonly opener: HTMLElement | null }): boolean => {
    const plan = firstRow.plan;
    if (!plan || !resultRunId || !resultRunJob || !actions || methodsOpen !== null) return false;
    const stops = open.rest
      ? restStops(plan, resultRunTargetIds, isResultReady, spotChecks.view?.lookedResultIds ?? NO_LOOKED, resultRunId)
      : walkStops(plan, resultRunTargetIds, isResultReady, reason => FIRST_ROW_COPY.captions[reason]);
    if (!stops.length) return false;
    setResultWalk({ at: open.at, stops, opener: open.opener });
    return true;
  };
  // Two raster pools are never alive at once: the Looks dialog closes the look-through.
  useEffect(() => { if (methodsOpen !== null) setResultWalk(null); }, [methodsOpen]);
  const [showOriginals, setShowOriginals] = useState(false);
  const holdingOriginals = showOriginals && resultGrid !== null;
  // Holding B flips the whole grid to its originals while results are on it, like the band's Before.
  const resultsOnGrid = resultGrid !== null;
  useEffect(() => {
    if (!resultsOnGrid) return undefined;
    const down = (event: KeyboardEvent) => { if (resultBeforeKey(event)) setShowOriginals(true); };
    const up = (event: KeyboardEvent) => { if (event.key === 'b' || event.key === 'B') setShowOriginals(false); };
    const release = () => setShowOriginals(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', release); setShowOriginals(false); };
  }, [resultsOnGrid]);
  const batchExport = useProjectBatchExportWorkflow('detail', project.id);
  const batchExportReview = useProjectBatchExportReview(project.id, project.name);
  const familyUndoPort = useRef<ProductFamilyUndoPort>(null);
  const familyFocusPort = useRef<ProductFamilyFocusPort>(null);
  const noStatusRow = useRef(false);
  const selection = useProjectDocumentSelection(project.id, project.documents, {
    claim: quick => {
      if (documentWorkRef.current) return false;
      if (quick) beginQuickWork();
      else setWorking(true);
      return true;
    },
    release: () => setWorking(false),
    busy: () => documentWorkRef.current,
    families: familyUndoPort, notify: actions?.showToast,
    undoElsewhere: () => askSet && askResults && askResults.kept > 0 ? ASK_SET_GRID_COPY.undoByNumber(askSet.tiles.length, askSet.undoAllCount) : resultRunTargetIds.some(id => photoResolvedStates.get(id) === 'kept') ? PROJECT_DOCUMENT_SELECTION_COPY.undoKeepInReview : null,
    noticeCard: () => noStatusRow.current ? actions?.showToast ?? null : null,
  });
  const archive = useProjectArchiveWorkflow(project.id, project.createdAt, {
    reserveWork: selection.reserveWork,
    showFailure: message => actions?.showToast(message, 'error'),
  });
  const exportBusy = archive.busy;
  const ArchiveReceiptBody = archive.presentation?.kind === 'details' ? archive.presentation.Body : null;
  const archiveRecoveryAvailable = hosted.enabled && Boolean(hosted.grant) && Boolean(hosted.userId) && Boolean(getProjectSyncBackend());
  const subset = useProjectSubsetWorkflow(project.id, selection.reserveWork);
  const SubsetDialog = subset.DialogComponent;
  const collectionAppend = useProjectCollectionAppendWorkflow(project.id, selection.reserveWork);
  const CollectionAppendBody = collectionAppend.Body;
  const snapshotProjectId = project.id;
  const snapshotOpen = useProjectSnapshotOpenWorkflow(snapshotProjectId, {
    reserve: selection.reserveWork,
    openTab: target => actions ? openProjectPhotoTab({ id: snapshotProjectId, createdAt: project.createdAt }, target.id, actions) : null,
    open: async target => {
      if (!actions) return { opened: false, reason: PROJECT_SNAPSHOT_OPEN_COPY.refused };
      if (target.tileDocumentId) return actions.openLibrarySnapshotInTab(target.tileDocumentId, target.title, { preserveHubOnOpen: true });
      const ref = useLibraryStore.getState().projects.find(item => item.id === snapshotProjectId)?.documents.find(item => item.id === target.id);
      if (!ref || !isAnyLinkedSource(ref.source)) return { opened: false, reason: PROJECT_SNAPSHOT_OPEN_COPY.refused };
      const file = await resolveProjectDocumentFile(ref);
      if (!file) return { opened: false, reason: PROJECT_SNAPSHOT_OPEN_COPY.refused };
      const result = await actions.openFileByMode(file, 'open', { preserveHubOnOpen: true, interactiveOpenFromHub: true }, linkedFileHandle(ref.source));
      return result.opened ? { opened: true, fidelity: 'editable' } : { opened: false, reason: PROJECT_SNAPSHOT_OPEN_COPY.refused };
    },
    linked: async (target, documentId) => {
      rememberProjectDocumentLink(documentId, { projectId: snapshotProjectId, refId: target.id,
        revisionAtOpen: useEditorStore.getState().document?.revision, tileDocumentIdAtOpen: target.tileDocumentId ?? undefined,
        projectCreatedAt: project.createdAt, head: { tileDocumentId: target.tileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null } });
      await useLibraryStore.getState().touchProjectOpened(snapshotProjectId, target.id);
    },
  });
  const SnapshotOpenBody = snapshotOpen.view?.Body;
  const sourceRecoveryTriggerRef = useRef<HTMLButtonElement>(null);
  const sourceRecovery = useProjectSourceRecoveryWorkflow(project.id, hosted.userId, hosted.enabled && Boolean(hosted.grant), selection.reserveWork,
    (documentId, tileDocumentId) => {
      if (documentWorkRef.current || !selection.isCurrentView()) return;
      const currentProject = useLibraryStore.getState().projects.find(candidate => candidate.id === project.id);
      const ref = currentProject?.documents.find(candidate => candidate.id === documentId);
      if (currentProject && ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === tileDocumentId) {
        void handleOpenDocument(ref, currentProject);
      }
    });
  const SourceRecoveryBody = sourceRecovery.presentation?.Body;
  const inspectionRequest = useSyncExternalStore(subscribeProjectVersionInspectionRequest, getProjectVersionInspectionRequest);
  const [versionInspectionNotice, setVersionInspectionNotice] = useState<string | null>(null);
  const isCurrentSelectionView = selection.isCurrentView;
  const visibleSelectedCount = visibleDocuments.filter(ref => selection.ids.has(ref.id)).length;
  const retirePendingVersionOpen = (outcome: Exclude<ProjectVersionViewOutcome, 'shown'> = 'unavailable') => {
    const pending = pendingVersionOpenRef.current;
    if (!pending) return;
    pendingVersionOpenRef.current = null;
    setPendingVersionOpen(null);
    if (pending.kind === 'restore') pending.resolve(outcome);
  };
  useLayoutEffect(() => {
    const projectId = project.id;
    retirePendingVersionOpen();
    restoreVisitRef.current = null;
    versionsTriggerRef.current = null;
    setRestoreTarget(null); setPhotoDetailsRefId(null); setVersionsPopover(null); setVersionInspectionNotice(null);
    const unsubscribe = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection === 'projects' && next.hubProjectId === projectId && next.cullRequest === null && next.projectAutomationProjectId === null
        && previous.hubSection === 'projects' && previous.hubProjectId === projectId && previous.cullRequest === null && previous.projectAutomationProjectId === null) return;
      retirePendingVersionOpen();
      restoreVisitRef.current = null;
      versionsTriggerRef.current = null;
      setRestoreTarget(null); setPhotoDetailsRefId(null); setVersionsPopover(null); setVersionInspectionNotice(null);
    });
    return () => { retirePendingVersionOpen(); restoreVisitRef.current = null; versionsTriggerRef.current = null; unsubscribe(); };
  }, [project.id]);
  useLayoutEffect(() => {
    const visit = restoreVisitRef.current;
    if (!visit || visit.active || restoreTarget !== null || working) return;
    restoreVisitRef.current = null;
    if (!('focusOwner' in visit) || !isCurrentSelectionView() || !visit.trigger?.isConnected || visit.trigger.disabled) return;
    const document = visit.trigger.ownerDocument;
    if (document.activeElement === visit.focusOwner || document.activeElement === document.body) visit.trigger.focus();
  }, [restoreTarget, working, isCurrentSelectionView]);
  const versionReview = useProjectVersionReviewWorkflow(project.id, {
    reserve: selection.reserveWork,
    open: resolved => { void handleOpenVersionCopy(resolved.ref, resolved.version, resolved.description, resolved.project); },
    restore: (resolved, target) => beginRestoreVersion(resolved.ref, resolved.version, resolved.description, target),
  });
  const VersionReviewBody = versionReview.view?.Body;
  const [versionReviewFooterHost, setVersionReviewFooterHost] = useState<HTMLDivElement | null>(null);
  const productList = useProjectProductListWorkflow(project, working || ingestPhase !== null, selection.reserveWork,
    change => void selection.undoMarks(change), selection.focusPhotos, selection.selectIds);
  const pageCovered = versionReview.view !== null || snapshotOpen.view !== null || sourceRecovery.presentation !== null || subset.view !== null || collectionAppend.view !== null || exportBusy || deleteOpen
    || removeTarget !== null || cloudDialogOpen || removeRejectsOpen || archive.presentation !== null
    || rejectRemovalResult !== null || selection.removal !== null || duplicatesOpen || consistencyOpen || productList.open;
  const versionInspectionBlocked = pageCovered || ingestPhase !== null;
  // Products takes the photo grid's place for this visit; which project it is open for is kept, so another project opens on its photos.
  const [productsOpenFor, setProductsOpenFor] = useState<string | null>(null);
  const productsOpen = productsOpenFor === project.id && project.documents.length > 0;
  const tileCull = useProjectTileCullWorkflow({
    projectId: project.id, shown: gridDocuments, query: photoQuery.query, sort: docSort, reset: photoQuery.resetVersion,
    modal: productsOpen || versionInspectionBlocked || restoreTarget !== null || flattenedAddPending !== null || versionsPopover !== null,
    busy: working, reserve: selection.reserveWork, isCurrentView: selection.isCurrentView, filterRef: photoQuery.titleInputRef,
  });
  // A control that takes itself away when pressed (Not This One, Put Back, Use Originals, a finished Keep) leaves focus on the page, not on <body>.
  useLostFocusLanding(tileCull.paneRef);
  const photoRename = useProjectPhotoRename(project, selection.reserveWork, selection.undoMarks, selection.focusPhotos);
  const gridMetadata = useProjectGridMetadata(project.id, selection.reserveTurn);
  const rejectDocuments = useMemo(
    () => project.documents.filter((ref) => documentFlag(ref) === 'reject'),
    [project.documents],
  );
  const selectionBarVisible = selection.enabled || selection.ids.size > 0 || selection.inspecting;
  const offerRemoveRejects = photoQuery.query.flag === 'reject' && rejectDocuments.length > 0;
  const shownBarVisible = !selectionBarVisible && !productsOpen && photoQuery.active && (visibleDocuments.length > 0 || offerRemoveRejects);
  const floatingBarVisible = selectionBarVisible || shownBarVisible;
  const rateGridPhoto = (ref: LibraryDocumentRef, value: number | null) => {
    if (selection.ids.has(ref.id) && selection.ids.size > 1) selection.run({ kind: 'rating', value }, captureSelectedDocuments());
    else gridMetadata.rate(ref.id, value);
  };
  const flagGridPhoto = (ref: LibraryDocumentRef, value: 'pick' | 'reject' | null) => {
    if (selection.ids.has(ref.id) && selection.ids.size > 1) selection.run({ kind: 'flag', value }, captureSelectedDocuments());
    else gridMetadata.flag(ref.id, value);
  };
  const grid = useProjectGridInteraction({
    projectId: project.id, documents: project.documents, shown: windowedDocuments, allShown: gridDocuments,
    contentReady: photoLookSnapshot.status !== 'loading' && (!showingLeftAlone || lookScope.known),
    reset: photoQuery.resetVersion, renameOpen: photoRename.open,
    reasons: triageReasons, selected: selection.ids, pane: tileCull.paneRef, floatingBarVisible,
    busy: working || productsOpen || versionInspectionBlocked || restoreTarget !== null || photoRename.open,
    savingMarks: () => selection.savingMarks() && !(versionInspectionBlocked || restoreTarget !== null || photoRename.open),
    select: selection.selectOnly, selecting: selection.enabled, toggle: selection.toggle,
    selectRange: (id, shown, origin) => selection.selectRange(id, shown, false, origin), selectedPhotos: () => captureSelectedDocuments(),
    focusGrouped: (id, block) => familyFocusPort.current?.focusPhoto(id, block) ?? false,
    open: (ref, opener) => openGridPhoto(ref, opener, true),
    rename: photoRename.begin,
    rate: rateGridPhoto,
    flag: flagGridPhoto,
    remove: photos => { selection.requestRemoval(captureProjectDocumentTargets(photos)); },
  });
  const marqueeRef = useProjectGridMarquee({
    // While Ask's drafts are on the grid a tick means Keep All includes the photo, so a box must not appear to change it.
    pane: tileCull.paneRef, enabled: !working && !productsOpen && !grid.scope.groupSimilarShots && askResults === null, selecting: selection.enabled, selected: selection.ids,
    photosInBox: box => (grid.scope.groupByProduct ? familyFocusPort.current?.photosInBox(box) : grid.photosInBox(box)) ?? [],
    select: selection.replace,
  });
  const undoCovered = pageCovered || ingestPhase === 'preparing' || restoreTarget !== null || photoRename.open; // while photos arrive Undo answers
  useProjectGridUndo({
    covered: undoCovered,
    isCurrentView: selection.isCurrentView, undoNewest: () => void selection.undoMarks(), redoNewest: () => void selection.redoMarks(),
    onSelectAllShown: () => { if (!working && !productsOpen) selection.selectShown(visibleDocuments); },
    onInvertShown: () => { if (!working && !productsOpen) selection.invertShown(visibleDocuments); },
    onEnterPhotos: () => {
      const target = tileCull.paneRef.current?.querySelector<HTMLElement>(
        ':is([data-project-doc-grid], [data-project-families-grid]) [data-project-photo-target][tabindex="0"]');
      const id = target?.dataset.projectPhotoTarget;
      if (!target || id === undefined) return false;
      target.focus();
      if (!working && !selection.enabled && selection.ids.size === 0) selection.selectOnly(id);
      return true;
    },
  });
  const undoPorts = useRef<Pick<ProjectUndoMenu, 'undo' | 'redo'>>({ undo: async () => false, redo: async () => false });
  undoPorts.current = { undo: words => selection.undoMarks(undefined, words), redo: words => selection.redoMarks(words) };
  // Edit's Undo and Redo for this page; Cull covers the page and has its own.
  useEffect(() => (culling ? undefined : publishProjectUndoMenu({ projectId: project.id, createdAt: project.createdAt, busy: undoCovered, undo: words => undoPorts.current.undo(words), redo: words => undoPorts.current.redo(words) })),
    [culling, project.createdAt, project.id, undoCovered]);
  const idlePhotoPrep = useRef<import('@/lib/library/projectPhotoPrepScheduler').ProjectIdlePrep | null>(null);
  const latestPrepView = useRef({ project, visible: grid.window.items });
  const methodJobActive = useAutomationJobsStore(state => Boolean(activeProjectMethodRun(state.jobs, project.id)));
  const showingHub = useEditorStore(state => state.hubOpen);
  // The suggested look tries its samples on this device; background prep would take the same cores.
  const [lookTrying, setLookTrying] = useState(false);
  const prepBlocked = !showingHub || working || dragActive || ingestPhase !== null || methodsOpen !== null
    || methodJobActive || lookTrying || keepingReady !== null || fullSize.pendingPhotoIds.size > 0;
  const canStartPrep = !prepBlocked && project.documents.length > 0;
  useLayoutEffect(() => {
    latestPrepView.current = { project, visible: grid.window.items };
    idlePhotoPrep.current?.setBlocked(!canStartPrep);
  }, [project, grid.window.items, canStartPrep]);
  useLayoutEffect(() => () => {
    idlePhotoPrep.current?.stop();
    idlePhotoPrep.current = null;
  }, [project.id, project.createdAt]);
  // Keep replaces its photos' heads: the pass starts over after it, so the kept photos are measured again.
  useLayoutEffect(() => {
    if (!keepingDrafts) return;
    idlePhotoPrep.current?.stop();
    idlePhotoPrep.current = null;
  }, [keepingDrafts]);
  useEffect(() => {
    if (!canStartPrep || idlePhotoPrep.current || typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return;
    let disposed = false;
    const input = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    let timer: ReturnType<typeof setTimeout>;
    const start = () => {
      input.forEach(type => document.removeEventListener(type, waitForQuiet, true));
      void import('@/lib/library/projectPhotoPrepScheduler').then(({ startProjectIdlePrep }) => {
        if (disposed) return;
        idlePhotoPrep.current = startProjectIdlePrep(latestPrepView.current.project, {
          visiblePhotoIds: () => latestPrepView.current.visible.map(ref => ref.id),
          viewPhoto: id => latestPrepView.current.project.documents.find(ref => ref.id === id),
        });
      }).catch(() => undefined);
    };
    const waitForQuiet = () => { clearTimeout(timer); timer = setTimeout(start, 500); };
    input.forEach(type => document.addEventListener(type, waitForQuiet, { capture: true, passive: true }));
    waitForQuiet();
    return () => {
      disposed = true;
      clearTimeout(timer);
      input.forEach(type => document.removeEventListener(type, waitForQuiet, true));
    };
  }, [canStartPrep, project.id, project.createdAt]);

  const revealGridPhoto = grid.revealPhoto;
  const photoQueryChangeRef = useRef(photoQuery.change);
  photoQueryChangeRef.current = photoQuery.change;
  // Cull covers the page and takes its focus, and its marks can take photos out of the view: what the page looked like
  // when it opened says which tile, or which neighbour, focus returns to.
  const cullOriginRef = useRef<{ opener: Element | null; spot: ProjectTileSpot | null; groups: readonly (readonly string[])[] } | null>(null);
  const cullReturn = useRef({ capture: () => undefined as void, finish: (_photoId: string | null) => undefined as void });
  cullReturn.current = {
    capture: () => {
      cullOriginRef.current = { opener: document.activeElement, spot: lastProjectTileSpot(tileCull.paneRef.current),
        groups: (grid.scope.groupByProduct ? familyFocusPort.current?.groups() : null) ?? [gridDocuments.map(ref => ref.id)] };
    },
    finish: photoId => {
      const origin = cullOriginRef.current;
      cullOriginRef.current = null;
      const page = tileCull.paneRef.current;
      if (!page || !selection.isCurrentView()) return;
      if (!projectFocusUnclaimed(page)) {
        if (photoId !== null) revealGridPhoto(photoId, 'center');
        return;
      }
      const shown = new Set(gridDocuments.map(ref => ref.id));
      const id = photoId === null || shown.has(photoId) ? photoId : nearestShownPhoto(origin?.groups ?? [], photoId, other => shown.has(other));
      if (id !== null && grid.returnToPhoto(id, origin?.spot?.id === id ? origin.spot : null, 'center')) return;
      if (origin?.opener instanceof HTMLElement && page.contains(origin.opener)) origin.opener.focus({ preventScroll: true });
      if (projectFocusUnclaimed(page)) projectPageLanding(page)?.focus({ preventScroll: true });
    },
  };
  useLayoutEffect(() => { if (culling) cullReturn.current.capture(); }, [culling]);
  useEffect(() => {
    if (culling) return;
    const exit = cullExitAction?.projectId === project.id ? cullExitAction : null;
    if (!exit && !cullOriginRef.current) return;
    if (exit) useLibraryStore.getState().clearCullExitAction();
    if (exit?.kind === 'filter-flag') photoQueryChangeRef.current({ flag: exit.flag });
    cullReturn.current.finish(exit?.kind === 'reveal' ? exit.photoId : null);
  }, [cullExitAction, culling, project.id]);
  const groupedOrderRef = useRef<readonly LibraryDocumentRef[] | null>(null);
  // Save & Next Photo in the editor walks this order. By Product and Similar shots report their own once drawn.
  useEffect(() => { rememberProjectShownOrder(project, ((grid.scope.groupByProduct || grid.scope.groupSimilarShots) ? groupedOrderRef.current : null) ?? gridDocuments); },
    [project, gridDocuments, grid.scope.groupByProduct, grid.scope.groupSimilarShots]);
  const openSessionBlocked = working || versionInspectionBlocked || restoreTarget !== null
    || flattenedAddPending !== null || versionsPopover !== null;
  const openSession = useProjectOpenSessionWorkflow({
    project, liveDocument: activeDocument, actions, blocked: openSessionBlocked,
    reserve: selection.reserveWork, isCurrentView: selection.isCurrentView,
  });
  useProjectEditingSession(project, openSession.sessions);
  const pendingOpenAfterExportRef = useRef<{ ref: LibraryDocumentRef; opener: HTMLButtonElement; set: boolean } | null>(null);
  const openGridPhotoNow = (ref: LibraryDocumentRef, opener: HTMLButtonElement, set: boolean) => {
    if (set) {
      if (!actions || documentWorkRef.current || !selection.isCurrentView() || versionInspectionBlocked || restoreTarget !== null) return;
      const ids = captureSelectedDocuments().map(item => item.id);
      const captured = new Set(ids);
      for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
      snapshotOpen.begin(ids, opener);
      return;
    }
    // The grid opens the same session it uses for the photo's live appearance.
    const shown = editSession(ref);
    const target = openSession.sessions.get(ref.id)?.find(session => session.tabId === shown?.tabId);
    if (target) openSession.begin([target], opener);
    else void handleOpenDocument(ref);
  };
  useEffect(() => {
    pendingOpenAfterExportRef.current = null;
  }, [project.id]);
  useEffect(() => {
    if (working || !pendingOpenAfterExportRef.current) return;
    const pending = pendingOpenAfterExportRef.current;
    pendingOpenAfterExportRef.current = null;
    openGridPhotoNow(pending.ref, pending.opener, pending.set);
  });
  const openGridPhoto = (ref: LibraryDocumentRef, opener: HTMLButtonElement, withSelection = false) => {
    if (ref.source.kind === 'placeholder') return;
    const set = withSelection && selection.ids.size > 1 && selection.ids.has(ref.id);
    // A first-row tile opens the look-through on that result, at full size, instead of the editor.
    if (!set && firstRow.rowIds.has(ref.id) && openResultWalk({ at: ref.id, opener })) return;
    // With no export running the guard proceeds at once and the open behaves as before; only an open
    // that waited on Stop and Leave is held until the stopping export lets go of the page.
    let asked = false;
    guardExportDeparture(() => {
      if (asked && documentWorkRef.current) pendingOpenAfterExportRef.current = { ref, opener, set };
      else openGridPhotoNow(ref, opener, set);
    });
    asked = true;
  };
  /** What the bar's Open starts from: the photo selected, or any of several, which then open together. */
  const openableSelected = (selection.ids.size > 1 ? project.documents : visibleDocuments)
    .find(ref => selection.ids.has(ref.id) && ref.source.kind !== 'placeholder');
  // "Open in Editor" from Run Automation: the first selected photo, else the first shown one.
  const runAutomationEditorPhoto = (visibleDocuments.find(ref => selection.ids.has(ref.id) && ref.source.kind !== 'placeholder')
    ?? visibleDocuments.find(ref => ref.source.kind !== 'placeholder')) ?? null;
  const canContinueProject = project.documents.length > 0 && hasProjectContinueHistory(project, openSession.sessions);
  const titleRow = useProjectTitleRow(project.documents.length > 0, canContinueProject);
  const detailTitleRef = titleRow.title;
  const clearPhotoQuery = photoQuery.clear;
  const photoQueryResetRef = useRef(photoQuery.resetVersion);
  photoQueryResetRef.current = photoQuery.resetVersion;
  useLayoutEffect(() => {
    if (!inspectionRequest || inspectionRequest.projectId !== project.id) return;
    // Consume after the detail has mounted: Strict Mode replays mount effects and resets popovers.
    const frame = window.requestAnimationFrame(() => {
      if (!isCurrentSelectionView()) return;
      if (!consumeProjectVersionInspectionRequest(inspectionRequest)) return;
      if (documentWorkRef.current || restoreVisitRef.current?.active || versionInspectionBlocked) {
        setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.busy); return;
      }
      const currentProject = useLibraryStore.getState().projects.find(candidate => candidate.id === project.id);
      const currentRef = currentProject?.documents.find(candidate => candidate.id === inspectionRequest.refId);
      if (currentProject !== project || currentRef?.source.kind !== 'snapshot') {
        setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.unavailable); return;
      }
      retirePendingVersionOpen();
      const minReset = photoQueryResetRef.current + 1;
      clearPhotoQuery();
      if (useProjectTriageStore.getState().view) clearProjectTriage();
      mountedDetailsRef.current = null;
      const nextPending = { kind: 'inspection' as const, refId: inspectionRequest.refId };
      pendingVersionOpenRef.current = nextPending;
      setPendingVersionOpen(nextPending);
      setVersionInspectionNotice(null);
      setPhotoDetailsRefId(inspectionRequest.refId);
      setVersionsPopover({ projectId: project.id, refId: inspectionRequest.refId });
      revealGridPhoto(inspectionRequest.refId, 'nearest', { afterCommit: true, minReset });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inspectionRequest, project, isCurrentSelectionView, clearPhotoQuery, versionInspectionBlocked, revealGridPhoto, documentWorkRef]);

  const settlePendingVersionOpen = (refId: string) => {
    const pending = pendingVersionOpenRef.current;
    if (!pending || pending.refId !== refId) return;
    pendingVersionOpenRef.current = null;
    setPendingVersionOpen(null);
    mountedDetailsRef.current = refId;
    if (pending.kind === 'inspection') {
      setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.shown);
    } else {
      closeRestoreVersion(pending.target);
      pending.resolve('shown');
    }
  };

  useLayoutEffect(() => {
    if (pendingVersionOpen && pendingVersionOpenRef.current === pendingVersionOpen) {
      const targeted = photoDetailsRefId === pendingVersionOpen.refId
        && versionsPopover?.projectId === project.id
        && versionsPopover.refId === pendingVersionOpen.refId;
      const mountedSnapshot = targeted && grid.window.items.some(ref => ref.id === pendingVersionOpen.refId && ref.source.kind === 'snapshot');
      if (!mountedSnapshot && !(targeted && grid.isRevealing(pendingVersionOpen.refId))) {
        pendingVersionOpenRef.current = null;
        setPendingVersionOpen(null);
        mountedDetailsRef.current = null;
        setPhotoDetailsRefId(current => current === pendingVersionOpen.refId ? null : current);
        setVersionsPopover(current => current?.refId === pendingVersionOpen.refId ? null : current);
        if (pendingVersionOpen.kind === 'inspection') setVersionInspectionNotice(PROJECT_VERSION_SAVE_COPY.unavailable);
        else pendingVersionOpen.resolve('unavailable');
        return;
      }
    }
    if (photoDetailsRefId === null) {
      mountedDetailsRef.current = null;
      return;
    }
    if (grid.window.items.some(ref => ref.id === photoDetailsRefId)) {
      mountedDetailsRef.current = photoDetailsRefId;
      return;
    }
    // Once an open details panel leaves the mounted window, close it so scrolling back does not reopen and steal focus.
    if (mountedDetailsRef.current === photoDetailsRefId) {
      mountedDetailsRef.current = null;
      setPhotoDetailsRefId(null);
      setVersionsPopover(current => current?.refId === photoDetailsRefId ? null : current);
    }
  }, [pendingVersionOpen, photoDetailsRefId, versionsPopover, project.id, grid]);

  // A Hub hit clears obstructing discovery criteria before the existing next-frame reveal.
  useEffect(() => {
    if (searchHitRefId === null) {
      return undefined;
    }
    const scrollToHit = () => {
      // the grouped grid reveals its own hits
      if (grid.scope.groupByProduct || grid.scope.groupSimilarShots) return;
      // The grid mounts only rows near the viewport, so a hit further down is reached through the grid's own reveal.
      const tile = window.document.querySelector(`[data-project-doc-tile="${searchHitRefId}"]`);
      if (tile) tile.scrollIntoView({ block: 'center' });
      else grid.revealPhoto(searchHitRefId, 'center');
    };
    if (!projectPhotoHitNeedsReset(project.documents, photoQuery.query, searchHitRefId, photoResolvedStates, leftAloneIds, changedDelivery.ids, overview.ids)) {
      scrollToHit();
      return undefined;
    }
    photoQuery.clear();
    const frame = window.requestAnimationFrame(scrollToHit);
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The hit owns one reveal; later query or metadata changes during its flash must not clear the user's new criteria.
  }, [searchHitRefId]);

  // Reject-flagged documents drive the "Remove rejects" batch action + its count.

  // --- Notes autosave (one retained draft and serialized writer per project) ---
  const reportNotesFailure = useCallback((error: unknown) => {
    actions?.showToast(unreadableRefusal ?? refusedChangeWords(error, PROJECT_DETAIL_COPY.notesSaveFailedToast), 'error');
  }, [actions, unreadableRefusal]);

  const handleNotesChange = (value: string) => {
    const clamped = value.slice(0, MAX_LIBRARY_PROJECT_NOTES_CHARS);
    editProjectNotesDraft(project.id, clamped, setProjectNotes, reportNotesFailure);
  };

  useLayoutEffect(() => {
    shownProjectIdRef.current = project.id;
    filePickerProjectEpochRef.current += 1;
    setRemoveTarget(null);
    setFlattenedAddPending(null);
    setIngestPhase(null);
    setIngestProgress(null);
    if (addCurrentRequestRef.current?.phase === 'assessing' && addCurrentRequestRef.current.projectId !== project.id) {
      addCurrentRequestRef.current = null;
      setWorking(false);
    }
    return () => {
      shownProjectIdRef.current = null;
      filePickerProjectEpochRef.current += 1;
      filePickerIntentRef.current = null;
      const owner = ingestOwnerRef.current;
      if (owner?.projectId === project.id) {
        owner.left = owner.hasFiles && !owner.controller.signal.aborted;
        owner.controller.abort();
        if (owner.phase === 'preparing') reportImportLeftRef.current(owner, 0);
        ingestOwnerRef.current = null;
      }
    };
  }, [project.id, setWorking]);

  useLayoutEffect(() => {
    const request = addCurrentRequestRef.current;
    if (request?.phase === 'assessing' && (request.document !== activeDocument || request.revision !== activeDocument?.revision)) {
      addCurrentRequestRef.current = null;
      setWorking(false);
    }
  }, [activeDocument, activeDocument?.revision, setWorking]);

  // Re-seed disclosure state for the shown project. Notes text comes directly
  // from the project-keyed session; cleanup flushes only the outgoing project.
  useEffect(() => {
    const retainedNotes = getProjectNotesDraft(project.id);
    setBriefOpen(false);
    setContextOpenFor(null);
    setSavedContextFor(null);
    setNotesOpen(retainedNotes !== null || notesDefaultOpen(project.notes));
    setDocSort(readProjectGridView(project.id).sort);
    setRemoveRejectsOpen(false);
    setRestoreTarget(null);
    // Cull is now global store state (a full-bleed sibling of the hub); close any
    // open overlay so it never lingers when switching into a different project.
    closeCull();
    setDragActive(false);
    return () => {
      flushProjectNotesDraft(project.id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Keyed on the project id only: re-seeding on every `project` identity change, such as a re-sort after this surface's own save, would clobber typing.
  }, [project.id]);
  // A frame on: the seeding above folds the row this unfolds, and a return to the hub first settles the page's scroll.
  useEffect(() => {
    let frame = 0;
    let stopFollowing = (): void => undefined;
    const openRequestedInstructions = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!takeProjectInstructionsRequest(project.id)) return;
        setBriefOpen(true);
        frame = requestAnimationFrame(() => {
          stopFollowing();
          if (briefFoldRef.current) stopFollowing = holdAtTop(briefFoldRef.current);
          briefFoldRef.current?.querySelector('button')?.focus({ preventScroll: true });
        });
      });
    };
    openRequestedInstructions();
    const unsubscribe = subscribeProjectInstructionsRequest(openRequestedInstructions);
    return () => { cancelAnimationFrame(frame); stopFollowing(); unsubscribe(); };
  }, [project.id]);

  // A project card or creation dialog can disappear before the lazy detail mounts.
  useEffect(() => {
    const projectId = project.id;
    const frame = window.requestAnimationFrame(() => {
      const back = detailBackRef.current;
      if (!back?.isConnected || shownProjectIdRef.current !== projectId || back.closest('[inert]') || askSetKeepFocusOwed()) return;
      const document = back.ownerDocument;
      const active = document.activeElement;
      const workspaceFallback = active?.id === 'canvas-workspace' && active.contains(back);
      // Closing the creation dialog can return to the Projects rail while Detail loads.
      const creationFallback = focusAfterCreation && active?.matches('[data-hub-section-focus="projects"]')
        && back.closest('#project-hub')?.contains(active);
      if (active?.isConnected && active !== document.body && active !== document.documentElement && !workspaceFallback && !creationFallback) return;
      // A project just made has one next step, so the keyboard starts there instead of on the way out.
      ((focusAfterCreation && addPhotosRef.current) || back).focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusAfterCreation, project.id]);

  useEffect(() => {
    if (!optionsOpen && !contextOpen) return;
    const projectId = project.id;
    let active = true;
    let latestRead = 0;
    let unsubscribe: (() => void) | undefined;
    void import('@/lib/library/creativeContinuityDb').then(({ loadProjectContextV1, subscribeProjectContextChangedV1 }) => {
      if (!active) return;
      async function refresh() {
        const read = ++latestRead;
        const inventory = await loadProjectContextV1(projectId);
        if (!active || read !== latestRead) return;
        const hasSavedContext = inventory.code === 'ready' && inventory.records.length > 0;
        setSavedContextFor(hasSavedContext ? projectId : null);
        if (!hasSavedContext) setContextOpenFor(null);
      }
      unsubscribe = subscribeProjectContextChangedV1((changedId) => {
        if (changedId === projectId) void refresh();
      });
      return refresh();
    }).catch(() => {
      if (active) {
        setSavedContextFor(null);
        setContextOpenFor(null);
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [contextOpen, optionsOpen, project.id]);

  // Notify the parent when any dialog owned by this view is open (Esc-guard coord).
  const ownedDialogOpen = duplicatesOpen || consistencyOpen || productList.open || photoRename.open || grid.quickLook !== null || grid.info !== null || saveEditRefId !== null || originalFile.showing || deleteOpen || removeTarget !== null || cloudDialogOpen || removeRejectsOpen || restoreTarget !== null || archive.presentation !== null || rejectRemovalResult !== null || selection.removal !== null || subset.view !== null || collectionAppend.view !== null || sourceRecovery.presentation !== null || snapshotOpen.view !== null || versionReview.view !== null;
  useEffect(() => {
    onDialogOpenChange(ownedDialogOpen);
  }, [ownedDialogOpen, onDialogOpenChange]);
  useEffect(() => () => onDialogOpenChange(false), [onDialogOpenChange]);

  // --- Project size and browser storage ---
  const snapshotTileSignature = useMemo(() => {
    const ids: string[] = [];
    for (const ref of project.documents) {
      if (ref.source.kind === 'snapshot') ids.push(ref.source.tileDocumentId);
      for (const version of ref.versions ?? []) ids.push(version.tileDocumentId);
    }
    return ids.join('\u0000');
  }, [project.documents]);
  const snapshotKey = `${project.id}\u0001${snapshotTileSignature}`;
  const projectDocumentsRef = useRef(project.documents);
  projectDocumentsRef.current = project.documents;
  const sizeBytes = snapshotBytes?.key === snapshotKey && snapshotBytes.bytes !== null
    ? snapshotBytes.bytes + rollup.metadataBytes
    : null;

  useEffect(() => {
    let cancelled = false;
    // Sum snapshot residency bytes (tile-store `estimatedBytes`) and combine with
    // the exact metadata figure the library budget enforces. `null` (tile DB
    // unavailable) leaves the size unknown.
    void snapshotBytesForRefs(projectDocumentsRef.current).then((snap) => {
      if (cancelled) {
        return;
      }
      setSnapshotBytes({ key: snapshotKey, bytes: snap });
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, snapshotTileSignature, snapshotKey]);

  useEffect(() => {
    let cancelled = false;
    void estimateBrowserStorage().then((estimate) => {
      if (!cancelled) {
        setStorage(estimate);
      }
    });
    void browserStoragePersisted().then((persisted) => {
      if (!cancelled) {
        setStoragePersisted(persisted);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, snapshotTileSignature]);

  const canAddCurrent = Boolean(actions && activeDocument) && !working && !photoBorrowed;
  const titleLimit = rename.view?.phase === 'draft' && rename.view.edited ? projectNameLimitNote(rename.view.name) : undefined;
  const commitTitle = () => {
    if (suppressTitleBlurRef.current) {
      suppressTitleBlurRef.current = false;
      return;
    }
    rename.submit();
  };

  const openDeleteDialog = () => {
    if (waitsForKeep()) return;
    setDeleteBusy(false);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (deleteBusy || hubKeepRunning() || isProjectShopReadyRunning(project.id)) throw new ConfirmDialogRefusal(isProjectShopReadyRunning(project.id) ? SHOP_READY_RUNNING_REFUSAL : PROJECT_CHANGE_STILL_FINISHING);
    if (unreadableRefusal) throw new ConfirmDialogRefusal(unreadableRefusal);
    setDeleteBusy(true);
    try {
      await deleteProject(project.id);
      setDeleteOpen(false);
      onDeleted?.({ deletedProjectId: project.id });
      onBack();
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmRemoveDocument = async () => {
    const target = removeTarget;
    const projectId = project.id;
    if (!target) return;
    if (documentWorkRef.current) throw new ConfirmDialogRefusal(PROJECT_CHANGE_STILL_FINISHING);
    setWorking(true);
    try { await removeDocumentFromProject(projectId, target.id); }
    finally { setWorking(false); }
  };

  const captureCurrentSnapshot = async (
    fidelity: 'editable' | 'flattened',
    document: EditorDocument,
    projectId: string,
    projectName: string,
    canvasActions: CanvasActions,
  ) => {
    await addCurrentDocument({ projectId, document, actions: canvasActions, addDocumentToProject, fidelity });
    canvasActions.showToast(`Added “${document.name.trim() || 'Untitled'}” to ${projectName}.`, 'success');
  };

  const saveCurrentSnapshot = async (fidelity: 'editable' | 'flattened') => {
    if (!actions || !activeDocument || documentWorkRef.current) return;
    setWorking(true);
    try {
      await captureCurrentSnapshot(fidelity, activeDocument, project.id, project.name, actions);
    } catch {
      actions.showToast(unreadableRefusal ?? PROJECT_DETAIL_COPY.addDocumentFailed, 'error');
    } finally {
      setWorking(false);
    }
  };

  const activeDocumentName = activeTabTitle?.trim() || activeDocument?.name.trim() || 'Untitled';

  const handleAddCurrent = async () => {
    if (!activeDocument || !actions || documentWorkRef.current || addCurrentRequestRef.current
      || useEditorStore.getState().automationDocumentIsolationActive) return;
    const request: AddCurrentRequest = {
      document: activeDocument,
      phase: 'assessing',
      projectId: project.id,
      revision: activeDocument.revision,
    };
    addCurrentRequestRef.current = request;
    setWorking(true);
    try {
      const choice = editableSnapshotDecision(await assessProjectSnapshotCapacity(request.document, 'editable'));
      if (
        addCurrentRequestRef.current !== request
        || shownProjectIdRef.current !== request.projectId
        || useEditorStore.getState().document !== request.document
        || request.document.revision !== request.revision
      ) return;
      if (choice.kind === 'capture-editable') {
        request.phase = 'capturing';
        await captureCurrentSnapshot('editable', request.document, request.projectId, project.name, actions);
      } else if (choice.kind === 'confirm-flattened') {
        setFlattenedAddPending({ document: request.document, documentId: request.document.id, projectId: request.projectId, revision: request.revision });
      } else {
        actions.showToast(choice.message, 'error');
      }
    } catch {
      if (request.phase === 'capturing' || (addCurrentRequestRef.current === request && shownProjectIdRef.current === request.projectId)) {
        actions.showToast(unreadableRefusal ?? PROJECT_DETAIL_COPY.addDocumentFailed, 'error');
      }
    } finally {
      if (addCurrentRequestRef.current === request) {
        addCurrentRequestRef.current = null;
        if (shownProjectIdRef.current !== null) setWorking(false);
      }
    }
  };

  /**
   * Shows the photo's open tab when it has one; otherwise opens the saved photo. `savedCopy` (Open Saved Version)
   * always opens the saved photo in its own tab. `onReported` hears when this open told the person why it failed
   * (a toast or the page's open status).
   */
  const handleOpenDocument = async (ref: LibraryDocumentRef, requestedProject = project, keepHubOpen = false, onReported?: () => void,
    savedCopy = false): Promise<boolean> => {
    if (!actions || documentWorkRef.current || ref.source.kind === 'placeholder') {
      return false;
    }
    const attempt = documentOpenWorkflow.begin(requestedProject, ref, undefined, undefined, savedCopy);
    if (!attempt) return false;
    warmEditorEntry();
    const openTab = savedCopy ? null : openProjectPhotoTab(requestedProject, ref.id, actions);
    if (openTab) {
      return showProjectPhotoTabForOpen(openTab, { workflow: documentOpenWorkflow, attempt, keepHubOpen, setWorking,
        showToast: actions.showToast, onReported });
    }
    // A stored thumbnail is shown through the object URL its tile already loaded.
    const transitionSource = isLibraryThumbnailReference(ref.thumbnail) ? peekLibraryThumbnailUrl(ref.thumbnail) : ref.thumbnail;
    // The frame outlives the tile that loaded it, so the URL is held until the open settles.
    const releaseTransitionSource = isLibraryThumbnailReference(ref.thumbnail) && transitionSource ? holdLibraryThumbnailUrl(ref.thumbnail) : null;
    const hadTransitionFrame = Boolean(transitionSource);
    if (transitionSource) {
      setHubOpenTransitionFrame({ src: transitionSource, width: 0, height: 0 });
    }
    setWorking(true);
    let didOpen = false;
    // A kept copy, or another file chosen in place of a lost one, opens on its own: Save must not put it back as this photo.
    let onItsOwn = false;
    try {
      if (!actions.canAddDocumentTab) {
        if (documentOpenWorkflow.report(attempt, 'refused', PROJECT_DETAIL_COPY.openTabLimit)) {
          actions.showToast(PROJECT_DETAIL_COPY.openTabLimit, 'error');
        }
        onReported?.();
        return false;
      }
      const guarded = await openProjectPhotoWithGuard({
        project: requestedProject,
        ref,
        closeTab: actions.closeDocumentTab,
        openRef: async activeRef => {
          if (activeRef.source.kind === 'snapshot') {
            const opened = await actions.openLibrarySnapshotInTab(activeRef.source.tileDocumentId, activeRef.title, { preserveHubOnOpen: true });
            if (!opened.opened) {
              return {
                opened: false,
                reason: opened.reason,
                failureReported: Object.hasOwn(opened, 'failureReported') && opened.failureReported === true,
              };
            }
            return { opened: true };
          }
          if (!isAnyLinkedSource(activeRef.source)) {
            return { opened: false, reason: PROJECT_DETAIL_COPY.openReplacedWhileOpening };
          }
          const linked = await openLinkedProjectPhoto(activeRef, activeRef.source, actions, { preserveHubOnOpen: true, interactiveOpenFromHub: true });
          onItsOwn = linked.onItsOwn;
          return linked;
        },
        onConfirmedOpen: (confirmedRef, projectCreatedAt) => {
          if (onItsOwn) return;
          rememberHubSnapshotOpenLink(requestedProject.id, confirmedRef, useEditorStore.getState().document?.id, undefined, projectCreatedAt);
        },
      });
      if (!guarded.opened) {
        if (guarded.reason) {
          const currentView = documentOpenWorkflow.report(attempt, 'refused', guarded.reason);
          if (currentView && guarded.failureReported !== true) {
            actions.showToast(guarded.reason, 'error');
          }
          if (currentView || guarded.failureReported === true) onReported?.();
        } else {
          documentOpenWorkflow.report(attempt, 'not-opened');
        }
        return false;
      }
      didOpen = true;
      if (!onItsOwn) void touchProjectOpened(requestedProject.id, guarded.ref.id);
      if (!keepHubOpen) documentOpenWorkflow.opened(attempt);
    } catch {
      const message = PROJECT_DETAIL_COPY.openDocumentFailed;
      if (documentOpenWorkflow.report(attempt, 'refused', message)) { actions.showToast(message, 'error'); onReported?.(); }
    } finally {
      if (!didOpen && hadTransitionFrame) {
        setHubOpenTransitionFrame(null);
      }
      releaseTransitionSource?.();
      if (documentOpenWorkflow.finish(attempt)) setWorking(false);
    }
    return didOpen;
  };

  // Open a saved version as a NON-DESTRUCTIVE copy in a new tab. Reuses the exact
  // rehydration path `handleOpenDocument` walks, but against a synthetic snapshot
  // ref that points at the version's own tile copy — the real ref is never
  // touched (no `touchProjectOpened`, no head swap). Respects the 8-tab cap with
  // the same cap-aware messaging.
  const handleOpenVersionCopy = async (
    ref: LibraryDocumentRef,
    version: LibraryDocumentVersion,
    description: string,
    requestedProject = project,
  ) => {
    if (!actions || documentWorkRef.current) {
      return;
    }
    const attempt = documentOpenWorkflow.begin(requestedProject, ref, version, description);
    if (!attempt) return;
    setWorking(true);
    try {
      if (!actions.canAddDocumentTab) {
        if (documentOpenWorkflow.report(attempt, 'refused', PROJECT_DETAIL_COPY.openTabLimit)) {
          actions.showToast(PROJECT_DETAIL_COPY.openTabLimit, 'error');
        }
        return;
      }
      const opened = await actions.openLibrarySnapshotInTab(version.tileDocumentId, version.title ?? ref.title, { preserveHubOnOpen: true });
      if (!opened.opened) {
        const currentView = documentOpenWorkflow.report(attempt, 'refused', opened.reason);
        if (currentView && (!Object.hasOwn(opened, 'failureReported') || opened.failureReported !== true)) {
          actions.showToast(opened.reason, 'error');
        }
        return;
      }
      documentOpenWorkflow.opened(attempt);
    } catch {
      const message = PROJECT_DETAIL_COPY.openVersionFailed;
      if (documentOpenWorkflow.report(attempt, 'refused', message)) actions.showToast(message, 'error');
    } finally {
      if (documentOpenWorkflow.finish(attempt)) setWorking(false);
    }
  };

  const retryOpenDocument = () => {
    if (documentWorkRef.current || !actions) return;
    const target = documentOpenWorkflow.resolveRetry();
    if (!target) return;
    if (target.version) {
      if (!target.versionDescription) return;
      void handleOpenVersionCopy(target.ref, target.version, target.versionDescription, target.project);
    } else {
      void handleOpenDocument(target.ref, target.project, false, undefined, target.savedCopy);
    }
  };

  const beginRestoreVersion = (ref: LibraryDocumentRef, version: LibraryDocumentVersion, description: string, reviewTarget?: VersionReviewTarget) => {
    if (documentWorkRef.current || restoreVisitRef.current?.active || !selection.isCurrentView()) return;
    if (ref.source.kind === 'placeholder') return;
    const target: ProjectVersionRestoreTarget = { projectId: project.id, ref: { id: ref.id, title: ref.title }, version: { id: version.id }, description, savedAt: version.savedAt };
    restoreVisitRef.current = { target, expected: {
      expectedProjectCreatedAt: project.createdAt, expectedHeadTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
      expectedHeadRevisionAtAdd: ref.revisionAtAdd, expectedVersionTileDocumentId: version.tileDocumentId,
      expectedVersionRevisionAtSave: version.revisionAtSave, expectedVersionSavedAt: version.savedAt,
    }, trigger: versionsTriggerRef.current, active: true, ...(reviewTarget ? { reviewTarget } : {}) };
    setVersionsPopover(null);
    setRestoreTarget(target);
  };
  const closeRestoreVersion = (target: ProjectVersionRestoreTarget, focusOwner?: Element | null) => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target) return;
    visit.active = false;
    if (focusOwner !== undefined) visit.focusOwner = focusOwner;
    setRestoreTarget(current => current === target ? null : current);
  };
  const confirmRestoreVersion = async (target: ProjectVersionRestoreTarget): Promise<ProjectVersionRestoreOutcome> => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target) return { status: 'retired' };
    const request = selection.reserveWork();
    if (!request) return { status: 'busy' };
    const projectId = target.projectId;
    try {
      const mayRestore = () => request.current() && restoreVisitRef.current === visit && visit.active;
      const outcome = await withProjectPhotoWrite<ProjectVersionRestoreOutcome>(projectId, target.ref.id, async () => {
        if (!mayRestore()) return { status: 'retired' };
        if (visit.reviewTarget && !versionReview.isSourceCurrent(visit.reviewTarget)) return { status: 'not-restored' };
        const result = await restoreDocumentVersion(projectId, target.ref.id, target.version.id, visit.expected, mayRestore);
        if (result.status === 'conflict') {
          if (result.reason === 'open-in-editor') return { status: 'busy' };
          if (result.reason === 'version-picture-missing') return { status: 'not-restored', reason: PROJECT_DETAIL_COPY.restoreVersionPictureMissing };
          await useLibraryStore.getState().hydrateLibrary();
          if (result.reason === 'head-moved' || result.reason === 'ref-not-snapshot') return { status: 'not-restored', reason: PROJECT_LINKED_COPY.stalePhoto };
        }
        return { status: result.status === 'changed' ? 'changed' : 'not-restored' };
      });
      if (!mayRestore()) return { status: 'retired' };
      if (typeof outcome === 'string') return { status: outcome === 'editor-busy' ? 'busy' : outcome };
      return await import('./openPhotoFollowsProject').then(m => m.followProjectPhotos(projectId, new Set([target.ref.id]))).then(() => outcome, () => outcome);
    } catch {
      if (!request.current() || restoreVisitRef.current !== visit || !visit.active) return { status: 'retired' };
      return { status: 'unconfirmed' };
    } finally { request.finish(); }
  };
  const viewRestoreVersions = (target: ProjectVersionRestoreTarget): ProjectVersionViewOutcome | Promise<ProjectVersionViewOutcome> => {
    const visit = restoreVisitRef.current;
    if (!visit?.active || visit.target !== target || target.projectId !== project.id || !selection.isCurrentView()) return 'unavailable';
    if (documentWorkRef.current) return 'busy';
    const ref = useLibraryStore.getState().projects.find(entry => entry.id === target.projectId)?.documents.find(entry => entry.id === target.ref.id);
    if (!ref || ref.source.kind === 'placeholder') return 'unavailable';
    retirePendingVersionOpen();
    const minReset = photoQueryResetRef.current + 1;
    photoQuery.clear();
    if (triageResult) clearProjectTriage();
    mountedDetailsRef.current = null;
    setPhotoDetailsRefId(target.ref.id);
    setVersionsPopover({ projectId: target.projectId, refId: target.ref.id });
    revealGridPhoto(target.ref.id, 'nearest', { afterCommit: true, minReset });
    return new Promise<ProjectVersionViewOutcome>(resolve => {
      const nextPending = { kind: 'restore' as const, refId: target.ref.id, target, resolve };
      pendingVersionOpenRef.current = nextPending;
      setPendingVersionOpen(nextPending);
    });
  };

  /** One photo goes out through the same window as all others; its name stands where a group's name would. */
  const handleExportDocument = (ref: LibraryDocumentRef) => {
    if (!refuseIfShopReadyRunning(project.id, actions?.showToast)) reviewSelectedExport([ref], undefined, undefined, ref.title);
  };

  /** The linked file byte for byte, place and camera details included: only after the person agreed to exactly that. */
  const handleSaveOriginalFile = async (ref: LibraryDocumentRef) => {
    if (!actions || documentWorkRef.current) return;
    setWorking(true);
    try {
      if (!await originalFile.ask()) return;
      const file = await projectEditExportFile(project.id, ref, 'originals', actions, resolveProjectDocumentFile, { untouched: true });
      if (file) await saveToDownloads(file, file.name);
    } catch (error) {
      actions.showToast(error instanceof DownloadNotSavedError ? error.message : projectLinkedFailureMessage(error, ORIGINAL_FILE_COPY.failed), 'error');
    } finally {
      setWorking(false);
    }
  };

  // Route filtered-grid export through the shared batch export review dialog so format,
  // long-edge sizing, naming, and ZIP/folder choices stay unified across every export door.
  const beginShownExportReview = () => {
    const refs = visibleDocuments.filter(ref => ref.source.kind !== 'placeholder');
    reviewSelectedExport(refs, undefined, undefined, photoQueryBatchExportLabel(photoQuery.query));
  };

  // Remove every reject-flagged document in batched IDB chunks (25 per
  // transaction) so large cleanups finish quickly with live progress and Stop.
  /** Remove All Project Rejects leaves with the last reject, so its dialogs return focus to a control that stays. */
  const rejectRemovalFocus = () => selectionTriggerRef.current ?? addPhotosRef.current;
  const confirmRemoveRejects = async () => {
    if (rejectRemovalProgress !== null) return;
    const request = selection.reserveWork();
    if (!request) {
      setRejectRemovalError(PROJECT_CHANGE_STILL_FINISHING);
      return;
    }
    const projectId = project.id;
    const targets = [...rejectDocuments];
    rejectRemovalStopRef.current = false;
    setRejectRemovalError(null);
    setRejectRemovalProgress({ done: 0, total: targets.length, stopping: false });
    try {
      const result = await removeRejectedDocumentsInBatches(targets, {
        removeChunk: (ids) => removeDocumentsFromProject(projectId, ids, { chunkSize: ids.length }),
        removeSingle: (id) => removeDocumentFromProject(projectId, id),
        onProgress: (done, total) => {
          if (request.current()) {
            setRejectRemovalProgress((current) => current ? { ...current, done, total } : null);
          }
        },
        shouldStop: () => rejectRemovalStopRef.current || !request.current(),
      });
      if (request.current()) {
        setRemoveRejectsOpen(false);
        if (result.failed.length > 0 || result.stopped || !actions || !canvasIsHere()) setRejectRemovalResult(result);
        else actions.showToast(rejectRemovalSummary(result), 'success');
        // With no reject left, their filter would show an empty page in place of the photos that stay.
        if (result.failed.length === 0 && !result.stopped && photoQuery.query.flag === 'reject') photoQueryChangeRef.current({ flag: 'any' });
      }
    } catch {
      if (request.current()) {
        setRejectRemovalError(unreadableRefusal ?? PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed);
      }
    } finally {
      setRejectRemovalProgress(null);
      rejectRemovalStopRef.current = false;
      request.finish();
    }
  };

  const captureSelectedDocuments = () => {
    const currentProject = useLibraryStore.getState().projects.find(entry => entry.id === project.id);
    const sorted = sortDocuments(currentProject?.documents ?? [], docSort);
    const grouped = (grid.scope.groupByProduct || grid.scope.groupSimilarShots) ? groupedOrderRef.current : null;
    if (!grouped || grouped.length === 0) return selection.capture(sorted);
    const byId = new Map(sorted.map(doc => [doc.id, doc]));
    const ordered: LibraryDocumentRef[] = [];
    const seen = new Set<string>();
    for (const ref of grouped) {
      const current = byId.get(ref.id);
      if (current && !seen.has(current.id)) {
        ordered.push(current);
        seen.add(current.id);
      }
    }
    for (const doc of sorted) {
      if (!seen.has(doc.id)) ordered.push(doc);
    }
    return selection.capture(ordered);
  };
  const reviewedExportRun = useRef<{ operation: ProjectDocumentBatchOperation; guard: ReviewedExportGuard } | null>(null);
  const runSelectedExportWithSettings = (
    { settings, destination, scope, names, auditContext, look, presetRuns, parts }: ConfirmedBatchExportReview,
    guard?: ReviewedExportGuard,
  ): ProjectSelectionExport => async (refs, request, progress) => {
    if (!actions || !request.current()) return null;
    // Export settings, naming and conversion load with the first export, not with Projects (ADR 0148).
    const { runConfiguredBatchExport } = await import('./batch-export-review-lazy/batchExportDelivery');
    if (guard) {
      const current = await guard.recheck();
      if (!current() || !request.current()) {
        guard.refuse();
        return null;
      }
    }
    return runConfiguredBatchExport({
      project,
      scope,
      refs,
      names,
      settings,
      destination,
      auditContext,
      ...(look ? { look } : {}),
      ...(presetRuns ? { presetRuns, ...(parts ? {} : { onPresetsSettled: (summary: string) => actions?.showToast(summary, 'info') }) } : {}),
      ...parts,
      onOverFileSizeCap: summary => actions?.showToast(summary, 'info'), onSavedPicturesUsed: summary => actions?.showToast(summary, 'info'), onFilesStayed: summary => actions?.showToast(summary, 'info'),
      resolveDocumentFile: resolveProjectDocumentFile,
      runBatch: batchExport.run,
      request,
      progress,
    });
  };
  const reviewExport = (asked: BatchExportReviewRequest, guard?: ReviewedExportGuard) => {
    // Every export sheet opens here, so a photo left out is in none of its choices.
    const request = withoutLeftOut({ ...asked, fixKinds: photoFixKinds });
    if (!actions || documentWorkRef.current) return false;
    if (request.documents.length === 0 && !request.scopeOptions) {
      if (asked.documents.length > 0) actions.showToast(PROJECT_BATCH_EXPORT_COPY.onlyLeftOut(asked.documents.length), 'info');
      return false;
    }
    const namingUniverse = guard?.namingUniverse ?? exportableProjectDocuments;
    const unsavedPhotoIds = unsavedPhotoIdsNow();
    const elsewhere = project.documents.filter(ref => ref.source.kind === 'placeholder');
    void batchExportReview.review({ ...request, namingUniverse, elsewhere, unsavedPhotoIds }).then(async review => {
      const back = exportReturnRef.current;
      exportReturnRef.current = null;
      if (!review) {
        if (back) {
          if (back.afterRefId !== null) rememberProjectMethodFocusReturn(project.id, { jobId: back.jobId, afterRefId: back.afterRefId });
          requestAnimationFrame(() => methodsTriggerRef.current?.focus({ preventScroll: true }));
        }
        return;
      }
      setReviewReturn(null);
      if (!selection.isCurrentView()) {
        guard?.refuse();
        return;
      }
      if (guard) {
        const current = await guard.recheck();
        if (review.settings.sourceChoice !== 'edited'
          || !reviewedExportKeepsRequest(request.documents, review.documents, request.fixedPhotoIds)
          || !current() || documentWorkRef.current || !selection.isCurrentView()) {
          guard.refuse();
          return;
        }
      }
      const operation: ProjectDocumentBatchOperation = {
        kind: 'export',
        scope: review.scope,
        ...(review.keptOnly ? { keptOnly: true } : {}),
        ...(review.leftOut ? { leftOut: review.leftOut } : {}),
        resume: batchExportResumeOf(review),
      };
      if (guard) reviewedExportRun.current = { operation, guard };
      const reviewed = guard && review.auditContext ? {
        ...review,
        auditContext: {
          ...review.auditContext,
          universe: namingUniverse.map(({ id, title, product }) => ({ id, title, product: product && { ...product } })),
        },
      } : review;
      selection.run(operation, reviewed.documents, runSelectedExportWithSettings(reviewed, guard));
    });
    return true;
  };
  const reviewSelectedExport = (
    refs: readonly LibraryDocumentRef[],
    initialSettings?: BatchExportSettings,
    lookName?: string,
    scope: string = lookName ? PROJECT_BATCH_EXPORT_COPY.lookScope(lookName) : PROJECT_BATCH_EXPORT_COPY.photoScopes.selected,
    guard?: ReviewedExportGuard,
  ) => reviewExport({
    documents: refs.filter(ref => ref.source.kind !== 'placeholder'),
    namingUniverse: exportableProjectDocuments,
    lookStates: photoLookStates, initialSettings, lookName, scope,
    ...(lookName && exportFixedPhotoIds.size ? { fixedPhotoIds: exportFixedPhotoIds } : {}),
  }, guard);

  /** Called while Review is still on screen, before an export closes it. */
  const captureReviewExportReturn = (): ReviewExportReturn | null => {
    const jobId = methodsOpen?.reviewJobId ?? activeProjectMethodRun(useAutomationJobsStore.getState().jobs, project.id)?.id;
    if (!jobId) return null;
    const ready = [...photoResolvedStates.values()].filter(state => state === 'ready').length;
    return { jobId, afterRefId: lastReviewCardBefore.current, ready, kept: statusCounts.kept };
  };
  const exportReviewed: ExportReviewedSelection = async (keptIds, originalIds, lookName, hasTransparency) => {
    if (!actions) return;
    const jobId = methodsOpen?.reviewJobId;
    const returnToReview = captureReviewExportReturn();
    let expectedFlow = methodsFlowRevision.current;
    const getJob = () => useAutomationJobsStore.getState().jobs.find(job => job.id === jobId);
    const initialJob = getJob();
    const scope = initialJob?.plan.projectMethod;
    const kept = [...keptIds];
    const originals = [...originalIds];
    let refuse = () => actions.showToast(PROJECT_DOCUMENT_SELECTION_COPY.stopped, 'error');
    try {
      const [lookSettings, { createProjectMethodGroupDecisions }, decisionModel,
        { projectMethodRowsFromItems }, { automationJobsDatabase }, { PROJECT_METHOD_GROUP_DECISION_COPY }] = await Promise.all([
        import('@/lib/library/projectExportSettings').then(module => module.lookExportSettings(project.id, hasTransparency)),
        import('./project-methods-lazy/projectMethodGroupDecisions'),
        import('./project-methods-lazy/projectMethodNeedCheckModel'),
        import('./project-methods-lazy/projectMethodFlow'),
        import('@/lib/automation/project/jobs/database'),
        import('./project-methods-lazy/projectMethodGroupDecisionCopy'),
      ]);
      refuse = () => actions.showToast(PROJECT_METHOD_GROUP_DECISION_COPY.exportChanged, 'error');
      if (!jobId || !scope || !initialJob || !lookName.trim() || initialJob.plan.target.kind !== 'project'
        || initialJob.plan.target.projectId !== project.id) { refuse(); return; }
      const store = createProjectMethodGroupDecisions(project);
      const readSelection = async () => {
        const { items, corruptCount } = await automationJobsDatabase.listItems(jobId);
        if (corruptCount) return () => null;
        const rows = await projectMethodRowsFromItems(items, { finishedTargets: scope.targets });
        // Check volatile state in the caller's turn, after its final wait for the ledger.
        return () => {
          const job = getJob();
          const freshProject = useLibraryStore.getState().projects.find(entry => entry.id === project.id);
          if (!job || job.fencingEpoch !== initialJob.fencingEpoch
            || job.lease || (job.status !== 'succeeded' && job.status !== 'failed' && job.status !== 'cancelled')
            || !freshProject || freshProject.createdAt !== project.createdAt
            || methodsFlowRevision.current !== expectedFlow || !selection.isCurrentView()) return null;
          // The Fix ledger may add Use the Original photos and omit Leave It Out ones; unreadable reads as no fixes.
          const savedFixes = loadFixes(freshProject);
          const photos = decisionModel.captureReviewedDelivery(freshProject, scope, items, rows, store.load(jobId), kept, originals,
            { jobId, fixes: savedFixes.ok ? savedFixes.fixes : [], endedAt: projectMethodRunEndedAt(job) });
          return photos ? { photos, freshProject } : null;
        };
      };
      const readCaptured = await readSelection();
      const captured = readCaptured();
      if (!captured || documentWorkRef.current || batchExportReview.showing) { refuse(); return; }
      const guard: ReviewedExportGuard = {
        lookName,
        namingUniverse: sortDocuments(captured.freshProject.documents, docSort).filter(ref => ref.source.kind !== 'placeholder'),
        refuse,
        recheck: async () => {
          try {
            const readCurrent = await readSelection();
            return () => {
              try {
                const current = readCurrent();
                return !!current && decisionModel.sameReviewedDelivery(captured.photos, current.photos);
              } catch {
                return false;
              }
            };
          } catch {
            return () => false;
          }
        },
      };
      // A photo of this run left out under a newer one does not go out; `reviewExport` drops it and says so when none is left.
      const going = captured.photos.filter(photo => photoFixKinds.get(photo.ref.id) !== 'left-out');
      const label = PROJECT_METHOD_GROUP_DECISION_COPY.exportScope(lookName, going.filter(photo => 'originalDecision' in photo.disposition).length);
      exportReturnRef.current = returnToReview;
      if (!reviewSelectedExport(captured.photos.map(photo => photo.ref), lookSettings, lookName, label, guard)) {
        exportReturnRef.current = null;
        if (going.length > 0) refuse();
        return;
      }
      setReviewReturn(returnToReview);
      setMethodsOpen(null);
      expectedFlow = methodsFlowRevision.current;
    } catch {
      refuse();
    }
  };
  const beginSelectedExportReview = () => { if (!refuseIfShopReadyRunning(project.id, actions?.showToast)) reviewSelectedExport(captureSelectedDocuments()); };
  /**
   * `changed` comes from the delivery receipt bar: those photos lead the scope menu and are chosen. Opened any other
   * way, the menu still offers them last, so sending only what changed is one choice away.
   */
  const beginProjectExportReview = (changed?: readonly LibraryDocumentRef[]) => {
    // With nothing exportable the dialog still opens and says so: a band button that did nothing gave no reason.
    if (refuseIfShopReadyRunning(project.id, actions?.showToast) || !actions || documentWorkRef.current) return;
    const changedIds = changed ? new Set(changed.map(ref => ref.id)) : null;
    const offeredChanged = changedIds ? [] : exportableProjectDocuments.filter(ref => changedDelivery.ids.has(ref.id));
    // Re-read against the live list so a photo removed since the bar rendered is not exported.
    const changedExportable = changedIds ? exportableProjectDocuments.filter(ref => changedIds.has(ref.id)) : [];
    if (changedIds && changedExportable.length === 0) return;
    const selectedExportable = captureSelectedDocuments().filter(ref => ref.source.kind !== 'placeholder');
    const scopeOptions = [
      ...(changedIds ? [{ id: 'changed' as const, documents: changedExportable }] : []),
      ...(photoQuery.active ? [{
        id: 'shown' as const,
        documents: visibleDocuments.filter(ref => ref.source.kind !== 'placeholder'),
        label: photoQuery.query.flag === 'pick' ? PROJECT_BATCH_EXPORT_COPY.shownPicks : PROJECT_BATCH_EXPORT_COPY.photoScopes.shown,
      }] : []),
      { id: 'all' as const, documents: exportableProjectDocuments },
      { id: 'edited-kept' as const, documents: finishedPhotos(exportableProjectDocuments, photoDecisions) },
      ...(selectedExportable.length > 0
        ? [{ id: 'selected' as const, documents: selectedExportable }]
        : []),
      ...(offeredChanged.length > 0 ? [{ id: 'changed' as const, documents: offeredChanged }] : []),
    ];
    reviewExport({
      documents: changedIds ? changedExportable : exportableProjectDocuments,
      scope: changedIds ? PROJECT_BATCH_EXPORT_COPY.photoScopes.changed : PROJECT_BATCH_EXPORT_COPY.photoScopes.all,
      lookStates: photoLookStates,
      hasLookReview: waiting?.destination.kind === 'review' || secondaryWaiting?.destination.kind === 'review',
      scopeOptions,
      // A photo the person fixed by hand counts as finished in the dialog's unfinished count.
      ...(exportFixedPhotoIds.size ? { fixedPhotoIds: exportFixedPhotoIds } : {}),
      ...(delivery?.status === 'interrupted' && delivery.receipt.delivery === 'folder' ? { interruptedDestination: 'folder' as const } : {}),
      ...(delivery?.writtenNames?.size ? { lastExportedNames: delivery.writtenNames } : {}),
    });
  };
  const retryResult = selection.result;
  const retrySelectedAvailable = retryResult !== null
    && !retryResult.outcomes.some(outcome => outcome.target.removalGuard)
    && (retryResult.operation.kind !== 'export' || actions !== null)
    && retryResult.outcomes.some(outcome => isRetryableProjectDocumentOutcome(retryResult.operation, outcome)
      && project.documents.some(ref => ref.id === outcome.target.id
        && (retryResult.operation.kind !== 'export' || ref.source.kind !== 'placeholder')));

  // --- IMP9 pillar 1: CPU-only bulk ingest (no tabs, one aggregate toast) ---
  const isCurrentIngest = useCallback((owner: DetailIngestOwner) => (
    ingestOwnerRef.current === owner && shownProjectIdRef.current === owner.projectId
  ), []);

  const reportFolderScanProgress = useCallback((owner: DetailIngestOwner, found: number) => {
    if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
      setIngestProgress({ done: found, total: null });
    }
  }, [isCurrentIngest]);

  const releaseIngest = useCallback((owner: DetailIngestOwner) => {
    if (ingestOwnerRef.current !== owner) return;
    ingestOwnerRef.current = null;
    if (shownProjectIdRef.current === owner.projectId) {
      setIngestPhase(null);
      setIngestProgress(null);
    }
  }, []);

  const beginIngest = useCallback((route: ProjectImportRoute): DetailIngestOwner | null => {
    if (unreadableRefusal) { actions?.showToast(unreadableRefusal, 'info'); return null; }
    if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return null;
    const owner: DetailIngestOwner = {
      controller: new AbortController(),
      phase: 'preparing',
      projectId: project.id,
      resultTicket: importResults?.capture(project.id, route) ?? null,
      scanLimitReached: false,
      hasFiles: route === 'detail-drop',
      left: false,
      folderNotes: [],
    };
    ingestOwnerRef.current = owner;
    setIngestPhase('preparing');
    setIngestProgress(null);
    return owner;
  }, [actions, cardIngest, importResults, project.id, unreadableRefusal]);

  // One summary at the end: what the scan left out travels with the result, and becomes toasts only when no result can show.
  const publishImport = useCallback((owner: DetailIngestOwner, settlement: ProjectImportSettlement): boolean => {
    const published = importResults?.publish(owner.resultTicket, { ...settlement, folderNotes: owner.folderNotes }) ?? false;
    if (!published) for (const note of owner.folderNotes) projectImportFeedback(() => actions?.showToast(note, 'info'));
    return published;
  }, [actions, importResults]);

  const stopIngest = () => {
    if (shownProjectIdRef.current !== project.id) return;
    if (borrowedIngest) {
      borrowedIngest.stop();
      return;
    }
    const owner = ingestOwnerRef.current;
    if (!owner || owner.controller.signal.aborted) return;
    owner.controller.abort();
    if (owner.phase === 'preparing') {
      const published = isCurrentIngest(owner) && publishImport(owner, { kind: 'incomplete', resolvedTotal: null,
        stopped: true, reason: PROJECT_IMPORT_RESULT_COPY.beforeAdding, scanLimitReached: owner.scanLimitReached });
      releaseIngest(owner);
      if (!published) projectImportFeedback(() => actions?.showToast(PROJECT_INGEST_STOPPED_BEFORE_ADDING, 'info'));
    } else {
      setIngestPhase('stopping');
    }
  };

  // Every entry point hands its reserved owner here after resolving sources.
  // The heavy ingest module remains lazy and Stop retains file-boundary writes.
  const newPhotosRef = useRef<Pick<ReturnType<typeof useProjectNewPhotos>, 'ready' | 'show'>>({ ready: () => false, show: () => undefined });
  const runIngest = useCallback(async (owner: DetailIngestOwner, sources: IngestSource[], preSkipped: readonly PreSkippedImportFile[] = []) => {
    if (!isCurrentIngest(owner) || owner.controller.signal.aborted || (sources.length === 0 && preSkipped.length === 0)) {
      releaseIngest(owner);
      return;
    }
    owner.hasFiles = true;
    try {
      const { ingestFilesToProject, ingestSummaryToast } = await import('@/lib/library/bulkIngest');
      if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      const written: { id: string; fileName?: string }[] = [];
      let rawSummary: import('@/lib/library/bulkIngest').IngestSummary;
      if (sources.length > 0) {
        owner.phase = 'adding';
        setIngestPhase('adding');
        setIngestProgress({ done: 0, total: sources.length });
        const existingDocuments = useLibraryStore.getState().projects.find((candidate) => candidate.id === owner.projectId)?.documents;
        rawSummary = await ingestFilesToProject(
          sources,
          owner.projectId,
          { addDocumentToProject, addDocumentsToProject },
          {
            existingDocuments,
            onProgress: (done, total) => {
              if (isCurrentIngest(owner)) setIngestProgress({ done, total });
            },
            onWritten: (entries) => {
              for (const entry of entries) written.push({ id: entry.ref.id, ...(entry.fileName ? { fileName: entry.fileName } : {}) });
            },
            signal: owner.controller.signal,
          },
        );
      } else {
        rawSummary = { added: 0, skipped: [], total: 0, stopped: false };
      }
      const summary = mergePreSkippedSummary(rawSummary, preSkipped);
      // A photo already in the project, or one read before a stop or full storage, may have had its stored record set upright, which no store write mirrors.
      if ((summary.alreadyInProject ?? 0) > 0 || summary.stopped) void refreshCachedProjectFromStorage(owner.projectId);
      if (isCurrentIngest(owner)) {
        const published = publishImport(owner, {
          kind: 'returned', summary, sources,
          ...(preSkipped.length > 0 ? { preSkippedCount: preSkipped.length } : {}),
          scanLimitReached: owner.scanLimitReached,
          ...(written.length > 0 && summary.added > 0 ? { written } : {}),
        });
        const ids = summary.added > 0 ? written.map(entry => entry.id) : [];
        const lands = ids.length > 0 && newPhotosRef.current.ready();
        if (lands) newPhotosRef.current.show(ids, false);
        const cleanImport = summary.added > 0 && !summary.stopped && summary.skipped.length === 0
          && (summary.alreadyInProject ?? 0) === 0 && owner.folderNotes.length === 0;
        // A result with something to look at stays on the page; a clean one is a toast, which also holds the way to the
        // photos when the page did not move to them itself.
        const showNew = ids.length > 0 && !lands ? { label: PROJECT_IMPORT_RESULT_COPY.showNewPhotos, run: () => {
          if (shownProjectIdRef.current === owner.projectId) newPhotosRef.current.show(ids, true);
          else useLibraryStore.getState().selectHubProject(owner.projectId);
        } } : undefined;
        if (!published || cleanImport) {
          const args = [ingestSummaryToast(summary), summary.added > 0 ? 'success' : 'info'] as const;
          projectImportFeedback(() => (showNew ? actions?.showToast(...args, showNew) : actions?.showToast(...args)));
        }
      } else if (summary.stopped) {
        reportImportLeftRef.current(owner, summary.added);
      } else if (owner.left) {
        owner.left = false;
        const left = useLibraryStore.getState().projects.find(entry => entry.id === owner.projectId && entry.deletedAt === undefined);
        if (left) projectImportFeedback(() => actions?.showToast(ingestSummaryToast(summary, left.name), 'info'));
      }
    } catch {
      if (isCurrentIngest(owner)) {
        const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: sources.length,
          stopped: owner.controller.signal.aborted, reason: PROJECT_IMPORT_RESULT_COPY.importFailed, scanLimitReached: owner.scanLimitReached });
        if (!published) {
          projectImportFeedback(() => actions?.showToast(PROJECT_IMPORT_RESULT_COPY.importFailed, 'error'));
        }
      }
    } finally {
      releaseIngest(owner);
    }
  }, [actions, addDocumentToProject, addDocumentsToProject, isCurrentIngest, publishImport, releaseIngest]);

  // "Add files…": the File System Access multi-file picker (capturing a handle per
  // file so Chromium stores cheap handle refs) with the hidden <input multiple>
  // fallback for Safari/Firefox (snapshot path).
  const handleAddFiles = useCallback(async () => {
    if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return;
    if (supportsFileSystemAccess()) {
      const owner = beginIngest('files');
      if (!owner) return;
      try {
        const picked = await pickOpenFiles();
        if (picked && picked.length > 0 && isCurrentIngest(owner) && !owner.controller.signal.aborted) {
          await runIngest(owner, picked.map((entry) => ({ file: entry.file, handle: entry.handle })));
        }
      } catch {
        if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
          const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: null, stopped: false,
            reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: owner.scanLimitReached });
          if (!published) projectImportFeedback(() => actions?.showToast(PROJECT_IMPORT_RESULT_COPY.importFailed, 'error'));
        }
      } finally {
        releaseIngest(owner);
      }
      return;
    }
    if (fileInputRef.current) {
      filePickerIntentRef.current = {
        projectEpoch: filePickerProjectEpochRef.current,
        projectId: project.id,
      };
      fileInputRef.current.click();
    }
  }, [actions, beginIngest, cardIngest, isCurrentIngest, project.id, publishImport, releaseIngest, runIngest]);

  // "Add folder…": desktop folder grants when the host provides `folders`, or Chromium's
  // directory picker otherwise (the button is hidden where neither is available).
  const handleAddFolder = useCallback(async () => {
    const folders = getPlatformHost().folders;
    if (!folders && !supportsDirectoryPicker()) return;
    const owner = beginIngest('folder');
    if (!owner) return;
    try {
      let skippedDirectoriesAtMaxDepth = 0;
      let unreadableDirectories = 0;
      let unreadableFiles: readonly UnreadableDirectoryFile[] = [];
      let skippedImages: readonly PreSkippedImportFile[] = [];
      let limitReached = false;
      let sources: IngestSource[] = [];
      if (folders) {
        const picked = await pickFolderSource({ folders });
        if (!picked?.record || !isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        const { grantId } = picked.record;
        const [{ isIngestableFileName }, { listGrantPhotos }] = await Promise.all([
          import('@/lib/library/bulkIngest'),
          import('@/ui/hub/pickFolderAsProject'),
        ]);
        if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        const listed = await listGrantPhotos(folders, grantId, isIngestableFileName);
        if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        ({ skippedDirectoriesAtMaxDepth, unreadableDirectories, skippedImages, listingCut: limitReached } = listed);
        sources = listed.photos.map((photo) => ({
          file: new File([], photo.name, { lastModified: photo.modified }),
          folder: { grantId, path: photo.path, size: photo.size },
        }));
      } else {
        const directory = await pickDirectory();
        if (!directory || !isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        const [{ isIngestableFileName }, { skippedFolderImageReason }] = await Promise.all([
          import('@/lib/library/bulkIngest'),
          import('@/lib/library/bulkIngestSummary'),
        ]);
        if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        const folderSkipped: PreSkippedImportFile[] = [];
        const accept = (name: string): boolean => {
          if (isIngestableFileName(name)) return true;
          const reason = skippedFolderImageReason(name);
          if (reason) folderSkipped.push({ name, reason });
          return false;
        };
        const {
          entries,
          skippedDirectoriesAtMaxDepth: skipped,
          unreadableFiles: scanUnreadableFiles,
          unreadableDirectories: scanUnreadableDirectories,
        } = await scanOpenableFilesInDirectory(directory, accept, {
          maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
          maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES,
          signal: owner.controller.signal,
          onProgress: (found) => reportFolderScanProgress(owner, found),
        });
        if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
        skippedDirectoriesAtMaxDepth = skipped;
        unreadableDirectories = scanUnreadableDirectories;
        unreadableFiles = scanUnreadableFiles;
        skippedImages = folderSkipped;
        limitReached = folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES);
        sources = entries.map((entry) => ({ file: entry.file, handle: entry.handle }));
      }
      if (skippedDirectoriesAtMaxDepth > 0) {
        owner.folderNotes.push(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH));
      }
      if (unreadableDirectories > 0) {
        owner.folderNotes.push(folderScanUnreadableSubfoldersNotice(unreadableDirectories));
      }
      if (limitReached) {
        owner.scanLimitReached = true;
        owner.folderNotes.push(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES));
      }
      const unreadablePreSkipped: PreSkippedImportFile[] = unreadableFiles.length > 0
        ? await (async () => {
          const { classifyError } = await import('@/lib/library/bulkIngestSummary');
          return unreadableFiles.map((entry) => ({ name: entry.name, reason: classifyError(entry.error) }));
        })()
        : [];
      const preSkipped: PreSkippedImportFile[] = [...unreadablePreSkipped, ...skippedImages];
      if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return;
      if (sources.length === 0 && preSkipped.length === 0) {
        const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: 0, stopped: false,
          reason: PROJECT_IMPORT_RESULT_COPY.noSources, scanLimitReached: owner.scanLimitReached });
        if (!published && !limitReached) projectImportFeedback(() => actions?.showToast('No supported photos were found in that folder.', 'info'));
        return;
      }
      await runIngest(owner, sources, preSkipped);
    } catch (error) {
      if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
        const reason = folderSourceFailureReason(error, PROJECT_IMPORT_RESULT_COPY.preparationFailed);
        const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: null, stopped: false, reason, scanLimitReached: owner.scanLimitReached });
        if (!published) projectImportFeedback(() => actions?.showToast(reason, 'error'));
      }
    } finally {
      releaseIngest(owner);
    }
  }, [actions, beginIngest, isCurrentIngest, publishImport, releaseIngest, reportFolderScanProgress, runIngest]);

  // "Import from Photos…" (desktop app only): the system Photos picker, then the same snapshot ingest
  // Add Photos… runs for picked files. The import is reserved before the picker opens, so a drop meanwhile
  // gets the busy notice; `trigger` must be the person's own event (the picker refuses anything else).
  const handleImportFromPhotos = useCallback(async (trigger: PersonEvent) => {
    if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) {
      actions?.showToast(PROJECT_INGEST_BUSY, 'info');
      return;
    }
    const owner = beginIngest('files');
    if (!owner) return;
    let taken = false;
    try {
      const result = await importFromPhotos(trigger, {
        drop: (files) => {
          if (!isCurrentIngest(owner) || owner.controller.signal.aborted) return false;
          taken = true;
          void runIngest(owner, files.map((file) => ({ file })));
          return true;
        },
      });
      // A pick that a Stop overtook says nothing more: the stop already reported itself.
      const notice = owner.controller.signal.aborted ? null : photosImportNotice(result, PROJECT_INGEST_BUSY);
      if (notice) actions?.showToast(notice, result.status === 'not-taken' ? 'info' : 'error');
    } finally {
      if (!taken) releaseIngest(owner);
    }
  }, [actions, beginIngest, cardIngest, isCurrentIngest, project.id, releaseIngest, runIngest]);
  const offerPhotosImport = canImportFromPhotos();

  // Whole-pane drop: resolve a re-grantable handle per item synchronously (the
  // DataTransfer is neutered once the handler returns), then ingest handle sources
  // on Chromium or plain-File snapshot sources on Safari/Firefox.
  const handleIngestDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      // The pane sits inside #canvas-workspace, whose own onDrop opens files as
      // tabs — without this, an ingest drop is double-handled by both.
      event.stopPropagation();
      setDragActive(false);
      if (Array.from(event.dataTransfer.types ?? []).includes('application/x-gimpshop-family-photo')) return;
      if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
        return;
      }
      const files = Array.from(event.dataTransfer.files ?? []);
      const handlePromises = Array.from(event.dataTransfer.items ?? [])
        .filter((item) => item.kind === 'file')
        .map((item) => getHandleFromDataTransferItem(item));
      const hasFilePayload = files.length > 0 || handlePromises.length > 0;
      const owner = beginIngest('detail-drop');
      if (!owner) {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
        return;
      }
      void resolveDropSources(files, handlePromises, owner.controller.signal, (found) => reportFolderScanProgress(owner, found)).then(
        async ({ sources, truncated, skippedDirectoriesAtMaxDepth, unreadableFiles, unreadableDirectories, skippedImages }) => {
          if (!isCurrentIngest(owner) || owner.controller.signal.aborted) {
            releaseIngest(owner);
            return;
          }
          if (skippedDirectoriesAtMaxDepth > 0) {
            owner.folderNotes.push(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH));
          }
          if (unreadableDirectories > 0) {
            owner.folderNotes.push(folderScanUnreadableSubfoldersNotice(unreadableDirectories));
          }
          const unreadablePreSkipped: PreSkippedImportFile[] = unreadableFiles.length > 0
            ? await (async () => {
              const { classifyError } = await import('@/lib/library/bulkIngestSummary');
              return unreadableFiles.map((entry) => ({ name: entry.name, reason: classifyError(entry.error) }));
            })()
            : [];
          const preSkipped: PreSkippedImportFile[] = [...unreadablePreSkipped, ...skippedImages];
          if (!isCurrentIngest(owner) || owner.controller.signal.aborted) {
            releaseIngest(owner);
            return;
          }
          if (sources.length === 0 && preSkipped.length === 0) {
            try {
              if (hasFilePayload) {
                const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: 0, stopped: false,
                  reason: PROJECT_IMPORT_RESULT_COPY.noSources, scanLimitReached: truncated });
                if (!published) projectImportFeedback(() => actions?.showToast(PROJECT_DETAIL_COPY.emptyDrop, 'info'));
              }
            } finally {
              releaseIngest(owner);
            }
            return;
          }
          if (truncated) {
            owner.scanLimitReached = true;
            owner.folderNotes.push(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES));
          }
          void runIngest(owner, sources, preSkipped);
        },
      ).catch(() => {
        if (isCurrentIngest(owner) && !owner.controller.signal.aborted) {
          const published = publishImport(owner, { kind: 'incomplete', resolvedTotal: null, stopped: false,
            reason: PROJECT_IMPORT_RESULT_COPY.preparationFailed, scanLimitReached: owner.scanLimitReached });
          if (!published) projectImportFeedback(() => actions?.showToast(DROP_SOURCE_READ_FAILED, 'error'));
        }
        releaseIngest(owner);
      });
    },
    [actions, beginIngest, cardIngest, isCurrentIngest, project.id, publishImport, releaseIngest, reportFolderScanProgress, runIngest],
  );

  // Hidden-input fallback change handler: no handles, so every file takes the
  // durable snapshot path. Resets the input so re-picking the same file re-fires.
  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const intent = filePickerIntentRef.current;
    filePickerIntentRef.current = null;
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (
      files.length > 0
      && intent?.projectId === project.id
      && intent.projectEpoch === filePickerProjectEpochRef.current
      && shownProjectIdRef.current === intent.projectId
      && event.currentTarget === fileInputRef.current
    ) {
      const owner = beginIngest('files');
      if (owner) {
        void runIngest(owner, files.map((file) => ({ file })));
      } else {
        actions?.showToast(PROJECT_INGEST_BUSY, 'info');
      }
    }
  };

  const handleExportProject = useCallback((opener: HTMLButtonElement) => {
    if (openSessionBlocked || !selection.isCurrentView()) return;
    void archive.begin(opener);
  }, [archive, openSessionBlocked, selection]);

  const footerSummary = useMemo(() => projectFooterSummary(project, sizeBytes), [project, sizeBytes]);
  const meter = storage && storage.quotaBytes > 0 ? storageMeterMeta(storage.usageBytes, storage.quotaBytes) : null;
  // The desktop app is a host offering any desktop section (the capability test the save words use), never a host identity.
  const isDesktopHost = savesGoStraightToDownloads();
  const storageLabel = isDesktopHost ? PROJECT_FOOTER_COPY.desktopStorage : PROJECT_FOOTER_COPY.browserStorage;
  const showStorageMeter = showProjectStorageMeter(storage);
  const evictionPlacement = projectStorageEvictionPlacement(storage, storagePersisted, isDesktopHost);
  const projectDetailsId = `project-footer-details-${project.id}`;
  const notesLength = notesDraft.length;
  const notesPreview = firstTextLine(notesDraft);
  const usableLooks = (waitingInputs?.looks ?? []).filter(look => !look.stale).map(look => look.name).sort((a, b) => a.localeCompare(b));
  const BriefChevron = briefOpen ? ChevronDown : ChevronRight;
  const NotesChevron = notesOpen ? ChevronDown : ChevronRight;
  const filterActive = photoQuery.active;
  const canPickFolder = supportsDirectoryPicker() || getPlatformHost().folders !== null;
  const ingestBusy = ingestPhase !== null;
  const newPhotos = useProjectNewPhotos({
    projectId: project.id, documents: project.documents, shown: gridDocuments, grouped: grid.scope.groupByProduct || grid.scope.groupSimilarShots,
    filterActive, clearFilter: photoQuery.clear, landOnPhoto: grid.landOnPhoto, importing: ingestBusy,
    request: showPhotos, onRequestTaken: onShowPhotosTaken,
  });
  newPhotosRef.current = newPhotos;
  useEffect(() => (ingestBusy ? registerUnloadGuard(() => true) : undefined), [ingestBusy]);
  const { waiting, secondaryWaiting, dismissNewPhotos } = useProjectWaiting(project, waitingInputs, !ingestBusy);
  const cullLeft = useMemo(() => projectCullWaiting(projectCardDocumentSummary(project.documents), project.documents.length), [project.documents]);
  const cullWaiting = sortingIsNext(overview) ? cullLeft : null;
  const hasPhotos = project.documents.length > 0;
  // One reason per export door, read by its tooltip, its accessible name and its click guard.
  // The header door renders only with photos, so an empty exportable list means every photo is a placeholder.
  const exportPhotosRefusal = shopReadyRefusal ?? (working ? PROJECT_BUSY_REFUSAL : !actions ? PROJECT_EDITOR_NOT_READY_REFUSAL
    : exportableProjectDocuments.length === 0 ? PROJECT_PLACEHOLDER_REFUSAL : null);
  const exportShownRefusal = shopReadyRefusal ?? (working ? PROJECT_BUSY_REFUSAL : !actions ? PROJECT_EDITOR_NOT_READY_REFUSAL
    : visibleDocuments.some(ref => ref.source.kind !== 'placeholder') ? null : PROJECT_PLACEHOLDER_REFUSAL);
  const removeRejectsRefusal = working ? PROJECT_BUSY_REFUSAL : null;
  useLayoutEffect(() => registerProjectMethodImportGuard(project.id,
    () => !!ingestOwnerRef.current || cardIngest?.hasRequest(project.id) === true), [project.id, cardIngest]);
  const methodsRefusal = project.documents.length < 3 ? PROJECT_DETAIL_COPY.methodsNeedsPhotos : ingestBusy ? PROJECT_DETAIL_COPY.methodsIngestBusy : null;
  const dismissWaitingNewPhotos = () => {
    dismissNewPhotos();
    methodsTriggerRef.current?.focus({ preventScroll: true });
  };
  const openFullReview = (
    destination: Extract<ProjectWaitingDestination, { kind: 'review' }>,
    opener: HTMLButtonElement,
  ) => {
    rememberDialogOpener(opener);
    setMethodsOpen(projectWaitingMethodsFlow(destination));
  };
  const overviewShown = triageResult ? null : !photoQuery.active ? 'added' : projectPhotoQueryActive({ ...photoQuery.query, lookState: 'any' }) ? null : shownStage;
  const showStage = (set: ProjectStageSet | 'added') => {
    tileCull.cancelFocus();
    if (triageResult) clearProjectTriage();
    if (set === 'added') photoQuery.clear();
    else photoQuery.change({ ...EMPTY_PROJECT_PHOTO_QUERY, lookState: `stage-${set}` });
  };
  const openWaitingDestination = (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => {
    const query = projectWaitingCullQuery(destination);
    if (query) {
      tileCull.cancelFocus();
      photoQuery.change(query);
      photoQuery.setExpanded(true);
      return;
    }
    if (destination.kind === 'new-photos' && (ingestOwnerRef.current || cardIngest?.hasRequest(project.id))) return;
    if (destination.kind === 'review' && destination.section === 'checks') { seats.openReviewDesk({ jobId: destination.jobId, opener }); return; }
    rememberDialogOpener(opener);
    setMethodsOpen(projectWaitingMethodsFlow(destination));
  };
  // The band's Keep All Ready: Review's own bulk Keep for one finished run, with its progress and Stop in the band.
  const keepReadyFromBand = (jobId: string, total: number) => {
    if (!actions || waitsForKeep()) return;
    // For the run on the grid, exactly what the band counted: the drafts the grid shows ready (measured at full size
    // while the pass works), never more than the count the pressed button named, even if one passed since it was
    // drawn. Any other run keeps the ready drafts the record lets join, read at the press (the same rule), and at
    // most the count its button named.
    const counted = jobId === resultRunId ? [...keepSource].sort((a, b) => a - b).slice(0, total) : null;
    const onlyOrdinals = counted ? new Set(counted) : undefined;
    const signal = beginCatalogueKeepAll(project.id, counted ? counted.length : total);
    if (!signal) return;
    // What the kept-files line reports on: these photos, and whether this Keep was Keep and Save.
    if (counted) setLastKeep({ ids: counted.flatMap(ordinal => resultRunTargetIds[ordinal] ?? []), saving: savesOnKeep });
    focusProjectStatusBand();
    void import('./catalogue-flow/catalogueKeepAllReady')
      .then(({ keepAllReadyOnPage }) => keepAllReadyOnPage(actions, project, jobId, {
        signal, onProgress: (done, count) => reportCatalogueKeepAll(project.id, done, count), onlyOrdinals, lookedAtRule: true,
        ...(counted ? {} : { atMost: total }),
      }))
      .then(result => {
        const toast = catalogueKeepAllEndToast(result, signal.aborted, catalogueKeepAllProgress(project.id));
        if (toast) actions.showToast(toast.message, toast.tone);
      }, () => actions.showToast(PROJECT_STATUS_BAND_COPY.keepUnavailable, 'error'))
      .finally(() => { endCatalogueKeepAll(project.id); focusProjectStatusBand(); });
  };
  /** `Fix with Ask`, on the page's lines and in Review; absent in a build without Ask, which then draws no button. */
  const openPhotoInAsk = __AGENTIC_PROVIDERS__ && __AGENT_RUNS__ ? (refId: string): boolean => seats.askAbout([refId]) : undefined;
  // Ask beside this page sends an engine request's photo here to open, as a double-click on its tile does.
  const openForAskEngine = useRef(handleOpenDocument);
  openForAskEngine.current = handleOpenDocument;
  const toastForAskEngine = useRef(actions?.showToast);
  toastForAskEngine.current = actions?.showToast;
  useEffect(() => __AGENTIC_PROVIDERS__ && __AGENT_RUNS__ ? registerHubAskPhotoOpener(project.id, {
    open: async refId => {
      const ref = useLibraryStore.getState().projects.find(entry => entry.id === project.id)?.documents.find(doc => doc.id === refId);
      if (!ref || ref.source.kind === 'placeholder') return 'gone';
      let reported = false;
      const opened = await openForAskEngine.current(ref, undefined, false, () => { reported = true; });
      return opened ? 'opened' : reported ? 'reported' : 'failed';
    },
    say: message => { toastForAskEngine.current?.(message, 'error'); },
  }) : undefined, [project.id]);
  // Show Files beside the last export: the record's files with each photo's name now.
  const exportFiles = useMemo(() => delivery?.record ? { last: delivery.record, documents: project.documents } : null,
    [delivery?.record, project.documents]);
  const exportView = batchExport.view;
  const exportDetailsElsewhere = selection.result?.operation.kind === 'export' && selection.result.outcomes.length > 0
    && (selection.result.exportDelivery != null || selection.result.outcomes.every(outcome => outcome.status === 'download-requested'));
  // A finished export or backup says what it saved on the page itself, with Show in Finder on desktop.
  const savedResults = [
    exportView?.saved ? { key: 'export', ...projectSavedResult('photos', exportView.saved.count, exportView.saved.fileName) } : null,
    archive.receipt?.requestStatus === 'requested' && archive.receipt.includedCount > 0
      ? { key: 'backup', ...projectSavedResult('backup', archive.receipt.includedCount, archive.receipt.filename) } : null,
  ].filter(result => result !== null);
  // One stage band in place of the stacked strips: import, waiting, last export and the export run.
  // A finished export's receipt joins the status band's Details; removal and progress stay on the page.
  // Undo notices render inline in the status band itself, so they never pull an export receipt back onto the page.
  const exportResultInBand = selection.result?.operation.kind === 'export' && selection.removal === null
    && selection.progress === null;
  // The running export's counts with its failures, which the band's words do not carry.
  const exportBatch = catalogueExportBatch(exportView);
  // The live Look run's own counts, so the running band splits ready from need-you instead of reading only its label.
  const runJobId = waiting?.destination.kind === 'review' && waiting.destination.section === 'progress' ? waiting.destination.jobId : null;
  const runJob = runJobId ? waitingInputs?.jobs?.find(job => job.id === runJobId) ?? null : null;
  const allReady = [...photoResolvedStates.values()].filter(state => state === 'ready').length;
  // The finished run on the grid, counted from the grid's own states (one source for the band, Ask, Details and Keep):
  // its ready drafts, and how many Keep may take now (the measured ones while the full-size pass works, else all).
  const finishedRunId = waiting?.destination.kind === 'review' && waiting.destination.section === 'ready' ? waiting.destination.jobId : null;
  const measuredRun = !runJob && finishedRunId !== null && finishedRunId === resultRunId
    ? { ready: readyOrdinals.length, held: resultPinned.length, stopping: false, measured: fullSize.keepAllOrdinals?.size ?? readyOrdinals.length,
      keepable: keepSource.length, ...spotCheckWait(keepJoin, readyOrdinals, firstRow.plan),
      ...(fullSize.unavailable ? { checkedWhenKept: true } : {}) } : null;
  const leftAloneCount = leftAloneIds.size;
  // Keep and Save: the watched folder would write every ready photo of the run on Keep.
  const savesOnKeep = useMemo(() => watched !== null
    && keepAndSave(resultRunTargetIds.filter(id => photoResolvedStates.get(id) === 'ready'), watched).label === 'keep-and-save',
  [watched, resultRunTargetIds, photoResolvedStates]);
  // "14 new photos since Tuesday": only the new photos still waiting, and only while its numbers are the band's own.
  const room = useRoom(project.id, runJob?.id ?? null);
  const roomReviewJobId = runJob?.id ?? resultRunId;
  const awayNewIds = useMemo(() => away ? newSince(project.documents, away.since, away.back) : NO_TARGET_IDS, [away, project.documents]);
  const awayMeasured = fullSize.keepAllOrdinals;
  const awayCounts = useMemo(() => awayNewIds.length ? awaySummary({ newIds: awayNewIds, resolvedStates: photoResolvedStates,
    measuredIds: awayMeasured ? new Set([...awayMeasured].flatMap(ordinal => resultRunTargetIds[ordinal] ?? [])) : null }) : null,
  [awayNewIds, photoResolvedStates, awayMeasured, resultRunTargetIds]);
  const sinceLine = away && awayCounts && awayCounts.total > 0 ? {
    words: sinceWords(away.since, Date.now()), total: awayCounts.total, ready: awayCounts.ready, needYou: awayCounts.needYou,
    working: awayCounts.working + (runJob ? awayCounts.noLook : 0),
  } : null;
  // Details' "This run": the newest finished run's photos by state, from the same states the grid and band show, so
  // its counts add up to the photos the run and the person's choices cover. Built once per change of those inputs.
  const runDetailsMeasured = measuredRun?.measured ?? null;
  const runDetails = useMemo((): RunDetailsInput | null => {
    const targets = resultRunJob?.plan.projectMethod?.targets;
    if (!resultRunJob || !targets?.length || projectMethodReviewIsLive(resultRunJob)) return null;
    const runIds = new Set(targets.map(target => target.documentRefId));
    const counts = runPhotoCounts({ ids: runIds, documents: project.documents, decisions: photoDecisions,
      resolvedStates: photoResolvedStates, setAsideIds: setAside.ids });
    const leftAlone = [...leftAloneIds].filter(id => !runIds.has(id)).length;
    return { photos: runIds.size + leftAlone, ...counts, measured: runDetailsMeasured, leftAlone, results: targets.length,
      evidence: projectRecordView.evidence };
  }, [resultRunJob, project.documents, photoDecisions, photoResolvedStates, leftAloneIds, runDetailsMeasured, projectRecordView.evidence, setAside.ids]);
  // After a spot check the person changed (set aside), the band offers Look Through the Rest first, while ready results
  // with no counted look remain. Putting the result back, or looking at the rest, returns Keep to first place.
  const lookThroughFirst = useMemo(() => {
    const view = spotChecks.view;
    if (!view || !resultRunId || !firstRow.plan || setAside.count === 0) return false;
    const resultIdOf = (ordinal: number) => `method:${resultRunId}:${ordinal}`;
    const asideResults = new Set(resultRunTargetIds.flatMap((id, ordinal) => setAside.ids.has(id) ? [resultIdOf(ordinal)] : []));
    if (!view.changedResultIds.some(id => asideResults.has(id))) return false;
    return resultRunTargetIds.some((id, ordinal) => photoResolvedStates.get(id) === 'ready' && !view.lookedResultIds.has(resultIdOf(ordinal)));
  }, [spotChecks.view, resultRunId, firstRow.plan, setAside.count, setAside.ids, resultRunTargetIds, photoResolvedStates]);
  // What the band's one-click Export sends, kept photos and photos left alone alike: the band and Ask both name this count.
  const deliverableExport = useMemo(() => withoutCulledRejects(projectDeliverableDocuments(exportableProjectDocuments, photoDecisions)),
    [exportableProjectDocuments, photoDecisions]);
  const exportCanRetryRemaining = selection.result?.operation.kind === 'export' && retrySelectedAvailable;
  const retryRemainingExport = () => {
    const operation = selection.result?.operation;
    if (operation?.kind !== 'export') {
      const request = interruptedExportRequest(project, delivery, photoLookStates);
      if (request) reviewExport(request);
      return;
    }
    // What each destination still needs is kept with the destination, so finishing starts there.
    if (operation.destinations) { setDestinationsOpen(true); return; }
    const previous = reviewedExportRun.current;
    const guard = previous?.operation === operation ? previous.guard : undefined;
    selection.retry(refs => reviewExport({
      documents: refs,
      lookStates: photoLookStates,
      scope: operation.keptOnly ? PROJECT_BATCH_EXPORT_COPY.retryKeptScope : PROJECT_BATCH_EXPORT_COPY.retryScope,
      keptOnly: operation.keptOnly,
      resume: operation.resume,
      lookName: guard?.lookName,
    }, guard));
  };
  const statusCounts = useMemo(() => photoDecidedCounts(project.documents, photoDecisions), [project.documents, photoDecisions]);
  const importSummaryOnPage = Boolean(importNotice && importStatus?.needsLook);
  const editedCount = overview.ids.edited.size, isAllEdited = editedCount > 0 && editedCount === overview.ids.chosen.size;
  const runDone = useProjectRunDone(runJob?.id ?? null, runJob?.batchSummary?.completed);
  const liveStageInputs: CatalogueStageInputs = {
    photoCount: project.documents.length,
    run: runJob ? {
      ready: allReady, held: resultPinned.length, stopping: runJob.control.kind === 'cancel', pausing: runJob.control.kind === 'pause',
      // `completed` is every photo the run has finished; `processed` leaves out the ones that need the person.
      ...(runJob.batchSummary ? { done: runDone ?? runJob.batchSummary.completed, total: runJob.batchSummary.total } : {}),
    } : measuredRun ?? (finishedRunId ? { ready: waiting?.readyCount ?? 0, measured: waiting?.readyCount ?? 0, held: resultPinned.length, stopping: false } : null),
    ...(leftAloneCount > 0 ? { leftAlone: leftAloneCount } : {}),
    ...(runDetails ? { runSummary: true as const } : {}),
    importing: ingestPhase ? {
      label: ingestPhase === 'stopping' ? PROJECT_INGEST_STOPPING : !ingestProgress ? PROJECT_INGEST_PREPARING
        : ingestProgress.total === null ? projectIngestScanning(ingestProgress.done) : projectIngestAdding(ingestProgress.done, ingestProgress.total),
      stopping: ingestPhase === 'stopping',
      stopTitle: ingestPhase === 'preparing' ? PROJECT_INGEST_PREPARING_STOP_TOOLTIP : PROJECT_INGEST_STOP_TOOLTIP,
    } : importStatus?.landing ? { label: importStatus.landing, stopping: false } : null,
    importResult: importStatus && !importSummaryOnPage ? { needsLook: false } : null,
    exportRun: projectBandExportRun(exportView, selection.result, exportResultInBand, exportCanRetryRemaining),
    waiting,
    secondaryWaiting: waiting ? secondaryWaiting : null,
    cullWaiting,
    keptCount: statusCounts.kept,
    ...(editedCount > 0 ? { edited: { count: editedCount, isAll: isAllEdited } } : {}),
    originals: statusCounts.originals,
    leftOut: statusCounts.leftOut,
    ...bandExport(deliverableExport.documents, photoDecisions, leftAloneIds),
    delivery: hasPhotos && delivery ? catalogueDeliveryStageInput(delivery, changedDelivery.untouched,
      [...unsavedIds].filter(id => overview.ids.chosen.has(id) && !changedDelivery.ids.has(id)).length, formatRecentRelativeTime(delivery.receipt.at),
      projectLedgerSavedSummary(delivery.receipt, delivery.status) ?? PROJECT_EXPORT_ACTIVITY_COPY.summary(delivery.receipt, delivery.status)) : null,
    canChooseLook: methodsRefusal === null,
    firstRun: shouldShowFirstRunHint(project.documents.length),
    canKeepReady: Boolean(actions),
    // Set-aside results sit in the pinned row but are counted on their own.
    needYou: resultPinned.filter(ref => !setAside.inEveryRun.has(ref.id) && !beingRedone.has(ref.id)).length,
    ...(setAside.inEveryRun.size ? { setAside: setAside.inEveryRun.size } : {}),
    ...(lookThroughFirst ? { lookFirst: true } : {}),
    ...(savesOnKeep ? { keepLabel: KEPT_FILES_COPY.keepAndSave } : {}),
    resultsHeadline: own => !sinceLine || own.ready !== sinceLine.ready || own.needYou !== sinceLine.needYou ? PROJECT_STATUS_BAND_COPY.resultsInAll(own, allReady)
      : sinceLine.working > 0 ? SINCE_COPY.readySoFar(sinceLine.total, sinceLine.words, sinceLine.ready)
        : SINCE_COPY.withParts(sinceLine.total, sinceLine.words, sinceLine.ready, sinceLine.needYou),
    keeping: keepingReady,
    // Asked for, it holds the band from the press: rejects would otherwise take the stage before the suggestion mounts
    // to answer, and the button would do nothing.
    // With every photo edited by hand no look is pushed; Looks… still offers one.
    proposal: lookProposalPutAway || isAllEdited ? 'dismissed' : (lookProposalAvailable || lookProposalPending) && !methodsOpen ? 'showing' : null,
  };
  // After a Keep the band and Ask hold its last line until the photo states and the waiting items agree (no flash of a
  // state that was never true); a photo this page's Keep took that still reads ready means they do not yet.
  const stageInputs = useKeepSettle(liveStageInputs, lastKeep?.ids.some(id => photoResolvedStates.get(id) === 'ready') ?? false);
  const shopReadyInBand = shopReadyShowing && !(askSet && askResults) && !working && !ingestBusy;
  const stageModel = catalogueStage(stageInputs);
  noStatusRow.current = !(askSet && askResults) && !shopReadyInBand && !projectStatusBandShown(stageModel);
  const sampleHint = useSampleTourHint(project, stageModel.stage, stageModel.primary?.kind === 'stop');
  // Lines inside the band's panel, under its row, each only when it has something to say (an empty seat keeps today's band).
  const roomShown = room.full || (room.showFits && room.fits !== null);
  const roomLine = <RoomLine room={room} projectName={id => useLibraryStore.getState().projects.find(entry => entry.id === id)?.name ?? null}
    onMakeRoom={() => { if (roomReviewJobId) requestProjectMethodReview(project.id, roomReviewJobId); }}
    onOpenProject={id => openProjectHub({ section: 'projects', projectId: id })} />;
  const modelAsking = modelAsk.state === 'ask' || modelAsk.state === 'failed';
  // One line per remembered choice that made results in the shown run (or while it is applying), Keep Own Size first.
  const rememberedBandLines = [...remembered.active]
    .filter(entry => entry.usedOn > 0 || remembered.applying !== null)
    .sort((a, b) => (a.override === 'keep-size' ? 0 : 1) - (b.override === 'keep-size' ? 0 : 1))
    .map(entry => <Suspense key={`remembered-${entry.fixId}`} fallback={<div className="min-h-7" />}><RememberedBandLine choice={entry.override} photos={entry.usedOn}
      making={remembered.applying ? remembered.applying.total - remembered.applying.done : null}
      changedSince={remembered.secondThoughts.get(entry.fixId) ?? 0}
      showing={showingUsualChoice && usualShownFix === entry.fixId}
      onShow={() => { setUsualShownFix(entry.fixId); photoQuery.change({ lookState: 'usual-choice' }); }}
      onShowAll={() => { setUsualShownFix(null); photoQuery.change({ lookState: 'any' }); }}
      onForget={() => startForget(entry.fixId)} /></Suspense>);
  const bandLines = [
    reshots.length > 0 || reshotOutcome ? <ReshotQuestion key="reshot" project={project} recheck={recheckWatched} onSettled={focusProjectStatusBand} /> : null,
    roomShown ? <div key="room">{roomLine}</div> : null,
    watched && watched.waiting > 0 && (modelAsking || modelAsk.state === 'downloading') ? <Suspense key="model" fallback={<div className="min-h-7" />}><ObjectModelAsk ask={modelAsk} quiet waiting={watched.waiting} /></Suspense> : null,
    watched?.state === 'watching' && stageModel.stage === 'new-photos' ? <UnattendedTick key="tick" variant="band" folderName={watched.name} {...unattendedTick} /> : null,
    ...rememberedBandLines,
    sampleHint ? <Suspense key="sample-tour" fallback={<div className="min-h-7" />}><SampleTourHint hint={sampleHint}
      onReview={waiting?.destination.kind === 'review' ? opener => {
        const flow = projectWaitingMethodsFlow(waiting.destination);
        if (!flow) return;
        finishSampleTourStep('review');
        // The button goes with its line, so closing Review returns focus to the Looks… button.
        rememberDialogOpener(methodsTriggerRef.current ?? opener);
        setMethodsOpen({ ...flow, reviewTogether: true });
      } : null}
      onStart={() => { finishSampleTourStep('own-photos'); useLibraryStore.getState().setHubSection('start'); }}
      onDismiss={() => { finishSampleTourStep(sampleHint.step); focusProjectStatusBand(); }} /></Suspense> : null,
    watched && lastKeep ? <KeptFilesLine key="kept" project={project} folder={watched} keptIds={lastKeep.ids} undoneIds={NO_TARGET_IDS}
      saving={lastKeep.saving} onRetry={recheckWatched} /> : null,
  ].filter(line => line !== null);
  const bandBelow = bandLines.length ? <>{bandLines}</> : null;
  // Project Ask opens on where the project stands: it reads this band and runs these same steps (askProjectStanding).
  useProvideAskProjectStanding(project.id, stageInputs, stageModel, {
    onShowProposal: askForLookProposal,
    // Ask passes the count its own step named, so its Keep N keeps N even if the band moved since Ask drew it.
    onKeepReady: (jobId, count) => keepReadyFromBand(jobId, count ?? bandKeepCount(stageModel.primary)),
    onShowHeld: jobId => {
      if (!seats.openReviewDesk({ jobId: jobId || (resultRunId ?? ''), opener: methodsTriggerRef.current })) focusProjectStatusBand();
    },
    onChangeLook: () => { rememberDialogOpener(methodsTriggerRef.current); setMethodsOpen({ reviewJobId: null }); },
    onExport: () => beginProjectExportReview(),
    onExportChanged: () => { if (changedDelivery.ready.length) beginProjectExportReview(changedDelivery.ready); },
    onShowTodo: () => showStage('todo'),
    onOpenWaiting: target => { if (methodsTriggerRef.current) openWaitingDestination(target.destination, methodsTriggerRef.current); },
    onStopImport: stopIngest,
    onStopExport: batchExport.stop,
    onStopKeep: () => stopCatalogueKeepAll(project.id),
  }, resultPinned.filter(ref => !setAside.inEveryRun.has(ref.id)).map(ref => ref.id));
  // Proposed without being asked only where nothing else is going on: photos, no look, no dialog, strip or busy work.
  const lookProposalShown = stageModel.stage === 'no-look' && methodsRefusal === null && !lookProposalPutAway
    && lookProposalAvailable !== false && !pageWorking && !shopReadyShowing;
  // A short count, unless the full line stands under the look or over the narrowed grid.
  const leftAloneCompact = leftAloneCount > 0 && !(lookProposalShown && !lookFolded) && !showingLeftAlone;
  // The left-alone line: what the selection would leave out of the look, or how many are left out, and the ways back.
  const selectedForLeaveAlone = [...selection.ids].filter(id => !leftAloneIds.has(id));
  const leftAloneLine = {
    leftAlone: leftAloneCount,
    selected: selectedForLeaveAlone.length,
    selectedWithResult: selectedForLeaveAlone.filter(id => (photoResolvedStates.get(id) ?? 'none') !== 'none').length,
    showing: showingLeftAlone,
    total: exportableProjectDocuments.length,
    onLeaveAlone: () => { void lookScope.leaveAlone([...selection.ids]); selection.clear(); },
    onShow: () => photoQuery.change({ lookState: 'left-alone' }),
    onShowAll: () => photoQuery.change({ lookState: 'any' }),
    onUseOnThese: () => { void lookScope.useOnTheseToo([...leftAloneIds]); },
  };
  const recipeRefusal = shopReadyRefusal ?? recipeRefusalReason(project.documents.length, ingestBusy, keepingDrafts);
  // The band's Export is one click with the remembered settings; Change… opens the dialog the band opened before.
  const quickExportKind = stageModel.stage !== 'export-problem'
    && (stageModel.primary?.kind === 'export' || stageModel.primary?.kind === 'export-changed') ? stageModel.primary.kind : null;
  const quickExportCode = useCatalogueQuickExport(quickExportKind !== null);
  const quickExportRejects = quickExportKind === 'export' ? deliverableExport : null;
  const quickExportDocuments = useMemo(() => quickExportRejects ? quickExportRejects.documents
    : quickExportKind === 'export-changed' && changedDelivery.ready.length ? exportableProjectDocuments.filter(ref => changedDelivery.ids.has(ref.id)) : [],
  [changedDelivery, exportableProjectDocuments, quickExportKind, quickExportRejects]);
  // What one click would leave behind, said beside the button and again on the receipt.
  const quickExportLeftOut = useMemo(() => quickExportCode && quickExportKind && photoLookSnapshot.status === 'ready'
    ? quickExportCode.catalogueExportLeftOut({
      documents: quickExportDocuments, project: project.documents, decisions: photoDecisions, changedOnly: quickExportKind === 'export-changed',
    }) : null, [photoDecisions, photoLookSnapshot.status, project.documents, quickExportCode, quickExportDocuments, quickExportKind]);
  // Read on each render (one small local read): the export dialog rewrites the remembered settings when it confirms.
  const quickExportFirst = quickExportKind === 'export' && stageModel.stage !== 'delivered';
  const quickExportSummary = quickExportCode && quickExportKind ? quickExportCode.catalogueProjectExportSummary(project.id, quickExportDocuments.length, quickExportFirst) : null;
  const quickExport = quickExportSummary !== null && quickExportDocuments.length > 0 ? {
    count: quickExportDocuments.length,
    summary: [quickExportLeftOut, quickExportSummary].filter(Boolean).join(' · '),
    split: PROJECT_STATUS_BAND_COPY.exportSplit(exportSplit(quickExportDocuments, photoDecisions)),
  } : null;
  const unsavedPhotoIdsNow = () => {
    const tabs = useDocumentTabsStore.getState();
    const editor = useEditorStore.getState();
    return projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty);
  };
  const exportToDestinations = (review: ConfirmedBatchExportReview, operation: ProjectDocumentBatchOperation) => {
    if (!actions || documentWorkRef.current || batchExportReview.showing || !selection.isCurrentView()) return false;
    selection.run(operation, review.documents, runSelectedExportWithSettings(review));
    return true;
  };
  const runQuickExport = () => {
    const kind = quickExportKind;
    if (refuseIfShopReadyRunning(project.id, actions?.showToast) || !quickExportCode || !kind || !actions || documentWorkRef.current || batchExportReview.showing) return;
    const openDialog = () => kind === 'export-changed' ? beginProjectExportReview(quickExportDocuments) : beginProjectExportReview();
    const unsaved = unsavedPhotoIdsNow();
    // The dialog names photos with unsaved edits and waits for the look ledger; one click never skips either.
    if (photoLookSnapshot.status !== 'ready' || project.documents.some(ref => unsaved.has(ref.id) && (ref.flag !== 'reject' || quickExportDocuments.includes(ref)))) { openDialog(); return; }
    const review = quickExportCode.catalogueQuickExport({
      projectId: project.id,
      first: quickExportFirst,
      documents: quickExportDocuments,
      namingUniverse: exportableProjectDocuments,
      projectName: project.name,
      scope: kind === 'export-changed' ? PROJECT_BATCH_EXPORT_COPY.photoScopes.changed
        : QUICK_EXPORT_SCOPE_NAMES[quickExportScopeKind(quickExportDocuments.length, exportableProjectDocuments.length,
          quickExportRejects?.rejectsLeftOut ?? 0)],
      lookStates: photoLookStates,
      fixKinds: photoFixKinds,
      ...(kind === 'export-changed' && delivery?.writtenNames?.size ? { lastExportedNames: delivery.writtenNames } : {}),
    });
    if (!selection.isCurrentView()) return;
    // No review: the remembered name template needs a value one click cannot fill; the dialog says which.
    if (!review) { openDialog(); return; }
    selection.run({
      kind: 'export',
      scope: review.scope,
      ...(quickExportLeftOut ? { leftOut: quickExportLeftOut } : {}),
      resume: batchExportResumeOf(review),
    }, review.documents, runSelectedExportWithSettings(review));
  };
  // The Project options menu's secondary actions keep the names, refusals and data hooks they had as buttons.
  const exportRefusal = openSessionBlocked ? PROJECT_BUSY_REFUSAL : project.documents.length === 0 ? PROJECT_ARCHIVE_RECEIPT_COPY.addDocument : null;
  const addCurrentLabel = PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName);
  const photosOnly = useMemo(() => projectContainsOnlyPhotos(project.documents), [project.documents]);
  const selectionToggle = <ProjectDocumentSelectionToggle busy={working} enabled={selection.enabled} photosOnly={photosOnly}
    onToggle={selection.toggleMode} triggerRef={selectionTriggerRef} />;
  // Continue This Project is always the first ⋯ item; the header keeps Add, Export Photos…, Looks… and ⋯.
  const continueInOptions = canContinueProject;
  const continueProject = (opener: HTMLButtonElement) => {
    if (openSessionBlocked) return;
    const target = projectContinueTarget(project, openSession.sessions);
    if (target) { openSession.begin([target], opener); return; }
    const requestedId = project.id;
    const sources = projectContinueSources(project);
    void reopenProjectSources(sources,
      () => useEditorStore.getState().hubOpen && useLibraryStore.getState().hubProjectId === requestedId,
      (ref, keepHubOpen) => handleOpenDocument(ref, project, keepHubOpen)).then(completed => {
        if (completed) return useLibraryStore.getState().setProjectEditingSession(requestedId,
          { documentIds: sources.map(ref => ref.id), activeDocumentId: sources.at(-1)?.id });
      }).catch(() => {});
  };
  const productListRefusal = working || ingestBusy ? PROJECT_BUSY_REFUSAL : !hasPhotos ? PROJECT_PRODUCT_LIST_MENU_COPY.needsPhotos : null;
  const duplicatesRefusal = working || ingestBusy ? PROJECT_BUSY_REFUSAL : !hasPhotos ? PROJECT_DETAIL_COPY.duplicatesNeedsPhotos : null;
  // One filled primary per page: the band's export (or Keep All Ready) or the suggested look takes it from the header's Looks…, and the
  // header's Export Photos… steps into the options menu while the band offers an export.
  const bandOffersExport = !shopReadyInBand && projectStatusBandOffersExport(stageModel);
  // The suggested look's Use button is the page's next step while it is on show, so it takes the primary too. While the
  // suggestion is still finding out whether it applies (a fraction of a second after a folder lands) the header stays
  // plain rather than flashing filled and back; it takes the primary once the suggestion says it does not apply, which
  // ends `lookProposalShown`.
  const bandFillsPrimary = projectStatusBandFillsPrimary(stageModel) || (lookProposalShown && methodsOpen === null);
  // Looks… fills only while neither the band nor the suggested look has a step of its own to offer.
  const looksRefusal = methodsRefusal ?? shopReadyRefusal ?? (keepingDrafts ? PROJECT_BUSY_REFUSAL : null);
  const headerLooksFilled = !bandFillsPrimary && !shopReadyShowing && catalogueHeaderLooksFills(stageModel);
  // The header Looks… and the band's Looks… (before any look) both run this, so they open the same dialog the same way.
  const openLooksDialog = () => {
    if (looksRefusal === null && !hubKeepRunning() && !isProjectShopReadyRunning(project.id) && !ingestOwnerRef.current && !cardIngest?.hasRequest(project.id)) {
      finishFirstRunHint();
      setMethodsTooltipOpen(false);
      if (reviewReturn) {
        takeClosedProjectMethodRun(project.id);
        setReviewReturn(null);
        setMethodsOpen({ reviewJobId: reviewReturn.jobId });
      } else setMethodsOpen({ reviewJobId: null });
    }
  };
  openLooksDialogRef.current = openLooksDialog; const projectFilm = useProjectFilmEntry(project, captureSelectedDocuments, () => archiveExportTriggerRef.current, working || ingestBusy);
  const refusedAddFolder: ProjectOptionsAction = {
    key: 'add-folder', label: PROJECT_DETAIL_COPY.addFolder, ariaLabel: PROJECT_DETAIL_COPY.addFolderName,
    detail: PROJECT_DETAIL_COPY.addFolderUnavailable, refused: true,
    dataAttribute: 'data-project-ingest-add-folder-unavailable', onSelect: () => {},
  };
  // Each inner list is one group of the ⋯ menu, a hairline between groups: this project's photos, runs, the command
  // line, and safekeeping. Archive sits last, beside Delete.
  const projectOptionGroups: ProjectOptionsAction[][] = [[
    ...(continueInOptions ? [{
      key: 'continue-project', label: PROJECT_CONTEXT_RETURN_COPY.continue, dataAttribute: 'data-project-continue',
      detail: openSessionBlocked ? PROJECT_BUSY_REFUSAL : undefined, refused: openSessionBlocked,
      onSelect: () => { if (archiveExportTriggerRef.current) continueProject(archiveExportTriggerRef.current); },
    }] : []),
    ...(activeDocument ? [{
      key: 'add-current', label: addCurrentLabel,
      ariaLabel: canAddCurrent ? addCurrentLabel : refusedProjectControlName(addCurrentLabel, working || photoBorrowed ? PROJECT_BUSY_REFUSAL : null),
      detail: working || photoBorrowed ? PROJECT_BUSY_REFUSAL : undefined,
      refused: !canAddCurrent, dataAttribute: 'data-project-add-current', onSelect: () => void handleAddCurrent(),
    }] : []),
    // Adding lives in one place: the empty project's drop box, then the header's Add ▾ menu once photos exist.
    ...(hasPhotos ? [] : [...(!canPickFolder ? [refusedAddFolder] : [])]),
    ...(hasPhotos && (bandOffersExport || titleRow.layout === 'folded') ? [{
      key: 'export-photos', label: PROJECT_DETAIL_COPY.exportPhotos, dataAttribute: 'data-project-export-photos',
      detail: exportPhotosRefusal ?? undefined, refused: exportPhotosRefusal !== null,
      onSelect: () => beginProjectExportReview(),
    }] : []),
    {
      key: 'match-product-list',
      label: PROJECT_PRODUCT_LIST_MENU_COPY.label,
      ariaLabel: refusedProjectControlName('Match to a Product List', productListRefusal),
      detail: productListRefusal ?? undefined,
      refused: productListRefusal !== null,
      dataAttribute: 'data-project-match-product-list',
      onSelect: () => productList.begin(archiveExportTriggerRef.current),
    },
    {
      key: 'destinations', label: 'Destinations…', dataAttribute: 'data-project-destinations-open',
      detail: hasPhotos ? undefined : PROJECT_ARCHIVE_RECEIPT_COPY.addDocument, refused: !hasPhotos,
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setDestinationsOpen(true); },
    }, {
      key: 'find-duplicates', label: PROJECT_DETAIL_COPY.findDuplicates, dataAttribute: 'data-project-find-duplicates',
      detail: duplicatesRefusal ?? undefined, refused: duplicatesRefusal !== null,
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setDuplicateReview(project); },
    },
    {
      key: 'shop-ready', label: PROJECT_DETAIL_COPY.shopReady, dataAttribute: 'data-project-shop-ready-open',
      detail: shopReadyElsewhere ? SHOP_READY_RUNNING_REFUSAL : working || ingestBusy ? PROJECT_BUSY_REFUSAL : hasPhotos ? PROJECT_DETAIL_COPY.shopReadyDetail : PROJECT_DETAIL_COPY.shopReadyNeedsPhotos, refused: shopReadyElsewhere || working || ingestBusy || !hasPhotos,
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setShopReady({ projectId: project.id, refIds: [], start: !shopReadyRunning }); },
    },
    {
      key: 'check-consistency', label: PROJECT_DETAIL_COPY.checkConsistency, dataAttribute: 'data-project-check-consistency',
      detail: duplicatesRefusal ?? undefined, refused: duplicatesRefusal !== null,
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setConsistencyCheck({ projectId: project.id, selectedIds: [...selection.ids] }); },
    }, projectFilm.menuAction,
  ], [
    {
      key: 'run-recipe', label: PROJECT_DETAIL_COPY.runRecipe, dataAttribute: 'data-project-automation-open',
      ariaLabel: refusedProjectControlName(PROJECT_DETAIL_COPY.runRecipe, recipeRefusal),
      detail: recipeRefusal ?? PROJECT_DETAIL_COPY.runRecipeDetail,
      refused: recipeRefusal !== null,
      onSelect: () => {
        if (waitsForKeep() || ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return;
        rememberProjectPhotoSelection(project.id, [...selection.ids]);
        openProjectAutomation(project.id);
      },
    },
    {
      key: 'run-automation', label: PROJECT_RUN_AUTOMATION_MENU_COPY.label, dataAttribute: 'data-project-run-automation',
      ariaLabel: refusedProjectControlName(PROJECT_RUN_AUTOMATION_MENU_COPY.label, recipeRefusal),
      detail: recipeRefusal ?? PROJECT_RUN_AUTOMATION_MENU_COPY.detail,
      refused: recipeRefusal !== null,
      onSelect: () => {
        if (waitsForKeep() || ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) return;
        rememberDialogOpener(archiveExportTriggerRef.current);
        setRunAutomationOpen(true);
      },
    },
    // These two start unattended work; their header buttons show only while on.
    ...(hotFolderAvailable() ? [{
      key: 'watch-folder', label: HOT_FOLDER_COPY.launch, dataAttribute: 'data-project-watch-folder', runsAfterClose: true,
      onSelect: () => openFromProjectMenu(hotFolderOpenRef),
    }] : []),
    ...(scheduleRunAvailable() ? [{
      key: 'schedule-run', label: SCHEDULE_RUN_COPY.launch, dataAttribute: 'data-project-schedule-run', runsAfterClose: true,
      onSelect: () => openFromProjectMenu(scheduleOpenRef),
    }] : []),
    {
      key: 'brand-kits', label: PROJECT_DETAIL_COPY.brandKits, dataAttribute: 'data-project-brand-kits',
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setBrandKits('open'); },
    },
    {
      key: 'recipe-history', label: PROJECT_DETAIL_COPY.recipeHistory, dataAttribute: 'data-project-recipe-history',
      onSelect: () => window.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs', {
        detail: { opener: 'recipe-history', projectId: project.id },
      })),
    },
  ], [
    {
      key: 'save-template', label: PROJECT_CARD_COPY.saveAsTemplate, dataAttribute: 'data-project-save-template',
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setSetupDialog('template'); },
    },
    { key: 'duplicate-setup', label: PROJECT_CARD_COPY.duplicateSetup, dataAttribute: 'data-project-duplicate-setup', detail: shopReadyRefusal ?? undefined, refused: shopReadyRunning, onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setSetupDialog('project'); } },
  ], [
    {
      key: 'command-line-copy', label: COMMAND_LINE_MENU_COPY.copy, detail: COMMAND_LINE_MENU_COPY.copyDetail, dataAttribute: 'data-project-command-line-copy',
      onSelect: () => { rememberDialogOpener(archiveExportTriggerRef.current); setCommandLine('copy'); },
    },
    {
      key: 'command-line-results', label: COMMAND_LINE_RESULTS_MENU_COPY.open, detail: COMMAND_LINE_RESULTS_MENU_COPY.openDetail,
      dataAttribute: 'data-project-command-line-results',
      onSelect: () => { seats.openRunFolder({ opener: archiveExportTriggerRef.current }); },
    },
  ], [
    {
      key: 'export', label: exportBusy ? PROJECT_DETAIL_COPY.backupProjectBusy : PROJECT_DETAIL_COPY.backupProject,
      ariaLabel: refusedProjectControlName(PROJECT_DETAIL_COPY.backupProjectName, exportRefusal),
      detail: exportRefusal ?? undefined,
      refused: exportRefusal !== null, dataAttribute: 'data-project-export-archive',
      onSelect: () => { if (archiveExportTriggerRef.current) handleExportProject(archiveExportTriggerRef.current); },
    },
    ...(savedContextFor === project.id ? [{
      key: 'saved-context', label: PROJECT_CONTEXT_RETURN_COPY.title, dataAttribute: 'data-project-saved-context',
      onSelect: () => setContextOpenFor(contextOpen ? null : project.id),
    }] : []),
  ]];
  const projectOptionActions = projectOptionGroups.flatMap((group, groupIndex) =>
    group.map((action, index) => (groupIndex > 0 && index === 0 ? { ...action, separatorBefore: true } : action)));
  const archiveAction: ProjectOptionsAction = {
    key: 'archive-project', label: PROJECT_LIFECYCLE_COPY.archive, dataAttribute: 'data-project-archive',
    detail: shopReadyRefusal ?? (working || ingestBusy ? PROJECT_BUSY_REFUSAL : undefined), refused: shopReadyRunning || working || ingestBusy,
    onSelect: () => { if (!isProjectShopReadyRunning(project.id)) void useLibraryStore.getState().archiveProject(project.id, true).then(onBack).catch((error: unknown) => actions?.showToast(unreadableRefusal ?? refusedChangeWords(error, PROJECT_LIFECYCLE_COPY.failure), 'error')); },
  };
  const addMenuItems: ProjectAddAction[] = [
    {
      key: 'add-photos', label: FIRST_RUN_EMPTY_COPY.addPhotos,
      ariaLabel: refusedProjectControlName(FIRST_RUN_EMPTY_COPY.addPhotos, ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : null),
      detail: ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : PROJECT_DETAIL_COPY.addPhotosTooltip(project.name),
      refused: ingestBusy, dataAttribute: 'data-project-add-photos', onSelect: () => void handleAddFiles(),
    },
    ...(canPickFolder ? [{
      key: 'add-folder', label: PROJECT_DETAIL_COPY.addFolder,
      ariaLabel: refusedProjectControlName(PROJECT_DETAIL_COPY.addFolder, ingestBusy ? PROJECT_DETAIL_COPY.addFolderIngestBusy : null),
      detail: ingestBusy ? PROJECT_DETAIL_COPY.addFolderIngestBusy : addFolderTooltip(),
      refused: ingestBusy, dataAttribute: 'data-project-ingest-add-folder', onSelect: () => void handleAddFolder(),
    }] : [refusedAddFolder]),
    ...(offerPhotosImport ? [{
      key: 'import-photos', label: PHOTOS_IMPORT_COPY.label,
      ariaLabel: refusedProjectControlName(PHOTOS_IMPORT_COPY.label, ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : null),
      detail: ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : PHOTOS_IMPORT_COPY.tooltip,
      refused: ingestBusy, dataAttribute: 'data-project-import-photos', onSelect: (trigger: PersonEvent) => void handleImportFromPhotos(trigger),
    }] : []),
  ];

  // Grid tiles are memoized and call back through this host, refreshed after every commit, so a tile re-renders
  // only when its own photo, selection or chrome changes.
  const gridTileHost = useRef<ProjectGridTileHost | null>(null);
  const tileClicked = useRef(false);
  const strayDouble = useRef(false);
  useLayoutEffect(() => {
    gridTileHost.current = {
      activate: (ref, event) => {
        // A double-click on a hub card opens the project on its first click. The second lands on whatever photo is
        // now under the pointer: it neither selects that photo nor, through the dblclick that follows at once, opens it.
        if (event.detail > 1 && !tileClicked.current) {
          strayDouble.current = true;
          window.setTimeout(() => { strayDouble.current = false; }, 0);
          return;
        }
        tileClicked.current = true;
        if (working) return;
        // Safari leaves focus where it was when a button is clicked, and the arrow keys would then start elsewhere.
        if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
        if (event.shiftKey) selection.selectRange(ref.id, gridDocuments, event.ctrlKey || event.metaKey || selection.enabled);
        else if (event.ctrlKey || event.metaKey || selection.enabled) selection.toggle(ref.id);
        else selection.selectOnly(ref.id);
      },
      open: (ref, opener, withSelection) => { if (!strayDouble.current) openGridPhoto(ref, opener, withSelection); },
      keyDown: grid.keyDown,
      focus: grid.focus,
      blur: grid.blur,
      check: (ref, extendRange) => {
        // While Ask's drafts are on the grid a draft's tick includes it in Keep All. A draft busy being kept or redrafted
        // takes no tick: sending it would post Ask's "a change is in progress" into a thread that may be closed.
        const askResult = askResults?.byRef.get(ref.id);
        if (askSet && askResult?.state === 'ready') { if (askResult.includable) askSet.onToggle(askResult.tileId, !askResult.included); return; }
        if (extendRange) selection.selectRange(ref.id, gridDocuments, true);
        else selection.toggle(ref.id);
      },
      renameFromMenu: ref => grid.beginRename(ref, selection.ids.has(ref.id) ? captureSelectedDocuments() : [ref]),
      rename: ref => grid.beginRename(ref, [ref]),
      info: grid.openInfo,
      quickLook: grid.openQuickLook,
      selecting: () => selection.enabled,
      menuTargets: ref => selection.ids.has(ref.id) ? selection.ids.size : 1,
      menuMarks: ref => sharedMenuMarks(selection.ids.has(ref.id) ? captureSelectedDocuments() : [ref]),
      flagFromMenu: (ref, value) => {
        if (working) return;
        const route = projectMenuMarkRoute(selection.ids.has(ref.id), value);
        if (route === 'photo' && value !== null) gridMetadata.flag(ref.id, value);
        else selection.run({ kind: 'flag', value }, route === 'selection' ? captureSelectedDocuments() : [ref]);
      },
      rateFromMenu: (ref, value) => {
        if (working) return;
        const route = projectMenuMarkRoute(selection.ids.has(ref.id), value);
        if (route === 'photo' && value !== null) gridMetadata.rate(ref.id, value);
        else selection.run({ kind: 'rating', value }, route === 'selection' ? captureSelectedDocuments() : [ref]);
      },
      removeFromMenu: (ref, opener) => {
        if (working) return;
        if (!selection.ids.has(ref.id)) { beginRemoveOne(ref); return; }
        if (selection.requestRemoval(captureProjectDocumentTargets(captureSelectedDocuments()))) rememberDialogOpener(opener);
      },
      detailsChange: (ref, open) => {
        // A closing panel clears only itself, and does not pull focus back when another photo's panel just
        // opened (that focus move would dismiss the new panel).
        setPhotoDetailsRefId(current => open ? ref.id : current === ref.id ? null : current);
        if (!open) setVersionsPopover(current => current?.refId === ref.id ? null : current);
      },
      versionsOpen: ref => versionsPopover?.projectId === project.id && versionsPopover.refId === ref.id,
      otherDetailsOpen: ref => photoDetailsRefId !== null && photoDetailsRefId !== ref.id,
      showProduct: ref => { const result = askResults?.byRef.get(ref.id); if (result) askSet?.onInspect?.(result.tileId); },
      retryDraft: ref => { const result = askResults?.byRef.get(ref.id); if (result) askSet?.onRetry?.(result.tileId); },
      setAside: ref => { if (!setAside.setAside(ref)) actions?.showToast(SET_ASIDE_COPY.notSaved, 'error'); },
    };
  });

  const selectionResults = selection.result !== null || selection.removal !== null || selection.progress !== null
      ? <Suspense fallback={null}><ProjectDocumentSelectionResults result={selection.result} removal={selection.removal} removing={selection.removing} projectName={project.name} projectSync={project.sync} progress={selection.progress}
        exportProjectName={batchExport.view?.projectName}
        exportProgressShown={batchExport.view?.delivery != null && (batchExport.view.phase === 'running' || batchExport.view.phase === 'stopping')}
        busy={working} retryAvailable={retrySelectedAvailable} isCurrentView={selection.isCurrentView}
        returnFocusFallback={() => selectionTriggerRef.current ?? addPhotosRef.current}
        onRetry={() => {
          if (selection.result?.operation.kind === 'export') retryRemainingExport();
          else selection.retry();
        }}
        onDismiss={() => { selection.dismiss(); batchExport.dismiss(); }} onConfirm={selection.confirmRemoval} onClose={selection.closeRemoval} onStop={selection.stopRemoval}
        onLoadClose={() => { selection.closeRemoval(); selection.dismiss(); batchExport.dismiss(); }}
        onUndoFocusLost={selection.focusPhotos}
        onUndo={selection.undoable ? () => void selection.undoMarks(selection.undoable!) : undefined} /></Suspense> : null;
  // One tile, shared by the pinned row and the windowed grid.
  // A pinned tile sits outside the grid's roving focus, so each one is its own Tab stop.
  /** The unkept result this photo's tile shows, for Quick Look: an Ask draft, or the Look run's unless an unsaved edit covers it. */
  const tileResult = (ref: LibraryDocumentRef): QuickLookResultSource => {
    const ask = askResults?.byRef.get(ref.id), state = photoResolvedStates.get(ref.id);
    if (ask && ask.state !== 'none') return ask.state === 'ready' ? { askUrl: ask.afterUrl } : {};
    return { fromRun: (state === 'ready' || state === 'held') && !projectUnsavedSessionPreview(ref, editSession(ref)) };
  };
  const renderGridTile = (ref: LibraryDocumentRef, pinned = false, size: { readonly width: number; readonly height: number } = grid.size, compact = false) => {
    const session = editSession(ref);
    const unsavedEdit = projectSessionHasUnsavedEdit(ref, session);
    const edited = projectDocumentHasEdits(ref, session);
    const askResult = askResults?.byRef.get(ref.id);
    const askDraft = askResult?.state === 'ready' ? askResult : null;
    // An Ask draft shows as the tile's preview; held Before drops it, so the tile shows its original.
    const lookState = askResult?.doubt && !askResult.included && !(askDraft && holdingOriginals) ? 'needs-check' : askResult && askResult.state !== 'none' ? (askDraft && holdingOriginals ? 'none' : askResult.state) : photoResolvedStates.get(ref.id) ?? 'none';
    const tileThumbnail = askDraft ? (holdingOriginals ? null : askDraft.afterUrl) : projectUnsavedSessionPreview(ref, session);
    const isPlaceholder = ref.source.kind === 'placeholder';
    // Revision counts belong only to the exact project/ref captured by this live document.
    const activeLink = activeDocument ? getProjectDocumentLink(activeDocument.id) : undefined;
    const matchesActive = activeLink?.projectId === project.id && activeLink.refId === ref.id;
    const edits = editsSinceAdded(ref, matchesActive ? activeDocument?.revision : undefined);
    const detailsOpen = photoDetailsRefId === ref.id;
    const productLabel = detailsOpen ? projectPhotoProductLabel(ref) : null;
    const rating = documentRating(ref);
    const flag = documentFlag(ref);
    // EXIF capture facts, read locally at ingest; null for non-photos and
    // every record written before the parser existed.
    const captured = detailsOpen ? captureLine(ref) : null;
    // Versions require a snapshot-backed head (handle/placeholder refs have
    // no tile to copy). Sorted newest-first only for the open details panel.
    const isSnapshot = ref.source.kind === 'snapshot';
    const versions = detailsOpen ? [...(ref.versions ?? [])].sort((a, b) => b.savedAt - a.savedAt) : [];
    const reviewSourceCount = earlierVersionCount(ref);
    const versionsOpen = versionsPopover?.projectId === project.id && versionsPopover.refId === ref.id;
    const photoSessions = openSession.sessions.get(ref.id) ?? [];
    const hasSessionAbove = photoSessions.length > 0;

    return (
      <ProjectGridTile key={ref.id} host={gridTileHost} photo={ref} nameNumber={nameNumbers.get(ref.id)} projectId={project.id} pane={tileCull.paneRef}
        selected={askDraft ? askDraft.included : selection.ids.has(ref.id)} searchHit={searchHitRefId === ref.id || newPhotos.ringed.has(ref.id)} tabStop={pinned || grid.tabStopId === ref.id}
        working={working} selectionMode={askDraft !== null || selection.enabled} square={grid.scope.square} thumbnailHeight={size.height}
        triageReason={firstRow.captions.get(ref.id) ?? triageReasons.get(ref.id)} preview={tileThumbnail} edited={lookState === 'kept' ? unsavedEdit : edited}
        edits={edits} lookState={lookState} detailsOpen={detailsOpen} measuring={!askResult && fullSize.pendingPhotoIds.has(ref.id)}
        showProductSlot={hasProductMatches} showOriginal={holdingOriginals} compact={compact}
        offerSetAside={!askResult && setAside.offered(ref.id)} offerRetry={askResult?.note === 'failed'} offerProduct={askResult?.canPoint === true && askSet?.preparing !== true}
        lookStateWord={askResult ? askSetTileWord(askResult, lookState === 'none' ? null : projectLookStateWord(lookState))
          : lookState !== 'none' && setAside.inEveryRun.has(ref.id) ? SET_ASIDE_COPY.stateWord : undefined} lookStateDetail={askResult?.keepNote?.full}
        fixKind={askResult ? undefined : photoFixKinds.get(ref.id)}
        usualChoice={!askResult && remembered.touchedRefIds.has(ref.id)}
        details={detailsOpen ? (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="break-words text-[12px] font-medium text-primary">{ref.title}</span>
              {shouldShowSourceBadge(ref) ? <span className="text-[11px] text-muted">{documentSourceBadge(ref)}</span> : null}
              <Tooltip content={working ? PROJECT_BUSY_REFUSAL : null} side="top">
                <button type="button" aria-disabled={working || undefined} aria-label={refusedProjectControlName(PROJECT_GRID_COPY.renameOne, working ? PROJECT_BUSY_REFUSAL : null)}
                  className="btn btn-quiet focus-ring mo-press mb-1 rounded bg-button-fill px-2 py-1 hover:bg-button-fill-hover text-[12px] font-medium text-primary"
                  onClick={() => { if (!working) grid.beginRename(ref, [ref]); }}>{PROJECT_GRID_COPY.renameOne}</button>
              </Tooltip>
              {productLabel ? (
                <span className="break-words text-[11px] font-medium text-primary" data-project-doc-detail-sku={ref.id}>
                  SKU {productLabel}
                </span>
              ) : null}
              {ref.product?.title ? (
                <span className="break-words text-[11px] text-secondary" data-project-doc-detail-product-title={ref.id}>
                  {ref.product.title}
                </span>
              ) : null}
          <span className="numeric text-[11px] text-muted">
            {dimensionText(Math.round(ref.width), Math.round(ref.height))} ·{' '}
            {countNoun(ref.layerCount, 'layer')}
          </span>
          {captured ? (
            <span className="numeric truncate text-[11px] text-muted" data-project-doc-captured={ref.id} title={captured.exact}>
              Captured {captured.value}
            </span>
          ) : null}
          {captured?.camera ? (
            <span className="truncate text-[11px] text-muted" data-project-doc-camera={ref.id}>
              {captured.camera}
            </span>
          ) : null}
          {typeof ref.lastOpenedAt === 'number' ? (
            <span className="text-[11px] text-muted" title={exactTimeTitle(ref.lastOpenedAt)}>{PROJECT_DETAIL_COPY.opened(formatRecentRelativeTime(ref.lastOpenedAt))}</span>
          ) : null}
          {edits !== null && edits > 0 ? (
            <span className="text-[11px] text-muted" data-project-doc-edits={ref.id}>
              {`${countNoun(edits, 'edit')} since added`}
            </span>
          ) : null}
          <div
            aria-label={`Rate ${ref.title}`}
            className="mt-1.5 flex items-center gap-0.5"
            data-project-doc-cull-controls={ref.id}
            role="group"
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const filled = rating !== null && star <= rating;
              return (
                <Tooltip content={working ? PROJECT_BUSY_REFUSAL : star === 1 ? '1 star' : `${star.toString()} stars`} key={star} side="top">
                <button
                  aria-label={refusedProjectControlName(`Rate ${ref.title} ${star === 1 ? '1 star' : `${star.toString()} stars`}`, working ? PROJECT_BUSY_REFUSAL : null)}
                  aria-pressed={filled}
                  className="btn btn-hit btn-ghost focus-ring mo-press inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                  data-project-doc-rating-star={star.toString()}
                  aria-disabled={working || undefined}
                  onClick={event => { if (!working) tileCull.rate(ref.id, star, event); }}
                  type="button"
                >
                  <Star
                    aria-hidden="true"
                    className={'h-3.5 w-3.5 ' + (filled ? 'fill-primary text-primary' : '')}
                  />
                </button>
                </Tooltip>
              );
            })}
            <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Flag as pick, reject, or none'} side="top">
              <button
                aria-label={refusedProjectControlName(`Flag ${ref.title}: ${flag ?? 'none'}`, working ? PROJECT_BUSY_REFUSAL : null)}
                className={
                  'btn btn-hit btn-ghost focus-ring mo-press ml-auto inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ' +
                  (flag === 'pick'
                    ? 'text-accent hover:text-accent-hover'
                    : flag === 'reject'
                      ? 'text-danger hover:brightness-110'
                      : 'text-muted hover:text-primary')
                }
                data-project-doc-flag-toggle={ref.id}
                aria-disabled={working || undefined}
                onClick={event => { if (!working) tileCull.flag(ref.id, event); }}
                type="button"
              >
                <Flag
                  aria-hidden="true"
                  className={'h-3.5 w-3.5 ' + (flag ? 'fill-current' : '')}
                />
              </button>
            </Tooltip>
          </div>
          <ProjectOpenSessionActions refId={ref.id} title={ref.title} sessions={photoSessions}
            blocked={openSessionBlocked || actions === null} workflow={openSession} />
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <Tooltip content={ref.source.kind === 'placeholder' ? (ref.source.reason === 'remote-pending' ? PROJECT_SOURCE_RECOVERY_COPY.cloudCopy : PROJECT_SOURCE_RECOVERY_COPY.remoteHandle) : hasSessionAbove ? PROJECT_OPEN_SESSION_COPY.savedVersionTooltip : PROJECT_OPEN_SESSION_COPY.savedSourceTooltip} side="top">
              <button
                aria-label={refusedProjectControlName(hasSessionAbove ? PROJECT_OPEN_SESSION_COPY.savedVersionLabel(ref.title) : PROJECT_OPEN_SESSION_COPY.savedSourceLabel(ref.title), working ? PROJECT_BUSY_REFUSAL : (isPlaceholder ? PROJECT_PLACEHOLDER_REFUSAL : null))}
                className="btn btn-ghost focus-ring mo-press inline-flex min-h-6 items-center justify-center gap-1 rounded px-1 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                data-project-doc-open={ref.id}
                aria-disabled={working || isPlaceholder || undefined}
                onClick={() => { if (!working && !isPlaceholder) void handleOpenDocument(ref, project, false, undefined, hasSessionAbove); }}
                type="button"
              >
                <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{hasSessionAbove ? PROJECT_OPEN_SESSION_COPY.savedVersion : PROJECT_OPEN_SESSION_COPY.savedSource}</span>
              </button>
            </Tooltip>
            {ref.source.kind === 'placeholder' ? (
              <PlaceholderDownloadButton documentId={ref.id} projectId={project.id} title={ref.title}
                source={ref.source} busy={working || versionInspectionBlocked || restoreTarget !== null}
                onRecover={(opener, documentId) => sourceRecovery.begin(sourceRecoveryTriggerRef.current ?? opener, documentId)} />
            ) : null}
            <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Photo Info'} shortcut={working ? undefined : 'I'} side="top">
              <button
                aria-label={refusedProjectControlName('Photo Info', working ? PROJECT_BUSY_REFUSAL : null)}
                aria-disabled={working || undefined}
                className={BUTTON_ICON_SMALL}
                data-project-doc-info={ref.id}
                onClick={() => { if (!working) grid.openInfo(ref); }}
                type="button"
              >
                <Info aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            {!isPlaceholder ? (
              <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Export this document'} side="top">
                <button
                  aria-label={refusedProjectControlName(`Export ${ref.title}`, working ? PROJECT_BUSY_REFUSAL : null)}
                  aria-disabled={working || undefined}
                  className="btn btn-ghost focus-ring mo-press inline-flex h-6 w-6 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
                  data-project-doc-export={ref.id}
                  onClick={() => { if (!working) handleExportDocument(ref); }}
                  type="button"
                >
                  <Download aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            ) : null}
            {projectExportOriginalSource(ref) ? <SaveOriginalFileButton refId={ref.id} title={ref.title}
              refusal={working ? PROJECT_BUSY_REFUSAL : null} onSave={() => { void handleSaveOriginalFile(ref); }} /> : null}
            {session && unsavedEdit ? <Tooltip content={working ? PROJECT_BUSY_REFUSAL : null} side="top">
              <button type="button" className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2 py-1 text-[11px] font-medium text-primary hover:bg-button-fill-hover" aria-disabled={working || undefined}
                aria-label={refusedProjectControlName(PROJECT_LINKED_COPY.save, working ? PROJECT_BUSY_REFUSAL : null)}
                onClick={() => { if (!working) setSaveEditRefId(ref.id); }}>{PROJECT_LINKED_COPY.save}</button></Tooltip> : null}
            {isSnapshot || (ref.source.kind !== 'placeholder' && reviewSourceCount > 0) ? (
              <Popover.Root open={versionsOpen}
                onOpenChange={open => {
                  if (open) {
                    if (!documentWorkRef.current && selection.isCurrentView()) setVersionsPopover({ projectId: project.id, refId: ref.id });
                  } else setVersionsPopover(current => current?.projectId === project.id && current.refId === ref.id ? null : current);
                }}>
                <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Version history'} side="top">
                  <Popover.Trigger asChild>
                    <button
                      aria-disabled={working}
                      aria-label={refusedProjectControlName(`Versions of ${ref.title} (${reviewSourceCount.toString()})`, working ? PROJECT_BUSY_REFUSAL : null)}
                      className="btn btn-ghost focus-ring mo-press inline-flex h-6 items-center gap-1 rounded px-1.5 font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                      data-doc-versions={ref.id}
                      onClick={event => { versionsTriggerRef.current = event.currentTarget; }}
                      ref={element => {
                        if (versionsOpen) versionsTriggerRef.current = element;
                      }}
                      type="button"
                    >
                      <History aria-hidden="true" className="h-3.5 w-3.5" />
                      <span className="numeric text-[11px] font-medium">{reviewSourceCount.toString()}</span>
                    </button>
                  </Popover.Trigger>
                </Tooltip>
                <Popover.Portal>
                  <Popover.Content
                    align="end"
                    aria-label={versionHistoryLabel(ref.title)}
                    collisionPadding={8}
                    className="z-dialog max-h-[min(70vh,var(--radix-popover-content-available-height))] w-[328px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-floating border border-hairline bg-elevated p-2 text-[12px] text-primary shadow-floating"
                    data-doc-versions-popover={ref.id}
                    onCloseAutoFocus={event => { if (restoreVisitRef.current?.active || versionReview.view !== null) event.preventDefault(); }}
                    onPointerDown={(event) => event.stopPropagation()}
                    ref={element => {
                      if (element) settlePendingVersionOpen(ref.id);
                    }}
                    sideOffset={6}
                  >
                    <div className={`mb-1.5 flex items-center gap-1.5 px-0.5 ${SECTION_HEADING}`}>
                      <History aria-hidden="true" className="h-3.5 w-3.5" />
                      Versions
                    </div>
                    {isSnapshot && reviewSourceCount > 0 ? <button
                      className="btn btn-quiet focus-ring mo-press mb-2 min-h-8 [@media(pointer:coarse)]:min-h-11 w-full rounded bg-control-fill px-2 text-left text-[12px] text-primary hover:bg-control-fill-hover"
                      data-doc-versions-review={ref.id} aria-disabled={working || versionInspectionBlocked || restoreTarget !== null || undefined}
                      onClick={() => {
                        if (working || versionInspectionBlocked || restoreTarget !== null || !selection.isCurrentView()) return;
                        if (versionReview.begin(ref.id, versionsTriggerRef.current)) setVersionsPopover(null);
                      }} type="button">{PROJECT_VERSION_REVIEW_COPY.launch}</button> : null}
                    {reviewSourceCount === 0 ? (
                      <p
                        className="p-6 text-center text-[11px] leading-4 text-secondary"
                        data-doc-versions-empty={ref.id}
                      >
                        {PROJECT_DETAIL_COPY.noEarlierVersions}
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {hasLinkedOriginal(ref) ? <li className="rounded bg-input px-2 py-1.5" data-doc-version-original={ref.id}>
                          <span className="block text-[11px] text-primary">{PROJECT_VERSION_REVIEW_COPY.original}</span>
                          <span className="text-[11px] text-muted">{PROJECT_VERSION_REVIEW_COPY.originalMeaning}</span>
                        </li> : null}
                        {versions.map((version, index) => {
                          const description = projectVersionDescription(version, index + 1, versions.length);
                          return (
                            <li
                              className="flex items-center gap-2 rounded bg-input px-2 py-1.5"
                              data-doc-version={version.id}
                              key={version.id}
                            >
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words text-[11px] leading-4 text-primary">
                                  {description}
                                </span>
                                <span className="numeric text-[11px] text-muted">
                                  {formatProjectBytes(version.estimatedBytes)}
                                </span>
                                <span className="text-[11px] text-muted" data-doc-version-fidelity={version.fidelity ?? 'legacy'} data-doc-version-pinned={version.pinned ? 'true' : undefined}>
                                  {version.fidelity === 'editable' ? 'Editable' : version.fidelity === 'flattened' ? 'Flattened' : 'Legacy snapshot'}
                                  {version.pinned ? ` · ${PROJECT_DETAIL_COPY.versionPinnedBadge}` : ''}
                                </span>
                              </span>
                              <Tooltip
                                content={working
                                  ? PROJECT_BUSY_REFUSAL
                                  : version.pinned
                                    ? PROJECT_DETAIL_COPY.unpinVersionTooltip
                                    : PROJECT_DETAIL_COPY.pinVersionTooltip}
                                side="top"
                              >
                                <button
                                  aria-label={refusedProjectControlName(
                                    version.pinned
                                      ? PROJECT_DETAIL_COPY.unpinVersion(description)
                                      : PROJECT_DETAIL_COPY.pinVersion(description),
                                    working ? PROJECT_BUSY_REFUSAL : null,
                                  )}
                                  aria-pressed={Boolean(version.pinned)}
                                  className={`btn btn-ghost focus-ring mo-press inline-flex h-6 w-6 items-center justify-center rounded transition-colors duration-150 ease-pro ${
                                    version.pinned
                                      ? 'bg-accent-surface text-primary hover:bg-accent-surface-strong'
                                      : 'text-secondary hover:bg-control-fill-hover hover:text-primary'
                                  }`}
                                  aria-disabled={working || undefined}
                                  data-doc-version-pin={version.id}
                                  onClick={() => {
                                    if (working) return;
                                    void setDocumentVersionPinned(project.id, ref.id, version.id, !version.pinned).catch(() => {
                                      actions?.showToast(unreadableRefusal ?? PROJECT_DETAIL_COPY.pinVersionFailed, 'error');
                                    });
                                  }}
                                  type="button"
                                >
                                  <Pin aria-hidden="true" className="h-3.5 w-3.5" />
                                </button>
                              </Tooltip>
                              <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Open a copy in a new tab'} side="top">
                                <button
                                  aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.openVersionCopy(description), working ? PROJECT_BUSY_REFUSAL : null)}
                                  aria-disabled={working || undefined}
                                  className="btn btn-ghost focus-ring mo-press inline-flex h-6 w-6 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
                                  data-doc-version-open={version.id}
                                  onClick={() => { if (!working) void handleOpenVersionCopy(ref, version, description); }}
                                  type="button"
                                >
                                  <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                                </button>
                              </Tooltip>
                              <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Restore this version'} side="top">
                                <button
                                  aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.restoreVersion(description), working ? PROJECT_BUSY_REFUSAL : null)}
                                  className="btn btn-ghost focus-ring mo-press inline-flex h-6 w-6 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
                                  data-doc-version-restore={version.id}
                                  aria-disabled={working || undefined}
                                  onClick={() => { if (!working) beginRestoreVersion(ref, version, description); }}
                                  type="button"
                                >
                                  <History aria-hidden="true" className="h-3.5 w-3.5" />
                                </button>
                              </Tooltip>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="mt-1.5 px-0.5 text-[11px] leading-4 text-muted" data-doc-versions-footer={ref.id}>
                      Versions are stored on this device only.
                    </p>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            ) : null}
            <Tooltip content={working ? PROJECT_BUSY_REFUSAL : 'Remove from project'} side="top">
              <button
                aria-label={refusedProjectControlName(`Remove ${ref.title} from project`, working ? PROJECT_BUSY_REFUSAL : null)}
                className="btn btn-ghost focus-ring mo-press ml-auto inline-flex h-6 w-6 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-danger-surface hover:text-danger"
                data-project-doc-remove={ref.id}
                aria-disabled={working || undefined}
                onClick={() => { if (!working) beginRemoveOne(ref); }}
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
            </div>
        ) : null} />
    );
  };
  // The need-you rows and the first row, drawn above either grid: By Product must not hide what the band counts.
  const renderNeedYouBlock = () => (<>
        {needYouMounted ? (() => {
          const plainRow = <ProjectResultPinnedRow count={resultPinned.length} columns={`repeat(auto-fill,minmax(${grid.size.width}px,1fr))`}
            pinned={() => resultPinned.map(ref => renderGridTile(ref, true))} />;
          // Grouped by reason with each group's decisions once its chunk is in; the plain row holds the place until then.
          return resultRunId ? <Suspense fallback={resultPinned.length > 0 ? plainRow : null}><CatalogueNeedYouRuns project={project} jobId={resultRunId} held={resultPinned} states={photoResolvedStates} ownStates={photoLookStates} waitReason={keepingDrafts ? PROJECT_BUSY_REFUSAL : null}
            runOrdinal={resultRunOrdinal} onOpenInAsk={openPhotoInAsk}
            onOpenFullReview={(jobId, photoId, opener) => { seats.openReviewDesk({ jobId, photoId, opener }); }}
            setAside={setAside.refs} onPutBack={refs => setAside.putBack(refs)} readyCount={bandKeepCount(stageModel.primary)}
            renderThumb={ref => <Suspense fallback={null}><NeedYouThumb photo={ref} /></Suspense>}
            secondLine={needYouSecondLine}
            renderTile={ref => <div style={{ width: grid.size.width }}>{renderGridTile(ref, true)}</div>} /></Suspense> : plainRow;
        })() : null}
        {firstRow.mode !== 'none' ? <Suspense fallback={null}><FirstRow view={firstRow}
          // The lazy seat drops the row's photo type; the view holds this page's photos.
          renderTile={ref => renderGridTile(ref as LibraryDocumentRef, true, { width: FIRST_ROW_TILE, height: Math.round(FIRST_ROW_TILE * grid.size.height / grid.size.width) }, true)}
          onLookThrough={opener => { openResultWalk({ at: null, opener }); }} /></Suspense> : null}
  </>);
  return (
    <div
      // The scrollbar's lane is kept on a short page too, so the header and the band sit at one right edge in every project.
      className="relative min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable]"
      style={{
        scrollPaddingTop: 'var(--project-sticky-h, 0px)',
        scrollPaddingBottom: floatingBarVisible ? 'var(--project-floating-inset, 0px)' : undefined,
      }}
      data-activity-clearance={floatingBarVisible ? undefined : 'true'}
      data-project-detail={project.id}
      data-project-scroll-pending={grid.scrollPending ? 'true' : undefined}
      data-project-ingest-drop="true"
      onPointerDownCapture={tileCull.cancelFocus}
      ref={tileCull.paneRef}
      tabIndex={-1}
      onScroll={grid.onScroll}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) {
          setDragActive(false);
        }
      }}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer.types ?? []).includes('application/x-gimpshop-family-photo')) return;
        event.preventDefault();
        if (ingestOwnerRef.current || shownProjectIdRef.current !== project.id || cardIngest?.hasRequest(project.id)) {
          setDragActive(false);
        } else if (!dragActive) {
          setDragActive(true);
        }
      }}
      onDrop={handleIngestDrop}
    >
      {brandKits !== 'unopened' ? <Suspense fallback={null}><BrandKitsDialog onOpenChange={open => setBrandKits(open ? 'open' : 'closed')} open={brandKits === 'open'} projectCreatedAt={project.createdAt} projectId={project.id} /></Suspense> : null}
      {runAutomationOpen ? <Suspense fallback={null}><ProjectRunAutomationPicker emptyView={(message) => <DialogEmptyState message={message} spot="looks" />} onClose={() => { setRunAutomationOpen(false); setRunAutomationPreselect(null); }} preselectedId={runAutomationPreselect}
        onOpenInEditor={runAutomationEditorPhoto ? () => {
          setRunAutomationOpen(false);
          void handleOpenDocument(runAutomationEditorPhoto);
        } : undefined}
        onRoute={({ route, repeatGoal, automationId }) => {
          setRunAutomationOpen(false);
          setRunAutomationPreselect(null);
          // "Run on this project" means every photo, not the one tile a person clicked to open it.
          setMethodsOpen({ reviewJobId: null, repeatGoal, ...(runAutomationPreselect !== null ? { wholeProject: true } : {}), ...(route === 'recipe-batch' ? { recipeAutomationId: automationId } : {}) });
        }} /></Suspense> : null}
      {commandLine === 'copy' ? <Suspense fallback={null}><CommandLineCard open onClose={() => setCommandLine(null)} /></Suspense> : null}
      {commandLine === 'results' ? <Suspense fallback={null}><CommandLineResultsCard open onClose={() => setCommandLine(null)}
        onOpenFile={actions ? () => actions.openFilePicker() : null} /></Suspense> : null}
      {duplicatesOpen && duplicateReview ? <Suspense fallback={null}>
        <ProjectDuplicatesDialog project={duplicateReview} busy={working || ingestBusy}
          onClose={() => setDuplicateReview(null)} onRemove={selection.requestRemoval} />
      </Suspense> : null}
      {shopReady?.projectId === project.id ? <Suspense fallback={null}>
        <ProjectShopReadyDialog project={project} refIds={shopReady.refIds} startNew={shopReady.start} notify={actions?.showToast} onClose={() => setShopReady(null)} onGoThrough={(ref, all) => goThroughProjectShopReady(project, ref, all, handleOpenDocument).then(opened => { if (opened) { dismissProjectShopReady(project.id); setShopReady(null); } return opened; })} />
      </Suspense> : null}
      {consistencyOpen && consistencyCheck ? <Suspense fallback={null}>
        <ConsistencyDialog project={project} selectedIds={consistencyCheck.selectedIds} askAvailable={__AGENT_RUNS__}
          fixBlocked={askResults && askResults.drafts > 0 ? 'drafts' : working || ingestBusy ? 'busy' : null} onClose={() => setConsistencyCheck(null)}
          onShow={ids => {
            setConsistencyCheck(null);
            setProductsOpenFor(null);
            photoQuery.clear();
            selectProjectReviewPhotos(project.id, ids);
            if (ids[0]) revealGridPhoto(ids[0], 'nearest', { afterCommit: true, minReset: photoQueryResetRef.current + 1 });
          }} />
      </Suspense> : null}
      {forgetting ? <Suspense fallback={null}><ForgetDialog choice={forgetting.choice} drafts={forgetting.opening.plan.drafts.length}
        kept={forgetting.opening.plan.kept.length} exportedNames={forgetting.opening.exportedNames} progress={forgetting.progress}
        onPutBack={() => runForgetChoice(true)} onForgetOnly={() => runForgetChoice(false)}
        onCancel={() => { if (!forgetting.progress) setForgetting(null); }} /></Suspense> : null}
      {resultWalk && resultRunJob && actions ? <Suspense fallback={null}><ResultWalk project={project} actions={actions} job={resultRunJob}
        stops={resultWalk.stops} startAt={resultWalk.at} policyDigest={firstRow.plan?.policyDigest ?? null} evidence={projectRecordView.evidence}
        titleOf={id => projectDocumentsById.get(id)?.title ?? id}
        onNotThisOne={id => { const ref = projectDocumentsById.get(id); return ref ? setAside.setAside(ref) : false; }}
        onPutBack={id => { const ref = projectDocumentsById.get(id); if (ref) setAside.putBack([ref]); }} onLooked={() => setSpotCheckVersion(version => version + 1)} onClose={() => setResultWalk(null)}
        returnFocus={resultWalk.opener} isReady={isResultReady} /></Suspense> : null}
      {setupDialog && projectsHome ? <projectsHome.ProjectSetupDialog mode={setupDialog} onClose={() => setSetupDialog(null)}
        onCreated={created => {
          // This page leaves before the new project's mounts, so nothing it holds for the old one carries over.
          setSetupDialog(null);
          onBack();
          requestAnimationFrame(() => useLibraryStore.getState().selectHubProject(created.id));
        }}
        onSaved={message => { setSetupDialog(null); actions?.showToast(message, 'success'); }} project={project} /> : null}
      {methodsOpen ? <Suspense fallback={null}><ProjectLooksDialog key={methodReviewVisit} actions={actions} fixKinds={photoFixKinds} onClose={() => {
        const active = activeProjectMethodRun(useAutomationJobsStore.getState().jobs, project.id);
        if (active) rememberClosedProjectMethodRun(project.id, active.id);
        methodsHintAfterClose.current = true;
        setMethodsOpen(null);
      }} project={project} reviewJobId={methodsOpen.reviewJobId} startLook={methodsOpen.startLook} repeatGoal={methodsOpen.repeatGoal} recipeAutomationId={methodsOpen.recipeAutomationId} reviewSection={methodsOpen.reviewSection} reviewPhotoId={methodsOpen.reviewPhotoId} reviewTogether={methodsOpen.reviewTogether} newPhotos={methodsOpen.newPhotos} makeConsistent={methodsOpen.makeConsistent} staleLookId={methodsOpen.staleLookId} targetPhotoIds={methodsOpen.targetPhotoIds} lookProposal={methodsOpen.lookProposal}
        onLookSettings={settings => setLookProposalAdopt(current => ({ id: (current?.id ?? 0) + 1, settings }))}
        onLooksChanged={onLooksChanged}
        leftAlone={{ lookId: resultRunJob?.plan.recipeId ?? null, ids: leftAloneIds, onLookUsed: id => { void lookScope.commitPending(id); } }}
        onReviewJob={(jobId, nextTargets) => setMethodsOpen({
          reviewJobId: jobId,
          targetPhotoIds: nextTargets === null ? undefined : nextTargets ?? methodsOpen.targetPhotoIds,
          ...(methodsOpen.makeConsistent ? { makeConsistent: true as const } : {}),
        })}
        onSelectPhotos={ids => {
          tileCull.cancelFocus();
          photoQuery.clear();
          if (triageResult) clearProjectTriage();
          selectProjectReviewPhotos(project.id, ids);
          if (ids[0]) revealGridPhoto(ids[0], 'nearest', { afterCommit: true, minReset: photoQueryResetRef.current + 1 });
          const active = activeProjectMethodRun(useAutomationJobsStore.getState().jobs, project.id);
          if (active) rememberClosedProjectMethodRun(project.id, active.id);
          setMethodsOpen(null);
        }}
        selectedIds={methodsOpen.wholeProject ? [] : selection.ids.size ? [...selection.ids] : projectPhotoSelection(project.id)}
        onOpenInEditor={actions && !openSessionBlocked ? (refId, opener) => {
          const ref = project.documents.find(photo => photo.id === refId);
          if (!ref || ref.source.kind === 'placeholder') return;
          const sessions = openSession.sessions.get(refId) ?? [];
          if (methodsOpen.reviewJobId) rememberClosedProjectMethodRun(project.id, methodsOpen.reviewJobId);
          setMethodsOpen(null);
          if (sessions.length) openSession.begin(sessions, opener);
          else void handleOpenDocument(ref);
        } : undefined}
        onExportReviewed={actions ? exportReviewed : undefined}
        onExportKept={actions ? (photoIds, lookName, hasTransparency) => {
          const active = activeProjectMethodRun(useAutomationJobsStore.getState().jobs, project.id);
          if (active) rememberClosedProjectMethodRun(project.id, active.id);
          const returnToReview = captureReviewExportReturn();
          setReviewReturn(returnToReview);
          setMethodsOpen(null);
          const byId = new Map(project.documents.map(ref => [ref.id, ref]));
          const refs = photoIds.flatMap(id => {
            const ref = byId.get(id);
            return ref && ref.source.kind !== 'placeholder' ? [ref] : [];
          });
          if (refs.length === 0) return;
          void import('@/lib/library/projectExportSettings').then(module => module.lookExportSettings(project.id, hasTransparency)).then(settings => {
            exportReturnRef.current = returnToReview;
            if (!reviewSelectedExport(refs, settings, lookName)) exportReturnRef.current = null;
          });
        } : undefined}
        onOpenInAsk={openPhotoInAsk ? refId => { if (openPhotoInAsk(refId)) setMethodsOpen(null); } : undefined} /></Suspense> : null}
      {/* Hidden multi-file input — Safari/Firefox fallback for "Add files…". */}
      <input
        accept={PROJECT_FILE_INPUT_ACCEPT}
        className="hidden"
        key={project.id}
        multiple
        onChange={handleFileInputChange}
        ref={fileInputRef}
        type="file"
      />
      {/* Whole-pane drop affordance — a non-interactive (pointer-events-none)
          dashed accent overlay shown while dragging over the pane. It carries the
          onPointerDown stopPropagation seal (a no-op while non-interactive, but it
          keeps the #canvas-workspace overlay convention explicit). */}
      {dragActive && !ingestBusy ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-2 z-cover grid place-items-center rounded-lg ${project.documents.length > 0 ? 'border-2 border-dashed border-accent bg-accent-veil' : 'bg-accent-veil opacity-50'}`}
          data-project-ingest-affordance="true"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {/* An empty project's own box is the one lit target (dashed outline and label); this page layer is only a quiet tint there. */}
          {project.documents.length > 0 ? <span className="flex items-center gap-2 rounded bg-panel-raised px-3 py-1.5 text-[12px] font-medium text-primary shadow-lg">
            <Upload aria-hidden="true" className="h-4 w-4 text-accent" />
            {PROJECT_DETAIL_COPY.dropToAdd(project.name)}
          </span> : null}
        </div>
      ) : null}
      <div className="sticky -top-4 z-20 -mx-4 -mt-4 max-h-[60%] overflow-y-auto bg-app px-4 pb-4 pt-4" data-project-sticky-top="true">
        <div className={`flex items-center gap-1.5 ${titleRow.layout === 'stacked' ? 'flex-wrap' : 'flex-nowrap'}`} ref={titleRow.row}>
          <Tooltip content={PROJECT_DETAIL_COPY.allProjects} side="bottom" open={backTipOpen}
            onOpenChange={next => setBackTipOpen(next && backTipWanted(detailBackRef.current))}>
            <button
              aria-label={PROJECT_DETAIL_COPY.allProjects}
              className={`${HEADER_GHOST_ICON} -ml-3`}
              data-project-detail-back="true"
              onClick={() => guardExportDeparture(onBack)}
              ref={detailBackRef}
              type="button"
            >
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip>
          <input
            aria-label="Project title"
            aria-describedby={rename.view && rename.view.phase !== 'draft' ? 'project-detail-rename-outcome' : titleLimit ? 'project-detail-title-limit' : undefined}
            aria-busy={rename.busy}
            maxLength={MAX_PROJECT_NAME_CHARS}
            className="focus-ring h-9 min-w-[8ch] max-w-full shrink truncate rounded bg-transparent px-1.5 text-[20px] font-semibold tracking-tight text-primary [field-sizing:content] hover:bg-control-fill-hover focus:bg-control-fill focus:text-clip"
            data-project-detail-title="true"
            onBlur={commitTitle}
            onChange={(event) => {
              rename.changeName(project.id, project.name, event.currentTarget.value);
            }}
            onFocus={() => {
              suppressTitleBlurRef.current = false;
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                if (event.key === 'Escape') event.stopPropagation();
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                // An editable draft owns Escape and its following blur. Pending
                // and uncertain requests keep their text until explicit recovery.
                event.preventDefault();
                event.stopPropagation();
                suppressTitleBlurRef.current = true;
                if (!rename.readOnly) {
                  rename.cancelDraft();
                  event.currentTarget.blur();
                }
              }
            }}
            ref={detailTitleRef}
            readOnly={rename.readOnly || unreadableRefusal !== null}
            title={unreadableRefusal ?? rename.view?.name ?? project.name}
            value={rename.view?.name ?? project.name}
          />
          {hasPhotos ? <span className="numeric shrink-0 whitespace-nowrap text-[11px] text-secondary" data-project-detail-count="true">
            {countNoun(project.documents.length, photosOnly ? 'photo' : 'document')}
          </span> : null}
          <div className={`relative ml-auto flex min-w-0 items-center gap-x-2 gap-y-2 ${titleRow.layout === 'stacked' ? 'basis-full flex-wrap' : 'shrink-0'}`} ref={titleRow.actions}>
            {hasPhotos ? <ProjectAddMenu items={addMenuItems} label={PROJECT_DETAIL_COPY.add} triggerClassName={HEADER_SECONDARY}
              triggerRef={addPhotosRef} /> : null}
            {hasPhotos && !bandOffersExport && titleRow.layout !== 'folded' ? (
              <Tooltip content={exportPhotosRefusal} open={exportPhotosRefusal === null ? false : undefined} side="bottom">
                <button
                  aria-disabled={exportPhotosRefusal !== null || undefined}
                  aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.exportPhotos, exportPhotosRefusal)}
                  className={HEADER_SECONDARY}
                  data-project-export-photos="true"
                  data-project-title-foldable="true"
                  onClick={() => { if (exportPhotosRefusal === null) beginProjectExportReview(); }}
                  type="button"
                >
                  <Download aria-hidden="true" className="h-3.5 w-3.5" />
                  {PROJECT_DETAIL_COPY.exportPhotos}
                </button>
              </Tooltip>
            ) : null}
            {hasPhotos ? <Tooltip content={looksRefusal ?? PROJECT_METHODS_LAUNCH_HINT} open={methodsOpen ? false : methodsTooltipOpen}
              onOpenChange={next => {
                if (next && methodsHintAfterClose.current) { methodsHintAfterClose.current = false; return; }
                setMethodsTooltipOpen(methodsOpen ? false : next);
              }} side="bottom">
              <button
                aria-describedby={reviewReturn ? 'project-methods-review-open' : undefined}
                aria-disabled={looksRefusal !== null || undefined}
                aria-label={refusedProjectControlName(PROJECT_LOOKS_LAUNCH, looksRefusal)}
                className={headerLooksFilled ? HEADER_PRIMARY : HEADER_SECONDARY}
                data-project-methods-open="true"
                ref={methodsTriggerRef}
                onBlur={() => { methodsHintAfterClose.current = false; }}
                onPointerEnter={() => { methodsHintAfterClose.current = false; }}
                onClick={openLooksDialog}
                type="button"
              >{PROJECT_LOOKS_LAUNCH}</button>
            </Tooltip> : null}
            {hasPhotos && reviewReturn ? <span className="sr-only" id="project-methods-review-open">
              {PROJECT_DETAIL_COPY.methodsReviewOpen(reviewReturn.ready, reviewReturn.kept)}
            </span> : null}
            {hotFolderAvailable() ? <Suspense fallback={null}><HotFolderPanel opener={hotFolderOpener} project={project} /></Suspense> : null}
            {scheduleRunAvailable() ? <Suspense fallback={null}><ScheduleRunDialog opener={scheduleOpener} project={project} /></Suspense> : null}
            <ProjectOptionsMenu
              actions={projectOptionActions}
              archive={archiveAction}
              colorTag={project.colorTag}
              onColor={(colorTag) => {
                const projectId = project.id;
                const name = project.name;
                const previous = useLibraryStore.getState().projects.find(candidate => candidate.id === projectId)?.colorTag ?? null;
                const colorFailed = (error: unknown) => actions?.showToast(unreadableRefusal ?? refusedChangeWords(error, PROJECT_DETAIL_COPY.colorSaveFailed(name)), 'error');
                void setProjectColor(projectId, colorTag).then(() => {
                  const key = `project-color:${projectId}`;
                  actions?.showToast(PROJECT_CARD_COPY.colorSet(name, colorTag), 'success', previous === colorTag ? undefined : {
                    label: PROJECT_CARD_COPY.colorUndo,
                    run: () => { void setProjectColor(projectId, previous).catch(colorFailed); },
                  }, undefined, {
                    subject: { kind: 'application', key }, replaceKey: key,
                    ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS },
                  });
                }).catch(colorFailed);
              }}
              onDelete={openDeleteDialog}
              onOpenChange={setOptionsOpen}
              onRename={() => {
                const title = detailTitleRef.current;
                if (title && !title.readOnly) title.select();
              }}
              triggerRef={archiveExportTriggerRef}
            />
          </div>
        </div>
        {titleLimit ? <p className="ml-7 mt-1 text-[11px] leading-4 text-muted" id="project-detail-title-limit">{titleLimit}</p> : null}

        <div className={project.documents.length > 0 && !productsOpen ? 'mt-4' : undefined}>
          {project.documents.length > 0 && !productsOpen ? (
            <ProjectPhotoFilterBar key={project.id} query={photoQuery.query} active={photoQuery.active} expanded={photoQuery.expanded}
              dateError={photoQuery.dateError} cameraOptions={photoQuery.cameraOptions} shown={visibleDocuments.length}
              total={project.documents.length} photosOnly={photosOnly} countPhotos={countPhotos} sourceInventory={photoQuery.sourceInventory} titleInputRef={photoQuery.titleInputRef}
              onChange={patch => { tileCull.cancelFocus(); photoQuery.change(patch); }}
              onClear={() => { tileCull.cancelFocus(); photoQuery.clear(); }} onExpandedChange={photoQuery.setExpanded} resetVersion={photoQuery.resetVersion}
              onGoToPhotos={() => { if (grid.scope.groupSimilarShots) { tileCull.paneRef.current?.querySelector<HTMLElement>('[data-project-similar-shots-grid] :is([data-similar-stack-open], [data-project-photo-target])')?.focus(); return; }
                const first = grid.scope.groupByProduct ? groupedOrderRef.current?.[0] : gridDocuments[0];
                if (!first) return;
                if (grid.scope.groupByProduct) familyFocusPort.current?.focusPhoto(first.id, 'nearest');
                else grid.landOnPhoto(first.id);
              }}
              gridControls={titleRow.tools}>
              <div className="flex shrink-0 items-center gap-1">
                <div className="relative" data-doc-sort="true">
                  {/* The label reads inside the control ("Sort: Added"); the trigger's name stays "Sort photos" (or "Sort documents" in a mixed project). */}
                  <span aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 z-[1] -translate-y-1/2 text-[12px] font-medium text-secondary">{PROJECT_DETAIL_COPY.sortPrefix}</span>
                  <Select
                    className="h-7 gap-1 pl-[2.375rem] font-medium text-primary [&:not(:focus-visible)]:!shadow-none !border-transparent !bg-transparent hover:!bg-hover data-[state=open]:!bg-hover [@media(pointer:coarse)]:min-h-11"
                    label={PROJECT_DETAIL_COPY.sortName(photosOnly)}
                    onChange={(value) => { tileCull.cancelFocus(); setDocSort(value as DocumentSortOrder); writeProjectGridView(project.id, { sort: value as DocumentSortOrder }); grid.setSort(value as DocumentSortOrder); }}
                    options={DOCUMENT_SORT_OPTIONS}
                    value={docSort}
                  />
                </div>
                <ProjectGridViewControls size={grid.scope.size} square={grid.scope.square} groupByProduct={grid.scope.groupByProduct} groupSimilarShots={grid.scope.groupSimilarShots}
                  onSizeChange={grid.setSize} onSquareChange={grid.setSquare} onGroupByProductChange={grid.setGroupByProduct} onGroupSimilarShotsChange={grid.setGroupSimilarShots} />
                <button className={TOOLBAR_GHOST} data-project-products-open="true" type="button"
                  onClick={() => { if (selection.enabled) selection.toggleMode(); selection.clear(); setProductsOpenFor(project.id); }}>{PROJECT_GRID_COPY.products}</button>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {/* Beside Ask in a small window the row has no room for it; the ⋯ menu still does. */}
                {visibleDocuments.length > 1 && !(titleRow.tools === 'compact' && titleRow.layout !== 'full') ? (
                  <button aria-haspopup="dialog" aria-label={PROJECT_DETAIL_COPY.checkConsistencyShort} className={TOOLBAR_GHOST} data-consistency-open="true"
                    onClick={event => {
                      if (duplicatesRefusal !== null) return;
                      rememberDialogOpener(event.currentTarget);
                      setConsistencyCheck({ projectId: project.id, selectedIds: [...selection.ids] });
                    }} title={titleRow.tools === 'compact' ? PROJECT_DETAIL_COPY.checkConsistencyShort : undefined} type="button">
                    <ScanSearch aria-hidden="true" className="h-3.5 w-3.5" />
                    {titleRow.tools === 'compact' ? null : PROJECT_DETAIL_COPY.checkConsistencyShort}
                  </button>
                ) : null}
                {visibleDocuments.length > 0 ? (
                  <Tooltip content={keepingDrafts ? PROJECT_BUSY_REFUSAL : photoQueryCullTooltip(photoQuery.query, visibleDocuments.length, photosOnly)}
                    open={!culling && cullTooltipOpen} onOpenChange={next => setCullTooltipOpen(!culling && next)} side="bottom">
                    <button
                      aria-haspopup="dialog"
                      aria-disabled={keepingDrafts || undefined}
                      aria-label={refusedProjectControlName(cullFilterOn ? cullLabel : PROJECT_DETAIL_COPY.cullName(photosOnly), keepingDrafts ? PROJECT_BUSY_REFUSAL : null)}
                      className={TOOLBAR_GHOST}
                      data-cull-open="true"
                      onClick={() => {
                        if (visibleDocuments.length === 0 || hubKeepRunning()) return;
                        setCullTooltipOpen(false);
                        const ordered = (grid.scope.groupByProduct || grid.scope.groupSimilarShots) && groupedOrderRef.current?.length === visibleDocuments.length
                          ? groupedOrderRef.current : visibleDocuments;
                        openCull(project.id, 0, ordered.map(ref => ref.id), true, selection.ids.size === 1 ? [...selection.ids][0] : undefined);
                      }}
                      type="button"
                    >
                      <Flag aria-hidden="true" className="h-3.5 w-3.5" />
                      {titleRow.tools === 'compact' ? null : cullLabel}
                    </button>
                  </Tooltip>
                ) : null}
                {selectionToggle}
                <ProjectGridShortcutsButton byProduct={grid.scope.groupByProduct} />
              </div>
            </ProjectPhotoFilterBar>
          ) : null}
        </div>
      </div>

      {project.unreadablePhotos?.length ? <Suspense fallback={null}><UnreadablePhotosNotice key={project.id} photos={project.unreadablePhotos} readable={project.documents.length} /></Suspense> : null}
      {hasPhotos ? <Suspense fallback={<div className="mt-2 h-9" />}><ProjectOverviewStrip project={project} overview={overview} receipt={overviewReceipt}
        jobs={waitingInputs?.jobs ?? NO_JOBS} storage={storage} away={away} shown={overviewShown}
        onShow={showStage} exportRefusal={exportPhotosRefusal}
        onExportPending={() => delivery?.interruptedRemaining?.length ? retryRemainingExport() : beginProjectExportReview(changedDelivery.ready.length ? changedDelivery.ready : undefined)}
        onOpenRun={(jobId, opener) => openFullReview({ kind: 'review', jobId, section: 'stopped' }, methodsTriggerRef.current ?? opener)} /></Suspense> : null}

      {/* What an import skipped, and why, is read here without opening anything, until it is dismissed. */}
      {importSummaryOnPage ? <div className="mt-2 overflow-hidden rounded-panel" data-project-import-summary="true">{importNotice}</div> : null}
      <ProjectShopReadyLine projectId={project.id} onShow={() => setShopReady({ projectId: project.id, refIds: [], start: false })} />
      {/* One stage band between the toolbar and the photos; what the old strips carried sits in its Details. */}
      {askSet && askResults ? <><AskSetGridBar set={askSet} results={askResults} shownIds={shownPhotoIds} before={resultGrid ? { held: holdingOriginals, onHold: setShowOriginals } : null}
        notice={selection.markNotice} noticeKey={selection.markNoticeId} onNoticeDone={() => selection.clearMarkNotice(selection.markNoticeId)} />
        {askGroups.length > 0 ? <Suspense fallback={<div className="mt-1.5 h-7" />}><AskSetDoubtRow groups={askGroups} total={askSet.tiles.length} show={askShow} busy={askSet.preparing || askSet.keepingAll || Boolean(askSet.undoingAll)}
          onShow={setAskShown} onReview={askSet.onReview} onSay={refIds => { aimAskSet({ projectId: project.id, refIds }); openHubAskEntry(__AGENT_RUNS__, project.id); }} /></Suspense> : null}</>
        : shopReadyInBand ? null : <ProjectStatusBand model={stageModel} batch={exportBatch} before={resultGrid ? { held: holdingOriginals, onHold: setShowOriginals } : null}
          notice={selection.markNotice} noticeKey={selection.markNoticeId} onNoticeDone={() => selection.clearMarkNotice(selection.markNoticeId)}
          primaryDisabledReason={shopReadyRefusal ?? (working ? PROJECT_BUSY_REFUSAL : !actions ? PROJECT_EDITOR_NOT_READY_REFUSAL : null)} quickExport={quickExport}
        details={{
          'this-run': runDetails ? <Suspense fallback={<div className="min-h-7" />}><RunSummary input={runDetails} /></Suspense> : null,
          remembered: remembered.active.length ? <Suspense fallback={<div className="min-h-7" />}><RememberedList
            rows={remembered.active.map(entry => ({ fixId: entry.fixId, choice: entry.override, usedOn: entry.usedOn }))}
            onShow={fixId => { setUsualShownFix(fixId); photoQuery.change({ lookState: 'usual-choice' }); }}
            onForget={startForget} /></Suspense> : null,
          'spot-checks': runDetails && firstRow.mode !== 'none' ? <Suspense fallback={<div className="min-h-7" />}><SpotCheckCounts counts={spotChecks} /></Suspense> : null,
          away: (watched && unattendedTick.on) || roomShown ? <div className="space-y-1 text-[11px] text-secondary" data-project-away-details="true">
            {watched && unattendedTick.on ? <p className="flex flex-wrap items-center gap-2"><span>{watched.state === 'watching' ? UNATTENDED_COPY.detailsOn(watched.name) : UNATTENDED_COPY.detailsPaused(watched.name)}</span>
              <button type="button" className={RESULT_FULL_REVIEW_BUTTON} aria-disabled={unattendedTick.busy || undefined}
                onClick={() => { if (!unattendedTick.busy) unattendedTick.onChange(false); }}>{UNATTENDED_COPY.turnOff}</button></p> : null}
            {roomShown ? roomLine : null}
          </div> : null,
          'not-looked-after': runDetails ? <Suspense fallback={null}><NotLookedAfter input={runDetails} /></Suspense> : null,
          run: runJobId ? <Suspense fallback={<div className="min-h-7" />}><CatalogueRunningDetails project={project} jobId={runJobId} /></Suspense> : null,
          // Full Review stays one click into Details for every review stage, opening Review directly instead of bouncing to NeedYouRow.
          'full-review': waiting?.destination.kind === 'review' ? (() => {
            const destination = waiting.destination;
            return <button type="button" className={RESULT_FULL_REVIEW_BUTTON}
              data-catalogue-band-full-review="true" data-project-method-review-open="true"
              onClick={event => openFullReview(destination, event.currentTarget)}>{PROJECT_STATUS_BAND_COPY.fullReview}</button>;
          })() : null,
          'secondary-waiting': waiting && secondaryWaiting ? <ProjectWaitingNotice waiting={secondaryWaiting}
            onOpen={openWaitingDestination} onDismissNewPhotos={dismissWaitingNewPhotos} /> : null,
          import: importNotice && !importSummaryOnPage ? <section aria-label={PROJECT_STATUS_BAND_COPY.importSection}>{importNotice}</section> : null,
          // A section with nothing to show stays null, so Details never opens an empty panel.
          'export-run': projectBatchExportStatusShown(batchExport.view, exportDetailsElsewhere) || (exportResultInBand && selectionResults) ? <>
            <ProjectBatchExportStatus view={batchExport.view} onStop={batchExport.stop} onDismiss={() => { batchExport.dismiss(); focusProjectStatusBand(); }}
              detailsElsewhere={exportDetailsElsewhere} />
            {exportResultInBand ? selectionResults : null}
            {stageModel.stage === 'export-problem' && exportCanRetryRemaining && !working && actions ? (
              <div className="mt-2">
                <button type="button" className={RESULT_FULL_REVIEW_BUTTON} data-catalogue-band-export-all="true"
                  onClick={() => beginProjectExportReview()}>{PROJECT_DETAIL_COPY.exportPhotos}</button>
              </div>
            ) : null}
          </> : null,
          delivery: delivery ? <div className="space-y-1 text-[11px] text-secondary" data-project-delivery-receipt="true">
            <p className="text-primary" title={exactTimeTitle(delivery.receipt.at)}>{PROJECT_STATUS_BAND_COPY.lastExport(formatRecentRelativeTime(delivery.receipt.at),
              projectLedgerSavedSummary(delivery.receipt, delivery.status) ?? PROJECT_EXPORT_ACTIVITY_COPY.summary(delivery.receipt, delivery.status))}</p>
            {delivery.changed ? <p>{changedDelivery.ready.length > 0 ? PROJECT_DELIVERY_LEDGER_COPY.changedSince(changedDelivery.ready.length)
              : changedDelivery.untouched ? PROJECT_STATUS_BAND_COPY.stillToDoPhotos(changedDelivery.untouched) : PROJECT_DELIVERY_LEDGER_COPY.noneChanged}</p> : null}
            <p>{PROJECT_DELIVERY_LEDGER_COPY.meaning}</p>
          </div> : null,
        }}
        below={quickExportCode && quickExportKind && quickExportCode.lastUsedElsewhere(project.id) ? <>{bandBelow}<quickExportCode.LastUsedExportOffer band projectId={project.id} onUse={settings => quickExportCode.writeProjectExportSettings(project.id, { settings })} /></> : bandBelow}
        exportFiles={exportFiles} showingTodo={overviewShown === 'todo'}
        showChanged={changedDelivery.ids.size > 0 ? {
          active: showingChanged,
          onToggle: () => photoQuery.change({ lookState: showingChanged ? 'any' : 'changed-since-export' }),
        } : null}
        handlers={{
          onOpenWaiting: openWaitingDestination,
          onDismissNewPhotos: dismissWaitingNewPhotos,
          onStopImport: stopIngest,
          onStopExport: batchExport.stop,
          onExport: () => beginProjectExportReview(),
          onExportChanged: () => { if (changedDelivery.ready.length) beginProjectExportReview(changedDelivery.ready); },
          onShowTodo: () => showStage(overviewShown === 'todo' ? 'added' : 'todo'),
          onRetryExport: retryRemainingExport,
          // Keep beside Look Through the Rest keeps the count its own label names.
          onKeepReady: (jobId, _opener, count) => keepReadyFromBand(jobId, count),
          onLookThrough: (_jobId, opener) => { openResultWalk({ at: null, rest: true, opener }); },
          onStopKeep: () => stopCatalogueKeepAll(project.id),
          onPauseRun: (jobId, opener) => {
            const coordinator = publishedAutomationJobCoordinator();
            if (coordinator) void coordinator.requestJobControl(jobId, 'pause');
            else if (waiting) openWaitingDestination(waiting.destination, opener);
          },
          // The same cancel Review's Stop sends. Before the job runner has loaded there is nothing to stop here, so the
          // run opens in Review as the band's View did.
          onStopRun: (jobId, opener) => {
            const coordinator = publishedAutomationJobCoordinator();
            if (coordinator) void coordinator.requestJobControl(jobId, 'cancel');
            else if (waiting) openWaitingDestination(waiting.destination, opener);
          },
          onQuickExport: runQuickExport,
          onShowProposal: askForLookProposal,
          onOpenLooks: openLooksDialog,
        }} />}
      {!(askSet && askResults) && (shopReadyInBand || !projectStatusBandShown(stageModel)) && selection.markNotice ? (
        <CatalogueInlineNotice notice={selection.markNotice} noticeKey={selection.markNoticeId}
          onDone={() => selection.clearMarkNotice(selection.markNoticeId)} srOnly />
      ) : null}

      {hasPhotos ? <Suspense fallback={null}><ProjectDeliverables project={project} decisions={photoDecisions} lookReady={photoLookSnapshot.status === 'ready'}
        open={destinationsOpen} onOpenChange={setDestinationsOpen} showing={showingDestination}
        onShow={ids => { setDestinationShownIds(ids); photoQuery.change({ lookState: ids ? 'destination' : 'any' }); }}
        selectedIds={selection.ids} unsavedIds={unsavedPhotoIdsNow} refusal={exportPhotosRefusal} onExport={exportToDestinations} /></Suspense> : null}
      {/* What was saved and what was left alone are two notes on one line, so the second never costs the grid a row of its own. */}
      {savedResults.length > 0 || leftAloneCompact ? <div className="flex items-baseline gap-3">
        {savedResults.length > 0 ? <section aria-label={PROJECT_DETAIL_COPY.savedRegion} className="mt-1.5 min-w-0 space-y-1 px-3 text-[11px]" data-project-saved-result="true">
          {/* The band already says the last export in words, so that line is only read aloud; a Show in Finder button keeps it on screen. */}
          {savedResults.map(result => <div key={result.key} className={result.key === 'export' && !result.reveal && stageModel.stage === 'delivered' ? 'sr-only' : 'flex flex-wrap items-center gap-2'}>
            <p className="text-primary" role="status">{result.line}</p>
            {result.reveal ? <button className={SECONDARY}
              onClick={result.reveal.run} type="button">{result.reveal.label}</button> : null}
          </div>)}
        </section> : null}
        {leftAloneCompact ? <div className="ml-auto mt-1 shrink-0 pr-1" data-project-left-alone-compact="true">
          <Suspense fallback={null}><LeftAloneLine {...leftAloneLine} variant="compact" /></Suspense></div> : null}
      </div> : null}

      {/* Once the person asks Ask for something the proposal folds to its title row; it stays mounted, so Show brings it back as it was. */}
      {lookProposalShown && lookFolded && !productsOpen ? <div className="mt-3 flex min-h-8 items-center gap-2 text-[12px] text-secondary" data-project-look-folded="true">
        <p className="min-w-0 flex-1">{CATALOGUE_LOOK_PROPOSAL_COPY.title}</p>
        <button className={SECONDARY}
          onClick={() => setLookFoldedFor(null)} type="button">{ASK_SET_GRID_COPY.showLook}</button>
      </div> : null}
      {startKept && projectsHome ? <projectsHome.ProjectStartStrip key={project.id} canTry={project.documents.length > 0 && looksRefusal === null} hasLook={Boolean(waitingInputs?.looks?.length)}
        onGone={forgetStart} onTry={(startLook, opener) => { rememberDialogOpener(opener); setMethodsOpen({ reviewJobId: null, startLook }); }} project={project} /> : null}
      <ProjectQualityChoiceLazy project={project} />
      {/* The look stays where it is while photos are selected, or the grid would move under the pointer at the first one. The selection bar then holds the one filled button. */}
      {lookProposalShown ? <div {...(keepingDrafts || shopReadyRunning ? { inert: '' } : {})} hidden={lookFolded || productsOpen}><Suspense fallback={null}><CatalogueLookProposal key={`${project.id}:${modelAsk.failures}`} project={project} suspended={methodsOpen !== null || productsOpen || shopReadyRunning || askGridBridge.live === project.id} adopt={lookProposalAdopt} onTrying={setLookTrying}
        modelReady={modelAsk.ready} quiet={selection.ids.size > 0}
        modelQuestion={modelAsking ? <Suspense fallback={<div className="min-h-7" />}><ObjectModelAsk ask={modelAsk} quiet={selection.ids.size > 0} /></Suspense> : null}
        onAvailability={available => {
          setLookProposalFound({ projectId: project.id, available });
          // The suggestion replaces the first-run nudge; asked for from the band where none applies, the dialog opens.
          if (available) finishFirstRunHint();
          else if (lookProposalAsked.current) setMethodsOpen({ reviewJobId: null });
          lookProposalAsked.current = false;
        }}
        onStarted={focusProjectStatusBand}
        onChange={lookProposal => { rememberDialogOpener(methodsTriggerRef.current); setMethodsOpen({ reviewJobId: null, lookProposal }); }}
        onChangeWithAsk={lookProposal => {
          if (waitsForKeep()) return;
          // Ask beside the project, composer first; where this build has no Ask, the Looks dialog takes the look as before.
          if (openHubAskEntry(__AGENT_RUNS__, project.id)) return;
          rememberDialogOpener(methodsTriggerRef.current);
          setMethodsOpen({ reviewJobId: null, lookProposal });
        }}
        onMakeShopReady={hasPhotos && !shopReadyElsewhere && !working && !ingestBusy ? opener => { if (waitsForKeep()) return; rememberDialogOpener(opener); setShopReady({ projectId: project.id, refIds: [], start: !shopReadyRunning }); } : undefined} onNotNow={() => { setLookProposalDismissed(project.id, true); focusProjectStatusBand(); }}
        leftAloneIds={leftAloneIds} onLookUsed={id => { onLooksChanged?.(); void lookScope.commitPending(id); }} leftAloneCount={leftAloneCount} /></Suspense></div> : null}
      {/* While the grid shows the left-alone photos, the full line holds the way back (Use the Look on These Too, Show
          All) whatever the stage: after a run the narrowed grid has no results, so the compact count would vanish. */}
      {leftAloneCount > 0 && !leftAloneCompact
        // No side padding, so the line starts and ends with the photos under it.
        ? <div data-project-left-alone-seat="under-strip"><Suspense fallback={<div className="min-h-7" />}><LeftAloneLine {...leftAloneLine} selected={0} variant="under-strip" /></Suspense></div>
        : null}

      {rename.view && rename.view.phase !== 'draft' ? <div className="space-y-2 has-[[aria-live]]:mt-3">
        <ProjectRenameOutcome id="project-detail-rename-outcome" returnFocusRef={detailTitleRef} titleShowsName workflow={rename} />
        {rename.readOnly && !rename.busy ? <button
          className={SECONDARY}
          onClick={event => { handRenameFocus(event.currentTarget, detailTitleRef); rename.close(); }} type="button">{PROJECT_RENAME_COPY.close}</button> : null}
      </div> : null}

      {contextOpen ? <section className="mt-3 overflow-hidden rounded bg-input" data-project-context-section="true" id="project-context-return">
        <Suspense fallback={<WaitRows className="p-3" name="the project context" rows={3} status={PROJECT_CONTEXT_RETURN_COPY.loading} />}>
          <ProjectContextReturnMount key={project.id} project={project} onNavigateToAsk={() => useEditorStore.getState().leaveHubForAsk()} />
        </Suspense>
      </section> : null}


      <ProjectTriageResults projectId={project.id} createdAt={project.createdAt} documents={project.documents} disabled={working}
        onUndo={change => void selection.undoMarks(change)} onUndoFocusLost={selection.focusPhotos}
        onSelect={photos => { selection.clear(); selection.selectShown(photos); if (!selection.enabled) selection.toggleMode(); }} />

      {archive.receipt ? <ProjectArchiveReceiptNotice receipt={archive.receipt} busy={openSessionBlocked}
        onView={opener => { if (archive.receipt) archive.showDetails(archive.receipt, opener); }} /> : null}

      {hosted.enabled && hosted.grant ? <button
        ref={sourceRecoveryTriggerRef}
        className={`${SECONDARY} mt-3`}
        aria-disabled={working || versionInspectionBlocked || restoreTarget !== null || !getProjectSyncBackend()}
        onClick={event => {
          if (!documentWorkRef.current && !versionInspectionBlocked && restoreTarget === null) sourceRecovery.begin(event.currentTarget);
        }} type="button">{PROJECT_SOURCE_RECOVERY_COPY.launch}</button> : null}
      {sourceRecovery.presentation ? <Dialog open icon={LifeBuoy} title={PROJECT_SOURCE_RECOVERY_COPY.title}
        subtitle={`${project.name} · ${countNoun(project.documents.length, 'photo')}`}
        footer={<button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={sourceRecovery.close} type="button">{PROJECT_SOURCE_RECOVERY_COPY.close}</button>}
        onOpenChange={open => { if (!open) sourceRecovery.close(); }} surfaceWidthClass="w-[min(640px,calc(100vw-24px))]">
        {SourceRecoveryBody && sourceRecovery.presentation.controller
          ? <SourceRecoveryBody controller={sourceRecovery.presentation.controller} />
          : <div className="space-y-3 py-3">
            <p role="status" className="text-[12px] text-primary">{sourceRecovery.presentation.loading ? PROJECT_SOURCE_RECOVERY_COPY.loading : PROJECT_SOURCE_RECOVERY_COPY.loadFailed}</p>
            {!sourceRecovery.presentation.loading ? <button className="btn btn-quiet focus-ring mo-press min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
              onClick={sourceRecovery.retry} type="button">{PROJECT_SOURCE_RECOVERY_COPY.retryLoad}</button> : null}
          </div>}
      </Dialog> : null}

      {snapshotOpen.view ? <Dialog open icon={FolderOpen}
        title={PROJECT_SNAPSHOT_OPEN_COPY.title({ phase: snapshotOpen.view.phase, count: snapshotOpen.view.count, opening: snapshotOpen.view.rows.length })}
        surfaceWidthClass="w-[min(480px,calc(100vw-24px))]" onOpenChange={open => { if (!open) snapshotOpen.close(); }}>
        <p role="status" aria-atomic="true" className="pb-3 text-[13px] leading-5 text-secondary">{snapshotOpen.view.message}</p>
        {SnapshotOpenBody ? <SnapshotOpenBody view={snapshotOpen.view} start={snapshotOpen.start} stop={snapshotOpen.stop}
          close={snapshotOpen.close} continueEditing={snapshotOpen.continueEditing} /> : null}
      </Dialog> : null}
      {subset.view ? SubsetDialog ? <SubsetDialog workflow={subset} /> : <Dialog open icon={FolderPlus} title={PROJECT_SUBSET_COPY.title}
        subtitle={`${project.name} · ${countNoun(subset.view.count, 'selected photo')}`}
        footer={<button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { if (subset.view) subset.close(subset.view); }} type="button">{PROJECT_SUBSET_COPY.return}</button>}
        onOpenChange={open => { if (!open && subset.view) subset.close(subset.view); }}>
        <p className="py-3 text-[12px] text-primary" role="status">{subset.view.phase === 'loading' ? PROJECT_SUBSET_COPY.loading : subset.view.message}</p>
      </Dialog> : null}
      {collectionAppend.view ? <Dialog icon={FolderPlus} open title={PROJECT_COLLECTION_APPEND_COPY.title}
        subtitle={`${project.name} · ${countNoun(collectionAppend.view.count, 'selected photo')}`}
        surfaceWidthClass="w-[min(560px,calc(100vw-24px))]"
        dismissable={collectionAppend.view.phase !== 'pending' && collectionAppend.view.phase !== 'opening' && collectionAppend.view.phase !== 'refreshing'}
        showCloseButton={collectionAppend.view.phase !== 'pending' && collectionAppend.view.phase !== 'opening' && collectionAppend.view.phase !== 'refreshing'}
        onOpenChange={open => { if (!open && collectionAppend.view) collectionAppend.close(collectionAppend.view); }}>
        {CollectionAppendBody ? <CollectionAppendBody workflow={collectionAppend} /> : null}
        <div role="status" aria-live="polite" aria-atomic="true" className={collectionAppend.view.message ? 'pt-3 text-[12px] leading-5 text-primary [overflow-wrap:anywhere]' : 'sr-only'}>
          {collectionAppend.view.message}
          {collectionAppend.view.outcome?.status === 'added' && !collectionAppend.view.outcome.cached ? <p>{PROJECT_COLLECTION_APPEND_COPY.cacheFailed}</p> : null}
        </div>
      </Dialog> : null}
      {versionInspectionNotice ? <p role="status" className="mt-3 text-[12px] text-secondary">{versionInspectionNotice}</p> : null}
      {versionReview.notice ? <p role="status" className="mt-3 text-[12px] text-secondary">{versionReview.notice}</p> : null}
      {selection.inspecting ? <Suspense fallback={null}><ProjectDocumentSelectionInspector id={selection.inspectionId} documents={project.documents}
        selected={selection.ids} shown={visibleDocuments} sort={docSort} busy={working} onLoadClose={selection.toggleInspection}
        triggerRef={selection.inspectionTriggerRef} isCurrentView={selection.isCurrentView} onExclude={selection.exclude} /></Suspense> : null}
      {selectionResults && !exportResultInBand ? selectionResults : null}

      {gridMetadata.status ? <p role={gridMetadata.status.error ? 'alert' : 'status'} className={gridMetadata.status.error ? 'mt-2 text-[12px] text-secondary' : 'sr-only'}>{gridMetadata.status.message}</p> : null}
      {productList.notice}
      {productList.dialog}
      {photoRename.notice}
      {photoRename.dialog}
      {grid.quickLook ? <ProjectQuickLook count={grid.quickLookCount} ofSelection={grid.quickLookSelection} index={grid.quickLookIndex} onClose={grid.closeQuickLook} onNavigate={grid.stepQuickLook}
        onFlag={value => gridMetadata.flag(grid.quickLook!.id, value)} onRate={value => gridMetadata.rate(grid.quickLook!.id, value)} markError={gridMetadata.status?.error ? gridMetadata.status.message : null} photo={grid.quickLook} projectId={project.id} result={tileResult(grid.quickLook)} nameNumber={nameNumbers.get(grid.quickLook.id)} status={photoStatusWord(grid.quickLook.id)} /> : null}
      {grid.info ? <Suspense fallback={null}><PhotoInfoDialog onClose={grid.closeInfo} photo={grid.info} status={photoStatusWord(grid.info.id)} /></Suspense> : null}
      <ProjectDocumentOpenStatus
        busy={working}
        onDismiss={documentOpenWorkflow.dismiss}
        onRetry={retryOpenDocument}
        status={documentOpenWorkflow.status}
      />

      <ProjectTileCullStatus outcome={tileCull.outcome} onDismiss={tileCull.dismiss} />
      <ProjectOpenSessionStatus status={openSession.status} onDismiss={openSession.dismiss} />

      {project.documents.length > 0 && project.documents.length < 3 && !ingestBusy && !unreadableRefusal ? (
        <p className={`${BAND_LINE_PACKED} mt-2`}>
          <span>{PROJECT_DETAIL_COPY.lookNeedsMore(3 - project.documents.length)}</span>
          <button className={TEXT_LINK} onClick={() => void handleAddFiles()} type="button">{FIRST_RUN_EMPTY_COPY.addPhotos}</button>
        </p>
      ) : null}
      {project.documents.length === 0 ? unreadableRefusal ? null : (
        <div
          className={`relative mt-3 flex flex-col items-center rounded-panel border border-dashed px-6 py-16 text-center transition-colors duration-150 ease-pro ${dragActive && !ingestBusy ? 'z-dialog border-accent bg-panel-raised' : 'border-control bg-panel'}`}
          data-project-documents-empty="true"
          data-project-documents-empty-drop={dragActive && !ingestBusy ? 'true' : undefined}
        >
          <StartMoon files={dragActive && !ingestBusy ? 'held' : undefined} size={116} />
          <p className="mt-4 max-w-md text-[15px] font-semibold leading-5 text-primary">{dragActive && !ingestBusy ? PROJECT_DETAIL_COPY.dropToAdd(project.name) : EMPTY_PROJECT_PRIMARY_MESSAGE}</p>
          <p className="mt-1 max-w-md text-[12px] text-secondary [text-wrap:balance]">{EMPTY_PROJECT_SECONDARY_MESSAGE}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Tooltip content={ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : PROJECT_DETAIL_COPY.addPhotosTooltip(project.name)} side="bottom">
              <button
                aria-disabled={ingestBusy || undefined}
                aria-label={refusedProjectControlName(FIRST_RUN_EMPTY_COPY.addPhotos, ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : null)}
                className={HEADER_PRIMARY}
                data-project-add-photos="true"
                onClick={() => { if (!ingestBusy) void handleAddFiles(); }}
                ref={addPhotosRef}
                type="button"
              >
                <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="whitespace-nowrap">{FIRST_RUN_EMPTY_COPY.addPhotos}</span>
              </button>
            </Tooltip>
            {canPickFolder ? (
              <Tooltip content={ingestBusy ? PROJECT_DETAIL_COPY.addFolderIngestBusy : addFolderTooltip()} side="bottom">
                <button
                  aria-disabled={ingestBusy || undefined}
                  aria-label={refusedProjectControlName(PROJECT_DETAIL_COPY.addFolder, ingestBusy ? PROJECT_DETAIL_COPY.addFolderIngestBusy : null)}
                  className={SECONDARY}
                  data-project-ingest-add-folder="true"
                  onClick={() => { if (!ingestBusy) void handleAddFolder(); }}
                  type="button"
                >
                  {PROJECT_DETAIL_COPY.addFolder}
                </button>
              </Tooltip>
            ) : null}
            {offerPhotosImport ? (
              <Tooltip content={ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : PHOTOS_IMPORT_COPY.tooltip} side="bottom">
                <button
                  aria-disabled={ingestBusy || undefined}
                  aria-label={refusedProjectControlName(PHOTOS_IMPORT_COPY.label, ingestBusy ? FIRST_RUN_EMPTY_COPY.addingPhotos : null)}
                  className={SECONDARY}
                  data-project-import-photos="true"
                  onClick={(event) => { if (!ingestBusy) void handleImportFromPhotos(event.nativeEvent); }}
                  type="button"
                >
                  {PHOTOS_IMPORT_COPY.label}
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>
      ) : productsOpen ? (
        <Suspense fallback={<ProjectGridWait size={grid.size} />}>
          <ProjectProductsView busy={working && !selection.savingMarks()} key={project.id} onClose={() => setProductsOpenFor(null)} onLoadClose={() => setProductsOpenFor(null)}
            onOpenPhoto={openGridPhoto} onUndo={selection.undoMarks} project={project} reserve={selection.reserveTurn} />
        </Suspense>
      ) : visibleDocuments.length === 0 ? (
        <ProjectPhotoFilterEmpty count={countPhotos} message={triageResult ? PHOTO_TRIAGE_COPY.empty : undefined} photosOnly={photosOnly} query={photoQuery.query}
          onChange={patch => { photoQuery.titleInputRef.current?.focus(); photoQuery.change(patch); }}
          onShowHidden={() => { photoQuery.titleInputRef.current?.focus(); tileCull.cancelFocus(); photoQuery.keepOnlyTitle(); }}
          onClear={() => { photoQuery.titleInputRef.current?.focus(); photoQuery.clear(); if (triageResult) clearProjectTriage(); }} />
      ) : grid.scope.groupSimilarShots ? (<>{renderNeedYouBlock()}<h2 className="sr-only">{PROJECT_DETAIL_COPY.photoGridName(photosOnly)}</h2><ProjectSimilarShotsSeat projectId={project.id} projectCreatedAt={project.createdAt} photos={visibleDocuments} projectPhotos={project.documents} selectedIds={selection.ids} selectionMode={selection.enabled} searchHitRefId={searchHitRefId} tileSize={grid.size} square={grid.scope.square} working={working} reserveTurn={selection.reserveTurn} onLoadClose={() => grid.setGroupSimilarShots(false)} onLayoutReady={grid.notifyGroupedReady} onFlagPhoto={flagGridPhoto} onSingleFlagPhoto={(ref, flag) => gridMetadata.flag(ref.id, flag)} onQuickLookPhoto={grid.openQuickLook} onUndo={change => selection.undoMarks(change)} onRedo={() => selection.redoMarks()} onUndoFocusLost={selection.focusPhotos} onOpenPhoto={(ref, opener) => gridTileHost.current?.open(ref, opener, false)} onSelectGroup={(groupPhotos, selected) => { if (!working) selection.setGroupSelected(groupPhotos, selected); }} onToggleCheckPhoto={(ref, extendRange, ordered) => { if (extendRange) selection.selectRange(ref.id, ordered, true); else selection.toggle(ref.id); }} onOrderChange={ordered => { groupedOrderRef.current = ordered; if (ordered) rememberProjectShownOrder(project, ordered); }} onActivatePhoto={(ref, event, ordered) => { if (working) return; if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true }); if (event.shiftKey) selection.selectRange(ref.id, ordered, event.ctrlKey || event.metaKey || selection.enabled); else if (event.ctrlKey || event.metaKey || selection.enabled) selection.toggle(ref.id); else selection.selectOnly(ref.id); }} /></>
      ) : grid.scope.groupByProduct ? (<>
        {renderNeedYouBlock()}
        <h2 className="sr-only">{PROJECT_DETAIL_COPY.photoGridName(photosOnly)}</h2>
        <Suspense fallback={<ProjectGridWait size={grid.size} />}>
          <ProjectProductFamiliesGrid
            lookStates={photoResolvedStates}
            fixKinds={photoFixKinds}
            nameNumbers={nameNumbers}
            methodsRefusal={looksRefusal}
            onActivatePhoto={(ref, event, ordered) => {
              if (working) return;
              if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
              if (event.shiftKey) selection.selectRange(ref.id, ordered, event.ctrlKey || event.metaKey || selection.enabled);
              else if (event.ctrlKey || event.metaKey || selection.enabled) selection.toggle(ref.id);
              else selection.selectOnly(ref.id);
            }}
            onFlagPhoto={flagGridPhoto}
            onLayoutReady={grid.notifyGroupedReady}
            onLoadClose={() => grid.setGroupByProduct(false)}
            onMakeFamilyConsistent={(familyPhotos, opener) => {
              if (looksRefusal !== null || ingestOwnerRef.current || cardIngest?.hasRequest(project.id)) return;
              if (opener) rememberDialogOpener(opener);
              setMethodsOpen({ reviewJobId: null, targetPhotoIds: familyPhotos.map(ref => ref.id), makeConsistent: true });
            }}
            onOpenPhoto={(ref, opener, withSelection) => gridTileHost.current?.open(ref, opener, withSelection)}
            onOrderChange={ordered => { groupedOrderRef.current = ordered; if (ordered) rememberProjectShownOrder(project, ordered); }}
            onQuickLookPhoto={grid.openQuickLook}
            onInfoPhoto={grid.openInfo}
            onRatePhoto={rateGridPhoto}
            onRenamePhoto={ref => gridTileHost.current?.renameFromMenu(ref)}
            photoMenu={gridTileHost}
            onSelectGroup={(groupPhotos, selected) => { if (!working) selection.setGroupSelected(groupPhotos, selected); }}
            onToggleCheckPhoto={(ref, extendRange, ordered) => {
              if (extendRange) selection.selectRange(ref.id, ordered, true);
              else selection.toggle(ref.id);
            }}
            onMoveSelection={(ref, from, ordered) => {
              if (from !== null) selection.selectRange(ref.id, ordered, false, from);
              else if (!selection.enabled) selection.selectOnly(ref.id);
            }}
            onUndo={change => void selection.undoMarks(change)}
            onUndoFocusLost={selection.focusPhotos}
            savingMarks={selection.savingMarks}
            undoPort={familyUndoPort}
            focusPort={familyFocusPort}
            photos={visibleDocuments}
            projectPhotos={project.documents}
            projectId={project.id}
            selectedIds={selection.ids}
            selectionMode={selection.enabled}
            showProductSlot={hasProductMatches}
            square={grid.scope.square}
            tileSize={grid.size}
            working={working}
          />
        </Suspense>
      </>) : (<>
        {renderNeedYouBlock()}
        <h2 className="sr-only">{PROJECT_DETAIL_COPY.photoGridName(photosOnly)}</h2>
        <div
          aria-label={PROJECT_DETAIL_COPY.photoGridName(photosOnly)}
          aria-colcount={grid.window.columns}
          aria-rowcount={Math.ceil(windowedDocuments.length / grid.window.columns)}
          className="relative mt-1.5 grid items-start gap-2"
          ref={grid.gridRef}
          role="grid"
          style={{ gridTemplateColumns: `repeat(auto-fill,minmax(${grid.size.width}px,1fr))`, paddingTop: grid.window.paddingTop, paddingBottom: grid.window.paddingBottom + (selectionBarVisible || shownBarVisible ? 56 : 0), overflowAnchor: 'none' }}
          data-project-doc-grid="true"
        >
          {/* Only the rows near the viewport are mounted; padding stands in for the rest, and overflow-anchor: none stops browser scroll anchoring from jumping scrollTop when rows swap. */}
          {Array.from({ length: Math.ceil(grid.window.items.length / grid.window.columns) }, (_, offset) => {
            const first = grid.window.start + offset * grid.window.columns;
            return <ProjectGridRow end={Math.min(first + grid.window.columns, grid.window.start + grid.window.items.length)} gridId={gridId}
              key={first} row={Math.floor(first / grid.window.columns)} start={first} />;
          })}
          {grid.window.items.map((ref, offset) => <div aria-colindex={(offset % grid.window.columns) + 1} className="min-w-0"
            id={projectGridCellId(gridId, grid.window.start + offset)} key={ref.id} role="gridcell">{renderGridTile(ref)}</div>)}
        </div>
      </>)}
      {/* Placed and shown by `useProjectGridMarquee`, never by a render. */}
      <div aria-hidden="true" className="pointer-events-none absolute z-10 rounded-sm border border-accent bg-accent-veil" data-project-marquee="" hidden ref={marqueeRef} />

      <ProjectSelectionAnnouncer hidden={selection.ids.size - visibleSelectedCount} total={selection.ids.size} />
      <ProjectDocumentSelectionToolbar
        onAddToProject={opener => {
          if (documentWorkRef.current || !selection.isCurrentView() || versionInspectionBlocked || restoreTarget !== null
            || flattenedAddPending !== null || versionsPopover !== null) return;
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          collectionAppend.begin(ids, selection.ids.size - visibleSelectedCount, opener);
        }}
        onOpen={openableSelected ? opener => openGridPhoto(openableSelected, opener, true) : undefined}
        inspecting={selection.inspecting} inspectionId={selection.inspectionId} inspectionTriggerRef={selection.inspectionTriggerRef}
        onInspect={selection.toggleInspection}
        onCreateProject={opener => {
          if (documentWorkRef.current || !selection.isCurrentView()) return;
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          subset.begin(ids, selection.ids.size - visibleSelectedCount, opener);
        }}
        onRename={() => photoRename.begin(captureSelectedDocuments())}
        onBackToOriginal={() => {
          const request = actions && selection.reserveWork();
          if (request) void import('./photosBackToOriginal').then(m => m.photosBackToOriginal(project, captureSelectedDocuments(), request.current, actions.showToast))
            .catch(() => actions.showToast(PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed, 'error')).finally(request.finish);
        }}
        enabled={selection.enabled} total={selection.ids.size} hidden={selection.ids.size - visibleSelectedCount} shown={visibleDocuments.length}
        busy={working} canExport={actions !== null} triggerRef={selectionTriggerRef} isCurrentView={selection.isCurrentView} readSelected={captureSelectedDocuments}
        onSelectShown={() => selection.selectShown(visibleDocuments)}
        onInvertSelection={() => selection.invertShown(visibleDocuments)}
        onSelectSample={() => selection.selectSample(visibleDocuments)}
        onSelectIds={selection.selectIds}
        documents={project.documents}
        onClear={selection.clear}
        onReveal={photoQuery.clear}
        onCull={() => {
          if (documentWorkRef.current) return;
          const refs = captureSelectedDocuments();
          if (refs.length) openCull(project.id, 0, refs.map(ref => ref.id));
        }}
        onExport={beginSelectedExportReview}
        onRemove={opener => {
          if (selection.requestRemoval(captureProjectDocumentTargets(captureSelectedDocuments()))) rememberDialogOpener(opener);
        }}
        onRating={value => selection.run({ kind: 'rating', value }, captureSelectedDocuments())}
        onFlag={value => selection.run({ kind: 'flag', value }, captureSelectedDocuments())}
        onClearProductDetails={() => selection.run({ kind: 'clear-product' }, captureSelectedDocuments())}
        onMakeConsistent={openMethods}
        onShopReady={() => { if (isAnyProjectShopReadyRunning()) { actions?.showToast(SHOP_READY_RUNNING_REFUSAL, 'info'); return; } rememberDialogOpener(selectionTriggerRef.current); setShopReady({ projectId: project.id, refIds: captureSelectedDocuments().map(ref => ref.id), start: true }); }}
        onCheckConsistency={() => {
          rememberDialogOpener(selectionTriggerRef.current);
          setConsistencyCheck({ projectId: project.id, selectedIds: captureSelectedDocuments().map(ref => ref.id) });
        }} onMakeFilm={projectFilm.openForPhotos}
        onAskSet={__AGENT_RUNS__ ? () => {
          const ids = captureSelectedDocuments().map(ref => ref.id);
          const captured = new Set(ids);
          for (const id of selection.ids) if (!captured.has(id)) ids.push(id);
          rememberProjectPhotoSelection(project.id, ids);
          openHubAskEntry(__AGENT_RUNS__, project.id);
        } : undefined}
        leaveAlone={lookProposalShown && !lookFolded ? <Suspense fallback={null}><LeftAloneLine {...leftAloneLine} variant="bar" /></Suspense> : null}
      />
      {/* The export door takes the projection; reject removal always names its whole-project scope.
          Each action shows only when it has something to act on, so the bar waits for a match or a reject. */}
      <ProjectShownActionsBar shown={shownBarVisible}
        exportShown={visibleDocuments.length > 0 ? { label: photoQueryBatchExportButtonLabel(photoQuery.query), refusal: exportShownRefusal, run: beginShownExportReview } : null}
        removeRejects={offerRemoveRejects ? { label: PROJECT_PHOTO_QUERY_COPY.removeRejects, refusal: removeRejectsRefusal, run: () => setRemoveRejectsOpen(true) } : null} />

      <section aria-label={PROJECT_FOOTER_COPY.region} className="mt-5" data-project-analytics="true" ref={detailsFoldRef}>
        <FoldMotion of={detailsFoldRef} open={projectDetailsOpen} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <ProjectFooterLine summary={footerSummary}
            onlyHere={hosted.enabled && hosted.grant ? null : isDesktopHost ? PROJECT_FOOTER_COPY.onlyOnThisMac : PROJECT_FOOTER_COPY.onlyOnThisDevice} />
          <button
            aria-controls={projectDetailsId}
            aria-expanded={projectDetailsOpen}
            className="btn btn-ghost focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-secondary hover:bg-button-fill hover:text-primary"
            onClick={() => {
              const open = !projectDetailsOpen;
              setProjectDetailsOpen(open);
              storeText(PROJECT_DETAILS_STORAGE_KEY, String(open));
            }}
            type="button"
          >
            {projectDetailsOpen
              ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
              : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />}
            {PROJECT_FOOTER_COPY.details}
          </button>
        </div>
        <div data-project-metadata="true" hidden={!projectDetailsOpen} id={projectDetailsId}>
          {projectDetailsOpen ? (
            <>
            <ProjectJobOutcome projectId={project.id} />
            <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
              {showLayerCountRow(project.documents.length, rollup.layerCount)
                ? <CompactStat label={PROJECT_FOOTER_COPY.layers} value={rollup.layerCount.toString()} />
                : null}
              {rollup.totalPixels > 0
                ? <CompactStat label={PROJECT_FOOTER_COPY.megapixels} value={formatMegapixels(rollup.totalPixels)} />
                : null}
              {buildMetadataRows(project).map((row) => (
                <CompactStat key={row.key} label={row.label} tooltip={row.tooltip} value={row.value} />
              ))}
              {meter && !showStorageMeter ? (
                <CompactStat label={storageLabel} value={PROJECT_FOOTER_COPY.storageUsage(meter.usageLabel, meter.quotaLabel)} />
              ) : null}
            </dl>
            {footerSummary.size ? <p className="mt-2 text-[11px] text-muted">{PROJECT_FOOTER_COPY.projectStorageDetail}</p> : null}
            {evictionPlacement === 'details' ? <p className="mt-1 text-[11px] text-secondary">{PROJECT_FOOTER_COPY.storageEviction}</p> : null}
            </>
          ) : null}
        </div>
        {/* A focusable roleless div is role=generic, where aria-label is
            prohibited — so this tab stop announced nothing. `group` is a role
            that may carry a name, which is the whole point of stopping here. */}
        {meter && showStorageMeter ? (
          <div
            aria-label={meter.ariaLabel}
            className="mt-2 flex items-center gap-2 rounded bg-input px-2.5 py-1.5"
            data-project-storage-meter="true"
            role="group"
            tabIndex={0}
          >
            <HardDrive aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="shrink-0 text-[11px] text-muted">{storageLabel}</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-control-track">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: meter.percent.toString() + '%' }}
              />
            </div>
            <span className="numeric shrink-0 text-[11px] text-muted">
              {PROJECT_FOOTER_COPY.storageUsage(meter.usageLabel, meter.quotaLabel)}
            </span>
          </div>
        ) : null}
        {evictionPlacement === 'footer' ? (
          <p className="mt-2 text-[11px] text-secondary">{PROJECT_FOOTER_COPY.storageEviction}</p>
        ) : null}
      </section>

      {/* Cloud backup — hosted + signed-in only; renders null otherwise. */}
      <CloudBackupSection onDialogOpenChange={setCloudDialogOpen} project={project} />

      {usableLooks.length > 0 ? (
        <div className="mt-5 overflow-hidden rounded bg-input" data-project-saved-looks="true">
          <Tooltip content={looksRefusal ?? usableLooks.join(', ')} side="top">
            <button
              aria-disabled={looksRefusal !== null || undefined}
              aria-haspopup="dialog"
              aria-label={refusedProjectControlName(`${PROJECT_DETAIL_COPY.savedLooks(usableLooks.length)}: ${usableLooks.join(', ')}`, looksRefusal)}
              className="focus-ring flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-disabled:opacity-dim"
              onClick={(event) => {
                if (looksRefusal !== null) return;
                rememberDialogOpener(event.currentTarget);
                openLooksDialog();
              }}
              type="button"
            >
              <SwatchBook aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className={`min-w-0 flex-1 ${SECTION_HEADING}`}>{PROJECT_DETAIL_COPY.savedLooks(usableLooks.length)}</span>
              <span className="max-w-[60%] truncate text-[11px] text-muted">{usableLooks.join(', ')}</span>
            </button>
          </Tooltip>
        </div>
      ) : null}

      <div className={`${usableLooks.length > 0 ? 'mt-2' : 'mt-5'} overflow-hidden rounded bg-input`} data-project-brief-section="true" ref={briefFoldRef}>
        <FoldMotion of={briefFoldRef} open={briefOpen} />
        <h2>
        <button
          aria-controls="project-brief-editor"
          aria-expanded={briefOpen}
          className="focus-ring flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          data-project-brief-toggle="true"
          onClick={() => setBriefOpen((open) => !open)}
          type="button"
        >
          <BriefChevron aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          <span className={`min-w-0 flex-1 ${SECTION_HEADING}`}>
            Instructions for Ask
          </span>
          <span className="max-w-[60%] truncate text-[11px] text-muted" data-project-brief-preview="true">
            {briefOpen ? null : project.brief ? projectBriefPreview(project.brief) ?? PROJECT_DETAIL_COPY.instructionsStatus.set : project.decisions?.length ? PROJECT_DETAIL_COPY.instructionsStatus.decisionsOnly : PROJECT_DETAIL_COPY.instructionsStatus.none}
          </span>
          {!briefOpen && project.brief && projectBriefMoreCount(project.brief) > 0 ? (
            <span className="shrink-0 text-[11px] text-muted" data-project-brief-more="true">{PROJECT_DETAIL_COPY.instructionsMore(projectBriefMoreCount(project.brief))}</span>
          ) : null}
          {!briefOpen && (briefDraftStatus === 'blocked' || briefDraftStatus === 'failed') ? (
            <span className="shrink-0 rounded bg-danger-surface px-1.5 py-0.5 text-[11px] text-secondary" data-project-brief-unsaved="true">
              {PROJECT_DETAIL_COPY.instructionsUnsaved}
            </span>
          ) : null}
        </button>
        </h2>
        {briefOpen ? (
          <Suspense
            fallback={<WaitRows className="border-t border-border p-3" name="the instructions for Ask" rows={2} rowClassName="h-14" />}
          >
            <AgentProjectBriefEditor
              consentCopy={PROJECT_BRIEF_CONSENT_COPY}
              key={project.id}
              project={project}
            />
          </Suspense>
        ) : null}
      </div>

      <div className="mt-2 overflow-hidden rounded bg-input" data-project-notes-section="true" ref={notesFoldRef}>
        <FoldMotion of={notesFoldRef} open={notesOpen} />
        <h2>
        <button
          aria-controls="project-notes-input"
          aria-expanded={notesOpen}
          className="focus-ring flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          data-project-notes-toggle="true"
          onClick={() => setNotesOpen((open) => !open)}
          type="button"
        >
          <NotesChevron aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          <span className={`min-w-0 flex-1 ${SECTION_HEADING}`}>Notes</span>
          {!notesOpen && notesPreview ? (
            <span className="max-w-[60%] truncate text-[11px] text-muted" data-project-notes-preview="true">{notesPreview}</span>
          ) : null}
          {notesSession?.status === 'failed' ? (
            <span className="shrink-0 rounded bg-danger-surface px-1.5 py-0.5 text-[11px] text-secondary">
              {PROJECT_DETAIL_COPY.notesHeaderFailed}
            </span>
          ) : null}
          {notesSession && notesSession.status !== 'failed' ? (
            <span className="text-[11px] text-muted" data-project-notes-status={notesSession.status}>{PROJECT_DETAIL_COPY.notesSaving}</span>
          ) : null}
          {shouldShowNotesCounter(notesLength) ? (
            <span className="numeric text-[11px] text-muted" data-project-notes-counter="true">
              {notesLength.toString()} / {MAX_LIBRARY_PROJECT_NOTES_CHARS.toString()}
            </span>
          ) : null}
        </button>
        </h2>
        {notesOpen ? (
          <div className="p-2.5">
            <textarea
              aria-label="Project notes"
              aria-describedby={notesSession?.status === 'failed' ? 'project-notes-status' : undefined}
              className={TEXT_AREA_CLASS.panel + ' min-h-[72px] resize-y'}
              data-project-notes="true"
              id="project-notes-input"
              maxLength={MAX_LIBRARY_PROJECT_NOTES_CHARS}
              onBlur={() => flushProjectNotesDraft(project.id)}
              onChange={(event) => handleNotesChange(event.currentTarget.value)}
              placeholder="Add notes about this project…"
              ref={notesInputRef}
              value={notesDraft}
            />
            {/* Saving shows in the header row above, so typing never moves the page; only a failure takes a line here. */}
            {notesSession?.status === 'failed' ? (
              <div
                aria-live="polite"
                className="mt-2 flex flex-wrap items-center gap-2 rounded bg-danger-surface px-2.5 py-2 text-[11px] text-secondary"
                data-project-notes-status="failed"
                id="project-notes-status"
                role="status"
              >
                <span className="min-w-0 flex-1">
                  {PROJECT_DETAIL_COPY.notesFailed}
                </span>
                <button
                  className={SECONDARY}
                  onClick={() => {
                    notesInputRef.current?.focus();
                    retryProjectNotesDraft(project.id, setProjectNotes, reportNotesFailure);
                  }}
                  type="button"
                >
                  {PROJECT_DETAIL_COPY.notesRetry}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <ExportDepartureConfirm delivery={batchExport.view?.delivery} onStop={batchExport.stop} running={batchExport.view?.phase === 'running'} />

      <ConfirmDialog
        body={projectDeleteConfirmationBody(project)} confirmLabel={PROJECT_LIFECYCLE_COPY.deleteConfirm} facts={PROJECT_DELETE_FACTS(project.documents.length)}
        failureMessage={PROJECT_CLEANUP_COPY.deleteFailed} icon={Trash2} onConfirm={confirmDelete} onOpenChange={setDeleteOpen} open={deleteOpen}
        // Deleting leaves this page: the project list takes focus, never the canvas behind it.
        returnFocusFallback={() => document.querySelector<HTMLElement>('button[data-project-card]')
          ?? document.querySelector<HTMLElement>('button[data-project-create-first], button[data-project-create]')}
        subtitle={project.name} title={PROJECT_LIFECYCLE_COPY.deleteTitle} tone="danger"
      />

      {removeTarget ? (
        <ConfirmDialog
          // Re-importing a linked photo stores a copy even while this is open: describe the photo as it is now.
          body={PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(project.documents.find(ref => ref.id === removeTarget.id) ?? removeTarget, project)}
          confirmLabel={PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle}
          failureMessage={PROJECT_DETAIL_COPY.removeDocumentFailed}
          key={`${project.id}:${removeTarget.id}`}
          onConfirm={confirmRemoveDocument}
          onOpenChange={(open) => {
            if (!open && shownProjectIdRef.current === project.id) {
              setRemoveTarget((current) => current?.id === removeTarget.id ? null : current);
            }
          }}
          open
          returnFocusFallback={() => {
            const page = tileCull.paneRef.current;
            return (page && removeSpotRef.current ? projectSpotLanding(page, removeSpotRef.current) : null)
              ?? selectionTriggerRef.current ?? addPhotosRef.current;
          }}
          title={PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle}
        />
      ) : null}

      {rejectRemovalResult ? (
        <ProjectRejectRemovalResultDialog
          onOpenChange={(open) => {
            if (!open) {
              setRejectRemovalResult(null);
            }
          }}
          open
          result={rejectRemovalResult}
          returnFocusFallback={rejectRemovalFocus}
        />
      ) : null}

      {versionReview.view ? <Dialog icon={History}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={versionReview.close} ref={versionReview.closeRef} type="button">{PROJECT_VERSION_REVIEW_COPY.close}</button>
            <div className="flex flex-wrap items-center gap-2" data-version-review-footer-actions="true" ref={setVersionReviewFooterHost} />
          </div>
        }
        initialFocusRef={versionReview.closeRef} onOpenChange={open => { if (!open) versionReview.close(); }} open
        subtitle={PROJECT_VERSION_REVIEW_COPY.subtitle}
        surfaceWidthClass="w-[min(1380px,calc(100vw-2rem))]" title={PROJECT_VERSION_REVIEW_COPY.title}>
        {VersionReviewBody ? <VersionReviewBody target={versionReview.view.target} current={versionReview.view.current}
          footerHost={versionReviewFooterHost}
          prepare={versionReview.view.prepare} openCopy={versionReview.view.openCopy} restore={versionReview.view.restore} />
          : <p className="mt-3 text-[12px] leading-5 text-secondary" role={versionReview.view.failed ? 'alert' : 'status'}>
            {versionReview.view.failed ? PROJECT_VERSION_REVIEW_COPY.unavailable : PROJECT_VERSION_REVIEW_COPY.loading}
          </p>}
      </Dialog> : null}

      {originalFile.dialog}
      {batchExportReview.dialog}
      {saveEditRefId && actions ? <ProjectEditSaveDialog project={project} refId={saveEditRefId} actions={actions} onClose={() => setSaveEditRefId(null)} /> : null}
      {restoreTarget ? <ProjectVersionRestoreDialog target={restoreTarget} restore={confirmRestoreVersion}
        close={closeRestoreVersion} viewVersions={viewRestoreVersions} /> : null}

      <Dialog
        description={projectPhotoRemoveRejectsBody(project, rejectDocuments.length)}
        descriptionClassName="text-[13px] leading-5 text-secondary"
        dismissable={false}
        escapeDismissable={rejectRemovalProgress === null}
        footer={
          <div aria-busy={rejectRemovalProgress !== null} className="flex min-w-0 flex-1 items-center justify-end gap-2">
            {rejectRemovalError ? (
              <p className="mr-auto rounded border border-danger bg-danger-surface px-2 py-1 text-[11px] leading-4 text-primary" role="alert">
                {rejectRemovalError}
              </p>
            ) : null}
            {rejectRemovalProgress !== null ? (
              <button
                aria-disabled={rejectRemovalProgress.stopping || undefined}
                className={CONFIRM_CANCEL_BUTTON_CLASS}
                data-reject-removal-stop="true"
                onClick={() => {
                  if (rejectRemovalProgress.stopping) return;
                  rejectRemovalStopRef.current = true;
                  setRejectRemovalProgress((current) => current ? { ...current, stopping: true } : null);
                }}
                type="button"
              >
                <SteadyLabel busy={rejectRemovalProgress.stopping} rest="Stop" working="Stopping…" />
              </button>
            ) : (
              <button
                className={CONFIRM_CANCEL_BUTTON_CLASS}
                onClick={() => {
                  setRejectRemovalError(null);
                  setRemoveRejectsOpen(false);
                }}
                ref={removeRejectsCancelRef}
                type="button"
              >
                Cancel
              </button>
            )}
            <button
              aria-disabled={rejectRemovalProgress !== null}
              className={CONFIRM_DANGER_BUTTON_CLASS}
              onClick={() => void confirmRemoveRejects()}
              type="button"
            >
              <SteadyLabel busy={rejectRemovalProgress !== null} rest={PROJECT_PHOTO_QUERY_COPY.removeRejects} working="Removing…" />
            </button>
          </div>
        }
        initialFocusRef={removeRejectsCancelRef}
        onOpenChange={(open) => {
          if (rejectRemovalProgress !== null) return;
          if (!open) setRejectRemovalError(null);
          setRemoveRejectsOpen(open);
        }}
        open={removeRejectsOpen}
        returnFocusFallback={rejectRemovalFocus}
        role="alertdialog"
        showCloseButton={false}
        title={PROJECT_PHOTO_QUERY_COPY.removeRejects}
        tone="danger"
      >
        {rejectRemovalProgress !== null ? (
          <ProgressStatus className="mt-2 text-[12px] tabular-nums text-secondary" data-reject-removal-progress="true" phase="removing"
            done={rejectRemovalProgress.done} total={rejectRemovalProgress.total}
            text={PROJECT_DOCUMENT_SELECTION_COPY.progress(rejectRemovalProgress.done, rejectRemovalProgress.total)} />
        ) : null}
      </Dialog>

      {archive.presentation?.kind === 'start' ? <archive.presentation.Body onClose={archive.close} onStart={() => void archive.start(project)}
        progress={archive.presentation.progress} subtitle={`${project.name} · ${countNoun(project.documents.length, 'photo')}`} /> : null}
      {archive.presentation?.kind === 'delivery' && archive.receipt ? (
        <ProjectArchiveResultDialog
          actionLabel={archive.receipt.requestStatus === 'ready' ? PROJECT_ARCHIVE_RECEIPT_COPY.request
            : archive.receipt.requestStatus === 'uncertain' ? PROJECT_ARCHIVE_RECEIPT_COPY.retry : PROJECT_ARCHIVE_RECEIPT_COPY.again}
          receipt={archive.receipt}
          onAction={() => { if (archive.receipt) void archive.request(archive.receipt); }}
          onOpenChange={open => { if (!open) archive.close(); }}
          open
          title={archive.receipt.includedCount === 0 ? PROJECT_ARCHIVE_RECEIPT_COPY.emptyTitle
            : archive.receipt.excludedCount > 0 || archive.receipt.leftOut.length > 0 ? PROJECT_ARCHIVE_RECEIPT_COPY.partialTitle : PROJECT_ARCHIVE_RECEIPT_COPY.deliveryTitle}
        />
      ) : null}
      {archive.presentation?.kind === 'details' && archive.receipt ? <Dialog open icon={Archive}
        title={PROJECT_ARCHIVE_RECEIPT_COPY.title}
        subtitle={projectArchiveReceiptSummary(archive.receipt)}
        onOpenChange={open => { if (!open) archive.close(); }} surfaceWidthClass="w-[min(640px,calc(100vw-24px))]">
        <p className={ArchiveReceiptBody ? 'sr-only' : 'mt-3 text-[12px] text-primary'} role="status">{projectArchiveRequestCopy(archive.receipt.requestStatus)}</p>
        {ArchiveReceiptBody ? <ArchiveReceiptBody receipt={archive.receipt} recoveryAvailable={archiveRecoveryAvailable} exportAvailable={project.documents.length > 0 && !working}
          onClose={archive.close}
          onRecover={opener => {
            if (!archiveRecoveryAvailable || documentWorkRef.current || !selection.isCurrentView()) return;
            archive.close();
            sourceRecovery.begin(sourceRecoveryTriggerRef.current ?? opener);
          }}
          onExport={() => {
            const opener = archiveExportTriggerRef.current;
            if (opener && !documentWorkRef.current && selection.isCurrentView()) void archive.begin(opener);
          }} /> : <>
          <p className="mt-3 text-[12px] text-primary" role={archive.presentation.loading ? 'status' : 'alert'}>
            {archive.presentation.loading ? PROJECT_ARCHIVE_RECEIPT_COPY.loading : PROJECT_ARCHIVE_RECEIPT_COPY.loadFailed}
          </p>
          {!archive.presentation.loading ? <button className="btn btn-quiet focus-ring mo-press mt-3 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
            onClick={archive.retryDetails} type="button">{PROJECT_ARCHIVE_RECEIPT_COPY.retryDetails}</button> : null}
          <button className="btn btn-quiet focus-ring mo-press mt-3 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
            onClick={archive.close} type="button">{PROJECT_ARCHIVE_RECEIPT_COPY.close}</button>
        </>}
      </Dialog> : null}

      <ProjectSnapshotFallbackDialog
        onConfirm={() => {
          const pending = flattenedAddPending;
          setFlattenedAddPending(null);
          if (!pending || pending.projectId !== project.id) return;
          if (pending.document !== activeDocument || !pendingSnapshotMatches(pending, activeDocument)) {
            actions?.showToast('The photo changed before you confirmed, so nothing was added. Review it and try again.', 'error');
            return;
          }
          void saveCurrentSnapshot('flattened');
        }}
        onOpenChange={(open) => {
          if (!open) setFlattenedAddPending(null);
        }}
        open={flattenedAddPending !== null}
      />

    </div>
  );
}

/** Dropped ingest sources and any folder scan limits encountered. */
export interface ResolvedDropSources {
  sources: IngestSource[];
  /**
   * True when at least one dropped directory filled its scan cap, so the files
   * past it were never enumerated and the ingest summary cannot mention them.
   */
  truncated: boolean;
  skippedDirectoriesAtMaxDepth: number;
  unreadableFiles: readonly UnreadableDirectoryFile[];
  unreadableDirectories: number;
  skippedImages: readonly PreSkippedImportFile[];
}

/**
 * Turns dropped files + their (async) handle promises into ingest sources. On
 * Chromium at least one `getAsFileSystemHandle()` resolves: build handle sources
 * from files and enumerate any dropped directories (bounded by
 * `PROJECT_DIRECTORY_SCAN_MAX_DEPTH` / `PROJECT_FOLDER_SCAN_MAX_FILES`). On Safari/Firefox
 * every handle is null, so fall back to plain-File snapshot sources. Stale file
 * handles are skipped rather than aborting the batch.
 */
// ── 4. Ingest and Filename Helpers ────────────────────────────────────────────

async function resolveDropSources(
  files: File[],
  handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  signal: AbortSignal,
  onProgress: (found: number) => void,
): Promise<ResolvedDropSources> {
  const handles = await Promise.all(handlePromises);
  signal.throwIfAborted();
  const sources: IngestSource[] = [];
  const dirHandles: FileSystemDirectoryHandle[] = [];
  const unreadableFiles: UnreadableDirectoryFile[] = [];
  const skippedImages: PreSkippedImportFile[] = [];
  let truncated = false;
  let skippedDirectoriesAtMaxDepth = 0;
  let unreadableDirectories = 0;

  const appendFileHandle = async (handle: FileSystemFileHandle): Promise<void> => {
    signal.throwIfAborted();
    try {
      sources.push({ file: await handle.getFile(), handle });
    } catch (error) {
      if (signal.aborted) throw error;
      // Handle went stale (moved/denied) — record it and keep the rest of the batch.
      unreadableFiles.push({ name: handle.name, path: handle.name, error });
    }
  };

  // Match each resolved item to its File fallback (mirrors useDocumentIO.ts) so a mixed drop
  // where only some items expose a FileSystemHandle never silently discards handleless files.
  if (handles.length === files.length) {
    for (let index = 0; index < files.length; index += 1) {
      const handle = handles[index] ?? null;
      if (handle?.kind === 'directory') {
        dirHandles.push(handle);
      } else if (handle?.kind === 'file') {
        await appendFileHandle(handle);
      } else {
        sources.push({ file: files[index]! });
      }
    }
  } else {
    let fileIndex = 0;
    for (const handle of handles) {
      if (handle?.kind === 'directory') {
        dirHandles.push(handle);
      } else if (handle?.kind === 'file') {
        await appendFileHandle(handle);
        if (fileIndex < files.length) fileIndex += 1;
      } else if (fileIndex < files.length) {
        sources.push({ file: files[fileIndex]! });
        fileIndex += 1;
      }
    }
    for (; fileIndex < files.length; fileIndex += 1) {
      sources.push({ file: files[fileIndex]! });
    }
  }

  if (dirHandles.length > 0) {
    const [{ isIngestableFileName }, { skippedFolderImageReason }] = await Promise.all([
      import('@/lib/library/bulkIngest'),
      import('@/lib/library/bulkIngestSummary'),
    ]);
    const accept = (name: string): boolean => {
      if (isIngestableFileName(name)) return true;
      const reason = skippedFolderImageReason(name);
      if (reason) skippedImages.push({ name, reason });
      return false;
    };
    let scanned = 0;
    for (const dir of dirHandles) {
      const scan = await scanOpenableFilesInDirectory(dir, accept, {
        maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
        maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES,
        signal,
        onProgress: (found) => onProgress(scanned + found),
      });
      const { entries } = scan;
      skippedDirectoriesAtMaxDepth += scan.skippedDirectoriesAtMaxDepth;
      unreadableDirectories += scan.unreadableDirectories;
      unreadableFiles.push(...scan.unreadableFiles);
      scanned += entries.length;
      truncated = truncated || folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES);
      for (const entry of entries) {
        sources.push({ file: entry.file, handle: entry.handle });
      }
    }
  }

  return { sources, truncated, skippedDirectoriesAtMaxDepth, unreadableFiles, unreadableDirectories, skippedImages };
}

// ── 5. Summary Primitive ──────────────────────────────────────────────────────

function CompactStat({ label, tooltip, value }: { label: string; tooltip?: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="numeric text-[12px] text-secondary">
        {tooltip ? <Tooltip content={tooltip}>
          <span className="focus-ring rounded-sm" tabIndex={0}>{value}</span>
        </Tooltip> : value}
      </dd>
    </div>
  );
}
