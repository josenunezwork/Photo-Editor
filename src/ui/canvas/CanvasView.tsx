import { DialogWait, WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';
import { CullWait } from '@/ui/projects/CullWait';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { layerTransformSize } from '@/lib/layer/layerQuad';
import { layerContentCorners } from '@/lib/layer/layerContentBounds';
import { layerContentFrame } from '@/lib/layer/layerContentGeometry';
import { layerSetFrame, layerSetTarget } from '@/lib/layer/layerSetTransform';
import type { BackdropReplacementPreviewSpec } from '@/engine/backdropReplacementPreview';
import { commitInlineTextPlacement, useInlineTextBox, useInlineTextFocus, useInlineTextStylePublication } from './hooks/useInlineTextBox';
import { useInlineTextExit } from './hooks/useInlineTextExit';
import { InlineTextInput } from './overlay/InlineTextInput';
import { useMaskTintStore } from '@/lib/layer/maskTint';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import type { GeometryProgressWork } from './GeometryProgressDialog';
import type { SelectionFillKind } from './pixelOps/selectionFillWorkerProtocol';
import { afterImagePaint } from '@/lib/image/afterImagePaint';
import { useSubjectSelectionCommand } from './hooks/useSubjectSelectionCommand';
import { useNotificationLifetimes } from './hooks/useNotificationLifetimes';
import { showDocumentEditSuccess } from './documentEditNotifications';
import { canvasFillCompanion, withGeometryCompanion, type GeometryCompanion } from './geometryCompanion';
import { TRIM_COPY } from './trimCopy';
import type { CanvasFillRequest } from '@/lib/document/canvasFrame';
import type { TrimRect } from '@/lib/document/trimScan';
import { useTransformSelectionOpen } from './transformSelectionState';
import { announceAreaWhenAskIsReady, announceAskArea, CANVAS_ASK_COMMAND_ID, CANVAS_CONTEXT_COPY, canvasContextGroups } from './canvasContextMenu';
import { isCanvasToolTarget, useCanvasPointerBoundary } from './hooks/useCanvasPointerBoundary';
import { activeUnlockedRasterLayer } from './hooks/toolPressBlock';
import type { Command } from '@/state/history';
import { paintForegroundColor, paintBackgroundColor } from '@/state/slices/workspaceSlice';
import { ADJUSTMENT_BEFORE_COPY } from './adjustmentBeforeCopy';
import { BeforePill } from '@/ui/primitives/beforeCompare';
import { useAdjustmentBeforePeek, type AdjustmentBeforePeek } from './useAdjustmentBeforePeek';
import { usesAdjustmentDragPreview } from './adjustmentDragPreview';
import { imageImportIntent } from '@/lib/document/imageImportIntent';
import { samSelectionEntryCopy } from '@/lib/selection/samSelectionEntryCopy';
import { useSelectionRefinementWorkflow } from './hooks/useSelectionRefinementWorkflow';
import { installTransientResources, releaseTransientResources, type InstalledTransientResource } from './transientResourceLifecycle';
import { contentAwareScaleAlreadyRunningMessage, contentAwareScaleBusyLabel, contentAwareScaleCancelButtonText, contentAwareScaleCancelLabel, contentAwareScaleCancelledMessage, contentAwareScaleDocumentChangedMessage, contentAwareScalePublicationFailedMessage, contentAwareScaleStaleMessage, contentAwareScaleSuccessMessage } from './contentAwareScaleCopy';
import { contentAwareScaleCommitMatches, contentAwareScaleWorkIsCurrent } from './pixelOps/contentAwareScalePublication';
import { clearRecoveryCheckpointAfterCompletedAction } from './recoveryCheckpointCleanup';
import { createRecoveryDeferredCleanup, type DeferredRecoveryCleanupEntry } from './recoveryDeferredCleanup';
import { useRecoveryReview, type RecoveryRestoreReviewResult } from '@/ui/canvas/hooks/useRecoveryReview';
import { useDocumentTabPreview } from '@/ui/canvas/hooks/useDocumentTabPreview';
import { labeledDocumentTabs } from '@/lib/document/documentTabLabels';
import { windowTitle } from '@/lib/shell/windowTitle';
import { createRecoveryStorageRetry } from './recoveryStorageRetry';
import { recoveryRestoreRefusal, restoreRecoveryBatch, type RecoveryRestoreBatchControls } from './recoveryRestoreBatch';
import {
  recoveryCleanupFailureMessage,
  recoveryCleanupRetryLabel,
  RECOVERY_STORAGE_FULL_ACTION,
  recoveryCheckpointUnavailableMessage,
  recoveryRestoreBatchSummary,
  RECOVERY_REVIEW_BOUNDARY,
  RECOVERY_REVIEW_COPY,
} from './recoverySessionCopy';
import { viewportForPinch } from '@/lib/shell/touchGesture';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { canvasPresentationHeld, subscribeCanvasPresentationHold, useCanvasPresentationHeld, whenCanvasPresentationFree } from '@/lib/shell/canvasPresentationHold';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { editorSurfaceKeysSuspended, isEditableTarget } from '@/lib/shell/keymap';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import type { RegionNavigationGestureV1 } from '@/ui/automation/agentRun/creative/partner/regions/RegionMaskOverlay';
import { askSpotPointActive, markAskSpot } from './agent/askSpotPointPort';
import { useCanvasFitInsets } from './hooks/useCanvasFitInsets';
import { Component, Fragment, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type SetStateAction } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Blend, Copy, Eye, GripVertical, Scan, X } from 'lucide-react';
import { Sparkles } from '@/ui/icons/startupIcons';

import { useSelectionOutline } from './overlay/useSelectionOutline';
import { canvasCursor } from './cursors/canvasCursors';
import { drawBrushFalloff, drawBrushRing, drawBrushTrail, type BrushHud } from './overlay/brushRing';
import { inkAlpha, inkCasing, readCanvasInk } from './overlay/canvasInk';
import { hoveredHandle, hoveredHandleKey, type HoveredHandle } from './overlay/hoveredHandle';
import { READOUT_FONT, READOUT_TEXT, crisp, crispLine, drawHandle, drawReadoutPlate, drawTargetMark, readoutTextWidth, strokeCased, type HandleState } from './overlay/markPainters';
import { CloneCursorPreview, cloneCursorPreviewResolution } from './overlay/cloneCursorPreview';
import type { RegionReadbackRect } from '@/engine/CompositorReadback';
import { clonePaintLayerIsEligible, cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import {
  drawLassoDragOverlay,
  drawMagneticLassoDragOverlay,
  drawMarqueeDragOverlay,
  drawSelectionCarryReadout,
} from './overlay/selectionDragOverlay';
import type { Compositor, LayerResourceResidencyWitnessV1, ReadbackPixels } from '@/engine/Compositor';
import { rendererFirstUse } from '@/engine/rendererFirstUse';
import type { RetainedLayerThumbnail } from '@/engine/layerThumbnailRetention';
// Type-only: a value import would pull the inspector's perceptual-analysis code into the boot chunk.
import type { PixelProvenanceResult } from '@/lib/pixelOps/pixelProvenance';
import type { ResourceManager, ResourceManagerSnapshot } from '@/engine/ResourceManager';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import type { AgentDocumentGeometryResourceBundle } from '@/engine/agentDocumentGeometryResources';
import { addLayer, getLayerAndDescendantIds, replaceLayers, remapImportedDocumentIds as remapImportedProjectIds, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, createId, createRasterLayer, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { TextRunFormatFailure } from '@/lib/text/textRunFormatting';
import { applyTextDraftMutation, beginTextDraftComposition, createTextDraftSession, finishTextDraftComposition, setTextDraftSelection, type TextDraftSession } from '@/lib/text/textDraft';
import type { TextInputCompositionChange, TextInputRejected } from '@/ui/hooks/useTextInputSplices';
import type { TextInputMutation } from '@/lib/text/textInputSplice';
import { inlineTextDraftBounds, textSourceInkBounds } from './inlineTextDraftBounds';
import { inlineTextEditorKeyHint, inlineTextStripCopy, lockedTextDraftRetainedMessage, textCommitRefusalMessage, textDraftClosedMessage, textInputRefusalMessage, textPlacementCopy, textStyleRefusalMessage } from './textEditCopy';
import { busyWorkAnnouncement, cancelBusyWorkLabel, featureLoadDocumentChanged, selectionOutlineBusyLabel, selectionOutlineLoadFailure, selectionRetryLabel, wandSelectionBusyLabel } from './busyOverlayCopy';
import {
  geometryEditBusyMessage,
  geometryEditCanvasLimitMessage,
  geometryEditDocumentChangedMessage,
  geometryEditFailedMessage,
  geometryEditHistoryLabel,
  geometryEditLayerLimitMessage,
  geometryEditNotReadyMessage,
  geometryEditRecoveryRequiredMessage,
  geometryEditRendererUnavailableMessage,
  geometryEditResourceLimitMessage,
  geometryEditSuccessMessage,
  geometryEditUnrepresentableMessage,
} from './geometryEditCopy';
import {
  createSelectionFromMask,
  type PointShape,
  type RectShape,
  type Selection,
} from '@/model/Selection';
import { PIXEL_EDIT_FAILURE_COPY, selectionApplyFailureMessage } from './pixelEditFailureCopy';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import {
  rendererFirstUseFailure,
  engineContextLostState,
  engineContextValidatingState,
  engineDegradedState,
  engineErrorPresentation,
  engineResumedAtCheckpointNotice,
  engineFailureState,
  engineInitFailureState,
  type EngineErrorState,
} from './engineErrorCopy';
import { contextReopenAvailable, reopenContextFromSources, restoreContextFromCheckpoint, type ContextReopenOutcome, type ContextReopenRequest } from './contextRestoreApply';
import { noteContextLost, noteContextPagesMoved, settleContextRestore, type ContextRestoreRefs } from './contextRestoreSettle';
import { contextReopenSourceFor, forgetContextReopenSources, installPreparedReopen, prepareContextReopen, pruneContextReopenSources, releasePreparedContextReopen, type PreparedContextReopen } from './hooks/contextRestoreSource';
import { pruneSavedRevertFiles, REVERT_COPY } from './hooks/savedRevertSource';
import { contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextCheckpointDeferMs, contextCheckpointDelayMs, contextRestoreStoreBusy, viewportChangeIsUserActivity, type ContextCheckpointCaptureBasis, type ContextViewportSample } from './contextRestorePlan';
import { APPEARANCE_RESOLVED_EVENT, canvasBackdropRgb } from '@/lib/platform/appearance';
import {
  cleanupRecoveryCheckpoint,
  getRecoveryResourcePoolSize,
  isTiledRecoverySession,
  loadTiledRecoveryMaskFloat32,
  loadTiledRecoveryPixels,
  loadTiledRecoverySnapshot,
  migrateRecoveryDocumentMetadata,
  recoveryCheckpointIdsForDeparture,
  recoveryCheckpointWitnessFromOffer,
  recoverySavepointCovers,
  type StoredSession,
  type StoredTiledSession,
} from '@/lib/platform/sessionRecovery';
import { hydrateRecoverySavedSelections } from '@/lib/platform/recoverySavedSelections';
import { recordRecoveryDeparture, type RecoveryDepartureEntry } from '@/lib/platform/recoveryDeparture';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { LazySurfaceBoundary, retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { checkpointPixels, writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';
import { planGeometryOfSettled, reportLostMasks, settleMissingMasks, settleRestoredMasks } from './missingLayerMasks';
import { prepareRecoveryProjectLink } from './recoveryProjectLink';
import { installRecoveredDocument } from './recoverySessionView';
import { registerRecoveryCheckpointWriter, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import {
  AUTOSAVE_SAVE_PROJECT_ACTION_LABEL,
  autosaveDocumentProtectionMessage,
  autosaveUnprotectedTabsSnapshot,
  subscribeAutosaveProtection,
  type UnprotectedAutosaveCode,
} from '@/lib/platform/autosaveStatus';
import {
  effectComparisonSliderValueText,
  effectComparisonSplitFromKey,
  effectComparisonSplitFromPointer,
  effectComparisonSummary,
  effectComparisonVisibleGeometry,
} from '@/lib/effect/effectComparison';
import { clampNumber } from '@/lib/mathUtils';
import {
  anchorPositionText, cornerRadiusText, guideDragText, hudPanelWidth, lineMeasureText, PIXEL_GRID_MIN_ZOOM, PIXEL_GRID_ZOOM_HINT,
  rotationAngleText, RULER_HINT_TEXT,
} from './canvasHudText';
import { readPixelOnlyDocumentOutput, type PixelOutputPurpose } from '@/lib/pixelOutput';
import { isAskUserTyping, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import {
  createEmptyDocumentTab,
  documentTabTitle,
  estimateDocumentRetainedBytes,
  estimateDocumentSessionBytes,
  toDocumentTabSummary,
  type DocumentTabSession,
} from '@/lib/document/documentTabs';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { cropOutputRect, documentForCropRotation, proposeStraightenForDocument } from '@/tools/cropGeometry';
import { useCropSession } from '@/tools/cropSession';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { selectionRetainedBytes } from '@/model/Selection';
import {
  documentToSourcePoint,
  layerContainsDocumentPoint,
  layerHasLockedAncestry,
  layerHasVisibleAncestry,
  sourceToDocumentPoint,
  trySourceToDocumentPoint,
} from '@/lib/layer/layerTransform';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import { layoutFrameColumns } from '@/model/LayoutFrame';
import { penCloseCue, penDraftToVectorPath, penNextSegment } from '@/lib/shell/penDraft';
import { flattenVectorPath } from '@/lib/vector/vector';
import { sameAnchorRef } from '@/lib/vector/vectorPathEdit';
import { shapePathFromRect } from '@/model/VectorContent';
import { rectCornerGrips, roundedRectOf } from '@/lib/vector/rectCorners';
import { paintDraftShape } from './overlay/draftShapePainter';
import { heldPlacementLines } from './hooks/placementSnap';
import { useOpeningDocumentLabel } from './hooks/useOpeningDocumentLabel';
import { useLaunchedFiles } from './hooks/useLaunchedFiles';
import { useWindowFileDrop } from './hooks/useWindowFileDrop';
import { shouldPublishCanvasSizeDuringRecovery } from './transientDocumentLifecycle';
import { isSupportedImageFile } from '@/lib/image/imageFileSupport';
import { hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { isRasterImageFileName } from '@/lib/image/openableImageFile';
import {
  getHandleFromDataTransferItem,
} from '@/lib/platform/fsAccess';
import { MAX_LIBRARY_THUMBNAIL_BYTES, recentAssetId } from '@/lib/library/libraryDb';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { RecentFileKind } from '@/lib/recent/recent';
import {
  isCurrentRecentCapture,
  retireRecentCapture,
} from './snapshot/recentCaptureTokens';
import { assertDocumentFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import {
  clipboardImageSuccessMessage,
  type ClipboardImageScale,
} from '@/lib/clipboard/clipboardImage';
import {
  emptyCanvasActionMeta,
  emptyCanvasDropOverlayMeta,
  emptyCanvasSampleTourItems,
} from '@/lib/shell/emptyCanvas';
// The Hub shell stays resident; Projects waits for a resolved landing destination or explicit navigation.
import { ProjectHub } from '@/ui/hub/ProjectHub';
import { ProjectsLoading } from '@/ui/hub/ProjectsLoading';
import { CloseDocumentDialog, type CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { closeOversizedFileReview, useOversizedFileStore } from '@/ui/dialogs/oversizedFileStore';
import { useStableHandlers } from '@/ui/hooks/useStableHandlers';
import { canvasPointer } from '@/state/canvasPointerStore';
import { commandPublishedForDocument, commandPublishedForWitness, documentMatchesHistoryCheckpoint, flushPendingRasterCommit, hasActiveMaskPropertiesDraft, hasPendingRasterCommit, useEditorStore, type CompletedResourceCommandOptions, type DocumentCommitWitness, type DocumentIsolationToken, type DocumentTransitionToken, type LayerResourceBridge, type LayerThumbnail } from '@/state/editorStore';
import { currentHistoryIndex, historyTimelineEntries } from '@/state/history';
import { HISTORY_THUMBNAIL_MAX_EDGE, historyThumbnailKey } from '@/lib/history/historyVisuals';
import { activeTabSavepointMatches, useDocumentTabsStore } from '@/state/documentTabsStore';
import { subscribeLibraryProjectRefresh, useLibraryStore } from '@/state/libraryStore';
import { isCompositeChannelView } from '@/model/EditorValueTypes';
import { openProjectHub, openProjectsForStorage } from '@/lib/shell/projectHub';
import { documentShowsUnsaved, documentTabHasUnsavedWork, useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { canSaveCurrentDocumentInHub, saveCurrentDocument, saveLinkedProjectDocument, type LinkedProjectSaveAction } from '@/ui/projects/saveLinkedProjectDocument';
import {
  clearHubOpenTransitionFrame,
  getHubOpenTransitionFrame,
  useHubOpenTransitionFrame,
} from '@/lib/shell/hubOpenTransition';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { LayerName } from '@/ui/primitives/LayerName';
import { MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_GROUP_LABEL_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { RestoredProjectDetails } from '@/lib/project/projectArchive';
import type { ProjectRestoreProgress } from '@/ui/projects/ProjectRestoreDialog';
import type { ArchiveResultItem } from '@/ui/projects/projectArchiveResultModel';
import { watchDevicePixelRatio } from '@/lib/shell/devicePixelRatioWatch';
import { guideSnapFadeStep, type GuideSnapMark } from '@/lib/shell/guideSnap';
import {
  CANVAS_GUIDE_INSTRUCTIONS,
  DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
  scaleGuides,
} from '@/lib/shell/guides';
import { selectionHudActionLabel, selectionHudActionTooltip, selectionHudEmptySummary, selectionHasOutline, selectionHudSummary } from '@/lib/selection/selectionHud';
import { isAutomationWorkspaceTarget, SHORTCUTS, isLocalShortcutBoundary } from '@/lib/shell/keymap';
import { QUICK_MASK_LAYER_EDIT_REFUSAL } from '@/lib/shell/toolHints';
import {
  appendActiveNotification,
  conditionNotificationPolicy,
  operationNotificationPolicy,
  notificationsAfterClear, notificationWasUndone,
  retireNotificationCondition,
  appendNotificationHistory,
  snapshotNotificationDetails,
  type EditorNotification,
  type NotificationDetail,
  type NotificationLifetime,
  type NotificationPolicy,
} from '@/lib/platform/notifications';
import { recordDiagnostic } from '@/lib/platform/errorLog';
import { OPEN_PROJECTS_FOR_STORAGE } from '@/lib/platform/storageFullCopy';
import { brushCursorMetrics, liquifyRingMark, type LiquifyRingMark } from '@/lib/shell/brushCursor';
import { toolHasFamily } from '@/model/toolRegistry';
import { clearPendingStrokeBounds, strokeCoverageSource, strokeDirtyRect, strokePendingDirtyRect } from '@/tools/paint/brush';
import { rasterizeQuickMaskTint, refreshQuickMaskTintRegion, type QuickMaskTint } from './overlay/quickMaskOverlay';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { mirrorPoints, normalizeRadialSymmetrySegments } from '@/tools/paint/symmetry';
import {
  prepareRemoveBackgroundReview,
  removeBackgroundReviewIsCurrent,
  type RemoveBackgroundReviewBinding,
} from './pixelOps/localSegmentationRemoveBackground';
import { clonePreviewSourcePoint } from '@/tools/paint/clone';
import { encodePixelsToBlob, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { CarveImage } from '@/lib/seamCarving';
import { createWholeLayerFilterActions } from './pixelOps/wholeLayerFilterActions';
import { photoActionHistoryLabel } from '@/lib/wholeLayerFilterParams';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { WholeLayerFilterCatalogEntry, WholeLayerFilterMethod } from './pixelOps/wholeLayerFilterCatalog';
import { resolveWholeLayerFilterParams } from './pixelOps/wholeLayerFilterResolvedParams';
import {
  wholeLayerFilterCoverage,
  type WholeLayerFilterCoverage,
  type WholeLayerFilterSelectionScope,
} from './pixelOps/wholeLayerFilterSelection';
import type { WholeLayerFilterWorkerHost } from './pixelOps/wholeLayerFilterWorkerHost';
import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference, type ColorRangeSettings } from '@/lib/color/colorRange';
import { attachSelectionBlockSummary, buildSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import type { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';
import { useActiveDocumentTabSync } from './hooks/useActiveDocumentTabSync';
import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from './hooks/useAgentCanvasGateway';
import { IMAGE_PALETTE_COPY } from '@/ui/canvas/snapshot/imagePaletteCopy';
import { extractedSwatchesToast } from './paletteExtractCopy';
import { PICKER_LOUPE_CANVAS_SIZE } from './hooks/pickerLoupe';
import { pickerSampleLayer, useCanvasInteraction, useCanvasInteractionState, type InlineTextEditSettlement } from './hooks/useCanvasInteraction';
import { useCropPreviewEntry } from './hooks/useCropPreviewEntry';
import { useZoomRegionGesture } from '@/ui/canvas/hooks/useZoomRegionGesture';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { clipboardPasteErrorMessage, preferredClipboardImageType } from '@/ui/canvas/hooks/useCanvasKeyboardInteraction';
import { drawPixelGridLines } from '@/ui/canvas/overlay/pixelGridPainter';
import { drawSourceMark, drawSourceRing } from './overlay/cloneSourceMark';
import { ZoomRegionOverlay } from '@/ui/canvas/overlay/ZoomRegionOverlay';
import { drawsStraightLines, useStraightPaintGesture } from '@/ui/canvas/hooks/useStraightPaintGesture';
import { StraightPaintPreview } from '@/ui/canvas/overlay/StraightPaintPreview';
import { useCompositeExport } from './hooks/useCompositeExport';
import { useLayerMergeActions } from './hooks/useLayerMergeActions';
import { useOpenDocumentCloseLauncher } from './hooks/useOpenDocumentCloseLauncher';
import { OpenDocumentCloseReviewHost } from './OpenDocumentCloseReviewHost';
import type { InlineTextEditState, InlineTextPress, LayerPickerState } from './hooks/interactionTypes';
import { OPEN_FILE_INPUT_ACCEPT, useDocumentIO, useDocumentLifecycle } from './hooks/useDocumentIO';
import { useProjectSaveFeedback } from '@/ui/canvas/hooks/useProjectSaveFeedback';
import {
  createLayerBlendPreview,
  documentForLayerBlendPreview,
  INITIAL_TRANSIENT_RENDER_REVISION,
  isTransientRenderRevision,
  layerBlendPreviewMatches,
  nextTransientRenderRevision,
  type LayerBlendPreview,
} from '@/lib/layer/layerBlendPreview';
import {
  createLookPresetPreview,
  documentForLookPresetPreview,
  lookPresetPreviewMatches,
  lookPresetPreviewSummary,
  type LookPresetPreview,
  type LookPresetPreviewRequest,
  type LookPresetPreviewSummary,
} from '@/lib/shell/lookPresetPreview';
import { loadLookPhotoAdaptation, measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import {
  createTransientDocumentPreview,
  documentForTransientDocumentPreview,
  transientDocumentPreviewIsCurrent,
  transientDocumentPreviewMatchesLease,
  type TransientDocumentPreview,
  type TransientDocumentPreviewActionResult,
  type TransientDocumentPreviewClearReason,
  type TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import {
  planTransientResources,
  transientResourcePlaneMatchesLease,
  type TransientResourcePlaneReleaseRequestV1,
  type TransientResourcePlaneRequestV1,
  type TransientResourcePlaneResultV1,
} from '@/lib/shell/transientResourcePlane';
// CR3 — displayed-frame readback. Types only; the orchestration is reached by
// `import()` on first use so it never enters the eager graph.
import type {
  DisplayedTransientFrameInspectionRequestV1,
  DisplayedTransientFrameV1,
} from './agent/agentDisplayedTransientFrameInspection';
import {
  createEffectSoloPreview,
  documentForEffectSoloPreview,
  effectSoloPreviewMatches,
  effectSoloPreviewSummary,
  type EffectSoloPreview,
  type EffectSoloPreviewSummary,
  type EffectSoloTarget,
} from '@/lib/effect/effectSoloPreview';
import {
  createInteractiveEffectPreviewTracker,
  INTERACTIVE_EFFECT_SETTLE_DELAY_MS,
  stepInteractiveEffectPreview,
  usesUnsettledHoverViewportPreview,
} from '@/lib/effect/interactiveEffectViewportPreview';
import {
  isGimpshopProjectFile,
  isOpenRasterFile,
  sanitizeFileName,
} from '@/lib/project/projectFileKinds';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
// Type-only: erased at build time, so this names the module without importing it.
import type { AgentSelectionInspectionPairV1 } from './agent/agentSelectionInspectionPair';
import { parseAgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
// Checkpoint-diff math and heatmap encoding are agent-run traffic only, so
// both modules are type-only here and resolved through the memoized dynamic
// import in `resolveAgentCheckpointDiffStores` — the same install-precache
// eviction their CIEDE2000 sampler already uses (ADR 0031).
import type { AgentCheckpointDeltaESamplerV1, AgentCheckpointDiffBaselineStoreV1, AgentCheckpointDiffCapabilityV1 } from '@/lib/automation/agent/agentCheckpointDiff';
import type { GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
// `./agent/agentImageInspectionSample` is deliberately NOT statically imported: its
// bounded-readback and selection-masking loops are agent-run traffic only, so
// the module is resolved lazily (see `resolveAgentInspectionSampleModule`) and
// routed to the on-demand agent segment — the same install-precache eviction
// `agent/agentSelectionCoverageCompute` and `agentColorDifference` already use.
import { createCanvasActionOutcome, useCanvasActionsRegistry, useEditorCoachKeylessSessionV1, type AgentImageInspectionRequest, type AutomationTransientDocumentLease, type CanvasActionOutcome, type CanvasMutationOptions, type CompositeSnapshot, type CompositeSnapshotRequest, type HistoryScrubPreview, type LayerBlendModePreviewRequest, type LibrarySnapshotCaptureRequest, type LocalSelectionCandidatePreviewRequestV1, type LocalSelectionCandidatePreviewResultV1, type NewDocumentRequest, type PlaceDocumentCompositeCopyRequest, type PlaceDocumentCompositeCopyResult, type SizeRequest, type ToastAction, type ToastTone } from './CanvasActionsContext';
import { MATCH_COLOR_COPY } from './hooks/matchColorCopy';
import { matchColorReferences, type MatchColorReference, type MatchColorReview } from './hooks/matchColorReference';
import type { LutAsset } from '@/model/LutAsset';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { createExactCompositeSnapshot, encodeBoundedCompositeSnapshot } from './snapshot/boundedCompositeSnapshot';
import {
  commitSpatialContentAwareFillResourceTransaction,
  spatialContentAwareFillMutationIsAllowed,
  sourceRasterEditSessionBlocksTransientDocument,
  sourceDocumentDraftBlocksTransientDocument,
  SpatialContentAwareFillIntegrityError,
  selectionFromSpatialContentAwareFillMask,
  snapshotSpatialContentAwareFillRequest,
  type SpatialContentAwareFillRequest,
} from './pixelOps/spatialContentAwareFill';
import {
  commitSpatialOpaqueCoverResourceTransaction,
  opaqueCoverReviewedMask as applyOpaqueCoverReviewedMask,
  SpatialOpaqueCoverIntegrityError,
  type SpatialOpaqueCoverRequest,
} from './pixelOps/spatialOpaqueCover';
// `spatialRegionalGaussianBlur` is reached only once a Regional Blur actually
// runs — every one of its values is used inside `regionalGaussianBlurReviewedMask`,
// an awaited canvas action, and `regionalGaussianBlurApprovedMask` already
// imported it on first use. The eager import here was the last boot-path edge to
// it and, through it, to `regionalBlurSourceBound`, so both now load on that
// first blur instead of on every cold boot. The request type is erased at build.
import type { SpatialRegionalGaussianBlurRequest } from './pixelOps/spatialRegionalGaussianBlur';
// `approvedMaskAuthority` is reached only when an approved-mask Regional Blur
// arrives from the already-lazy Local Region Cleanup workspace, so it loads on
// that first use instead of boot. It drags spatialMaskStore and
// localSegmentationAcceptedStore with it; a static import here was the only
// boot-path edge to all three.
import {
  commitWholeLayerPixelOpTransaction,
  wholeLayerPixelOpPublicationIsExact,
  wholeLayerPixelOpReadbackMatches,
  WholeLayerPixelOpIntegrityError,
} from './pixelOps/wholeLayerPixelOpTransaction';
import { planWholeLayerFilterUpload } from './pixelOps/wholeLayerFilterUploadPlan';
import { stageWholeLayerReadbackForWorker, type StagedWholeLayerReadback } from './pixelOps/wholeLayerReadbackStaging';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { shouldEvaluatePixelProvenance } from './overlay/pixelProvenancePlacement';
import { NotificationCenterHost } from './overlay/NotificationCenterHost';
import { shouldMountNotificationCenter } from './overlay/notificationCenterMount';
import { CanvasViewBar } from './overlay/CanvasViewBar';
import type { CropPreviewCompletion } from './overlay/CropActionStrip';
import { drawMoveOutlines, drawSnapLines } from './overlay/moveMarkPainters';
import { moveOutlines } from './hooks/gestureGeometry';
import { cropShadeFill, drawCropFrame, drawCropGrid, drawGradientLine, drawHorizonLine } from './overlay/geometryFramePainters';
import { createHandleChromeYield, type HandleClaim } from './overlay/handleChromeYield';
import { cropFrameCorners, cropHandleZones, pointerPillPlacement, pointerZone, pointZone, sizeLabelPlacement, transformHandleZones } from './overlay/handleClearance';
import { SELECTION_HUD_BOTTOM_INSET_CLASS } from './overlay/canvasCornerSeats';
import { SELECTION_HUD_JOBS_CLEARANCE_CLASS } from './overlay/canvasCornerSeats';
import {
  clampRectToDocument,
  quadCentroid,
  rectHasArea,
  shapeDragHasExtent,
  transformCorners,
  transformEdgeMidpoints,
  transformRotateHandles,
  type LocalPoint,
  type TransformCorners,
} from './geometry/rectTransform';
import {
  eraseCoverageForTarget,
  fillSelectionRegion,
  selectionValue,
} from './pixelOps/coverage';
import {
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  imagePixelsRegion,
  planRegionTileHistory,
  regionTileRects,
  type PixelRegionRect,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
} from './pixelOps/regionTileHistory';
import { BoundedRegionPixelOpIntegrityError, commitBoundedRegionPixelOpTransaction } from './pixelOps/boundedRegionPixelOpTransaction';
import { applySelectionEdit } from './pixelOps/selectionEdit';
import { brushStampOptions } from './pixelOps/strokeSamples';
import { createTransientGpuTrimController, type TransientGpuTrimController } from './transientGpuTrim';
import { copyLayerPixelsForCut } from './snapshot/cutClipboard';
import { scopedExportPixelsAsync, scopedExportPixels } from './snapshot/exportRegions';
import {
  assertSnapshotResourcePixels,
  blobToDataUrl,
  CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES,
  encodePreparedBoundedPng,
  prepareBoundedPngSource,
  resourceCheckpointSignature,
  snapshotRgbaToMask,
} from './snapshot/snapshotEncode';
import {
  CANVAS_GUIDE_DRAFT_ID,
  drawLiquifyRingMarks,
  drawPenAnchors,
  drawVectorEditAnchors,
  drawGuideSnapMarks,
  guideAccessibleLabel,
  guidePositionAnnouncement,
  guideStrokeStyle,
  guideTooltip,
  guidesWithDraft,
  RULER_LEFT_WIDTH,
  RULER_TOP_HEIGHT,
  RulerOverlay,
  strokeDocumentPolylines,
  useRulerTicks,
  vectorAnchorsInDocumentSpace,
  vectorPolylinesInDocumentSpace,
} from './overlay/overlayPainters';
import { AskMark } from '@/ui/primitives/AskMark';
import { BusyMark } from '@/ui/primitives/BusyMark';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. First-use surface boundaries             — Local selection loading and retry guards defer optional model work until requested.
//   2. Lazy surfaces and inline projection      — Deferred UI and a cached projection hide live text without mutating the canonical document.
//   3. Action and reviewed-output contracts     — Bounded results preserve revision identity, source digests, and byte limits.
//   4. File routing and project utilities       — Classification, remapping, clipboard reads, and cleanup route inputs without leaking ownership.
//   5. Active targets and chrome helpers        — Layer lookup and shell-state helpers keep target and document-tab presentation aligned.
//   6. Mutation fences                          — Cancellation checks fail closed before raster work begins.
//   7. Canvas coordinator                       — One closure owns refs and rAF loops, I/O, exports, spatial and whole-image ops, gateway input, and JSX (export and merge families: hooks/useCompositeExport.ts, hooks/useLayerMergeActions.ts).
// Search for "── N." to jump. Readers that parse this file as text: documentByteAdmissionWiring.test.ts, overlay/inlineTextEditorBoundary.test.ts, overlay/notificationCenterMount.test.ts, optionalSurfaceLoader.test.ts, overlayIdleGate.contract.test.ts, overlay/pixelProvenanceBoundary.test.ts, recoverySessionDismissal.test.ts, segmentation-lazy/segmentationLazyBoundary.test.ts, pixelOps/spatialContentAwareFill.test.ts.
// 2026-09-15 (ADR 0068 §2 addendum): the bottom-right view bar is overlay/CanvasViewBar.tsx and
// the corner's four seat insets are overlay/canvasCornerSeats.ts, which also declares
// CANVAS_PEEK_INSET_VARIABLE (re-exported here). A chmod-000 probe of this file failed 52 suites —
// 45 read it as text, 7 import it — so grep the real reader before moving anything else out.
// 2026-09-16 (ADR 0068 §2 addendum): the composite export/clipboard family is
// hooks/useCompositeExport.ts and the five layer-merge actions are
// hooks/useLayerMergeActions.ts; both take ports and neither may import this file back. A
// second chmod-000 probe failed 53 suites — 47 read it as text, 6 import it — and only
// CanvasView.guideAnnouncement.contract.test.ts pinned moved code.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. First-use surface boundaries ──────────────────────────────────────────

// The bundled segmentation runtime is large and strictly local. This first-use
// host owns candidate preparation/review; Canvas only supplies a narrow
// composite capture and publishes the accepted ordinary selection.
interface LocalSegmentationFirstUseBoundaryProps {
  readonly children: ReactNode;
  readonly resetKey: number;
  readonly onDismiss: () => void;
  readonly onRetry: () => void;
}

class LocalSegmentationFirstUseBoundary extends Component<LocalSegmentationFirstUseBoundaryProps, { readonly failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: true } { return { failed: true }; }

  componentDidUpdate(previous: LocalSegmentationFirstUseBoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Dialog
        description="The on-device selection tool could not load."
        onOpenChange={(open) => { if (!open) this.props.onDismiss(); }}
        open
        title="Load Local Selection"
      >
        <p className="text-[12px] leading-5 text-secondary">This feature needs to load once while you’re online. Your photo is unchanged. Try again when this device has a connection; after the first use it works offline.</p>
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={this.props.onDismiss} type="button">Use Manual Selection</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={this.props.onRetry} type="button">Try Again</button>
        </div>
      </Dialog>
    );
  }
}

interface LocalSegmentationFirstUseProps {
  readonly initialKind: 'subject' | 'background' | 'sky-estimate';
  readonly captureSource: () => import('./segmentation-lazy/LocalSegmentationSelectionHost').LocalSegmentationSourceCapture | null;
  readonly onClose: () => void;
  readonly onPreparationFailure: () => void;
  readonly publishAcceptedSelection: import('./segmentation-lazy/LocalSegmentationSelectionHost').LocalSegmentationSelectionHostProps['publishAcceptedSelection'];
}

interface SamSelectionFirstUseProps {
  readonly sourceVersion: string;
  readonly captureSource: () => import('./segmentation-lazy/LocalSegmentationSelectionHost').LocalSegmentationSourceCapture | null;
  readonly onClose: () => void;
  readonly onPreparationFailure: () => void;
  readonly publishAcceptedSelection: import('./segmentation-lazy/SamSelectionHost').SamSelectionHostProps['publishAcceptedSelection'];
}

function SamSelectionFirstUse(props: SamSelectionFirstUseProps): ReactNode {
  const Host = useMemo(() => retryableSurface<SamSelectionFirstUseProps>(() => __AGENTIC_PROVIDERS__ ? import('./segmentation-lazy/SamSelectionHost').then((module) => ({ default: module.SamSelectionHost })) : Promise.resolve({ default: () => null }), 'Local Selection', 'inline'), []);
  return <Suspense fallback={<DialogWait name="object selection" shape={{ title: null }} onClose={props.onClose} />}><Host {...props} onLoadClose={props.onClose} /></Suspense>;
}

function LocalSegmentationFirstUse(props: LocalSegmentationFirstUseProps): ReactNode {
  const [attempt, setAttempt] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `attempt` must create a fresh lazy payload so Try Again can retry a rejected dynamic import.
  const Host = useMemo(() => retryableSurface(async () => ({ default: (await import('./segmentation-lazy/LocalSegmentationSelectionHost')).LocalSegmentationSelectionHost }), 'Local Selection', 'inline'), [attempt]);
  return (
    <LocalSegmentationFirstUseBoundary onDismiss={props.onClose} onRetry={() => setAttempt((value) => value + 1)} resetKey={attempt}>
      <Suspense fallback={<DialogWait name="local selection" shape={{ widthClass: 'w-[min(520px,calc(100vw-24px))]', rows: 6, title: null }} onClose={props.onClose} />}><Host {...props} onLoadClose={props.onClose} /></Suspense>
    </LocalSegmentationFirstUseBoundary>
  );
}

/*
 * CR7 Cut 2 — Circle It's ring review.
 *
 * It rides the ALREADY REGISTERED `segmentation-lazy` root through its own
 * dynamic import, exactly as the first-use dialog above does. Nothing about the
 * ring, the candidate model, or the copy may be reachable from this file
 * statically: `scripts/check-segmentation-lazy-boundary.ts` fails the build if
 * any of it appears in an eager sourcemap, and `segmentationLazyBoundary.test.ts`
 * fails the source graph first.
 */
type CircleItRegionSourceV1 = Readonly<{
  document: EditorDocument;
  candidate: 'subject' | 'background' | 'skin' | 'sky-estimate';
  correlationId: string;
  /** Exactly one of these is set; `points` is a drawn ring, `coverage` a selection. */
  points: readonly PointShape[] | null;
  coverage: Float32Array | null;
  width: number;
  height: number;
  ringKey: string;
}>;

interface CircleItReviewMountProps {
  readonly region: CircleItRegionSourceV1;
  readonly captureSource: () => import('./segmentation-lazy/LocalSegmentationSelectionHost').LocalSegmentationSourceCapture | null;
  readonly onAccept: (selection: Selection, label: string) => boolean;
  readonly onCancel: () => void;
  readonly onDrawAgain?: () => void;
  readonly announce?: (sentence: string) => void;
  readonly featherRadius: number;
}

const CircleItCandidateHostLazy = retryableSurface(async () => ({ default: (await import('./segmentation-lazy/LocalSegmentationSelectionHost')).CircleItCandidateHost }), 'Local Selection', 'corner');

function CircleItReviewMount(props: CircleItReviewMountProps): ReactNode {
  const { region } = props;
  return (
    <Suspense fallback={null}>
      <CircleItCandidateHostLazy
        onLoadClose={props.onCancel}
        announce={props.announce}
        captureSource={props.captureSource}
        featherRadius={props.featherRadius}
        fromRing={region.points !== null}
        height={region.height}
        onAccept={props.onAccept}
        onCancel={props.onCancel}
        onDrawAgain={props.onDrawAgain}
        ringCoverage={region.coverage}
        ringKey={region.ringKey}
        ringPoints={region.points}
        skyRequested={region.candidate === 'sky-estimate'}
        width={region.width}
      />
    </Suspense>
  );
}

// ── 2. Lazy surfaces and inline projection ───────────────────────────────────

type PixelProvenanceInspectorComponent = ComponentType<{
  readonly onOpenChange: (open: boolean) => void;
  readonly result: PixelProvenanceResult;
}>;
type OptionalCanvasSurface = ComponentType<Record<string, never>>;
// Inline source-to-viewport projection and its editor surface are deferred
// together until a person opens a text layer, while remaining precached for
// cold offline document editing.
const InlineTextEditorPlaneLazy = retryableSurface(async () => ({ default: (await import('./overlay/InlineTextEditorPlane')).InlineTextEditorPlane }), 'Text Editor', 'inline');
const GradientLineOverlayLazy = retryableSurface(async () => ({ default: (await import('./overlay/GradientLineOverlay')).GradientLineOverlay }), 'Gradient', 'inline');
const ProjectRestoreResultDialogLazy = retryableSurface(async () => ({ default: (await import('@/ui/projects/ProjectRestoreDialog')).ProjectRestoreResultDialog }), 'Project Archive', 'inline');
const ProjectRestoreProgressDialogLazy = retryableSurface(async () => ({ default: (await import('@/ui/projects/ProjectRestoreDialog')).ProjectRestoreProgressDialog }), 'Restore Progress', 'inline');
const OversizedFileDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/OversizedFileDialogHost')).OversizedFileDialogHost }), 'Large File', 'dialog', { rows: 3, title: null });
function OversizedFileSeat() {
  const review = useOversizedFileStore((state) => state.review);
  return review === undefined ? null : <OversizedFileDialog loadOpen={review !== null} onLoadClose={closeOversizedFileReview} />;
}
const AnnotationOverlayLazy = retryableSurface(async () => ({ default: (await import('./overlay/AnnotationOverlay')).AnnotationOverlay }), 'Annotations', 'corner');
const RecoveryReviewDialog = retryableSurface(async () => ({ default: (await import('./overlay/RecoveryReviewDialog')).RecoveryReviewDialog }), 'Recovery Review', 'dialog', { title: RECOVERY_REVIEW_COPY.label, rows: 4 });
const MatchColorDialog = retryableSurface(async () => ({ default: (await import('./overlay/MatchColorDialog')).MatchColorDialog }), MATCH_COLOR_COPY.title, 'dialog', { widthClass: 'w-[min(400px,calc(100vw-24px))]', rows: 5 });
const BackgroundReplacementDialog = retryableSurface(async () => ({ default: (await import('./overlay/BackgroundReplacementDialog')).BackgroundReplacementDialog }), BACKGROUND_REPLACEMENT_COPY.title, 'dialog', { widthClass: 'w-[min(400px,calc(100vw-24px))]', rows: 5 });
const ProjectsSection = retryableSurface(async () => ({ default: (await import('@/ui/hub/ProjectsSection')).ProjectsSection }), 'Projects', 'inline');
const CullMode = retryableSurface(async () => ({ default: (await import('@/ui/projects/CullMode')).CullMode }), 'Cull', 'page');
const CropActionStrip = retryableSurface(async () => ({ default: (await import('./overlay/CropActionStrip')).CropActionStrip }), 'Crop', 'inline');
const MaskViewNotice = retryableSurface(async () => ({ default: (await import('./overlay/MaskViewNotice')).MaskViewNotice }), 'Mask View', 'corner');
const InstantEffectPill = retryableSurface(async () => ({ default: (await import('./overlay/InstantEffectPill')).InstantEffectPill }), 'Last Change', 'corner');
const GeometryProgressDialog = retryableSurface(async () => ({ default: (await import('./GeometryProgressDialog')).GeometryProgressDialog }), 'Progress', 'corner');
const TransformSelection = retryableSurface(async () => ({ default: (await import('./transform-selection-lazy/TransformSelection')).TransformSelection }), 'Transform Selection', 'corner');
const SelectionRefinementMount = retryableSurface(async () => ({ default: (await import('./SelectionRefinementMount')).SelectionRefinementMount }), 'Selection Refinement', 'corner');
const SubjectPartsReview = retryableSurface(async () => ({ default: (await import('./segmentation-lazy/LocalSegmentationSelectionHost')).SubjectPartsReview }), 'Local Selection', 'corner');
/*
 * CR8 Cut B — the editor coach's one lazy seam.
 *
 * `editor-coach-lazy/` is a reserved first-use root charged to the non-Agent
 * on-demand fence: nothing under it is fetched at boot or warmed at install,
 * and this `lazy()` payload is created only after the eligibility fact is
 * retained AND a committed history target exists. The eager cost in this file
 * is the loader plus one hook read; everything the Guard is lives behind it.
 */
const EditorGuardSurfaceLazy = retryableSurface(async () => ({ default: (await import('./editor-coach-lazy/EditorGuardSurface')).EditorGuardSurface }), 'Editor Guide', 'corner');
const loadCreativeStudioCanvasArtifacts = () => import('./creativeStudio/creativeStudioCanvasArtifacts');

const NEW_DOCUMENT_COMMAND_ID = 'editor.file.new';
const QUICK_CANVAS_REQUEST: NewDocumentRequest = {
  width: 1600,
  height: 1000,
  dpi: 72,
  fill: 'transparent',
};

type FilePickerMode = 'open' | 'place';

/** The lazy facade forwards the same task grant and refuses captures superseded during import. */
export function createLazyGeneralImageCanvasPort(
  load: () => Promise<GeneralImageCanvasPort>,
  captureWitness: () => () => boolean,
): Required<GeneralImageCanvasPort> {
  let port: Promise<GeneralImageCanvasPort> | null = null;
  const resolvePort = () => port ??= load();
  return Object.freeze({
    capture: async (signal, options) => {
      if (signal.aborted) return null;
      const isCurrent = captureWitness();
      const resolved = await resolvePort();
      if (signal.aborted || !isCurrent()) return null;
      return resolved.capture(signal, options);
    },
    publish: async (input, mutation) => (await resolvePort()).publish(input, mutation),
    readOperationCrop: async (binding, crop, signal) => signal.aborted ? null : (await resolvePort()).readOperationCrop?.(binding, crop, signal) ?? null,
    readAreaWriteScope: async (binding, signal) => signal.aborted ? null : (await resolvePort()).readAreaWriteScope?.(binding, signal) ?? null,
    registerCanonicalRegion: async (input) => (await resolvePort()).registerCanonicalRegion?.(input) ?? null,
    deferCanonicalRegion: async (binding, key) => (await resolvePort()).deferCanonicalRegion?.(binding, key) ?? null,
    stageNativeAdjustmentStep: async (input) => input.signal.aborted ? null : (await resolvePort()).stageNativeAdjustmentStep?.(input) ?? null,
    stageComposition: async (input) => (await resolvePort()).stageComposition?.(input) ?? null,
    deferComposition: async (stagedId, signal) => signal.aborted ? null : (await resolvePort()).deferComposition?.(stagedId, signal) ?? null,
    publishComposition: async (input, mutation) => (await resolvePort()).publishComposition?.(input, mutation) ?? { status: 'unavailable' as const },
    releaseComposition: async (stagedId) => { if (port) await (await port).releaseComposition?.(stagedId); },
  });
}

interface InlineTextVisibilityTarget {
  readonly documentId: string;
  readonly layerId: string;
}

const inlineTextDocumentProjectionCache = new WeakMap<
  EditorDocument,
  Map<string, EditorDocument>
>();

/**
 * Hides the committed text raster only for the compositor frame underneath its
 * live inline editor. The canonical document stays untouched, so abandoning the
 * editor through an unmount or render failure cannot strand a layer as hidden.
 */
export function documentForInlineTextEdit(
  document: EditorDocument,
  target: InlineTextVisibilityTarget | null,
): EditorDocument {
  if (!target || target.documentId !== document.id) {
    return document;
  }

  const cachedProjection = inlineTextDocumentProjectionCache.get(document)?.get(target.layerId);
  if (cachedProjection) {
    return cachedProjection;
  }

  const targetIndex = document.layers.findIndex((layer) => layer.id === target.layerId);
  const layer = document.layers[targetIndex];

  if (!layer?.text || !layer.visible) {
    return document;
  }

  const layers = [...document.layers];
  layers[targetIndex] = { ...layer, visible: false };
  const projection = { ...document, layers };
  const cachedTargets = inlineTextDocumentProjectionCache.get(document);

  if (cachedTargets) {
    cachedTargets.set(target.layerId, projection);
  } else {
    inlineTextDocumentProjectionCache.set(document, new Map([[target.layerId, projection]]));
  }

  return projection;
}

// ── 3. Action and reviewed-output contracts ──────────────────────────────────

interface ConfirmDiscardState {
  resolve: (confirmed: boolean) => void;
}

interface LoadedProjectMask {
  width: number;
  height: number;
  data: Float32Array;
}

interface LoadedProjectLayer {
  layer: Layer;
  bitmap: ImageBitmap | null;
  mask: LoadedProjectMask | null;
}

function canvasActionNoOp(reason: string, revision: number | null, sideEffect: CanvasActionOutcome['sideEffect'] = 'document'): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: revision,
    documentRevisionBefore: revision,
    reason,
    sideEffect,
    status: 'no-op',
  });
}

function canvasActionAppliedAtRevision(
  historyLabel: string,
  revisionBefore: number | null,
  revisionAfter: number,
  sideEffect: CanvasActionOutcome['sideEffect'] = 'document',
): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: revisionAfter,
    documentRevisionBefore: revisionBefore,
    historyLabel,
    sideEffect,
    status: 'applied',
  });
}

function canvasActionApplied(
  historyLabel: string,
  revisionBefore: number | null,
  sideEffect: CanvasActionOutcome['sideEffect'] = 'document',
): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: useEditorStore.getState().document?.revision ?? null,
    documentRevisionBefore: revisionBefore,
    historyLabel,
    sideEffect,
    status: 'applied',
  });
}

/** A reviewed export is valid only while the exact document object and revision survive encoding. */
export function compositeSnapshotIdentityMatches(
  current: EditorDocument | null,
  expectedDocument: EditorDocument,
  expectedDocumentId: string | undefined,
  expectedRevision: number | undefined,
): boolean {
  return current === expectedDocument
    && current.id === expectedDocument.id
    && (expectedDocumentId === undefined || current.id === expectedDocumentId)
    && (expectedRevision === undefined || current.revision === expectedRevision);
}

export function librarySnapshotIdentityMatches(
  current: EditorDocument | null,
  expectedDocument: EditorDocument,
  request: LibrarySnapshotCaptureRequest,
): boolean {
  return compositeSnapshotIdentityMatches(
    current,
    expectedDocument,
    request.documentId,
    request.expectedRevision,
  );
}

/** Pure pre-readback guard for reviewed exports; encoded scaling is irrelevant. */
export function reviewedExportSourceFitsBound(width: number, height: number, maxPixels: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && Number.isSafeInteger(maxPixels)
    && width > 0 && height > 0 && maxPixels > 0 && width * height <= maxPixels;
}

/** Cross-document copies intentionally have a stricter fixed readback ceiling. */
export function placeDocumentCompositeCopyFitsReadbackBound(width: number, height: number): boolean {
  return reviewedExportSourceFitsBound(width, height, 16_000_000) && width * height * 4 <= 64 * 1024 * 1024;
}

/** A caller's final-copy fence can only revoke. A broken predicate is revoked. */
export function placeDocumentCompositeCopyIsCurrent(assertCurrent: (() => boolean) | undefined): boolean {
  if (!assertCurrent) return true;
  try { return assertCurrent() === true; } catch { return false; }
}

/** A provisional layer must never outlive a revoked final-copy review. */
export function retainPlacedDocumentCompositeResource(
  assertCurrent: (() => boolean) | undefined,
  dispose: () => void,
): boolean {
  if (placeDocumentCompositeCopyIsCurrent(assertCurrent)) return true;
  try { dispose(); } catch { /* best-effort cleanup cannot authorize publication */ }
  return false;
}

function attachSourceRawDigest(snapshot: CompositeSnapshot, sourceRawDigest: string | undefined): CompositeSnapshot {
  if (!sourceRawDigest) return snapshot;
  const result = Object.create(null) as CompositeSnapshot;
  Object.assign(result, snapshot, { sourceRawDigest });
  return Object.freeze(result);
}

/** The review witness and commit path share this exact raw-pixel digest domain. */
export function digestPlacedDocumentCompositePixels(pixels: Uint8Array): Promise<string> {
  return sha256Bytes(pixels, { domain: 'gimpshop-place-document-composite-v1' });
}

// ── 4. File routing and project utilities ────────────────────────────────────

/** True for any file this editor can open into a document tab (image or project). */
function isOpenableFile(file: File): boolean {
  return (
    isProjectArchiveFileCandidate(file)
    || isGimpshopProjectFile(file)
    || isOpenRasterFile(file)
    || isPhotoshopFileCandidate(file)
    || isSupportedImageFile(file)
  );
}

/** Name-only variant for directory enumeration, where only the entry name is known. */
function isOpenableFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    // `.gimpshoproj` routes to a Library import, not a tab — but it is still an
    // "openable" name so folder scans and drops hand it to `openFileByMode`.
    lower.endsWith(PROJECT_ARCHIVE_EXTENSION)
    || lower.endsWith('.gimpshop')
    || lower.endsWith('.ora')
    || lower.endsWith('.psd')
    || lower.endsWith('.psb')
    // Single images: the shared list (openableImageFile.ts), also used by project import and the CLI.
    || isRasterImageFileName(lower)
    || hasForeignImageExtension(lower)
  );
}

/**
 * `.gimpshoproj` portable-project extension + MIME. Mirrored locally (the
 * canonical `isProjectArchiveFile` lives in `project/projectArchive.ts`) so the
 * dispatch decision costs no static import of the heavy archive codec —
 * projectArchive is a dynamic-import-only chunk (design brief: entry ≤420 kB gzip).
 * ORDERING TRAP: `'x.gimpshoproj'.endsWith('.gimpshop')` is FALSE, so this never
 * collides with `isGimpshopProjectFile`; the archive branch is nonetheless
 * dispatched FIRST (see `openFileByMode`) so no lax sniff could ever shadow it.
 */
const PROJECT_ARCHIVE_EXTENSION = '.gimpshoproj';
const PROJECT_ARCHIVE_MIME_TYPE = 'application/x-gimpshop-project';

function isProjectArchiveFileCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  return (
    file.name.toLowerCase().endsWith(PROJECT_ARCHIVE_EXTENSION)
    || file.type === PROJECT_ARCHIVE_MIME_TYPE
  );
}

const PHOTOSHOP_MIME_TYPE = 'image/vnd.adobe.photoshop';

function isPhotoshopFileCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.psd') || name.endsWith('.psb') || file.type.toLowerCase() === PHOTOSHOP_MIME_TYPE;
}

function normalizeProjectFileName(name: string): string {
  const withoutExtension = name.trim().replace(/(?:\.gimpshop)+$/i, '');
  return sanitizeFileName(withoutExtension) + '.gimpshop';
}

async function readImageFileFromClipboard(): Promise<File | null> {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    throw new Error('Reading images from the clipboard is not supported in this browser.');
  }

  const items = await navigator.clipboard.read();

  for (const item of items) {
    const type = preferredClipboardImageType(item.types);

    if (type) {
      const blob = await item.getType(type);
      const extension = type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
      return new File([blob], `${PASTED_IMAGE_NAME}.${extension}`, { type });
    }
  }

  return null;
}

function closeLoadedProjectLayers(layers: LoadedProjectLayer[]): void {
  for (const layer of layers) {
    layer.bitmap?.close();
  }
}

// ── 5. Active targets and chrome helpers ─────────────────────────────────────

function activeRasterLayer(document: EditorDocument | null): Layer | null {
  return activeUnlockedRasterLayer(document);
}

const MAX_RETOUCH_REGION_PIXELS = 1_000_000;

/** Maps an explicit selection into an affine raster's exact bounded source region. */
function redEyeSelectionRegion(
  layer: Layer,
  selection: Selection,
): { rect: { x: number; y: number; w: number; h: number }; coverage: Float32Array } | null {
  // A document-space rectangular selection cannot be mapped exactly through a
  // perspective quad without a reviewed homography contract. Rotation likewise
  // expands the candidate envelope beyond the guaranteed bounded V1 path.
  if (layer.type !== 'raster' || layer.quad || Math.abs(layer.rotation) > 1e-6 || !selection.bounds) return null;
  const sourceSize = layerSourceSize(layer);
  const start = documentToSourcePoint(layer, { x: selection.bounds.x, y: selection.bounds.y });
  const end = documentToSourcePoint(layer, { x: selection.bounds.x + selection.bounds.w, y: selection.bounds.y + selection.bounds.h });
  const x0 = Math.max(0, Math.floor(Math.min(start.x, end.x)));
  const y0 = Math.max(0, Math.floor(Math.min(start.y, end.y)));
  const x1 = Math.min(sourceSize.w, Math.ceil(Math.max(start.x, end.x)));
  const y1 = Math.min(sourceSize.h, Math.ceil(Math.max(start.y, end.y)));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0 || w * h > MAX_RETOUCH_REGION_PIXELS) return null;
  const coverage = new Float32Array(w * h);
  let nonZero = false;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const point = sourceToDocumentPoint(layer, { x: x0 + x + 0.5, y: y0 + y + 0.5 });
      const amount = Math.min(1, Math.max(0, selectionValue(selection, point.x, point.y)));
      coverage[y * w + x] = amount;
      nonZero ||= amount > 0;
    }
  }
  return nonZero ? { rect: { x: x0, y: y0, w, h }, coverage } : null;
}

/** The active layer when it carries a vector sidecar (shape or path layer). */
function activeVectorLayer(document: EditorDocument | null): Layer | null {
  const layer = activeLayerOf(document);
  return layer?.vector ? layer : null;
}

function publishDocumentTabsBusyToEditorChrome(busy: boolean): void {
  const chrome =
    globalThis.document.querySelector<HTMLElement>('.app-chrome');
  if (!chrome) return;

  if (busy) {
    chrome.dataset.documentTabsBusy = 'true';
    chrome.setAttribute('inert', '');
    return;
  }

  delete chrome.dataset.documentTabsBusy;
  if (!useEditorStore.getState().automationDocumentIsolationActive) {
    chrome.removeAttribute('inert');
  }
}

function isLocalBlobDownloadActivation(event: Event): boolean {
  return event.type === 'click'
    && typeof HTMLAnchorElement !== 'undefined'
    && event.target instanceof HTMLAnchorElement
    && event.target.hasAttribute('download')
    && event.target.href.startsWith('blob:');
}

// ── 6. Mutation fences ───────────────────────────────────

/**
 * Canvas photo operations can yield before their GPU readback. Keep the
 * Agent-Run cancellation proof alongside the existing transient-document
 * authority so a stopped queued operation cannot begin mutating later.
 */
function assertCanvasMutationActive(options?: CanvasMutationOptions): void {
  if (options?.signal?.aborted) throw new Error('Canvas mutation was canceled before it began.');
  options?.assertActive?.();
  options?.mutationAuthority?.assertActive();
  if (options?.signal?.aborted) throw new Error('Canvas mutation was canceled before it began.');
}

// ── 7. Canvas coordinator ────────────────────────────────────────────────────

/**
 * The live (ref-read) inputs of one overlay frame — everything the overlay's rAF
 * loop can observe *without* its effect tearing down and rebuilding.
 *
 * Every reference member is deliberately `unknown`: the fence compares them by
 * IDENTITY and must never look inside one. `brushCursorRef` is handed a fresh
 * `{x, y}` per pointer move, so identity can over-paint by a frame but can never
 * under-paint — whereas a value comparison would silently under-paint the day a
 * writer starts mutating a point in place.
 */
export interface OverlayLiveSignature {
  /** `prefersReducedMotionRef.current` — pins the ants' dash phase to 0 when set. */
  readonly reducedMotion: boolean;
  /** `overlay.width` — assigning it is what CLEARS the canvas, so it belongs here. */
  readonly surfaceWidth: number;
  /** `overlay.height` — likewise. */
  readonly surfaceHeight: number;
  /** `viewportRef.current.panX` — pan/zoom reads from ref so the rAF loop stays mounted. */
  readonly viewportPanX: number;
  /** `viewportRef.current.panY`. */
  readonly viewportPanY: number;
  /** `viewportRef.current.zoom`. */
  readonly viewportZoom: number;
  /** `brushCursorRef.current`. */
  readonly cursor: unknown;
  /** Sampling point in document coordinates. */
  readonly cloneSource: unknown;
  /** `cloneAlignedOffsetRef.current`. */
  readonly cloneAlignedOffset: unknown;
  /** `cloneRef.current.sampleOffset`, else a Healing stroke's `sourceOffset`: a stroke in progress moves the source marker with it. */
  readonly cloneStrokeOffset: unknown;
  /** `quickMaskStrokeRef.current` — the session object is mutated IN PLACE. */
  readonly quickMaskSession: unknown;
  /** `quickMaskStrokeRef.current.revision`, or -1 with no session: the in-place mutation's witness. */
  readonly quickMaskRevision: number;
  /** `selectionMoveRef.current.delta` — replaced (never mutated) per move while a selection is carried. */
  readonly selectionCarry: unknown;
  /** `guideSnapMarksRef.current` while a layer or guide drag is live; replaced (never mutated) per move. */
  readonly snapMarks: unknown;
  /** Fade step of the newest snap mark, or -1 with none; stops moving once the mark has gone. */
  readonly snapFadeStep: number;
  /** `hoveredHandleKey` of the handle under the pointer, which is drawn a size up. */
  readonly hoveredHandle: string;
  /** `moveRef.current.marks` — replaced (never mutated) per move while a layer is dragged. */
  readonly moveMarks: unknown;
  /** `moveHoverRef.current` with the Move tool, else null: the layer a press would pick up. */
  readonly moveHover: string | null;
  /** The store's `selectedLayerIds` with Move or Transform, else null: whose outlines or shared frame are drawn. */
  readonly moveSelection: unknown;
  /** `pressBlockedRef.current` — the brush ring hides while a press would be refused. */
  readonly pressBlocked: boolean;
  /** `brushRingHiddenRef.current` — no ring while panning or picking a color. */
  readonly brushRingHidden: boolean;
  /** `brushHudRef.current` — replaced (never mutated) by a resize drag or a smoothed stroke. */
  readonly brushHud: BrushHud | null;
  /** The Liquify ring's marks: the mode, reversed by Alt (`altHeldRef`) or by a stroke that began with it (`liquifyRef`). */
  readonly liquifyMark: LiquifyRingMark;
  /** Whole-pixel dash step of the committed ants (`antsDashStep`); 0 with no ants or under reduced motion. */
  readonly antsCommittedStep: number;
  /** Whole-pixel dash step of the wand/overlay preview ants; 0 with no preview ants or under reduced motion. */
  readonly antsPreviewStep: number;
}

/** Milliseconds per one-pixel dash step: committed ants march at 12.5 px/s, previews at ~8.3 px/s. */
export const ANTS_COMMITTED_STEP_MS = 80;
export const ANTS_PREVIEW_STEP_MS = 120;

/**
 * The ants' dash offset, in whole pixels. Stepping instead of a continuous
 * `now / period` keeps every dash edge on the pixel grid (crisp at any zoom)
 * and is what lets the idle fence skip the frames between steps: the ants then
 * repaint 12.5 times a second instead of at the display rate. Pinned to 0
 * under reduced motion. A hidden tab runs no rAF at all, so it paints nothing.
 */
export function antsDashStep(nowMs: number, stepMs: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.floor(nowMs / stepMs);
}

/** True while the WebGL display is lost, being restored, or has failed: canvas presses are ignored. */
export function canvasPressIsBlockedByDisplay(engineErrorShown: boolean, contextRestorePending: boolean): boolean {
  return engineErrorShown || contextRestorePending;
}

/**
 * Quick mask aims brushes at the selection, so a layer pixel command (Cut, the
 * menu fills, red-eye, baked filters) must refuse aloud instead of writing the
 * layer under the red overlay. Call it before any flush, readback or worker.
 */
export function refuseLayerEditDuringQuickMask(
  quickMaskActive: boolean,
  showToast: (message: string, tone: 'error' | 'info' | 'success') => void,
): boolean {
  if (!quickMaskActive) return false;
  showToast(QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
  return true;
}

/**
 * PERF/F10 — the overlay's idle repaint fence.
 *
 * The overlay rAF loop clears and repaints the whole DPR-scaled 2D canvas on
 * every frame — a measured ~0.30 ms of GPU fill each time, ~18 ms per second at
 * 60 Hz, on an editor nobody is touching. It is also the ONLY surface that keeps an
 * idle page compositing at all: the sibling WebGL loop already gates on
 * `dirtyRef`, and an idle editor runs no CSS animations.
 *
 * Everything the overlay draws is either an effect dependency — a change there
 * tears the loop down and rebuilds it, and a rebuilt loop always paints its
 * first frame — or one of the live values in `OverlayLiveSignature`, read from
 * refs on purpose so a pointer move never restarts the load-order-sensitive
 * loop. A frame whose live values equal the last PAINTED frame's would put the
 * same pixels back, so it is skipped and the previous frame is left on screen.
 *
 * Marching ants are the one genuinely time-driven consumer. Their dash offset
 * moves in whole-pixel steps (`antsDashStep`), and the step numbers are in the
 * signature, so a frame between two steps is skipped like any idle frame: the
 * ants repaint at their own calm step rate, not the display's. Under
 * `prefers-reduced-motion` both steps pin to 0 and the dashes are static; as
 * `reducedMotion` is in the signature too, flipping it repaints once either way.
 */
export function overlayRepaintIsRedundant(
  painted: OverlayLiveSignature | null,
  live: OverlayLiveSignature,
): boolean {
  // Nothing painted yet by THIS effect instance. The canvas still holds the
  // previous instance's pixels, so the first frame must always repaint —
  // otherwise a restart whose new inputs draw nothing leaves stale affordances.
  if (painted === null) return false;
  return painted.reducedMotion === live.reducedMotion
    && painted.antsCommittedStep === live.antsCommittedStep
    && painted.antsPreviewStep === live.antsPreviewStep
    && painted.surfaceWidth === live.surfaceWidth
    && painted.surfaceHeight === live.surfaceHeight
    && painted.viewportPanX === live.viewportPanX
    && painted.viewportPanY === live.viewportPanY
    && painted.viewportZoom === live.viewportZoom
    && painted.cursor === live.cursor
    && painted.cloneSource === live.cloneSource
    && painted.cloneAlignedOffset === live.cloneAlignedOffset
    && painted.cloneStrokeOffset === live.cloneStrokeOffset
    && painted.quickMaskSession === live.quickMaskSession
    && painted.quickMaskRevision === live.quickMaskRevision
    && painted.selectionCarry === live.selectionCarry
    && painted.liquifyMark === live.liquifyMark
    && painted.snapMarks === live.snapMarks
    && painted.snapFadeStep === live.snapFadeStep
    && painted.hoveredHandle === live.hoveredHandle
    && painted.moveMarks === live.moveMarks
    && painted.moveHover === live.moveHover
    && painted.moveSelection === live.moveSelection
    && painted.pressBlocked === live.pressBlocked
    && painted.brushRingHidden === live.brushRingHidden
    && painted.brushHud === live.brushHud;
}

/**
 * True when this overlay instance draws something at the live pointer: the brush
 * ring (and the clone source preview, whose tools are brush-cursor tools), the
 * Eyedropper's sample footprint, or a marquee/lasso drag's cursor readout. Every
 * other tool leaves the cursor out of the fence, so moving the mouse repaints
 * nothing. Both inputs are effect dependencies, so a tool switch or a drag start
 * rebuilds the loop and its first frame paints the current pointer.
 */
export function overlayUsesLiveCursor(
  activeTool: Parameters<typeof toolHasFamily>[0],
  interactionType: string | null,
): boolean {
  return activeTool === 'picker'
    || toolHasFamily(activeTool, 'brush-cursor')
    || interactionType === 'marquee'
    || interactionType === 'lasso'
    || interactionType === 'magneticLasso';
}

const DEFAULT_IDLE_RETIREMENT_MS = 15_000;

/**
 * Wraps a boolean dirty ref's `.current` property so every `dirtyRef.current = true`
 * (in `CanvasView` or any hook handed the ref) wakes the on-demand render scheduler
 * without requiring a perpetual idle animation-frame loop.
 */
export function installObservedDirtyRef(
  ref: { current: boolean },
  onDirty: () => void,
): void {
  let value = ref.current;
  Object.defineProperty(ref, 'current', {
    configurable: true,
    enumerable: true,
    get() {
      return value;
    },
    set(next: boolean) {
      value = next;
      if (next) onDirty();
    },
  });
}

/**
 * Wraps a nullable ref's `.current` property so null <-> non-null transitions
 * (such as starting or ending a Quick Mask paint stroke) wake the on-demand render loop.
 */
export function installObservedPresenceRef<T>(
  ref: { current: T | null },
  onToggle: () => void,
): void {
  let value = ref.current;
  Object.defineProperty(ref, 'current', {
    configurable: true,
    enumerable: true,
    get() {
      return value;
    },
    set(next: T | null) {
      const toggled = (value === null) !== (next === null);
      value = next;
      if (toggled) onToggle();
    },
  });
}

export interface IdleRetirablePool {
  readonly idleRetirementMs?: number;
  retireIdle(nowMs: number): void;
  nextIdleRetirementDelayMs?(nowMs: number): number | null;
}

export interface CanvasIdleRenderControllerOptions {
  readonly onFrame: (nowMs: number) => void;
  readonly canWake: () => boolean;
  readonly needsAnotherFrame: () => boolean;
  readonly requestFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly setTimer?: (callback: () => void, delayMs: number) => number;
  readonly clearTimer?: (id: number) => void;
  readonly now?: () => number;
}

export interface CanvasIdleRenderController {
  schedule(): void;
  beginPass(): boolean;
  endPass(): void;
  armIdleRetirement(
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
  ): void;
  cancelIdleRetirement(): void;
  dispose(): void;
}

/**
 * Coordinates on-demand `requestAnimationFrame` scheduling and cancellable
 * idle FBO retirement so `CanvasView` stops waking the main thread while idle.
 */
export function createCanvasIdleRenderController(
  options: CanvasIdleRenderControllerOptions,
): CanvasIdleRenderController {
  const requestFrame = options.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const setTimer = options.setTimer ?? ((cb, delayMs) => window.setTimeout(cb, delayMs));
  const clearTimer = options.clearTimer ?? ((id) => window.clearTimeout(id));
  const now = options.now ?? (() => performance.now());

  let frame = 0;
  let renderDepth = 0;
  let disposed = false;
  let idleRetirementTimer: number | null = null;

  const cancelIdleRetirement = () => {
    if (idleRetirementTimer !== null) {
      clearTimer(idleRetirementTimer);
      idleRetirementTimer = null;
    }
  };

  const schedule = () => {
    if (disposed || renderDepth > 0 || frame !== 0 || !options.canWake()) return;
    frame = requestFrame((nowMs) => {
      frame = 0;
      if (disposed) return;
      options.onFrame(nowMs);
    });
  };

  const beginPass = () => {
    if (disposed) return false;
    renderDepth += 1;
    return true;
  };

  const endPass = () => {
    renderDepth -= 1;
    if (disposed || renderDepth > 0) return;
    if (options.needsAnotherFrame()) {
      schedule();
    } else if (frame !== 0) {
      cancelFrame(frame);
      frame = 0;
    }
  };

  const scheduleRetirementTick = (
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
    armedAt: number,
    targetDurationMs: number,
    delayMs: number,
  ) => {
    idleRetirementTimer = setTimer(() => {
      idleRetirementTimer = null;
      if (disposed || !isLive()) return;
      const fireNow = now();
      const remainingMs = targetDurationMs - (fireNow - armedAt);
      if (remainingMs > 0) {
        scheduleRetirementTick(pool, isLive, runRetire, armedAt, targetDurationMs, Math.ceil(remainingMs));
        return;
      }
      if (!runRetire(fireNow)) return;
      const followUpMs = pool.nextIdleRetirementDelayMs?.(fireNow) ?? null;
      if (followUpMs !== null) {
        const nextDelayMs = Math.max(1, Math.ceil(followUpMs));
        scheduleRetirementTick(pool, isLive, runRetire, fireNow, nextDelayMs, nextDelayMs);
      }
    }, delayMs);
  };

  const armIdleRetirement = (
    pool: IdleRetirablePool,
    isLive: () => boolean,
    runRetire: (nowMs: number) => boolean,
  ) => {
    cancelIdleRetirement();
    if (disposed || !isLive()) return;
    const retirementMs = pool.idleRetirementMs ?? DEFAULT_IDLE_RETIREMENT_MS;
    const armedAt = now();
    if (!runRetire(armedAt)) return;
    scheduleRetirementTick(pool, isLive, runRetire, armedAt, retirementMs, retirementMs);
  };

  const dispose = () => {
    disposed = true;
    cancelIdleRetirement();
    if (frame !== 0) {
      cancelFrame(frame);
      frame = 0;
    }
  };

  return { schedule, beginPass, endPass, armIdleRetirement, cancelIdleRetirement, dispose };
}

const CanvasZoomReadout = memo(function CanvasZoomReadout({
  controllerRef,
}: {
  controllerRef: { current: ((zoom: number) => void) | null };
}) {
  const [zoomReadout, setZoomReadout] = useState<number | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    controllerRef.current = (zoom: number) => {
      setZoomReadout(zoom);
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = window.setTimeout(() => setZoomReadout(null), 700);
    };

    return () => {
      controllerRef.current = null;
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [controllerRef]);

  if (zoomReadout === null) {
    return null;
  }

  return (
    <div className={EDITOR_NOTICE_CLASS + ' border-border bg-panel'}>
      {Math.round(zoomReadout * 100)}%
    </div>
  );
});

export interface RectMeasurementBox {
  readonly height: number;
  readonly width: number;
}

/**
 * Where the "1600 x 1000 px" chip goes, in canvas-surface pixels.
 *
 * It is painted 8 px past the rect's bottom-right and flips to the other side
 * of an edge only when it would otherwise leave the BITMAP. That is the whole
 * of what it knew: the bitmap. The floating chrome over the same corner is DOM,
 * painted on top of this canvas and invisible to it, so with Free Transform on
 * a fit-to-window raster the chip landed underneath the Jobs launcher — the
 * user's only live readout of the size they are dragging, hidden behind a
 * button.
 *
 * The reserve is deliberately narrow. It applies ONLY when the chip would land
 * in the bottom-right corner on BOTH axes, which is the only place the stack
 * lives; every other input returns the position it returned before. A reserve
 * on one axis alone would send the chip wandering away from the corner it is
 * measuring, which is worse than the collision.
 */
export function rectMeasurementPlacement(
  anchor: { readonly x: number; readonly y: number },
  size: RectMeasurementBox,
  box: RectMeasurementBox,
  canvasSize: RectMeasurementBox,
): { x: number; y: number } {
  // The launcher's ~78px card plus its 0.75rem inset and air; its tier top at
  // 148 plus air. Both are the fine-pointer seats, which are the wider ones on
  // the horizontal and the shorter ones on the vertical, so a coarse pointer
  // reserves at least as much as it needs on the axis that matters.
  const RESERVED_RIGHT = 112;
  const RESERVED_BOTTOM = 160;
  const flippedX = anchor.x - box.width - 8;
  const flippedY = anchor.y - box.height - 8;
  let x = anchor.x + size.width + 8;
  let y = anchor.y + size.height + 8;

  if (x + box.width > canvasSize.width - 8 && flippedX >= 8) {
    x = flippedX;
  }

  if (y + box.height > canvasSize.height - 8 && flippedY >= 8) {
    y = flippedY;
  }

  if (
    x + box.width > canvasSize.width - RESERVED_RIGHT
    && y + box.height > canvasSize.height - RESERVED_BOTTOM
  ) {
    if (flippedX >= 8) {
      x = flippedX;
    }

    if (flippedY >= 8) {
      y = flippedY;
    }
  }

  return {
    x: Math.min(Math.max(8, canvasSize.width - box.width - 8), Math.max(8, x)),
    y: Math.min(Math.max(8, canvasSize.height - box.height - 8), Math.max(8, y)),
  };
}

/**
 * The size the Free Transform readout prints for a quad: the quad's own side
 * lengths (what the Transform fields show), not the layer's pre-transform box.
 */
export function transformMeasurement(corners: TransformCorners): { w: number; h: number } {
  return layerTransformSize({ size: { w: 0, h: 0 }, quad: { corners } });
}

/**
 * CR1 — the phone peek strip publishes its measured border-box height into
 * `--agent-canvas-reply-peek-inset`. Outside peek the variable is `0px`, so
 * these are byte-for-byte the same positions the bottom canvas controls have
 * always had; in peek they lift by exactly the strip's real height rather than
 * by a hard-coded guess.
 *
 * Both names are declared in `overlay/canvasCornerSeats.ts`, beside the bar
 * height they are derived from, and re-exported here because this module's
 * exports are the ones other files and a scanner name.
 * `SELECTION_HUD_BOTTOM_INSET_CLASS` is a class rather than an inline `style`
 * because an inline style cannot carry the coarse-pointer media query the
 * taller view bar needs.
 */
export { CANVAS_PEEK_INSET_VARIABLE } from './overlay/canvasCornerSeats';
const CANVAS_BOTTOM_STACKED_INSET_CLASS = SELECTION_HUD_BOTTOM_INSET_CLASS;

const EMPTY_LAYER_PICKER_LAYERS: readonly Layer[] = [];
/** Quiet borderless action for notices and the inline text bar: control fill on hover, no hairline. */
const QUIET_ACTION_CLASS = 'btn btn-quiet focus-ring mo-press pointer-events-auto inline-flex min-h-8 shrink-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
export interface LayerPickerMenuProps {
  /** The open picker — its document point and the stack of layer ids under it — or `null` when closed. */
  readonly picker: LayerPickerState | null;
  /** The open document's layer tree, used to resolve each id to its name. */
  readonly layers: readonly Layer[];
  /**
   * The surface the context-menu gesture opened this from. Focus returns here
   * on every close, because the opener is a pointer gesture on the canvas
   * rather than a button that could hold focus itself.
   */
  readonly openerRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onSelectLayer: (layerId: string) => void;
  /** The menu bar's registered commands; the photo's rows run these. */
  readonly getCommands?: () => readonly EditorCommandSource[];
  /** Runs one of the photo's rows. */
  readonly onRunCommand?: (command: EditorCommandSource, picker: LayerPickerState) => void;
}

/**
 * The photo's right-click menu: a few menu-bar commands, then the layers under the pointer when there is more than
 * one to choose from. Ask's "Pick Layer…" opens the same menu with the layers alone.
 *
 * It is a real menu, so it is built from the same Radix menu primitive every
 * other menu in this app uses rather than from bare `role="menu"` markup. That
 * is what supplies the interaction the roles promise — focus enters the menu on
 * open, a roving `tabindex` moves between items, Arrow/Home/End and typeahead
 * navigate, Escape dismisses, and focus returns to the opener on close.
 *
 * The anchor is a zero-area element parked at the pointer point inside the
 * canvas workspace; Radix's popper positions the portaled content against it
 * and keeps it on screen. Because the roles are real, the canvas keymap's existing
 * `[role="menu"]` boundary (`isEditableTarget`, `src/lib/shell/keymap.ts`)
 * fences the whole menu off from the canvas key bindings — no arrow key here
 * can reach the Move-tool nudge, and no bare letter can switch tools.
 */
export const LayerPickerMenu = memo(function LayerPickerMenu({ getCommands, layers, onClose, onRunCommand, onSelectLayer, openerRef, picker }: LayerPickerMenuProps) {
  const labelId = useId();
  const open = picker !== null;
  // The last menu keeps its rows and place while it fades out.
  const [shown, setShown] = useState(picker);
  if (picker && picker !== shown) setShown(picker);
  const groups = shown?.point && getCommands ? canvasContextGroups(getCommands()) : [];
  const layerEntries = (shown?.layerIds ?? [])
    .map((layerId) => findLayerById(layers, layerId))
    .filter((layer): layer is Layer => layer !== null);
  const entries = groups.length > 0 && layerEntries.length < 2 ? [] : layerEntries;

  return (
    <DropdownMenu.Root
      modal={false}
      onOpenChange={(nextOpen) => {
        // The picker is opened by the canvas context-menu gesture, never by the
        // anchor. Only Radix's close intents (Escape, outside interaction, item
        // select) are adopted.
        if (!nextOpen) {
          onClose();
        }
      }}
      open={open}
    >
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-0 w-0"
          data-layer-picker-anchor="true"
          style={{ left: shown?.x ?? 0, top: shown?.y ?? 0 }}
          tabIndex={-1}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          alignOffset={0}
          // Radix labels its content from the trigger; the trigger here is the
          // invisible anchor, so the visible heading names a list of layers and
          // a label names the photo's menu.
          {...(groups.length > 0 ? { 'aria-label': CANVAS_CONTEXT_COPY.menu, 'aria-labelledby': undefined } : { 'aria-labelledby': labelId })}
          {...MENU_PLACEMENT}
          className={'w-56 ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
          data-layer-picker="true"
          onCloseAutoFocus={(event) => {
            // Radix would restore focus to the anchor, which is hidden and
            // inert. Send it back to the canvas workspace the gesture came from.
            // A row may have moved focus on already, as Ask does to its composer.
            event.preventDefault();
            const active = globalThis.document.activeElement;
            if (!active || active === globalThis.document.body || active.closest('[data-layer-picker]')) openerRef.current?.focus({ preventScroll: true });
          }}
          onPointerDown={(event) => {
            // Keep a press inside the menu from reaching the canvas surface,
            // which would clear the picker and start a tool interaction.
            event.stopPropagation();
          }}
          onWheel={(event) => event.stopPropagation()}
          side="bottom"
          sideOffset={0}
        >
          {groups.map((group, index) => (
            <Fragment key={group[0]?.command.id}>
              {index > 0 ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
              {group.map(({ command, label }) => (
                <MenuReasonTip key={command.id} reason={command.enabled ? null : command.disabledReason}><DropdownMenu.Item
                  aria-label={!command.enabled && command.disabledReason ? `${label}, unavailable: ${command.disabledReason}` : undefined}
                  className={`${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`}
                  onSelect={(event) => {
                    if (!command.enabled) { event.preventDefault(); return; }
                    if (!shown) return;
                    openerRef.current?.focus({ preventScroll: true });
                    onRunCommand?.(command, shown);
                  }}
                  {...(command.enabled ? {} : REFUSED_ROW_PROPS)}
                >
                  <span className="min-w-0 truncate">{label}</span>
                  {command.shortcut ? <MenuKeys keys={command.shortcut} /> : null}
                </DropdownMenu.Item></MenuReasonTip>
              ))}
            </Fragment>
          ))}
          {groups.length > 0 && entries.length > 0 ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
          {entries.length > 0 ? (
            <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS} id={labelId}>
              {CANVAS_CONTEXT_COPY.layers}
            </DropdownMenu.Label>
          ) : null}
          {entries.map((layer) => (
            <DropdownMenu.Item
              aria-label={layer.name + (layer.text ? ' Text' : ' Layer')}
              className={MENU_ROW_CLASS}
              key={layer.id}
              title={layer.name}
              onSelect={() => {
                onSelectLayer(layer.id);
              }}
            >
              <LayerName name={layer.name} />
              <span className="shrink-0 text-[11px] uppercase text-muted">{layer.text ? 'Text' : 'Layer'}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});

function readImagePalette(compositor: Compositor, document: EditorDocument, medianCut: typeof import('@/lib/medianCut').medianCut): string[] {
  compositor.invalidate();
  const composite = readPixelOnlyDocumentOutput(
    'editor-composite-readback', document, (target) => compositor.readCompositePixelsSrgb(target),
  );
  const { palette } = medianCut({
    width: composite.width,
    height: composite.height,
    data: new Uint8ClampedArray(composite.data.buffer.slice(0)),
  }, { colors: 8 });
  return palette.map(([r, g, b]) => '#' + [r, g, b]
    .map((value) => Math.round(value).toString(16).padStart(2, '0')).join(''));
}

export function CanvasView() {
  const containerRef = useRef<HTMLElement | null>(null);
  const cropPreviewCompletionRef = useRef<CropPreviewCompletion | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  // Outlives the overlay effect, which restarts on every step of a drag: a fresh one would flash the controls back.
  const [handleChromeYield] = useState(createHandleChromeYield);
  useEffect(() => () => handleChromeYield.dispose(), [handleChromeYield]);
  const cloneCursorPreviewRef = useRef(new CloneCursorPreview());
  const comparisonDividerRef = useRef<HTMLDivElement | null>(null);
  const comparisonDividerPointerIdRef = useRef<number | null>(null);
  const inlineTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const inlineTextActionsRef = useRef<HTMLDivElement | null>(null);
  const inlineTextBoxControlsRef = useRef<HTMLSpanElement | null>(null);
  const inlineTextLockNoticeRef = useRef<string | null>(null);
  const inlineTextToastRef = useRef<(message: string, tone: ToastTone, lifetime?: NotificationLifetime) => void>(() => undefined);
  const inlineTextComposingRef = useRef(false);
  const inlineTextCommitQueuedRef = useRef(false);
  const inlineTextDraftSessionRef = useRef<TextDraftSession | null>(null);
  const restoreComparisonDividerFocusRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerModeRef = useRef<FilePickerMode>('open');
  // File System Access handles captured during a picker/drop, keyed by an
  // opaque per-open token rather than a basename. Two folders may both contain
  // `poster.png`; only the exact successful open may retain its own handle.
  const pendingHandlesRef = useRef<Map<object, { readonly file?: File; readonly handle: FileSystemFileHandle }>>(new Map());
  const latestRecentCaptureTokensRef = useRef<Map<string, object>>(new Map());
  const activeRecentCaptureTokensRef = useRef<Set<object>>(new Set());
  const recentCapturePredecessorsRef = useRef<WeakMap<object, object | undefined>>(new WeakMap());
  const recentCaptureStatesRef = useRef<Map<object, 'pending' | 'consumed'>>(new Map());
  // A writable backing file is bound to a specific live tab, never to a
  // document archive or recovery payload. Only `.gimpshop` documents opened
  // through File System Access populate this map.
  const documentFileHandlesRef = useRef<Map<string, FileSystemFileHandle>>(new Map());
  const documentFileHandleDocumentsRef = useRef<Map<string, EditorDocument>>(new Map());
  const saveInFlightRef = useRef<Set<string>>(new Set());
  // Stable indirection so the open/save callbacks (defined above snapshotComposite)
  // can trigger recents-card capture without pulling it into their dependency arrays.
  const captureRecentAssetRef = useRef<(name: string, kind: RecentFileKind, token?: object) => void>(() => {});
  const compositorRef = useRef<Compositor | null>(null);
  const initializeRendererRef = useRef<((module: typeof import('@/engine/Compositor')) => void) | null>(null);
  const rendererFirstUseRef = useRef<ReturnType<typeof rendererFirstUse<typeof import('@/engine/Compositor')>> | null>(null);
  rendererFirstUseRef.current ??= rendererFirstUse(
    () => import('@/engine/Compositor'),
    module => {
      initializeRendererRef.current?.(module);
      if (!compositorRef.current || !useEditorStore.getState().resourceBridge || renderHaltedRef.current) throw new Error(rendererFirstUseFailure);
    },
    () => compositorRef.current !== null && !compositorRef.current.isContextLost() && useEditorStore.getState().resourceBridge !== null && !renderHaltedRef.current,
  );
  const ensureRendererReady = useCallback(() => rendererFirstUseRef.current!.ensure(), []);

  // Prepared bytes never enter Zustand, IndexedDB, or an automation/provider
  // payload. They survive only for this mounted canvas instance until the one
  // browser-download attempt consumes them.
  const reviewedExportsRef = useRef(new Map<string, {
    blob: Blob;
    digest: string;
    expectedDocument: EditorDocument;
    expectedRevision: number;
    fileName: string;
    previewUrl: string | null;
    consumed: boolean;
  }>());
  const consumedReviewedExportsRef = useRef(new Set<string>());
  const selectionRefinement = useSelectionRefinementWorkflow(compositorRef);
  const transformingSelection = useTransformSelectionOpen();
  const [localSegmentationSelection, setLocalSegmentationSelection] = useState<'subject' | 'background' | 'sky-estimate' | null>(null);
  const [samSelectionOpen, setSamSelectionOpen] = useState(false);
  // CR7 Cut 2 — Circle It's two pieces of canvas state: whether the ring is
  // armed, and the region currently under review. Both are transient; neither
  // is persisted, serialized, or readable by any automation surface.
  const [circleItArmed, setCircleItArmed] = useState(false);
  const creativePartnerSessionTokenRef = useRef<object | null>(null);
  const [creativePartnerRegionReview, setCreativePartnerRegionReview] = useState<RegionReviewControllerV1 | null>(null);
  const [CreativePartnerRegionOverlay, setCreativePartnerRegionOverlay] = useState<typeof import('@/ui/automation/agentRun/creative/partner/regions/RegionMaskOverlay').RegionMaskOverlay | null>(null);
  const [circleItRegion, setCircleItRegion] = useState<CircleItRegionSourceV1 | null>(null);
  const [removeBackgroundReview, setRemoveBackgroundReview] = useState<RemoveBackgroundReviewBinding | null>(null);
  const localSegmentationCaptureSequenceRef = useRef(0);
  useEffect(() => () => {
    for (const entry of reviewedExportsRef.current.values()) if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    reviewedExportsRef.current.clear();
    consumedReviewedExportsRef.current.clear();
  }, []);
  const initialDocumentTabRef = useRef<DocumentTabSession | null>(null);

  if (!initialDocumentTabRef.current) {
    const initialState = useEditorStore.getState();
    const initialTab = createEmptyDocumentTab(createId('document-tab'));
    const initialSession = initialState.captureDocumentSession();
    initialDocumentTabRef.current = initialSession.document
      ? {
          ...initialTab,
          title: documentTabTitle(initialSession.document.name, initialSession.savedProjectName),
          kind: 'document',
          dirty: initialSession.dirty,
          memoryBytes: estimateDocumentSessionBytes(initialSession),
          session: initialSession,
        }
      : initialTab;
  }

  useDocumentTabsStore.getState().initialize(initialDocumentTabRef.current);
  // Compatibility facades keep the large transition code synchronous while the
  // Zustand store is the sole tab/transition authority. Every accessor reads
  // `useDocumentTabsStore.getState()` at call time and closes over nothing
  // render-scoped but `initialDocumentTabRef`, which is itself stable, so one
  // instance held for the mount behaves exactly as a fresh object per render
  // did. The stable identity is the point: it lets every consumer here and in
  // `useDocumentIO` list a facade in its dependency array instead of
  // suppressing react-hooks/exhaustive-deps, and the arrays then never change.
  const documentTabFacadesRef = useRef({
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(tabs: DocumentTabSession[]) { useDocumentTabsStore.getState().publish(tabs); },
    },
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? initialDocumentTabRef.current!.id; },
      set current(activeTabId: string) { const state = useDocumentTabsStore.getState(); state.publish(state.tabs, activeTabId); },
    },
    tabTransitionRef: {
      get current() { return useDocumentTabsStore.getState().transitioning; },
      set current(transitioning: boolean) { useDocumentTabsStore.getState().setTransitioning(transitioning); },
    },
    tabOperationBusyRef: {
      get current() { return useDocumentTabsStore.getState().busy; },
      set current(busy: boolean) { useDocumentTabsStore.getState().setBusy(busy); },
    },
    /** Exact frozen transient authority accepted by reviewed spatial fill. */
    activeSpatialContentAwareFillLeaseRef: {
      get current() { return (useDocumentTabsStore.getState().automationLease as AutomationTransientDocumentLease | null); },
      set current(lease: AutomationTransientDocumentLease | null) { useDocumentTabsStore.getState().setAutomationLease(lease); },
    },
    /** Isolation capability is retained only for the exact leased transient tab. */
    activeSpatialDocumentIsolationRef: {
      get current() { return (useDocumentTabsStore.getState().automationIsolation as { lease: AutomationTransientDocumentLease; token: DocumentIsolationToken } | null); },
      set current(value: { lease: AutomationTransientDocumentLease; token: DocumentIsolationToken } | null) { useDocumentTabsStore.getState().setAutomationIsolation(value); },
    },
  });
  const {
    documentTabsRef,
    activeDocumentTabIdRef,
    tabTransitionRef,
    tabOperationBusyRef,
    activeSpatialContentAwareFillLeaseRef,
    activeSpatialDocumentIsolationRef,
  } = documentTabFacadesRef.current;
  const canvasInteractionState = useCanvasInteractionState();
  const {
    brushCursorRef,
    pressBlockedRef,
    brushRingHiddenRef,
    brushHudRef,
    altHeldRef,
    healStrokeRef,
    cloneAlignedOffsetRef,
    cloneRef,
    convolveRef,
    commitCropRef,
    guideDraft,
    guideDragRef,
    guideSnapMarksRef,
    rulerHover,
    interaction,
    interactionRef,
    layerPicker,
    liquifyRef,
    moveRef,
    moveHoverRef,
    selectionMoveRef,
    dragPreviewDocumentRef,
    pinchRef,
    quickMaskStrokeRef,
    smudgeRef,
    selectedGuideId,
    setGuideDraft,
    setInteraction,
    setLayerPicker,
    setSelectedGuideId,
    strokeRef,
    touchGesturePointerIdsRef,
    touchPointersRef,
    wandPreviewSelection,
  } = canvasInteractionState;
  // Dialog-owned provisional selection (Select ▸ Color Range). Kept private to
  // the canvas exactly like the wand's hover preview: it renders as provisional
  // marching ants and never becomes document.selection until the dialog submits.
  const [overlayPreviewSelection, setOverlayPreviewSelection] = useState<Selection | null>(null);
  const [overlayPreviewAlone, setOverlayPreviewAlone] = useState(false);
  const [subjectSelectionPreview, setSubjectSelectionPreview] = useState<Selection | null>(null);
  const backdropPreviewRef = useRef<{ source: EditorDocument; spec: BackdropReplacementPreviewSpec } | null>(null);
  const displayedOverlayPreview = subjectSelectionPreview ?? overlayPreviewSelection;
  const [historyScrubPreview, setHistoryScrubPreview] = useState<HistoryScrubPreview | null>(null);
  const [annotationPlacementActive, setAnnotationPlacementActive] = useState(false);
  const [openAnnotationId, setOpenAnnotationId] = useState<string | null>(null);
  const [pixelProvenancePlacementActive, setPixelProvenancePlacementActive] = useState(false);
  const [pixelProvenanceResult, setPixelProvenanceResult] = useState<PixelProvenanceResult | null>(null);
  const [pixelProvenanceInspector, setPixelProvenanceInspector] = useState<PixelProvenanceInspectorComponent | null>(null);
  const [pixelProvenanceInspectorUnavailable, setPixelProvenanceInspectorUnavailable] = useState(false);
  const [perfHud, setPerfHud] = useState<OptionalCanvasSurface | null>(null);
  const [perfHudUnavailable, setPerfHudUnavailable] = useState(false);
  const [perfHudAttempt, setPerfHudAttempt] = useState(0);
  const zoomReadoutControllerRef = useRef<((zoom: number) => void) | null>(null);
  const lastViewportActivityAtRef = useRef(-Infinity);
  const previousViewportRef = useRef<ContextViewportSample | null>(null);
  const toastIdRef = useRef(0);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const cancelIdleRetirementRef = useRef<() => void>(() => {});
  const dirtyRef = useRef(true);
  const dirtyObserverInstalledRef = useRef(false);
  if (!dirtyObserverInstalledRef.current) {
    dirtyObserverInstalledRef.current = true;
    installObservedDirtyRef(dirtyRef, () => scheduleRenderRef.current());
    installObservedPresenceRef(quickMaskStrokeRef, () => scheduleRenderRef.current());
  }
  const pendingPaintFlushRef = useRef<(() => void) | null>(null);
  const renderNowRef = useRef<((nowMs: number) => void) | null>(null);
  const lastPresentAtRef = useRef(0);
  const presentPaintFrameNow = useCallback(() => {
    if (dirtyRef.current || pendingPaintFlushRef.current) {
      renderNowRef.current?.(performance.now());
    }
  }, []);
  const schedulePaintFrameFlush = useCallback((flush: () => void) => {
    pendingPaintFlushRef.current = flush;
    scheduleRenderRef.current();
  }, []);
  // Mid-stroke quick-mask tint, cached per (selection identity, viewport,
  // canvas size, stroke session) and refreshed in place while a stroke is live.
  // Steady-state Quick Mask (no active stroke) renders on the GPU in
  // `presentFragmentShader` (`uMaskView == 3`); this cache retains its offscreen
  // canvas and ImageData across strokes until Quick Mask exits so starting a new
  // stroke reuses them without reallocating.
  const quickMaskTintRef = useRef<{
    key: {
      selection: Selection | null;
      zoom: number;
      panX: number;
      panY: number;
      width: number;
      height: number;
    };
    tint: QuickMaskTint | null;
    strokeSession: unknown;
    strokeRevision: number | null;
  } | null>(null);
  const layerBlendPreviewRef = useRef<LayerBlendPreview | null>(null);
  const layerBlendSessionRef = useRef<{
    token: object; document: WeakRef<EditorDocument>; epoch: number;
    layerIds: readonly string[]; onRetire: () => void;
  } | null>(null);
  const lookPresetPreviewRef = useRef<LookPresetPreview | null>(null);
  // CR1 — the one caller-neutral speculative-document lease. A ref alone
  // cannot truthfully drive the DOM attribute, the chip, or the live text, so
  // it is always updated together with the presentation state below.
  const transientDocumentPreviewRef = useRef<TransientDocumentPreview | null>(null);
  /**
   * CR7 Cut 0 — the GPU-side half of the lease above, and the *only* record of
   * what this view installed on the bridge speculatively. Why the plane exists
   * at all is stated on `previewTransientResources` in
   * `CanvasActionsContext.tsx`; `installed` is the id list a release is allowed
   * to touch: never a committed layer's, never a stranger's, never more than it
   * created.
   */
  const transientResourcePlaneRef = useRef<{
    ownerToken: string;
    leaseToken: string;
    /** The exact bridge object every entry was created against. */
    bridge: LayerResourceBridge;
    /** In install order; released in the exact inverse. */
    installed: readonly InstalledTransientResource[];
  } | null>(null);
  // Every lease gets a new presented-frame record so callers can distinguish
  // what the compositor displayed from an earlier draft.
  const presentedTransientFrameRef = useRef<DisplayedTransientFrameV1 | null>(null);
  const presentedTransientFrameSequenceRef = useRef(0);
  const presentedTransientFrameWaitersRef = useRef<readonly Readonly<{
    ownerToken: string;
    leaseToken: string;
    settle: (frame: DisplayedTransientFrameV1 | null) => void;
  }>[]>([]);
  const pendingDisplayedFrameCaptureRef = useRef<Readonly<{
    frame: DisplayedTransientFrameV1;
    scope: 'document' | 'rect';
    rect: { x: number; y: number; width: number; height: number } | null;
    maxEdge: number;
    isBounded: (pixels: { width: number; height: number; data: Uint8Array }) => boolean;
    settle: (pixels: { width: number; height: number; data: Uint8Array } | null) => void;
  }> | null>(null);
  const effectSoloPreviewRef = useRef<EffectSoloPreview | null>(null);
  const historyScrubPreviewRef = useRef<HistoryScrubPreview | null>(null);
  const historyScrubPreviewDocumentRef = useRef<EditorDocument | null>(null);
  const transientRenderRevisionRef = useRef(INITIAL_TRANSIENT_RENDER_REVISION);
  const renderHaltedRef = useRef(false);
  const transientGpuTrimmedCompositorRef = useRef<Compositor | null>(null);
  const transientGpuTrimControllerRef = useRef<TransientGpuTrimController | null>(null);
  const contextRestorePendingRef = useRef(false);
  const contextResourceOwnerRef = useRef<ResourceManager | null>(null);
  const resourceCheckpointRef = useRef<{
    capturedAt: number;
    signature: string;
    pagedSignature: string;
    snapshot: ResourceManagerSnapshot;
    /** The tabs the snapshot was captured under, so a stale checkpoint can still be resumed. */
    tabs: readonly DocumentTabSession[];
    activeTabId: string;
    savedSelections: unknown;
  } | null>(null);
  const contextRestoreNoticeRef = useRef<((message: string) => void) | null>(null);
  const maskViewOpen = useMaskViewStore((state) => state.mode !== null);
  useEffect(() => useMaskViewStore.subscribe(() => { dirtyRef.current = true; }), []);
  useEffect(() => useMaskTintStore.subscribe(() => { dirtyRef.current = true; }), []);
  useEffect(() => useCropSession.subscribe(() => { dirtyRef.current = true; }), []);
  const latestRef = useRef({
    document: useEditorStore.getState().document,
    effectDraft: useEditorStore.getState().effectDraft,
    adjustmentBefore: null as AdjustmentBeforePeek | null,
    viewport: useEditorStore.getState().viewport,
    canvasSize: useEditorStore.getState().canvasSize,
    compareEffectsEnabled: useEditorStore.getState().compareEffectsEnabled,
    compareEffectsPeek: useEditorStore.getState().compareEffectsPeek,
    compareEffectsSplit: useEditorStore.getState().compareEffectsSplit,
    channelView: useEditorStore.getState().channelView,
    channelTarget: useEditorStore.getState().channelTarget,
    quickMaskActive: useEditorStore.getState().quickMaskActive,
  });
  const {
    setActions: setCanvasActions,
    publishActionsView: publishCanvasActionsView,
    publishInlineTextStyle,
  } = useCanvasActionsRegistry();
  const commandRegistry = useEditorCommandRegistry();
  const document = useEditorStore((state) => state.document);
  const effectDraft = useEditorStore((state) => state.effectDraft);
  const dirty = useEditorStore((state) => state.dirty);
  const activeAtSavepoint = useDocumentTabsStore((state) => activeTabSavepointMatches({
    activeTabId: state.activeTabId ?? initialDocumentTabRef.current!.id,
    savedDocumentByTabId: state.savedDocumentByTabId,
  }, document));
  const history = useEditorStore((state) => state.history);
  const historyThumbnailCache = useEditorStore((state) => state.historyThumbnailCache);
  const historyThumbnailCaptureTarget = useEditorStore((state) => state.historyThumbnailCaptureTarget);
  const historyMemoryWarning = useEditorStore((state) => state.historyMemoryWarning);
  const dismissHistoryMemoryWarning = useEditorStore((state) => state.dismissHistoryMemoryWarning);
  const documentByteAdmissionWarning = useEditorStore((state) => state.documentByteAdmissionWarning);
  const dismissDocumentByteAdmissionWarning = useEditorStore((state) => state.dismissDocumentByteAdmissionWarning);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const themeMode = useEditorStore((state) => state.appearance.theme);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const activeTool = useEditorStore((state) => state.activeTool);
  const vectorSelection = useEditorStore((state) => state.vectorSelection);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showGuides = useEditorStore((state) => state.showGuides);
  const showAnnotations = useEditorStore((state) => state.showAnnotations);
  const snapToGuides = useEditorStore((state) => state.snapToGuides);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const channelView = useEditorStore((state) => state.channelView);
  const channelTarget = useEditorStore((state) => state.channelTarget);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const effectSoloTarget = useEditorStore((state) => state.effectSoloTarget);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const adjustmentBefore = useAdjustmentBeforePeek(document, selectedEffectId, compareEffectsPeek);
  const setCompareEffectsEnabled = useEditorStore((state) => state.setCompareEffectsEnabled);
  const setCompareEffectsPeek = useEditorStore((state) => state.setCompareEffectsPeek);
  const setCompareEffectsSplit = useEditorStore((state) => state.setCompareEffectsSplit);
  const setEffectSoloTarget = useEditorStore((state) => state.setEffectSoloTarget);
  const rememberRecentFile = useEditorStore((state) => state.rememberRecentFile);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const putRecentAsset = useLibraryStore((state) => state.putRecentAsset);
  // The immersive cull lightbox mounts as a full-bleed sibling of the hub when a
  // project requests it (the dynamic import of `@/ui/projects/CullMode` below).
  // Non-null ⇒ overlay is open.
  const cullRequest = useLibraryStore((state) => state.cullRequest);
  // The Hub and the always-mounted canvas workspace share the stage.
  // `document === null ⇒ hubOpen === true`
  // (the store enforces the invariant); document-opening paths leave it and the
  // last-tab close returns to it.
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const showPanels = useEditorStore((state) => state.showPanels);
  const zenMode = useEditorStore((state) => state.zenMode);
  const hubOpenTransitionFrame = useHubOpenTransitionFrame();
  const setViewport = useEditorStore((state) => state.setViewport);
  const zoomAtPoint = useEditorStore((state) => state.zoomAtPoint);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  // The tip whose outline the brush ring draws. A tip that turns with the stroke has no one angle, so it keeps the circle.
  const brushCursorTip = useEditorStore((state) => {
    const { tip, tipFollowDirection } = brushStampOptions(state.activeTool, state.toolOptions);
    return tip && !tipFollowDirection ? tip : null;
  });
  // Cmd/Ctrl+1 holds the detail under the pointer. A click on a menu or button has left the photo, so it has no pointer.
  const actualSize = useCallback(() => {
    const state = useEditorStore.getState();
    const pointer = canvasPointer();
    const { panX, panY, zoom } = state.viewport;
    if (pointer) state.actualSize(panX + (pointer.x + 0.5) * zoom, panY + (pointer.y + 0.5) * zoom);
    else state.actualSize();
  }, []);
  const resizeCanvasInStore = useEditorStore((state) => state.resizeCanvas);
  const addGuide = useEditorStore((state) => state.addGuide);
  const moveGuide = useEditorStore((state) => state.moveGuide);
  const deleteGuide = useEditorStore((state) => state.deleteGuide);
  const addAnnotation = useEditorStore((state) => state.addAnnotation);
  const moveAnnotation = useEditorStore((state) => state.moveAnnotation);
  const updateAnnotationText = useEditorStore((state) => state.updateAnnotationText);
  const deleteAnnotation = useEditorStore((state) => state.deleteAnnotation);
  const setCanvasSize = useEditorStore((state) => state.setCanvasSize);
  const setCursor = useEditorStore((state) => state.setCursor);
  const setResourceBridge = useEditorStore((state) => state.setResourceBridge);
  const setLayerThumbnails = useEditorStore((state) => state.setLayerThumbnails);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const cloneSource = useEditorStore((state) => state.cloneSource);
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const recordPickedColor = useEditorStore((state) => state.recordPickedColor);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const applySelection = useEditorStore((state) => state.applySelection);
  const selectNone = useEditorStore((state) => state.selectNone);
  const invertSelection = useEditorStore((state) => state.invertSelection);
  const previewDocument = useEditorStore((state) => state.previewDocument);
  const commitDocumentChange = useEditorStore((state) => state.commitDocumentChange);
  const commitCompletedResourceCommand = useEditorStore((state) => state.commitCompletedResourceCommand);
  const commitCompletedDocumentResourceCommand = useEditorStore((state) => state.commitCompletedDocumentResourceCommand);
  /**
   * Builds the retained tile pair for a completed region edit on a raster layer.
   * `unavailable` means the caller keeps its full-layer snapshot command.
   */
  const planLayerTileHistory = useCallback(
    (layerId: string, backupId: string, rect: PixelRegionRect | null, width: number, height: number): RegionTileHistoryPlan => {
      const bridge = useEditorStore.getState().resourceBridge;
      const capture = bridge?.captureDrawableTiles;

      if (!capture || !bridge?.restoreDrawableTilesChecked) {
        return { status: 'unavailable' };
      }

      const capturePair = bridge?.captureDrawableTilePair;
      return planRegionTileHistory(
        {
          captureTiles: (sourceId, rects) => capture(layerId, 'layer', sourceId, rects, { preferHalfFloat: true }),
          captureTilePair: capturePair
            ? (beforeId, afterId, rects) => capturePair(layerId, 'layer', beforeId, afterId, rects, { preferHalfFloat: true })
            : undefined,
        },
        backupId,
        layerId,
        rect,
        width,
        height,
      );
    },
    [],
  );
  /**
   * Publishes a completed raster edit as a checked tile-pair command — no GPU
   * snapshot is retained, and the typed arrays are released when the command
   * permanently leaves history.
   */
  const commitLayerTileCommand = useCallback(
    (label: string, layerId: string, diff: RegionTileDiff, options?: CompletedResourceCommandOptions) => {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId, kind: 'layer' },
        diff,
        () => useEditorStore.getState().resourceBridge,
      );
      const witness = commitCompletedResourceCommand(
        label,
        parts.redo,
        parts.undo,
        undefined,
        parts.memoryBytes,
        {
          ...options,
          disposeRetainedSnapshots: parts.dispose,
          spillController: parts.spill,
        },
      );
      const committed = useEditorStore.getState().document;
      if (witness && committed) {
        compositorRef.current?.adoptCachedCompositeRevision(committed);
      }
      return witness;
    },
    [commitCompletedResourceCommand],
  );
  const [engineError, setEngineError] = useState<EngineErrorState | null>(null);
  const [renderPrecision, setRenderPrecision] = useState<'float16' | 'uint8' | null>(null);
  // The store routes menu actions through this Canvas-owned transaction without
  // making the renderer or its checked resource API part of store authority.
  const manualDocumentGeometryRef = useRef<((operation: DocumentGeometryOperation) => void) | null>(null);
  const [canvasGeneration, setCanvasGeneration] = useState(0);
  const canvasGenerationRef = useRef(canvasGeneration);
  useEffect(() => {
    canvasGenerationRef.current = canvasGeneration;
    localSegmentationCaptureSequenceRef.current += 1;
    setLocalSegmentationSelection(null);
    setSamSelectionOpen(false);
    const review = removeBackgroundReview;
    if (review && !removeBackgroundReviewIsCurrent(review, document, canvasGeneration, useEditorStore.getState().resourceBridge)) setRemoveBackgroundReview(null);
  }, [canvasGeneration, document, removeBackgroundReview]);
  const [toasts, setToasts] = useState<EditorNotification[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<EditorNotification[]>([]);
  const [workBusyLabel, setBusyLabel] = useState<string | null>(null);
  const { outline: { selectionBoundary, drawMarchingAnts, advanceSelectionBoundary }, loading: selectionOutlineLoading, failed: selectionOutlineFailed, retry: retrySelectionOutline } = useSelectionOutline(Boolean(document?.selection?.bounds || wandPreviewSelection?.bounds || displayedOverlayPreview?.bounds));
  const openingLabel = useOpeningDocumentLabel();
  // The Hub shows its own opening photo.
  const busyLabel = workBusyLabel ?? (hubOpen ? null : openingLabel) ?? (selectionOutlineLoading ? selectionOutlineBusyLabel : null);
  const [lookPresetPreviewState, setLookPresetPreviewState] = useState<LookPresetPreviewSummary | null>(null);
  const [transientDocumentPreviewState, setTransientDocumentPreviewState] = useState<{
    leaseToken: string;
    visualLabel: string;
  } | null>(null);
  /**
   * One semantic sentence per accepted transition — never a rAF-bound string.
   * It is set once on admission and once on clear; setting the same sentence
   * twice renders the same text, which is the required deduplication. There is
   * deliberately no synchronous clear-then-set: React may batch the empty
   * commit away and swallow the announcement entirely.
   */
  const [transientDocumentPreviewAnnouncement, setTransientDocumentPreviewAnnouncement] = useState('');
  // MAGIC2 N4 — surfaces that step aside while a draft waits for Keep read this, not Ask's files.
  // A Keep's presentation hold keeps the draft's frame on screen, so it still counts as a draft on the photo.
  const presentationHeld = useCanvasPresentationHeld();
  const transientDocumentPreviewShowing = transientDocumentPreviewState !== null || presentationHeld;
  useEffect(() => {
    publishCanvasDraftPresence(transientDocumentPreviewShowing);
    return () => publishCanvasDraftPresence(false);
  }, [transientDocumentPreviewShowing]);
  // Frames skipped under a hold stay owed; the release presents the newest state at once.
  useEffect(() => subscribeCanvasPresentationHold(() => { if (!canvasPresentationHeld()) dirtyRef.current = true; }), []);
  const [effectSoloPreviewState, setEffectSoloPreviewState] = useState<EffectSoloPreviewSummary | null>(null);
  const [effectSoloAnnouncement, setEffectSoloAnnouncement] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState<ConfirmDiscardState | null>(null);
  const [closeDocumentRequest, setCloseDocumentRequest] = useState<CloseDocumentRequest | null>(null);
  const closeReviewDialogOpenRef = useRef(false);
  closeReviewDialogOpenRef.current = closeDocumentRequest !== null;
  const nativeCloseDialogOpen = useCallback(() => closeReviewDialogOpenRef.current, []);
  const documentTabs = useDocumentTabsStore((state) => state.tabs);
  const activeDocumentTabId = useDocumentTabsStore((state) => state.activeTabId ?? initialDocumentTabRef.current!.id);
  const documentTabsBusy = useDocumentTabsStore((state) => state.busy);

  // Opening/restoring a tab can await image decoding before document isolation
  // exists. Fence the entire editor chrome during that window so an already
  // open menu or keyboard command cannot mutate the captured source session.
  useEffect(() => {
    publishDocumentTabsBusyToEditorChrome(documentTabsBusy);
    if (!documentTabsBusy && dirtyRef.current) scheduleRenderRef.current();
  }, [documentTabsBusy]);

  useEffect(() => {
    const blockUserInputDuringTabTransition = (event: Event) => {
      if (
        !tabOperationBusyRef.current
        || isAutomationWorkspaceTarget(event.target)
        // R116: a modal confirmation opened by automation portals to document.body, a
        // sibling of the automation boundary. Its keys and clicks cannot reach the
        // isolated document (the dialog is modal and the editor keymap already yields
        // to it), so cancelling them only left a keyboard user unable to answer
        // Cancel Batch while a batch ran.
        || isLocalShortcutBoundary(event.target)
        || isLocalBlobDownloadActivation(event)
      ) {
        return;
      }
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
    };
    const blockedEvents = [
      'beforeinput',
      'click',
      'contextmenu',
      'drop',
      'keydown',
      'paste',
      'pointerdown',
    ] as const;
    for (const eventName of blockedEvents) {
      globalThis.window.addEventListener(
        eventName,
        blockUserInputDuringTabTransition,
        true,
      );
    }
    return () => {
      for (const eventName of blockedEvents) {
        globalThis.window.removeEventListener(
          eventName,
          blockUserInputDuringTabTransition,
          true,
        );
      }
    };
  }, [tabOperationBusyRef]);
  const recoverySuccessObserverRef = useRef<((session: StoredSession) => void) | null>(null);
  const [archiveImportResult, setArchiveImportResult] = useState<{
    added: number;
    projectId: string;
    projectName: string;
    details: RestoredProjectDetails;
    skipped: ArchiveResultItem[];
    /** True when the import stopped early because storage ran out. */
    stopped?: boolean;
    sourceFile?: File;
  } | null>(null);
  const [archiveImportProgress, setArchiveImportProgress] = useState<ProjectRestoreProgress | null>(null);
  const [confirmDeleteEmptyImport, setConfirmDeleteEmptyImport] = useState(false);
  const refuseInlineTextStyle = useCallback((reason: TextRunFormatFailure) => inlineTextToastRef.current(textStyleRefusalMessage(reason), 'error'), []);
  const [inlineTextEdit, setInlineTextEditState] = useState<InlineTextEditState | null>(null);
  const [inlineTextEditVersion, setInlineTextEditVersion] = useState(0);
  const [inlineTextActionsSize, setInlineTextActionsSize] = useState({ height: 36, width: 230 });
  const showPerfHud = useEditorStore((state) => state.showPerfHud);
  useEffect(() => {
    if (!showPerfHud || perfHud || perfHudUnavailable) return;
    let active = true;
    void import('./overlay/PerfHud').then(
      (module) => { if (active) setPerfHud(() => module.PerfHud); },
      () => { if (active) setPerfHudUnavailable(true); },
    );
    return () => { active = false; };
  }, [perfHud, perfHudAttempt, perfHudUnavailable, showPerfHud]);
  const inlineTextEditRef = useRef<InlineTextEditState | null>(null);
  const inlineTextVisibilityTargetRef = useRef<InlineTextVisibilityTarget | null>(null);
  const setInlineTextEdit = useCallback((next: SetStateAction<InlineTextEditState | null>) => {
    const resolved = typeof next === 'function'
      ? next(inlineTextEditRef.current)
      : next;
    if (resolved === null) {
      inlineTextVisibilityTargetRef.current = null;
      dirtyRef.current = true;
    }
    // Keep an imperative witness in sync before React schedules the render.
    // A document transition may already be queued behind the automation Web
    // Lock, so its eventual post-lock check cannot rely on an older closure.
    inlineTextEditRef.current = resolved;
    if (resolved === null) inlineTextDraftSessionRef.current = null;
    setInlineTextEditState(resolved);
  }, []);
  const inlineTextBox = useInlineTextBox({
    editRef: inlineTextEditRef, inputRef: inlineTextAreaRef, sessionRef: inlineTextDraftSessionRef, setEdit: setInlineTextEdit,
    onStyleRefused: refuseInlineTextStyle,
  });
  const sourceDocumentDraftIsActive = useCallback((): boolean => {
    const state = useEditorStore.getState();
    return inlineTextEditRef.current !== null || sourceDocumentDraftBlocksTransientDocument({
      move: moveRef.current !== null,
      transform: interactionRef.current?.type === 'transform',
      opacityDraft: state.opacityDraft !== null,
      effectDraft: state.effectDraft !== null,
    });
  }, [interactionRef, moveRef]);
  const sourceDocumentEditIsActive = useCallback((): boolean => (
    sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)
    || healStrokeRef.current !== null
    || convolveRef.current !== null
    || smudgeRef.current !== null
    || quickMaskStrokeRef.current !== null
    || guideDragRef.current !== null
    // All remaining pointer-driven tools retain a preview, draft, or a
    // deferred commit until their pointerup/cancel path settles. Saving or a
    // document transition here could serialize a pre-commit model after its
    // pixels have already changed.
    || interactionRef.current !== null
    || moveRef.current !== null
    || sourceDocumentDraftIsActive()
  ), [healStrokeRef, cloneRef, convolveRef, guideDragRef, interactionRef, liquifyRef, moveRef, quickMaskStrokeRef, smudgeRef, sourceDocumentDraftIsActive, strokeRef]);

  const guideWorkflowEditIsActive = useCallback((): boolean => (
    sourceDocumentEditIsActive()
    || layerBlendPreviewRef.current !== null
    || lookPresetPreviewRef.current !== null
    || transientDocumentPreviewRef.current !== null
    || effectSoloPreviewRef.current !== null
    || historyScrubPreviewRef.current !== null
  ), [sourceDocumentEditIsActive]);

  const commitDocumentTabState = useCallback((tabs: DocumentTabSession[], activeTabId = activeDocumentTabIdRef.current) => {
    useDocumentTabsStore.getState().publish(tabs, activeTabId);
  }, [activeDocumentTabIdRef]);

  useLayoutEffect(() => {
    latestRef.current = {
      document,
      effectDraft,
      adjustmentBefore,
      viewport,
      canvasSize,
      compareEffectsEnabled,
      compareEffectsPeek,
      compareEffectsSplit,
      channelView,
      channelTarget,
      quickMaskActive,
    };
    dirtyRef.current = true;
    // The on-demand render loop only redraws when `dirtyRef` is set, so a channel or Quick Mask
    // toggle that reached the store but not this effect would appear to do nothing until some
    // unrelated edit dirtied the canvas.
  }, [adjustmentBefore, canvasSize, channelTarget, channelView, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, document, effectDraft, quickMaskActive, viewport]);

  const renderCropAngle = interaction?.type === 'crop' ? (interaction.angle ?? 0) : 0;
  const renderResizingLayerId = interaction?.type === 'transform'
    && interaction.mode !== 'rotate'
    && interaction.mode !== 'quad-move'
    ? interaction.set?.memberIds ?? interaction.layerId
    : null;
  const previousRenderInteractionRef = useRef<{ cropAngle: number; resizingLayerId: string | readonly string[] | null }>({
    cropAngle: renderCropAngle,
    resizingLayerId: renderResizingLayerId,
  });
  useLayoutEffect(() => {
    const previous = previousRenderInteractionRef.current;
    if (
      previous.cropAngle !== renderCropAngle
      || (previous.resizingLayerId !== null && renderResizingLayerId === null)
    ) {
      dirtyRef.current = true;
    }
    previousRenderInteractionRef.current = {
      cropAngle: renderCropAngle,
      resizingLayerId: renderResizingLayerId,
    };
  }, [renderCropAngle, renderResizingLayerId]);

  useEffect(() => {
    if (hubOpen || !document) {
      clearHubOpenTransitionFrame();
    }
  }, [document, hubOpen]);

  // History can return to the exact object captured by a completed save. That
  // object identity—not its id/revision—is the savepoint, because divergent
  // branches may reuse both values. Keep editor-owned dirty affordances (title
  // and beforeunload) aligned with the tab authority in the same render turn.
  useEffect(() => {
    if (dirty && activeAtSavepoint) {
      useEditorStore.getState().markDocumentSaved();
    }
  }, [activeAtSavepoint, dirty]);

  // Hydrate the Home & Library cache once on mount so the recents cards can show
  // thumbnails and reopen from captured handles. Best-effort — a failure just
  // leaves the localStorage MRU (name/kind/time) rendering without thumbnails.
  useEffect(() => {
    void useLibraryStore.getState().hydrateLibrary();
    return subscribeLibraryProjectRefresh();
  }, []);

  useActiveDocumentTabSync({
    document, dirty, history, savedProjectName,
    activeDocumentTabIdRef, documentTabsRef, tabTransitionRef, commitDocumentTabState,
  });

  useEffect(() => {
    if (!inlineTextEdit) {
      return;
    }

    const layer = inlineTextEdit.newLayer ?? findLayerById(document?.layers, inlineTextEdit.layerId) ?? null;

    if ((inlineTextEdit.newLayer ? inlineTextEdit.documentId : inlineTextVisibilityTargetRef.current?.documentId) !== document?.id) {
      inlineTextToastRef.current(textDraftClosedMessage, 'error');
      setInlineTextEdit(null);
      return;
    }

    if (!layer?.text) {
      inlineTextToastRef.current(textDraftClosedMessage, 'error');
      setInlineTextEdit(null);
      return;
    }

    if (!inlineTextEdit.newLayer && document && layerHasLockedAncestry(document, layer)) {
      const noticeKey = `${document?.id ?? 'none'}:${layer.id}`;
      if (inlineTextLockNoticeRef.current !== noticeKey) {
        inlineTextLockNoticeRef.current = noticeKey;
        inlineTextToastRef.current(lockedTextDraftRetainedMessage(layer.name, !layer.locked), 'info', 'inline-text-locked-draft');
      }
      return;
    }

    inlineTextLockNoticeRef.current = null;
  }, [document, inlineTextEdit, setInlineTextEdit]);

  useLayoutEffect(() => {
    const actions = inlineTextActionsRef.current;
    if (!actions) return;
    const measure = () => {
      const rect = actions.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setInlineTextActionsSize((current) => current.width === rect.width && current.height === rect.height
        ? current : { height: rect.height, width: rect.width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(actions);
    return () => observer.disconnect();
  }, [inlineTextEdit, viewport.zoom]);

  useInlineTextStylePublication({ edit: inlineTextEdit, inputRef: inlineTextAreaRef, publish: publishInlineTextStyle });

  useEffect(() => {
    if (compareEffectsPeek) {
      return undefined;
    }

    if (!compareEffectsEnabled) {
      restoreComparisonDividerFocusRef.current = false;
      return undefined;
    }

    if (!restoreComparisonDividerFocusRef.current) {
      return undefined;
    }

    const frame = window.requestAnimationFrame(() => {
      comparisonDividerRef.current?.focus({ preventScroll: true });
      restoreComparisonDividerFocusRef.current = false;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [compareEffectsEnabled, compareEffectsPeek]);

  const updateEffectComparisonSplitFromClientX = useCallback((clientX: number) => {
    const container = containerRef.current;
    const state = useEditorStore.getState();

    if (!container || !state.document) {
      return;
    }

    const localX = clientX - container.getBoundingClientRect().left;
    state.setCompareEffectsSplit(effectComparisonSplitFromPointer(
      localX,
      state.viewport.panX,
      state.document.width * state.viewport.zoom,
      state.compareEffectsSplit,
    ));
  }, []);

  /**
   * CR3 — drops the presented-frame record for one lease and settles everything
   * that was waiting on it. A waiter gets `null`, a queued readback gets `null`:
   * an unproven frame is never approximated with the committed document.
   */
  const forgetPresentedTransientFrame = useCallback((leaseToken: string) => {
    const presented = presentedTransientFrameRef.current;
    if (presented && presented.leaseToken === leaseToken) presentedTransientFrameRef.current = null;
    const pending = pendingDisplayedFrameCaptureRef.current;
    if (pending && pending.frame.leaseToken === leaseToken) {
      pendingDisplayedFrameCaptureRef.current = null;
      pending.settle(null);
    }
    const waiters = presentedTransientFrameWaitersRef.current;
    if (waiters.length === 0) return;
    presentedTransientFrameWaitersRef.current = waiters.filter(
      (waiter) => waiter.leaseToken !== leaseToken,
    );
    for (const waiter of waiters) if (waiter.leaseToken === leaseToken) waiter.settle(null);
  }, []);

  /**
   * A180 — a renderer that has stopped being usable cannot retain any
   * displayed-frame capability. Detach every externally-settling slot before
   * invoking callbacks: a callback may synchronously inspect the canvas, but
   * it must only ever see the revoked protocol.
   */
  const revokeAllDisplayedTransientFrames = useCallback(() => {
    presentedTransientFrameRef.current = null;
    const pending = pendingDisplayedFrameCaptureRef.current;
    pendingDisplayedFrameCaptureRef.current = null;
    const waiters = presentedTransientFrameWaitersRef.current;
    presentedTransientFrameWaitersRef.current = [];
    if (pending) pending.settle(null);
    for (const waiter of waiters) waiter.settle(null);
  }, []);

  /**
   * CR3 — called from inside the render callback, immediately after
   * `compositor.render` returns for a speculative frame.
   *
   * Two jobs, both of which have to happen here and nowhere else:
   *
   * 1. Record that this exact lease was **presented**. One frozen record per
   *    lease, not per tick: a repaint of the same frame must not invalidate a
   *    readback token a caller is already holding.
   * 2. Service a queued one-shot readback. `captureCompositeSample` reuses the
   *    accumulator that was just presented only because we are still in the
   *    same call stack as the render that produced it; deferring this by even
   *    one task would let it composite a merely *associated* document instead.
   */
  const notePresentedTransientFrame = useCallback((
    preview: TransientDocumentPreview,
    renderedDocument: EditorDocument,
    compositor: Compositor,
  ) => {
    const current = presentedTransientFrameRef.current;
    if (!current || current.leaseToken !== preview.leaseToken) {
      presentedTransientFrameSequenceRef.current += 1;
      const presented: DisplayedTransientFrameV1 = Object.freeze({
        // A fresh frozen object per lease. Identity is the proof: an ABA
        // presentation carrying the same tokens is still a different frame.
        lease: Object.freeze({}),
        ownerToken: preview.ownerToken,
        leaseToken: preview.leaseToken,
        frameSequence: presentedTransientFrameSequenceRef.current,
        documentId: preview.documentId,
        sourceRevision: preview.baseRevision,
        transientRenderRevision: preview.renderRevision,
      });
      presentedTransientFrameRef.current = presented;
      const waiters = presentedTransientFrameWaitersRef.current;
      if (waiters.length > 0) {
        presentedTransientFrameWaitersRef.current = waiters.filter(
          (waiter) => waiter.leaseToken !== preview.leaseToken,
        );
        for (const waiter of waiters) {
          if (waiter.leaseToken === preview.leaseToken && waiter.ownerToken === preview.ownerToken) {
            waiter.settle(presented);
          }
        }
      }
    }
    const pending = pendingDisplayedFrameCaptureRef.current;
    if (!pending) return;
    const live = presentedTransientFrameRef.current;
    if (!live || pending.frame.lease !== live.lease) return;
    pendingDisplayedFrameCaptureRef.current = null;
    try {
      const sampled = readPixelOnlyDocumentOutput(
        'agent-observation-preview',
        renderedDocument,
        (target) => preview.presentation.previewAtViewport
          ? compositor.captureDraftPreviewSample(pending.maxEdge, pending.scope === 'rect' ? pending.rect ?? undefined : undefined)
          : (pending.scope === 'rect' && pending.rect
          ? compositor.captureCompositeRectSample(target, pending.rect, 65_536)
          : compositor.captureCompositeSample(target, pending.maxEdge)),
      );
      pending.settle(pending.isBounded(sampled) ? sampled : null);
    } catch {
      pending.settle(null);
    }
  }, []);

  /**
   * CR7 Cut 0 — frees every entry the plane installed, and only those.
   *
   * Release is the exact inverse of install, in reverse order, against the
   * exact bridge the entries were created on. A bridge that has since rotated
   * does not hold them — its ids mean something else, or nothing — so the list
   * is dropped rather than replayed onto it. Nothing here writes the store,
   * History, or a receipt; the whole plane is compositor input.
   */
  const releaseTransientResourcePlane = useCallback((): boolean => {
    const current = transientResourcePlaneRef.current;
    if (!current) return false;
    // Null first: a bridge call that throws must not leave a plane the next
    // install would refuse as already-present.
    transientResourcePlaneRef.current = null;
    const bridge = useEditorStore.getState().resourceBridge;
    if (bridge === current.bridge) {
      releaseTransientResources(bridge, current.installed);
    }
    dirtyRef.current = true;
    return true;
  }, []);

  /**
   * CR1 — ends the active speculative frame. Both tokens must match a live
   * lease: an owner token alone would let a StrictMode cleanup holding the
   * previous lease clear the frame a re-admission just installed.
   */
  const clearTransientDocumentPreview = useCallback((
    ownerToken: string,
    leaseToken: string,
    reason: TransientDocumentPreviewClearReason,
  ): boolean => {
    const current = transientDocumentPreviewRef.current;
    if (!transientDocumentPreviewMatchesLease(current, ownerToken, leaseToken)) return false;
    const cleared = current!;
    // Null the ref before notifying: a re-entrant owner must never observe the
    // lease it is being told has ended.
    transientDocumentPreviewRef.current = null;
    // CR7 Cut 0 — the plane exists only for the life of this lease, so every
    // CR1 clear reason (owner-cleared, source drift, replacement, renderer
    // loss, canvas-generation change, unmount) frees it through this one line.
    if (transientResourcePlaneRef.current?.leaseToken === leaseToken) releaseTransientResourcePlane();
    // CR3 — the frame these pixels proved is gone with them. Everything waiting
    // on it settles as unproven; nothing falls back to the committed document.
    forgetPresentedTransientFrame(leaseToken);
    setTransientDocumentPreviewState(null);
    useEditorStore.getState().resourceBridge?.invalidateEffectCaches([...cleared.affectedEffectNodeIds]);
    dirtyRef.current = true;
    setTransientDocumentPreviewAnnouncement(cleared.presentation.announceCleared);
    try {
      cleared.onCleared?.(reason);
    } catch {
      // A presentation observer cannot keep a cleared frame alive.
    }
    return true;
  }, [forgetPresentedTransientFrame, releaseTransientResourcePlane]);

  /** Canvas-owned revocation: drift, replacement, renderer loss, teardown. */
  const clearActiveTransientDocumentPreview = useCallback((reason: TransientDocumentPreviewClearReason): boolean => {
    const current = transientDocumentPreviewRef.current;
    return current ? clearTransientDocumentPreview(current.ownerToken, current.leaseToken, reason) : false;
  }, [clearTransientDocumentPreview]);

  const clearLookPresetPreview = useCallback((guard?: { layerId: string; presetId: string }) => {
    const currentPreview = lookPresetPreviewRef.current;

    if (
      !currentPreview
      || (guard && (currentPreview.layerId !== guard.layerId || currentPreview.presetId !== guard.presetId))
    ) {
      return false;
    }

    useEditorStore.getState().resourceBridge?.invalidateEffectCaches(
      currentPreview.nodes.map((node) => node.id),
    );
    lookPresetPreviewRef.current = null;
    setLookPresetPreviewState(null);
    dirtyRef.current = true;
    return true;
  }, []);

  const clearEffectSoloPreview = useCallback((announce = true) => {
    const currentPreview = effectSoloPreviewRef.current;

    if (!currentPreview) {
      return false;
    }

    effectSoloPreviewRef.current = null;
    setEffectSoloPreviewState(null);
    if (announce) {
      setEffectSoloAnnouncement(
        currentPreview.nodeLabel + ' solo preview ended. Full effect stack restored.',
      );
    }
    dirtyRef.current = true;
    return true;
  }, []);

  const clearLayerBlendSession = useCallback((notify = true) => {
    const session = layerBlendSessionRef.current;
    layerBlendSessionRef.current = null;
    if (layerBlendPreviewRef.current) {
      layerBlendPreviewRef.current = null;
      dirtyRef.current = true;
    }
    try { if (notify) session?.onRetire(); }
    catch { /* Presentation teardown cannot block the incoming preview. */ }
  }, []);

  const activateEffectSoloPreview = useCallback((target: EffectSoloTarget, updateStore: boolean) => {
    const editorState = useEditorStore.getState();
    const currentDocument = editorState.document;

    if (!currentDocument || editorState.selectedEffectId !== target.nodeId) {
      return false;
    }

    const currentPreview = effectSoloPreviewRef.current;
    if (effectSoloPreviewMatches(currentPreview, currentDocument, target)) {
      if (updateStore) {
        setEffectSoloTarget(target);
      }
      return true;
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const nextPreview = createEffectSoloPreview(currentDocument, target, renderRevision);

    if (!nextPreview) {
      return false;
    }

    clearLookPresetPreview();
    clearLayerBlendSession();
    transientRenderRevisionRef.current = renderRevision;
    effectSoloPreviewRef.current = nextPreview;
    const summary = effectSoloPreviewSummary(nextPreview);
    setEffectSoloPreviewState(summary);
    const layerName = findLayerById(currentDocument.layers, target.layerId)?.name ?? 'active layer';
    const bypassedCopy = nextPreview.bypassedEnabledCount === 0
      ? 'no sibling effect nodes are changed'
      : nextPreview.bypassedEnabledCount === 1
        ? '1 other effect node is temporarily bypassed'
        : nextPreview.bypassedEnabledCount.toString() + ' other effect nodes are temporarily bypassed';
    setEffectSoloAnnouncement(
      'Soloing ' + nextPreview.nodeLabel + '. '
      + (nextPreview.targetWasEnabled
        ? bypassedCopy.charAt(0).toUpperCase() + bypassedCopy.slice(1) + '. '
        : nextPreview.nodeLabel + ' is temporarily enabled; ' + bypassedCopy + '. ')
      + 'No document or history change. Press Esc to restore the full stack on ' + layerName + '.',
    );
    dirtyRef.current = true;

    if (updateStore) {
      setEffectSoloTarget(target);
    }

    return true;
  }, [clearLayerBlendSession, clearLookPresetPreview, setEffectSoloTarget]);

  const previewEffectSolo = useCallback((target: EffectSoloTarget | null): boolean => {
    if (target === null) {
      setEffectSoloTarget(null);
      return clearEffectSoloPreview();
    }

    return activateEffectSoloPreview(target, true);
  }, [activateEffectSoloPreview, clearEffectSoloPreview, setEffectSoloTarget]);

  const blendExplorationWorkAvailable = useCallback((): boolean => (
    !sourceDocumentEditIsActive() && !renderHaltedRef.current
    && !!compositorRef.current && !compositorRef.current.isContextLost()
    && !tabTransitionRef.current && !wholeLayerWorkerHostRef.current?.busy
    && contentAwareScaleOperationRef.current === null && deferHeavyWorkRef.current.size === 0
  ), [sourceDocumentEditIsActive, tabTransitionRef]);

  const blendExplorationAvailable = useCallback((): boolean => {
    const state = useEditorStore.getState();
    return !!state.document && !state.hubOpen && !state.quickMaskActive
      && !state.compareEffectsEnabled && !state.compareEffectsPeek
      && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
      && !state.studioPublicationTransitionQuarantine && !state.effectSoloTarget
      && blendExplorationWorkAvailable() && !lookPresetPreviewRef.current
      && !effectSoloPreviewRef.current && !transientDocumentPreviewRef.current
      && !historyScrubPreviewRef.current;
  }, [blendExplorationWorkAvailable]);

  const previewLayerBlendMode = useCallback((request: LayerBlendModePreviewRequest): boolean => {
    const session = layerBlendSessionRef.current;
    if (request.kind === 'end') {
      if (session?.token !== request.token) return false;
      clearLayerBlendSession(false);
      return true;
    }
    const state = useEditorStore.getState();
    if (request.kind === 'begin') {
      if (session || !blendExplorationAvailable() || state.document !== request.document
        || state.documentReplacementEpoch !== request.epoch || !state.activeLayerId
        || request.document.activeLayerId !== state.activeLayerId
        || request.layerIds.length === 0 || !request.layerIds.includes(state.activeLayerId)
        || new Set(request.layerIds).size !== request.layerIds.length
        || request.layerIds.some((id) => !state.selectedLayerIds.includes(id)
          || !findLayerById(request.document.layers, id)
          || findLayerById(request.document.layers, id)?.type === 'adjustment')
        || request.layerIds.length !== state.selectedLayerIds.length) return false;
      layerBlendSessionRef.current = {
        token: request.token, document: new WeakRef(request.document), epoch: request.epoch,
        layerIds: request.layerIds, onRetire: request.onRetire,
      };
      return true;
    }
    if (!session || session.token !== request.token) return false;
    if (!blendExplorationAvailable() || state.document !== session.document.deref()
      || state.documentReplacementEpoch !== session.epoch) {
      clearLayerBlendSession();
      return false;
    }
    if (request.kind === 'current') return true;
    const currentDocument = state.document;
    if (!currentDocument) return false;
    if (request.blendMode === 'pass-through'
      && session.layerIds.some((id) => findLayerById(currentDocument.layers, id)?.type !== 'group')) {
      clearLayerBlendSession();
      return false;
    }
    const currentPreview = layerBlendPreviewRef.current;
    if (request.blendMode === null) {
      if (currentPreview) { layerBlendPreviewRef.current = null; dirtyRef.current = true; }
      return true;
    }
    if (layerBlendPreviewMatches(currentPreview, currentDocument, session.layerIds, request.blendMode)) return true;
    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const nextPreview = createLayerBlendPreview(currentDocument, session.layerIds, request.blendMode, renderRevision);
    if (nextPreview) transientRenderRevisionRef.current = renderRevision;
    layerBlendPreviewRef.current = nextPreview;
    dirtyRef.current = true;
    return true;
  }, [blendExplorationAvailable, clearLayerBlendSession]);

  // Built-in looks fit themselves to the open photograph. Fetch that analysis
  // when a document opens, so it is ready before a look can be chosen.
  const lookPhotoDocumentId = document?.id ?? null;
  useEffect(() => {
    if (lookPhotoDocumentId) void loadLookPhotoAdaptation().catch(() => undefined);
  }, [lookPhotoDocumentId]);

  const previewLookPreset = useCallback((request: LookPresetPreviewRequest): boolean => {
    if (request.kind === 'clear') {
      return clearLookPresetPreview();
    }

    if (request.kind === 'hide') {
      return clearLookPresetPreview({ layerId: request.layerId, presetId: request.presetId });
    }

    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return false;
    }

    const currentPreview = lookPresetPreviewRef.current;
    if (lookPresetPreviewMatches(currentPreview, currentDocument, request.layerId, request.preset, request.strength)) {
      return true;
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const nextPreview = createLookPresetPreview(
      currentDocument,
      request.layerId,
      request.preset,
      renderRevision,
      measureLookPhoto(() => useEditorStore.getState().resourceBridge?.captureCompositeSample(256)),
      request.strength,
    );

    if (!nextPreview) {
      clearLookPresetPreview({ layerId: request.layerId, presetId: request.preset.id });
      return false;
    }

    setEffectSoloTarget(null);
    clearEffectSoloPreview();
    clearLookPresetPreview();
    clearActiveTransientDocumentPreview('replaced');
    clearLayerBlendSession();
    transientRenderRevisionRef.current = renderRevision;
    lookPresetPreviewRef.current = nextPreview;
    setLookPresetPreviewState(lookPresetPreviewSummary(nextPreview));
    dirtyRef.current = true;
    return true;
  }, [clearActiveTransientDocumentPreview, clearEffectSoloPreview, clearLayerBlendSession, clearLookPresetPreview, setEffectSoloTarget]);

  /**
   * CR1 — the one neutral speculative-document action. The caller supplies an
   * already-derived after-shape and its exact source object; the Canvas mints
   * the lease, allocates the transient render revision, owns the fence, and
   * returns a closed code. Nothing here writes the store, History, a receipt,
   * or any authority record, and nothing here knows what produced the shape.
   */
  const previewTransientDocument = useCallback((request: TransientDocumentPreviewRequest): TransientDocumentPreviewActionResult => {
    if (request.kind === 'clear') {
      if (!transientDocumentPreviewRef.current) return { code: 'cleared' };
      return clearTransientDocumentPreview(request.ownerToken, request.leaseToken, 'owner-cleared')
        ? { code: 'cleared' }
        : { code: 'stale' };
    }

    const compositor = compositorRef.current;
    if (!compositor || compositor.isContextLost()) {
      clearActiveTransientDocumentPreview('renderer-unavailable');
      clearLayerBlendSession();
      return { code: 'unavailable' };
    }

    const state = useEditorStore.getState();
    // The draft yields to History and Before/After because those views
    // already show a different version of the photo.
    if (historyScrubPreviewRef.current || state.compareEffectsEnabled || state.compareEffectsPeek) {
      return { code: 'occupied' };
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const leaseToken = createId('canvas-transient-preview');
    const next = createTransientDocumentPreview(state.document, request, leaseToken, renderRevision);
    if (!next) return { code: 'stale' };

    // One visible speculative source. Every manual audition yields first,
    // through its own cleanup path so its caches go too.
    setEffectSoloTarget(null);
    clearEffectSoloPreview(false);
    clearLookPresetPreview();
    clearLayerBlendSession();
    clearActiveTransientDocumentPreview('replaced');
    // Effect update/toggle/remove reuse a committed node id with different
    // semantics, so cleanup cannot be limited to freshly minted ids: the
    // affected caches are dropped before the first speculative render too.
    state.resourceBridge?.invalidateEffectCaches([...next.affectedEffectNodeIds]);
    transientRenderRevisionRef.current = renderRevision;
    transientDocumentPreviewRef.current = next;
    setTransientDocumentPreviewState({ leaseToken, visualLabel: next.presentation.visualLabel });
    setTransientDocumentPreviewAnnouncement(next.presentation.announceShown);
    // Two preview sentences must never describe different pixels at once.
    setEffectSoloAnnouncement('');
    dirtyRef.current = true;
    return { code: 'shown', leaseToken };
  }, [
    clearActiveTransientDocumentPreview,
    clearEffectSoloPreview,
    clearLookPresetPreview,
    clearTransientDocumentPreview,
    clearLayerBlendSession,
    setEffectSoloTarget,
  ]);

  /**
   * CR7 Cut 0 — installs the GPU entries one speculative frame needs, or
   * refuses. The contract — callable only between a `previewTransientDocument`
   * show and its clear against that exact lease, never a store write, never an
   * id the committed document names, never outliving its lease — is stated on
   * `previewTransientResources` in `CanvasActionsContext.tsx`.
   *
   * Here it is enforced rather than described: this body reaches the bridge and
   * the ref above and nothing else, `planTransientResources` refuses a
   * committed id before the first bridge call, and CR1's own clear path
   * releases the one plane.
   */
  const previewTransientResources = useCallback((
    request: TransientResourcePlaneRequestV1 | TransientResourcePlaneReleaseRequestV1,
  ): TransientResourcePlaneResultV1 => {
    // `kind` exists on the release shape alone, which is what makes the union
    // discriminable without a redundant tag on the install request.
    if ('kind' in request) {
      const installedPlane = transientResourcePlaneRef.current;
      if (!installedPlane) return { code: 'released' };
      // A superseded lease may not release the plane a re-admission installed.
      if (!transientResourcePlaneMatchesLease(installedPlane, request.ownerToken, request.leaseToken)) {
        return { code: 'stale' };
      }
      releaseTransientResourcePlane();
      return { code: 'released' };
    }

    const preview = transientDocumentPreviewRef.current;
    // The plane is keyed to CR1's lease, not to the caller's word for it.
    if (!transientDocumentPreviewMatchesLease(preview, request.ownerToken, request.leaseToken)) {
      return { code: 'stale' };
    }
    // Exactly one plane. A second install without an intervening release would
    // leave two id lists claiming the same bridge entries.
    if (transientResourcePlaneRef.current) return { code: 'stale' };

    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) return { code: 'unavailable' };

    const lease = preview!;
    const planned = planTransientResources(lease.previewDocument, lease.sourceDocument, request);
    // Nothing has been created yet: a rejected request costs the bridge zero
    // calls, which is what makes "never a committed id" a refusal rather than
    // a repair.
    if (!planned) return { code: 'rejected' };

    const compositor = compositorRef.current;
    if (!compositor || compositor.isContextLost()) return { code: 'unavailable' };
    const installed = installTransientResources({
      bridge,
      resources: planned,
      findLayer: id => findLayerById(lease.previewDocument.layers, id),
      resourceAbsent: id => compositor.layerResourceAbsent(id),
      isCurrent: () => useEditorStore.getState().resourceBridge === bridge
        && compositorRef.current === compositor && !compositor.isContextLost()
        && transientDocumentPreviewRef.current === lease,
    });
    if (!installed) return { code: 'unavailable' };

    transientResourcePlaneRef.current = {
      ownerToken: request.ownerToken,
      leaseToken: request.leaseToken,
      bridge,
      installed: Object.freeze([...installed]),
    };
    dirtyRef.current = true;
    return { code: 'installed', installedLayerIds: Object.freeze(installed.map((entry) => entry.layerId)) };
  }, [releaseTransientResourcePlane]);

  /**
   * CR3 — resolves once the compositor has actually presented the frame this
   * exact lease describes, or `null` if the lease ends first.
   *
   * "Actually presented" is the whole point: a caller must never be able to
   * approve, or read back, a frame that was only *requested*.
   */
  const awaitDisplayedTransientFrame = useCallback((
    ownerToken: string,
    leaseToken: string,
  ): Promise<DisplayedTransientFrameV1 | null> => {
    if (!isCompositeChannelView(useEditorStore.getState().channelView)) return Promise.resolve(null);
    const compositor = compositorRef.current;
    if (!compositor || renderHaltedRef.current || compositor.isContextLost()) {
      revokeAllDisplayedTransientFrames();
      clearActiveTransientDocumentPreview('renderer-unavailable');
      return Promise.resolve(null);
    }
    const presented = presentedTransientFrameRef.current;
    if (presented && presented.ownerToken === ownerToken && presented.leaseToken === leaseToken) {
      return Promise.resolve(presented);
    }
    const live = transientDocumentPreviewRef.current;
    if (!live || live.ownerToken !== ownerToken || live.leaseToken !== leaseToken) {
      return Promise.resolve(null);
    }
    dirtyRef.current = true;
    return new Promise((resolve) => {
      presentedTransientFrameWaitersRef.current = [
        ...presentedTransientFrameWaitersRef.current,
        { ownerToken, leaseToken, settle: resolve },
      ];
    });
  }, [clearActiveTransientDocumentPreview, revokeAllDisplayedTransientFrames]);

  // The final screen pass applies channel visibility while displayed-frame
  // inspection samples the compositor accumulator. Manual channel editing
  // remains available, but this narrower proof is revoked while those pixel
  // meanings differ. Returning to Composite allows a fresh render to mint one.
  useEffect(() => {
    if (!isCompositeChannelView(channelView)) revokeAllDisplayedTransientFrames();
  }, [channelView, revokeAllDisplayedTransientFrames]);


  useEffect(() => {
    const scrubPreview = historyScrubPreviewRef.current;
    if (scrubPreview && historyScrubPreviewDocumentRef.current !== document) {
      historyScrubPreviewRef.current = null;
      historyScrubPreviewDocumentRef.current = null;
      setHistoryScrubPreview(null);
    }

    const blendSession = layerBlendSessionRef.current;
    if (blendSession && blendSession.document.deref() !== document) clearLayerBlendSession();

    const lookPreview = lookPresetPreviewRef.current;
    if (
      lookPreview
      && (
        !document
        || lookPreview.documentId !== document.id
        || lookPreview.baseRevision !== document.revision
        || lookPreview.layerId !== document.activeLayerId
      )
    ) {
      clearLookPresetPreview();
    }

    // CR1 — an ABA document (same id and revision, different object) is stale
    // too, which is why this compares object identity rather than fields.
    if (
      transientDocumentPreviewRef.current
      && !transientDocumentPreviewIsCurrent(transientDocumentPreviewRef.current, document ?? null)
    ) {
      clearActiveTransientDocumentPreview('source-changed');
    }

    if (!effectSoloTarget) {
      clearEffectSoloPreview();
      return;
    }

    if (!document || selectedEffectId !== effectSoloTarget.nodeId) {
      setEffectSoloTarget(null);
      clearEffectSoloPreview();
      return;
    }

    if (effectSoloPreviewMatches(effectSoloPreviewRef.current, document, effectSoloTarget)) {
      return;
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const rebasedPreview = createEffectSoloPreview(document, effectSoloTarget, renderRevision);

    if (!rebasedPreview) {
      setEffectSoloTarget(null);
      clearEffectSoloPreview();
      return;
    }

    clearLookPresetPreview();
    clearActiveTransientDocumentPreview('replaced');
    clearLayerBlendSession();
    transientRenderRevisionRef.current = renderRevision;
    effectSoloPreviewRef.current = rebasedPreview;
    setEffectSoloPreviewState(effectSoloPreviewSummary(rebasedPreview));
    dirtyRef.current = true;
  }, [
    clearActiveTransientDocumentPreview,
    clearEffectSoloPreview,
    clearLayerBlendSession,
    clearLookPresetPreview,
    document,
    effectSoloTarget,
    selectedEffectId,
    setEffectSoloTarget,
  ]);

  // CR1 — a replaced canvas or a torn-down view cannot honestly show a
  // speculative frame. This clears the lease and tells its owner, so the
  // Agent Run side leaves phone peek and offers "Show on Canvas" again.
  useEffect(() => () => {
    renderHaltedRef.current = true;
    revokeAllDisplayedTransientFrames();
    clearActiveTransientDocumentPreview('renderer-unavailable');
    clearLayerBlendSession();
  }, [canvasGeneration, clearActiveTransientDocumentPreview, clearLayerBlendSession, revokeAllDisplayedTransientFrames]);

  // Dispose the GPU backup texture of an in-flight clone/liquify stroke that is
  // being abandoned (document or layer changed mid-stroke, or the clone sample
  // source toggled). Without this the snapshot copyLayer() made never reaches the
  // history command that would free it, so it would leak VRAM until tab close.
  const disposeCloneBackup = () => {
    healStrokeRef.current?.cancel();
    cloneRef.current?.sourceSnapshot?.dispose();
    const backupId = cloneRef.current?.backupId;

    if (backupId) {
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
    }

    cloneRef.current = null;
  };

  const disposeLiquifyBackup = () => {
    const backupId = liquifyRef.current?.backupId;

    if (backupId) {
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
    }

    liquifyRef.current = null;
  };

  const disposeAbandonedStrokeBackups = () => {
    disposeCloneBackup();
    disposeLiquifyBackup();
  };

  useEffect(() => {
    const live = useEditorStore.getState();
    if (live.cloneSource && live.cloneSource.documentId !== document?.id) live.setCloneSource(null);
    cloneAlignedOffsetRef.current = null;
    guideDragRef.current = null;
    setGuideDraft(null);
    setSelectedGuideId(null);
    setAnnotationPlacementActive(false);
    setOpenAnnotationId(null);
    setPixelProvenancePlacementActive(false);
    setPixelProvenanceResult(null);
    disposeAbandonedStrokeBackups();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The render-local disposer must not turn document-identity cleanup into every-render cleanup that abandons in-flight stroke backups.
  }, [cloneAlignedOffsetRef, document?.id, guideDragRef, setGuideDraft, setSelectedGuideId]);

  useEffect(() => {
    if (selectedGuideId && !document?.guides.some((guide) => guide.id === selectedGuideId)) {
      setSelectedGuideId(null);
    }
  }, [document?.guides, selectedGuideId, setSelectedGuideId]);

  useEffect(() => {
    if (openAnnotationId && !document?.annotations.some((annotation) => annotation.id === openAnnotationId)) {
      setOpenAnnotationId(null);
    }
  }, [document?.annotations, openAnnotationId]);

  useEffect(() => {
    if (!annotationPlacementActive && !pixelProvenancePlacementActive) {
      return undefined;
    }

    const cancelPlacement = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editorSurfaceKeysSuspended()) {
        setAnnotationPlacementActive(false);
        setPixelProvenancePlacementActive(false);
      }
    };
    window.addEventListener('keydown', cancelPlacement);
    return () => window.removeEventListener('keydown', cancelPlacement);
  }, [annotationPlacementActive, pixelProvenancePlacementActive]);

  useEffect(() => {
    cloneAlignedOffsetRef.current = null;
    disposeAbandonedStrokeBackups();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The render-local disposer must not rerun active-layer cleanup on every render and abandon an in-flight clone or liquify backup.
  }, [cloneAlignedOffsetRef, document?.activeLayerId]);

  useEffect(() => {
    cloneAlignedOffsetRef.current = null;
    disposeCloneBackup();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The render-local disposer must not rerun clone-mode cleanup on every render and dispose the active clone backup.
  }, [cloneAlignedOffsetRef, toolOptions.cloneSampleMerged]);

  const hubProjectName = useLibraryStore((state) => state.hubProjectId === null ? null : state.projects.find(project => project.id === state.hubProjectId)?.name ?? null);
  const hubSection = useLibraryStore((state) => state.hubSection);
  // A save to the linked Project clears the tab dot; the title's dot follows the same rule.
  const projectSaveEpoch = useProjectCollectionSaveStore((state) => state.epoch);
  const libraryProjects = useLibraryStore((state) => state.projects);
  useEffect(() => {
    const titleName = labeledDocumentTabs(documentTabs).find(tab => tab.id === activeDocumentTabId)?.title ?? document?.name ?? 'GIMPshop Web';
    window.document.title = windowTitle({ hubOpen, hubProjectName, hubSection, photoTitle: document ? titleName : null, dirty: documentShowsUnsaved(dirty, document, useDocumentTabsStore.getState().savedDocumentByTabId.has(activeDocumentTabId), libraryProjects) });
  }, [activeDocumentTabId, dirty, document, documentTabs, hubOpen, hubProjectName, hubSection, libraryProjects, projectSaveEpoch]);

  useEffect(() => {
    // Not `registerUnloadGuard`: that one stops refusing once the desktop "photos are being worked on" sheet is
    // answered, and only this refusal makes the desktop app then ask about unsaved edits.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = useEditorStore.getState();
      const projects = useLibraryStore.getState().projects;
      const active = { dirty: state.dirty, session: { document: state.document } };
      if (!documentTabHasUnsavedWork(active, projects) && !documentTabsRef.current.some(tab =>
        tab.id !== activeDocumentTabIdRef.current && documentTabHasUnsavedWork(tab, projects))) {
        return;
      }

      event.preventDefault();
      event.returnValue = '';
    };

    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const state = useEditorStore.getState();
      const projects = useLibraryStore.getState().projects;
      const activeId = activeDocumentTabIdRef.current;
      const liveIsPublished = !tabTransitionRef.current && !state.automationDocumentIsolationActive;
      // Beforeunload can be canceled. Pagehide records the departure without starting a GPU readback.
      recordRecoveryDeparture(documentTabsRef.current.flatMap((tab): RecoveryDepartureEntry[] => {
        const latest = tab.id === activeId && liveIsPublished
          ? { dirty: state.dirty, session: { document: state.document } } : tab;
        const leavingDocument = latest.session?.document;
        if (!leavingDocument || !documentTabHasUnsavedWork(latest, projects)) return [];
        return [[tab.id, recoveryCheckpointIdsForDeparture(
          tab.id,
          (captured) => documentMatchesHistoryCheckpoint(leavingDocument, captured),
          state.savedSelections[leavingDocument.id] ?? EMPTY_SAVED_SELECTIONS,
        )]];
      }));
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [activeDocumentTabIdRef, documentTabsRef, tabTransitionRef]);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    // The three refs contextRestoreSettle.ts keeps consistent: who owns the cold
    // pages, whether a restore is pending, and whether rendering is halted.
    const contextRestoreRefs: ContextRestoreRefs<ResourceManager> = {
      pending: contextRestorePendingRef, halted: renderHaltedRef, owner: contextResourceOwnerRef,
    };

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      renderHaltedRef.current = true;
      cancelIdleRetirementRef.current();
      transientGpuTrimmedCompositorRef.current = null;
      transientGpuTrimControllerRef.current?.reset();
      // Halts, marks the restore pending and keeps the page owner right: a loss
      // while a restore is pending never replaces it (contextRestoreSettle.ts).
      noteContextLost(contextRestoreRefs, compositorRef.current?.resources ?? null);
      revokeAllDisplayedTransientFrames();
      clearActiveTransientDocumentPreview('renderer-unavailable');
      dirtyRef.current = false;
      strokeRef.current = null;
      healStrokeRef.current?.dabs.cancel();
      healStrokeRef.current?.retirePending?.();
      healStrokeRef.current = null;
      cloneRef.current?.sourceSnapshot?.dispose();
      cloneRef.current = null;
      liquifyRef.current = null;
      moveRef.current = null;
      pinchRef.current = null;
      touchPointersRef.current.clear();
      touchGesturePointerIdsRef.current.clear();
      setInteraction(null);
      compositorRef.current = null;
      setRenderPrecision(null);
      setResourceBridge(null);
      setEngineError(engineContextLostState());
    };
    const handleContextRestored = () => {
      renderHaltedRef.current = true;
      setEngineError(engineContextValidatingState());
      setCanvasGeneration((generation) => generation + 1);
    };

    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    type ContextReopenCompositor = import('@/engine/Compositor').Compositor;
    // Every await in the re-open is followed by these checks: the context it
    // started on is still live and still halted under this restore, no tab
    // change, draft or lease owns the stores, and the tab signature has not moved.
    const contextReopenRequestFor = (
      compositor: ContextReopenCompositor,
    ): ContextReopenRequest<ResourceManagerSnapshot, ResourceManager, DocumentTabSession, PreparedContextReopen> => ({
      readState: () => {
        const editor = useEditorStore.getState();
        return {
          checkpoint: resourceCheckpointRef.current,
          signature: resourceCheckpointSignature(documentTabsRef.current),
          currentTabs: documentTabsRef.current,
          currentActiveTabId: activeDocumentTabIdRef.current,
          currentActiveDocument: editor.document,
          currentActiveHistory: editor.history,
          currentSavedSelections: editor.savedSelections,
          tabTransitionActive: tabTransitionRef.current,
          storeBusy: contextRestoreStoreBusy(editor, useDocumentTabsStore.getState()),
        };
      },
      stillAllowed: () => compositorRef.current === compositor && !compositor.isContextLost()
        && renderHaltedRef.current && contextRestorePendingRef.current,
      resourceOwner: contextResourceOwnerRef.current,
      target: {
        restoreResourceSnapshot: (snapshot) => compositor.restoreResourceSnapshot(snapshot, CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES),
        adoptPagedResources: (owner) => { owner.transferPagedResourcesTo(compositor.resources); noteContextPagesMoved(contextRestoreRefs, compositor.resources); },
        clearRestoredResources: () => compositor.resources.disposeAll(),
      },
      reopenSourceRevision: (documentId) => contextReopenSourceFor(documentId)?.revision ?? null,
      prepare: async (documentId) => {
        const recorded = contextReopenSourceFor(documentId);
        if (!recorded) throw new Error('No source was recorded for this document.');
        return prepareContextReopen(recorded.source, { maxTextureSize: compositor.caps.maxTextureSize });
      },
      install: (prepared, document) => installPreparedReopen(prepared, document as EditorDocument, {
        resources: compositor.resources,
        uploadImageToLayer: (layerId, source) => compositor.uploadImageToLayer(layerId, source),
        clearLayer: (layerId, color) => compositor.clearLayer(layerId, color),
        uploadPixelsToLayer: (layerId, width, height, pixels) => compositor.uploadPixelsToLayer(layerId, width, height, pixels),
      }),
      release: releasePreparedContextReopen,
      publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
      captureActiveSession: () => useEditorStore.getState().captureDocumentSession(),
      publishTabs: (tabs, activeTabId) => useDocumentTabsStore.getState().publish(tabs, activeTabId),
    });

    const initialize = ({ Compositor }: typeof import('@/engine/Compositor')) => {
    try {
      const compositor = new Compositor(canvas);
      compositor.scheduleProgramWarmup(() => dirtyRef.current || renderHaltedRef.current || sourceDocumentEditIsActive() || hasPendingRasterCommit());
      setRenderPrecision(compositor.caps.colorBufferFloat ? 'float16' : 'uint8');
      compositor.setBackdrop(canvasBackdropRgb(useEditorStore.getState().appearance.theme));
      const restoringContext = contextRestorePendingRef.current;
      let exactContextRestore = false;

      if (restoringContext) {
        // Exact checkpoint first; a stale one resumes every tab at the moment it was captured.
        const outcome = restoreContextFromCheckpoint({
          checkpoint: resourceCheckpointRef.current,
          resourceOwner: contextResourceOwnerRef.current,
          target: {
            restoreResourceSnapshot: (snapshot) => compositor.restoreResourceSnapshot(snapshot, CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES),
            adoptPagedResources: (owner) => { owner.transferPagedResourcesTo(compositor.resources); noteContextPagesMoved(contextRestoreRefs, compositor.resources); },
            clearRestoredResources: () => compositor.resources.disposeAll(),
          },
          currentSignature: resourceCheckpointSignature(documentTabsRef.current),
          currentTabs: documentTabsRef.current,
          currentActiveTabId: activeDocumentTabIdRef.current,
          currentActiveHistory: useEditorStore.getState().history,
          currentActiveDocument: useEditorStore.getState().document,
          currentSavedSelections: useEditorStore.getState().savedSelections,
          tabTransitionActive: tabTransitionRef.current,
          storeBusy: contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),
          publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
          captureActiveSession: () => useEditorStore.getState().captureDocumentSession(),
          publishTabs: (tabs, activeTabId) => useDocumentTabsStore.getState().publish(tabs, activeTabId),
        });
        if (outcome.kind !== 'none') {
          exactContextRestore = true;
          if (outcome.kind === 'checkpoint') contextRestoreNoticeRef.current?.(engineResumedAtCheckpointNotice(outcome.undoCleared));
        }
      }
      // Tabs no checkpoint covers yet (opened moments ago) are rebuilt from what
      // they were opened from, when they are still exactly as opened. The context
      // stays halted and the restore pending until that finishes or degrades.
      const contextReopen = restoringContext && !exactContextRestore ? contextReopenRequestFor(compositor) : null;
      const reopening = contextReopen !== null && contextReopenAvailable(contextReopen);
      // A restore settles only on a live context: one lost again before its
      // event arrives stays halted and pending, so the next restore retries.
      // A re-open settles later, in settleReopen.
      const restoreSettled = !restoringContext
        || settleContextRestore(contextRestoreRefs, exactContextRestore, compositor.isContextLost());
      if (!restoringContext) renderHaltedRef.current = false;
      compositorRef.current = compositor;

      if (restoreSettled) {
        dirtyRef.current = true;
        setEngineError(null);
        transientGpuTrimControllerRef.current?.sync();
      } else if (!reopening) {
        setEngineError(engineDegradedState());
      }
      const applyGpuBrushDabs: LayerResourceBridge['applyGpuBrushDabs'] = (...dabs) => compositor.applyGpuBrushDabsToDrawable(...dabs);
      const applyGpuCloneDabs: LayerResourceBridge['applyGpuCloneDabs'] = (...dabs) => compositor.applyGpuCloneDabsToDrawable(...dabs);
      setResourceBridge({
        executeManualDocumentGeometry: (operation) => manualDocumentGeometryRef.current?.(operation),
        createLayer: (layer, fill) => compositor.createLayerTexture(layer, fill),
        installLayerPixelsChecked: (layer, width, height, pixels) => compositor.installLayerPixelsChecked(layer, width, height, pixels),
        installLayerPixelsCheckedAsync: (layer, width, height, pixels, options) =>
          compositor.installLayerPixelsCheckedAsync(layer, width, height, pixels, options),
        replaceLayerPixelsChecked: (layer, width, height, pixels) => compositor.replaceLayerPixelsChecked(layer, width, height, pixels),
        maxTextureSize: compositor.caps.maxTextureSize,
        captureLayerResourceSnapshot: (layerId, maxBytes) => compositor.captureLayerResourceSnapshot(layerId, maxBytes),
        restoreLayerResourceSnapshotChecked: (snapshot, maxBytes) => compositor.restoreLayerResourceSnapshotChecked(snapshot, maxBytes),
        duplicateLayer: (sourceId, layer) => compositor.duplicateLayerTexture(sourceId, layer),
        disposeLayer: (layerId) => compositor.disposeLayerResource(layerId),
        disposeBackup: (backupId) => compositor.disposeBackupResource(backupId),
        layerMaskMatchesAlpha8: (layerId, width, height, alpha8) => compositor.layerMaskMatchesAlpha8(layerId, width, height, alpha8),
        captureDrawableTiles: (layerId, kind, sourceId, rects, options) => compositor.captureDrawableTiles(layerId, kind, sourceId, rects, options),
        captureDrawableTilePair: (layerId, kind, beforeId, afterId, rects, options) =>
          compositor.captureDrawableTilePair(layerId, kind, beforeId, afterId, rects, options),
        beginCaptureDrawableTilePairAsync: (layerId, kind, beforeId, afterId, rects, options) =>
          compositor.beginCaptureDrawableTilePairAsync(layerId, kind, beforeId, afterId, rects, options),
        restoreDrawableTiles: (layerId, kind, tiles) => compositor.restoreDrawableTiles(layerId, kind, tiles),
        restoreDrawableTilesChecked: (layerId, kind, desired, expectedCurrent) => compositor.restoreDrawableTilesChecked(layerId, kind, desired, expectedCurrent),
        flipLayer: (layerId, horizontal, vertical, within) => compositor.flipLayerResources(layerId, horizontal, vertical, within),
        rotateLayer: (layerId, clockwise) => compositor.rotateLayerResources(layerId, clockwise),
        bakeMaskPlacement: (layer) => compositor.bakeMaskPlacement(layer),
        clearLayer: (layerId) => compositor.clearLayer(layerId, [0, 0, 0, 0]),
        createMask: (layer, fill) => compositor.createMask(layer, fill),
        installLayerMaskCheckedAsync: (layer, width, height, alpha8, options) =>
          compositor.installLayerMaskCheckedAsync(layer, width, height, alpha8, options),
        deleteMask: (layerId) => compositor.deleteMaskResource(layerId),
        copyLayer: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        stageLayerBackup: (sourceId, targetId) => compositor.stageLayerBackup(sourceId, targetId),
        beginLazyLayerBackup: (sourceId, targetId) => compositor.beginLazyLayerBackup(sourceId, targetId),
        restoreLayer: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        copyLayerChecked: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        restoreLayerChecked: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        replaceLayer: (sourceId, targetId) => compositor.replaceLayerTexture(sourceId, targetId),
        copyMask: (layerId, targetId) => compositor.copyMaskTexture(layerId, targetId),
        beginLazyMaskBackup: (layerId, targetId) => compositor.beginLazyMaskBackup(layerId, targetId),
        restoreMask: (sourceId, layerId) => compositor.restoreMaskTexture(sourceId, layerId),
        replaceMask: (sourceId, layerId) => compositor.replaceMaskTexture(sourceId, layerId),
        uploadMaskTopDown: (layerId, width, height, data) => compositor.uploadMaskDataTopDown(layerId, width, height, data),
        uploadMask: (layerId, width, height, data) => compositor.uploadMaskData(layerId, width, height, data),
        readEffectiveMaskPixelsAsync: (layer, signal) =>
          compositor.readEffectiveMaskPixelsSrgbAsync(layer, signal, () => !sourceDocumentEditIsActive()),
        isDocumentEditActive: sourceDocumentEditIsActive,
        readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
        readLayerPixelBounds: (layer) => compositor.readLayerPixelBounds(layer),
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readLayerSelectionPixelsAsync: (layer, alpha, signal) =>
          compositor.readLayerSelectionPixelsAsync(layer, alpha, signal, () => !sourceDocumentEditIsActive()),
        applyMask: (layerId) => compositor.applyMaskToLayer(layerId, useEditorStore.getState().document?.layers.find(layer => layer.id === layerId)),
        applyCoverage: (layerId, kind, width, height, coverage, color, opacity, erase, blendMode, effect) =>
          compositor.applyCoverageToDrawable(layerId, kind, width, height, coverage, color, opacity, erase, blendMode, effect),
        applyCoverageRegion: (layerId, kind, backupId, width, height, rect, coverage, color, opacity, erase, blendMode, effect) =>
          compositor.applyCoverageRegionToDrawable(layerId, kind, backupId, width, height, rect, coverage, color, opacity, erase, blendMode, effect),
        applySelectionCoverage: (layerId, kind, backupId, width, height, rect, coverage, color, erase, opacity) =>
          compositor.applySelectionCoverageToDrawable(layerId, kind, backupId, width, height, rect, coverage, color, erase, opacity),
        beginSelectionEditDifference: (layerId, kind, backupId, rect) =>
          compositor.beginSelectionEditDifference(layerId, kind, backupId, rect),
        stageCloneMergedSource: (targetDoc) => compositor.stageCloneMergedSource(targetDoc),
        // Offered only once the first-use GPU dab evaluator has loaded: a stroke picks
        // its GPU or CPU path at pointer-down by whether these exist.
        get applyGpuBrushDabs() {
          return compositor.gpuPaintReady ? applyGpuBrushDabs : undefined;
        },
        get applyGpuCloneDabs() {
          return compositor.gpuPaintReady ? applyGpuCloneDabs : undefined;
        },
        applyImage: (layerId, kind, width, height, pixels, opacity, replace, paintEncoding) =>
          compositor.applyImageToDrawable(layerId, kind, width, height, pixels, opacity, replace, paintEncoding),
        applyGradient: (layerId, kind, width, height, spec, opacity, selection) =>
          compositor.applyGradientToDrawable(layerId, kind, width, height, spec, opacity, selection),
        applyImageRegion: (layerId, kind, sourceId, width, height, rect, pixels, opacity, replace, paintEncoding) =>
          compositor.applyImageRegionToDrawable(layerId, kind, sourceId, width, height, rect, pixels, opacity, replace, paintEncoding),
        applyDisplacementWarp: (layerId, backupId, gridWidth, gridHeight, displacement, dirty) =>
          compositor.applyDisplacementWarp(layerId, backupId, gridWidth, gridHeight, displacement, dirty),
        resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) =>
          compositor.resampleDrawableToLayer(layerId, kind, sourceRect, nextWidth, nextHeight),
        invalidateEffectCache: (nodeId) => compositor.invalidateEffectCache(nodeId),
        invalidateEffectCaches: (nodeIds) => compositor.invalidateEffectCaches(nodeIds),
        captureHistogram: (layer) => compositor.captureLayerHistogram(layer),
        captureSelectionHistogram: (layer) => compositor.captureLayerHistogram(layer, 256, 192, useEditorStore.getState().document?.selection ?? null),
        captureCurveInput: (layerId, nodeId) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument ? compositor.captureCurveInput(currentDocument, layerId, nodeId) : null;
        },
        captureCurveInputAsync: async (layerId, nodeId, signal) => {
          while (!signal?.aborted && (sourceDocumentEditIsActive() || hasPendingRasterCommit())) {
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
          }
          if (signal?.aborted) return null;
          const currentDocument = useEditorStore.getState().document;
          return currentDocument ? compositor.captureCurveInputAsync(currentDocument, layerId, nodeId, signal) : null;
        },
        getLayerSourceRevision: (layerId) => compositor.getSourceRevision(layerId),
        captureHistogramAsync: async (layer, signal) => {
          while (!signal?.aborted && (sourceDocumentEditIsActive() || hasPendingRasterCommit())) {
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
          }
          return signal?.aborted ? null : compositor.captureLayerHistogramAsync(layer, 256, 192, signal, useEditorStore.getState().document?.selection ?? null);
        },
        captureCompositeSample: (maxEdge) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument
            ? readPixelOnlyDocumentOutput(
              'editor-composite-readback',
              currentDocument,
              (target) => compositor.captureMatchingDraftPreviewSample(target, maxEdge)
                ?? compositor.captureCompositeSample(target, maxEdge),
            )
            : null;
        },
        captureCompositeSampleAsync: async (maxEdge, signal) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument
            ? readPixelOnlyDocumentOutput(
              'editor-composite-readback',
              currentDocument,
              (target) => compositor.captureCompositeSampleAsync(target, maxEdge, signal),
            )
            : null;
        },
        whenPhotoDrawn: async (signal) => {
          // The canvas may draw this edit later in the calling frame, so the fence is set once that frame has run.
          await new Promise<void>((resolve) => { window.setTimeout(resolve, 0); });
          await compositor.whenGpuIdle(signal);
        },
        getPerfStats: () => compositor.getPerfStats(),
        runBenchmark: (iterations) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument ? compositor.runBenchmark(currentDocument, iterations) : null;
        },
      });
      if (reopening && contextReopen) {
        // Only this restore may settle it: a later loss, teardown or new context
        // replaces compositorRef and the late result is dropped.
        const settleReopen = (outcome: ContextReopenOutcome) => {
          if (compositorRef.current !== compositor || !contextRestorePendingRef.current) return;
          // Pending clears, and rendering resumes, only for a re-open on a live
          // context. Anything else stays halted and pending (degraded), so a
          // context lost again is retried by its next restore.
          if (settleContextRestore(contextRestoreRefs, outcome.kind === 'reopened', compositor.isContextLost())) {
            dirtyRef.current = true;
            setEngineError(null);
            transientGpuTrimControllerRef.current?.sync();
            if (outcome.kind === 'reopened' && outcome.resumedAtCheckpoint) contextRestoreNoticeRef.current?.(engineResumedAtCheckpointNotice(outcome.undoCleared));
          } else {
            setEngineError(engineDegradedState());
          }
        };
        void reopenContextFromSources(contextReopen).then(
          settleReopen,
          () => settleReopen({ kind: 'none', reason: 'reopen-failed' }),
        );
      }
    } catch (error) {
      compositorRef.current?.dispose();
      compositorRef.current = null;
      setResourceBridge(null);
      renderHaltedRef.current = true;
      cancelIdleRetirementRef.current();
      transientGpuTrimmedCompositorRef.current = null;
      transientGpuTrimControllerRef.current?.reset();
      revokeAllDisplayedTransientFrames();
      clearActiveTransientDocumentPreview('renderer-unavailable');
      setRenderPrecision(null);
      setEngineError(engineInitFailureState(error instanceof Error ? error.message : ''));
    }

    };
    initializeRendererRef.current = initialize;
    const loadedRenderer = rendererFirstUseRef.current?.peek();
    if (loadedRenderer) initialize(loadedRenderer);

    return () => {
      if (initializeRendererRef.current === initialize) initializeRendererRef.current = null;
      renderHaltedRef.current = true;
      cancelIdleRetirementRef.current();
      transientGpuTrimmedCompositorRef.current = null;
      transientGpuTrimControllerRef.current?.reset();
      revokeAllDisplayedTransientFrames();
      clearActiveTransientDocumentPreview('renderer-unavailable');
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      setResourceBridge(null);
      compositorRef.current?.dispose();
      compositorRef.current = null;
      setRenderPrecision(null);
    };
  }, [activeDocumentTabIdRef, canvasGeneration, clearActiveTransientDocumentPreview, healStrokeRef, cloneRef, documentTabsRef, liquifyRef, moveRef, pinchRef, revokeAllDisplayedTransientFrames, setInteraction, setResourceBridge, sourceDocumentEditIsActive, strokeRef, tabTransitionRef, touchGesturePointerIdsRef, touchPointersRef]);

  const applyCanvasStageSize = useCallback(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;

    if (!container || !canvas || !overlay) {
      return;
    }

    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));

    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    if (overlay.width !== pixelWidth || overlay.height !== pixelHeight) {
      overlay.width = pixelWidth;
      overlay.height = pixelHeight;
    }

    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    overlay.style.width = canvas.style.width;
    overlay.style.height = canvas.style.height;
    if (shouldPublishCanvasSizeDuringRecovery(useEditorStore.getState().automationIsolationQuarantine !== null)) {
      try {
        setCanvasSize({ width, height, dpr });
      } catch (error) {
        // A quarantine can be published after the check above by a concurrent
        // recovery boundary. DOM/overlay sizing already completed safely.
        if (useEditorStore.getState().automationIsolationQuarantine === null) throw error;
      }
    }
    dirtyRef.current = true;
  }, [setCanvasSize]);
  // Resizing clears the canvas, and a Keep's presentation hold presents nothing, so a resize waits for the hold to end.
  const syncCanvasStageSize = useCallback(() => whenCanvasPresentationFree(applyCanvasStageSize), [applyCanvasStageSize]);

  // Measure the stage synchronously when chrome visibility changes so leaving
  // the full-bleed Hub sizes the WebGL canvas and fits the viewport before the
  // first frame paints rather than wiping the buffer on a post-paint resize.
  useLayoutEffect(() => {
    syncCanvasStageSize();
  }, [canvasGeneration, hubOpen, showPanels, syncCanvasStageSize, zenMode]);

  useLayoutEffect(() => {
    // Keep the WebGL backing store and drafts mounted while retiring their DOM controls.
    if (containerRef.current) containerRef.current.inert = hubOpen;
    if (hubOpen) setLayerPicker(null);
  }, [hubOpen, setLayerPicker]);

  useEffect(() => {
    const trimController = createTransientGpuTrimController({
      isBusy: () => {
        const compositor = compositorRef.current;
        if (!compositor || renderHaltedRef.current || contextRestorePendingRef.current || compositor.isContextLost()) {
          return false;
        }
        return compositor.hasActiveTransientGpuOp()
          || sourceDocumentEditIsActive()
          || hasPendingRasterCommit()
          || tabTransitionRef.current
          || tabOperationBusyRef.current
          || canvasPresentationHeld()
          || deferHeavyWorkRef.current.size > 0
          || pendingDisplayedFrameCaptureRef.current !== null;
      },
      releaseTransientGpuMemory: () => {
        const compositor = compositorRef.current;
        if (!compositor || renderHaltedRef.current || contextRestorePendingRef.current || compositor.isContextLost()) {
          return false;
        }
        try {
          compositor.releaseTransientGpuMemory();
          transientGpuTrimmedCompositorRef.current = compositor;
          cancelIdleRetirementRef.current();
          return true;
        } catch {
          return false;
        }
      },
      wakeAfterTrim: () => {
        transientGpuTrimmedCompositorRef.current = null;
        dirtyRef.current = true;
        scheduleRenderRef.current();
      },
    });
    transientGpuTrimControllerRef.current = trimController;
    const syncVisibility = () => {
      trimController.setHidden(window.document.visibilityState === 'hidden');
    };
    trimController.setHubOpen(useEditorStore.getState().hubOpen);
    syncVisibility();
    window.document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      window.document.removeEventListener('visibilitychange', syncVisibility);
      trimController.dispose();
      if (transientGpuTrimControllerRef.current === trimController) {
        transientGpuTrimControllerRef.current = null;
      }
      transientGpuTrimmedCompositorRef.current = null;
    };
  }, [sourceDocumentEditIsActive, tabOperationBusyRef, tabTransitionRef]);

  useEffect(() => {
    transientGpuTrimControllerRef.current?.setHubOpen(hubOpen);
  }, [hubOpen]);

  useEffect(() => {
    const container = containerRef.current;

    if (!container) {
      return undefined;
    }

    const observer = new ResizeObserver(syncCanvasStageSize);
    observer.observe(container);
    syncCanvasStageSize();
    window.addEventListener('resize', syncCanvasStageSize);
    const stopPixelRatioWatch = watchDevicePixelRatio(syncCanvasStageSize);

    return () => {
      stopPixelRatioWatch();
      observer.disconnect();
      window.removeEventListener('resize', syncCanvasStageSize);
    };
  }, [canvasGeneration, syncCanvasStageSize]);

  // Keep the GPU viewport backdrop in sync with the active theme, and force a
  // redraw so the change shows immediately (even with no document open).
  useEffect(() => {
    const compositor = compositorRef.current;

    if (compositor) {
      compositor.setBackdrop(canvasBackdropRgb(themeMode));
      dirtyRef.current = true;
    }
  }, [themeMode]);

  useEffect(() => {
    const handleResolvedTheme = () => {
      const compositor = compositorRef.current;

      if (compositor) {
        compositor.setBackdrop(canvasBackdropRgb(useEditorStore.getState().appearance.theme));
        dirtyRef.current = true;
      }
    };

    window.addEventListener(APPEARANCE_RESOLVED_EVENT, handleResolvedTheme);
    return () => window.removeEventListener(APPEARANCE_RESOLVED_EVENT, handleResolvedTheme);
  }, []);

  useEffect(() => {
    let warmStrokeFrame = 0;
    let warmedStrokeTargetKey: string | null = null;
    let interactiveSettleTimer: number | null = null;
    const interactiveEffectTracker = createInteractiveEffectPreviewTracker();
    const resetInteractiveEffectPreview = () => {
      if (interactiveSettleTimer !== null) {
        window.clearTimeout(interactiveSettleTimer);
        interactiveSettleTimer = null;
      }
      interactiveEffectTracker.lastDocument = null;
      interactiveEffectTracker.lastSourceRevisions.clear();
      interactiveEffectTracker.unsettled = false;
      interactiveEffectTracker.settleDue = false;
      interactiveEffectTracker.lastSplitView = null;
    };
    /** Latched by a throwing idle retirement; see the branch that sets it. */
    let retirementFailed = false;
    let presentedQuickMaskGpu = false;
    let presentedQuickMaskCompositor: Compositor | null = null;

    let resizingLayerDrawn = false;
    const runIdleRetirement = (compositor: Compositor, retireNowMs: number): boolean => {
      if (compositorRef.current !== compositor || renderHaltedRef.current || compositor.isContextLost() || retirementFailed) {
        return false;
      }
      try {
        compositor.pool.retireIdle(retireNowMs);
        return true;
      } catch {
        // Reclaiming memory must never disrupt canvas rendering. Latched off
        // rather than retried, because a throwing trim does not re-stamp its
        // deadline and would otherwise raise again on every subsequent timer.
        retirementFailed = true;
        setEngineError(engineFailureState('idle-cleanup'));
        return false;
      }
    };
    const documentTrimmedHidden = () => (
      latestRef.current.document !== null
      && transientGpuTrimmedCompositorRef.current === compositorRef.current
      && pendingDisplayedFrameCaptureRef.current === null
    );
    const canWake = () => Boolean(
      pendingPaintFlushRef.current !== null
      || (
        compositorRef.current
        && !renderHaltedRef.current
        && !compositorRef.current.isContextLost()
        && !canvasPresentationHeld()
        && !documentTrimmedHidden()
      ),
    );
    const needsAnotherFrame = () => {
      if (pendingPaintFlushRef.current !== null) return true;
      const compositor = compositorRef.current;
      if (
        !compositor
        || renderHaltedRef.current
        || compositor.isContextLost()
        || canvasPresentationHeld()
        || documentTrimmedHidden()
      ) {
        return false;
      }
      // Hydration finishing writes nothing this loop observes, so an owed frame
      // keeps polling, as the old loop did, until the photo's pages are back.
      if (latestRef.current.document?.layers.some(layer => compositor.resources.isLayerResourcePaged(layer.id))) {
        return dirtyRef.current;
      }
      const wantQuickMaskGpu = Boolean(
        latestRef.current.document
        && latestRef.current.quickMaskActive
        && quickMaskStrokeRef.current === null,
      );
      const transforming = interactionRef.current;
      const resizingLayerId = transforming?.type === 'transform' && transforming.mode !== 'rotate' && transforming.mode !== 'quad-move'
        ? transforming.set?.memberIds ?? transforming.layerId : null;
      return dirtyRef.current
        || wantQuickMaskGpu !== presentedQuickMaskGpu
        || compositor !== presentedQuickMaskCompositor
        || (resizingLayerId === null && resizingLayerDrawn);
    };
    const controller = createCanvasIdleRenderController({
      onFrame: (nowMs) => renderFrame(nowMs),
      canWake,
      needsAnotherFrame,
    });
    const renderFrame = (nowMs: number) => {
      if (!controller.beginPass()) return;
      try {
      const pendingPaintFlush = pendingPaintFlushRef.current;
      if (pendingPaintFlush) {
        pendingPaintFlushRef.current = null;
        pendingPaintFlush();
      }
      const compositor = compositorRef.current;
      const wantQuickMaskGpu = Boolean(
        latestRef.current.document
        && latestRef.current.quickMaskActive
        && quickMaskStrokeRef.current === null,
      );
      if (
        compositor
        && (wantQuickMaskGpu !== presentedQuickMaskGpu || compositor !== presentedQuickMaskCompositor)
      ) {
        dirtyRef.current = true;
      }
      // Turning or moving a layer keeps its averaged copy; only a new size would need another one each frame.
      const transforming = interactionRef.current;
      const resizingLayerId = transforming?.type === 'transform' && transforming.mode !== 'rotate' && transforming.mode !== 'quad-move'
        ? transforming.set?.memberIds ?? transforming.layerId : null;
      if (resizingLayerId === null && resizingLayerDrawn) dirtyRef.current = true;

      if (compositor && dirtyRef.current && !renderHaltedRef.current && !compositor.isContextLost() && !canvasPresentationHeld()
        && !documentTrimmedHidden()
        && !latestRef.current.document?.layers.some(layer => compositor.resources.isLayerResourcePaged(layer.id))) {
        const latest = latestRef.current;

        try {
          if (latest.document) {
            // A move or transform drag in flight: draw its newest preview while
            // the store still holds the object that preview replaces.
            const dragPreview = dragPreviewDocumentRef.current;
            const liveDocument = dragPreview && dragPreview.before === latest.document ? dragPreview.preview : latest.document;
            const renderDocumentWithPreviews = transientDocumentPreviewRef.current
              ? documentForTransientDocumentPreview(liveDocument, transientDocumentPreviewRef.current)
              : effectSoloPreviewRef.current
                ? documentForEffectSoloPreview(liveDocument, effectSoloPreviewRef.current)
                : lookPresetPreviewRef.current
                  ? documentForLookPresetPreview(liveDocument, lookPresetPreviewRef.current)
                  : documentForLayerBlendPreview(liveDocument, layerBlendPreviewRef.current);
            const cropInteraction = interactionRef.current;
            const renderDocument = documentForInlineTextEdit(
              cropInteraction?.type === 'crop' ? documentForCropRotation(renderDocumentWithPreviews, cropInteraction.angle ?? 0) : renderDocumentWithPreviews,
              inlineTextVisibilityTargetRef.current,
            );
            const quickMaskGpuActive = latest.quickMaskActive && quickMaskStrokeRef.current === null;
            compositor.setChannelView(latest.channelView);
            compositor.setChannelTarget(latest.channelTarget);
            compositor.setMaskView(useMaskViewStore.getState());
            compositor.setMaskTint(useMaskTintStore.getState().tint.rgb);
            compositor.setQuickMaskView(quickMaskGpuActive);
            if (!isCompositeChannelView(latest.channelView)) revokeAllDisplayedTransientFrames();

            if (latest.compareEffectsPeek && latest.adjustmentBefore?.source === renderDocument) {
              compositor.renderDraftPreview(latest.adjustmentBefore.before, latest.viewport, latest.canvasSize);
            } else if (latest.compareEffectsEnabled || latest.compareEffectsPeek) {
              const split = latest.compareEffectsPeek ? 1 : latest.compareEffectsSplit;
              const canPreviewCompare = !historyScrubPreviewRef.current
                && !layerBlendPreviewRef.current
                && compositor.shouldUseViewportPreview(renderDocument, latest.viewport, latest.canvasSize);
              if (latest.compareEffectsPeek) {
                resetInteractiveEffectPreview();
                if (canPreviewCompare) {
                  compositor.renderDraftComparison(renderDocument, latest.viewport, latest.canvasSize, 1);
                } else {
                  compositor.renderComparison(renderDocument, latest.viewport, latest.canvasSize, 1);
                }
              } else if (usesAdjustmentDragPreview(latest.effectDraft, latest.document, renderDocument)) {
                resetInteractiveEffectPreview();
                if (canPreviewCompare) {
                  compositor.renderDraftComparison(renderDocument, latest.viewport, latest.canvasSize, split);
                } else {
                  compositor.renderComparison(renderDocument, latest.viewport, latest.canvasSize, split);
                }
              } else if (usesUnsettledHoverViewportPreview(
                lookPresetPreviewRef.current !== null || effectSoloPreviewRef.current !== null,
                canPreviewCompare && isCompositeChannelView(latest.channelView),
              )) {
                resetInteractiveEffectPreview();
                compositor.renderDraftComparison(renderDocument, latest.viewport, latest.canvasSize, split);
              } else {
                const mode = stepInteractiveEffectPreview(
                  interactiveEffectTracker,
                  renderDocument,
                  canPreviewCompare && isCompositeChannelView(latest.channelView),
                  (layerId) => compositor.getSourceRevision(layerId),
                  latest.viewport,
                );
                if (mode === 'draft-preview') {
                  compositor.renderDraftComparison(renderDocument, latest.viewport, latest.canvasSize, split);
                  if (interactiveSettleTimer !== null) {
                    window.clearTimeout(interactiveSettleTimer);
                  }
                  interactiveSettleTimer = window.setTimeout(() => {
                    interactiveSettleTimer = null;
                    interactiveEffectTracker.settleDue = true;
                    dirtyRef.current = true;
                  }, INTERACTIVE_EFFECT_SETTLE_DELAY_MS);
                } else {
                  if (interactiveSettleTimer !== null) {
                    window.clearTimeout(interactiveSettleTimer);
                    interactiveSettleTimer = null;
                  }
                  compositor.renderComparison(renderDocument, latest.viewport, latest.canvasSize, split);
                }
              }
            } else {
              // CR3 — remember, before the render, whether THIS tick is the one
              // presenting the speculative frame. A comparison view is excluded
              // on purpose: it is a human-owned view of different pixels.
              const presentedPreview = transientDocumentPreviewRef.current;
              const presenting = presentedPreview !== null
                && renderDocumentWithPreviews === presentedPreview.previewDocument
                ? presentedPreview
                : null;
              if (presenting) {
                resetInteractiveEffectPreview();
                const previewDimsChanged = renderDocument.width !== latest.document.width || renderDocument.height !== latest.document.height;
                const previewViewport = previewDimsChanged
                  ? (() => {
                      const fitZoom = Math.min(
                        latest.viewport.zoom,
                        Math.max(0.05, (latest.canvasSize.width - 48) / Math.max(1, renderDocument.width)),
                        Math.max(0.05, (latest.canvasSize.height - 48) / Math.max(1, renderDocument.height)),
                      );
                      return {
                        ...latest.viewport,
                        zoom: fitZoom,
                        panX: latest.viewport.panX + (latest.document.width * latest.viewport.zoom - renderDocument.width * fitZoom) / 2,
                        panY: latest.viewport.panY + (latest.document.height * latest.viewport.zoom - renderDocument.height * fitZoom) / 2,
                      };
                    })()
                  : latest.viewport;
                if (presenting.presentation.previewAtViewport) compositor.renderDraftPreview(renderDocument, previewViewport, latest.canvasSize);
                else compositor.render(renderDocument, previewViewport, latest.canvasSize);
              } else if (backdropPreviewRef.current?.source === renderDocument && isCompositeChannelView(latest.channelView)) {
                resetInteractiveEffectPreview();
                compositor.renderBackdropPreview(renderDocument, latest.viewport, latest.canvasSize, backdropPreviewRef.current.spec);
              } else if (usesAdjustmentDragPreview(latest.effectDraft, latest.document, renderDocument)) {
                // A slider drag already owns the isolated display-pixel renderer; native textures stay full size for release and Undo.
                resetInteractiveEffectPreview();
                compositor.renderDraftPreview(renderDocument, latest.viewport, latest.canvasSize);
              } else {
                const canPreviewEffect = !historyScrubPreviewRef.current
                  && !layerBlendPreviewRef.current
                  && isCompositeChannelView(latest.channelView)
                  && compositor.shouldUseViewportPreview(renderDocument, latest.viewport, latest.canvasSize);
                if (usesUnsettledHoverViewportPreview(
                  lookPresetPreviewRef.current !== null || effectSoloPreviewRef.current !== null,
                  canPreviewEffect,
                )) {
                  resetInteractiveEffectPreview();
                  compositor.renderDraftPreview(renderDocument, latest.viewport, latest.canvasSize);
                } else {
                  const mode = stepInteractiveEffectPreview(
                    interactiveEffectTracker,
                    renderDocument,
                    canPreviewEffect,
                    (layerId) => compositor.getSourceRevision(layerId),
                  );
                  if (mode === 'draft-preview') {
                    compositor.renderDraftPreview(renderDocument, latest.viewport, latest.canvasSize);
                    if (interactiveSettleTimer !== null) {
                      window.clearTimeout(interactiveSettleTimer);
                    }
                    interactiveSettleTimer = window.setTimeout(() => {
                      interactiveSettleTimer = null;
                      interactiveEffectTracker.settleDue = true;
                      dirtyRef.current = true;
                    }, INTERACTIVE_EFFECT_SETTLE_DELAY_MS);
                  } else {
                    if (interactiveSettleTimer !== null) {
                      window.clearTimeout(interactiveSettleTimer);
                      interactiveSettleTimer = null;
                    }
                    compositor.render(renderDocument, latest.viewport, latest.canvasSize, resizingLayerId);
                  }
                }
              }
              // …and act on it immediately after `render` returns, before this
              // callback yields: the accumulator that was just presented is
              // necessarily still the matching cache entry.
              const rendererHealthy = compositorRef.current === compositor
                && !renderHaltedRef.current
                && !compositor.isContextLost();
              if (!rendererHealthy) {
                // `WEBGL_lose_context` can make `isContextLost()` true before
                // its queued event arrives. That is terminal for every proof
                // held by this renderer, even if this tick did not mint one.
                renderHaltedRef.current = true;
                controller.cancelIdleRetirement();
                presentedQuickMaskGpu = false;
                presentedQuickMaskCompositor = null;
                revokeAllDisplayedTransientFrames();
                if (transientDocumentPreviewRef.current === presenting) {
                  clearActiveTransientDocumentPreview('renderer-unavailable');
                }
              } else if (
                presenting
                && transientDocumentPreviewRef.current === presenting
                && isCompositeChannelView(latest.channelView)
              ) {
                notePresentedTransientFrame(presenting, renderDocument, compositor);
              }
            }
            if (!renderHaltedRef.current) {
              presentedQuickMaskGpu = quickMaskGpuActive;
              presentedQuickMaskCompositor = compositor;
            }
          } else {
            resetInteractiveEffectPreview();
            compositor.setQuickMaskView(false);
            compositor.clear(latest.canvasSize);
            presentedQuickMaskGpu = false;
            presentedQuickMaskCompositor = compositor;
          }

          dirtyRef.current = false;
          resizingLayerDrawn = resizingLayerId !== null;
          lastPresentAtRef.current = nowMs;
          if (!renderHaltedRef.current && !compositor.isContextLost() && !retirementFailed) {
            controller.armIdleRetirement(
              compositor.pool,
              () => compositorRef.current === compositor && !renderHaltedRef.current && !compositor.isContextLost() && !retirementFailed,
              (retireNowMs) => runIdleRetirement(compositor, retireNowMs),
            );
          }
          if (
            latest.document
            && !useEditorStore.getState().hubOpen
            && latest.canvasSize.width > 1
            && latest.canvasSize.height > 1
            && !tabTransitionRef.current
            && getHubOpenTransitionFrame() !== null
          ) {
            window.requestAnimationFrame(() => clearHubOpenTransitionFrame());
          }
          if (
            latest.document
            && latest.document.width * latest.document.height >= 4_000_000
            && !tabTransitionRef.current
          ) {
            const liveState = useEditorStore.getState();
            const tool = liveState.activeTool;
            if (
              !liveState.hubOpen
              && (
                tool === 'brush'
                || tool === 'pencil'
                || tool === 'eraser'
                || tool === 'clone'
                || tool === 'dodgeBurn'
                || tool === 'sponge'
                || tool === 'smudge'
                || tool === 'blurSharpen'
                || tool === 'heal'
              )
            ) {
              const targetKind = liveState.activeEditTarget?.kind === 'mask' ? 'mask' : 'layer';
              const targetLayerId = liveState.activeEditTarget?.layerId ?? latest.document.activeLayerId;
              const warmKey = targetLayerId ? `${latest.document.id}:${targetLayerId}:${targetKind}` : null;
              if (warmKey && warmKey !== warmedStrokeTargetKey && warmStrokeFrame === 0) {
                const expectedDocId = latest.document.id;
                warmStrokeFrame = window.requestAnimationFrame(() => {
                  warmStrokeFrame = 0;
                  if (
                    compositorRef.current === compositor
                    && !renderHaltedRef.current
                    && !compositor.isContextLost()
                    && !tabTransitionRef.current
                    && !documentTrimmedHidden()
                    && !useEditorStore.getState().hubOpen
                    && useEditorStore.getState().document?.id === expectedDocId
                    && targetLayerId
                    && compositor.warmStrokeBackup(targetLayerId, targetKind)
                  ) {
                    warmedStrokeTargetKey = warmKey;
                  }
                });
              }
            }
          }
        } catch {
          renderHaltedRef.current = true;
          presentedQuickMaskGpu = false;
          presentedQuickMaskCompositor = null;
          revokeAllDisplayedTransientFrames();
          clearActiveTransientDocumentPreview('renderer-unavailable');
          controller.cancelIdleRetirement();
          setEngineError(engineFailureState());
        }
      }
      } finally {
        controller.endPass();
      }
    };

    renderNowRef.current = renderFrame;
    scheduleRenderRef.current = () => controller.schedule();
    cancelIdleRetirementRef.current = () => controller.cancelIdleRetirement();
    if (needsAnotherFrame()) controller.schedule();

    return () => {
      renderNowRef.current = null;
      scheduleRenderRef.current = () => {};
      cancelIdleRetirementRef.current = () => {};
      if (interactiveSettleTimer !== null) {
        window.clearTimeout(interactiveSettleTimer);
      }
      if (warmStrokeFrame !== 0) {
        window.cancelAnimationFrame(warmStrokeFrame);
      }
      controller.dispose();
    };
  }, [clearActiveTransientDocumentPreview, dragPreviewDocumentRef, interactionRef, notePresentedTransientFrame, quickMaskStrokeRef, revokeAllDisplayedTransientFrames, tabTransitionRef]);

  // Marching-ants motion is a preference, not information: the dashed outline
  // delimits the selection identically whether or not the dashes crawl. Held in
  // a ref so the overlay's own rAF loop picks a preference change up on the next
  // frame, rather than tearing down and re-subscribing the whole overlay effect.
  const prefersReducedMotion = usePrefersReducedMotion();
  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  // Only the person's own view moves count; the fit of a newly landed document does not.
  const viewportSample: ContextViewportSample = { panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom, documentId: document?.id ?? null };
  if (viewportChangeIsUserActivity(previousViewportRef.current, viewportSample, useEditorStore.getState().viewportFollowsCanvas)) {
    lastViewportActivityAtRef.current = Date.now();
  }
  previousViewportRef.current = viewportSample;

  useEffect(() => {
    let frame = 0;
    const overlay = overlayRef.current;
    const context = overlay?.getContext('2d');

    if (!overlay || !context) {
      return undefined;
    }

    const cloneCursorPreview = cloneCursorPreviewRef.current;
    let viewport = viewportRef.current;
    let boundaryViewport = viewport;

    const toScreen = (point: LocalPoint): LocalPoint => ({
      x: viewport.panX + point.x * viewport.zoom,
      y: viewport.panY + point.y * viewport.zoom,
    });
    const cornersOnScreen = (corners: TransformCorners): TransformCorners => (
      [toScreen(corners[0]), toScreen(corners[1]), toScreen(corners[2]), toScreen(corners[3])]
    );
    /** A lasso's first point, once there are enough points for a click on it to close the outline. */
    const closingPointZones = (points: readonly LocalPoint[], enough: number) => (
      points.length >= enough ? [pointZone(toScreen(points[0]!))] : []
    );
    // While quick mask is active the committed selection renders as the red
    // tint instead of marching ants, so the boundary extraction is skipped
    // outright; wand/overlay *preview* boundaries keep drawing.
    let committedSelectionBoundary = !quickMaskActive && !subjectSelectionPreview && !selectionRefinement.view?.preview && !transformingSelection && !overlayPreviewAlone && document?.selection?.bounds
      ? selectionBoundary(document.selection, viewport, canvasSize, 'committed')
      : null;
    let wandPreviewBoundary = !subjectSelectionPreview && wandPreviewSelection?.bounds
      ? selectionBoundary(wandPreviewSelection, viewport, canvasSize, 'preview')
      : null;
    let overlayPreviewBoundary = displayedOverlayPreview?.bounds
      ? selectionBoundary(displayedOverlayPreview, viewport, canvasSize, 'preview')
      : null;

    /*
      PERF/F10 — all three ants boundaries are computed from dependencies, so
      which ants this instance animates is fixed for its lifetime. A null
      committed boundary can still coexist with a live wand or overlay preview,
      which is why the two previews are ORed into their own step.
    */
    const committedAntsPresent = committedSelectionBoundary !== null;
    const previewAntsPresent = wandPreviewBoundary !== null || overlayPreviewBoundary !== null;
    /** The live values behind the last PAINTED frame; `null` until this instance paints once. */
    let paintedOverlaySignature: OverlayLiveSignature | null = null;
    let canvasInk = readCanvasInk();
    const refreshHandleInk = () => {
      canvasInk = readCanvasInk();
      paintedOverlaySignature = null;
    };
    window.addEventListener(APPEARANCE_RESOLVED_EVENT, refreshHandleInk);


    if (!quickMaskActive) {
      // Do not retain a stale (up to 4M px) tint raster across an exit.
      quickMaskTintRef.current = null;
    }

    /**
     * Blit the quick-mask tint while a Quick Mask brush stroke is actively
     * mutating coverage. Steady-state Quick Mask (pan/zoom with no live stroke)
     * is rendered directly on the GPU in `presentFragmentShader` (`uMaskView == 3`).
     * Reuses the offscreen canvas and ImageData across strokes until Quick Mask
     * exits, and refreshes only the stroke's dirty rect in place using the exact
     * commit rule.
     */
    const drawQuickMaskTint = (session: NonNullable<typeof quickMaskStrokeRef.current>) => {
      if (!document) {
        return;
      }

      const committedSelection = document.selection;
      const cache = quickMaskTintRef.current;
      const fresh = cache !== null
        && cache.key.selection === committedSelection
        && cache.key.zoom === viewport.zoom
        && cache.key.panX === viewport.panX
        && cache.key.panY === viewport.panY
        && cache.key.width === canvasSize.width
        && cache.key.height === canvasSize.height
        && cache.strokeSession === session;

      let entry = fresh ? cache : null;

      if (!entry) {
        entry = {
          key: {
            selection: committedSelection,
            zoom: viewport.zoom,
            panX: viewport.panX,
            panY: viewport.panY,
            width: canvasSize.width,
            height: canvasSize.height,
          },
          tint: rasterizeQuickMaskTint(
            committedSelection,
            { width: document.width, height: document.height },
            viewport,
            canvasSize,
            undefined,
            cache?.tint ?? null,
            useMaskTintStore.getState().tint.rgb,
          ),
          strokeSession: session,
          strokeRevision: null,
        };
        quickMaskTintRef.current = entry;
      }

      const tint = entry.tint;

      if (!tint) {
        return;
      }

      if (session.revision !== entry.strokeRevision) {
        // Only the dabs since the last refresh need re-tinting while the cache is fresh and already
        // holds this stroke; the first frame after a rebuild repaints the cumulative rect.
        const incremental = fresh && entry.strokeRevision !== null;
        const dirtyRect = incremental ? strokePendingDirtyRect(session.stroke) : strokeDirtyRect(session.stroke);

        if (dirtyRect) {
          refreshQuickMaskTintRegion(
            tint,
            session.baseSelection,
            { width: document.width, height: document.height },
            viewport,
            strokeCoverageSource(session.stroke),
            dirtyRect,
            session.gray,
            session.kind,
            session.opacity,
          );
        }

        clearPendingStrokeBounds([session.stroke]);
        entry.strokeRevision = session.revision;
      }

      context.save();
      context.imageSmoothingEnabled = false;
      context.drawImage(tint.canvas, 0, 0, tint.drawWidth, tint.drawHeight);
      context.restore();
    };

    const drawRect = (rect: RectShape) => {
      const a = toScreen({ x: rect.x, y: rect.y });
      const b = toScreen({ x: rect.x + rect.w, y: rect.y + rect.h });
      context.beginPath();
      const x = crispLine(a.x, canvasInk);
      const y = crispLine(a.y, canvasInk);
      context.rect(x, y, crispLine(b.x, canvasInk) - x, crispLine(b.y, canvasInk) - y);
      strokeCased(context, canvasInk);
    };

    const drawSizeChip = (size: { w: number; h: number }, place: (box: RectMeasurementBox) => LocalPoint) => {
      if (size.w < 1 || size.h < 1) {
        return;
      }

      const label = dimensionText(Math.round(size.w), Math.round(size.h));
      const padX = 6;
      const height = 20;

      context.font = READOUT_FONT;
      context.textBaseline = 'middle';

      const width = Math.ceil(readoutTextWidth(context, label)) + padX * 2;
      const { x, y } = place({ height, width });

      drawReadoutPlate(context, x, y, width, height);
      context.fillStyle = READOUT_TEXT;
      context.fillText(label, x + padX, y + height / 2);
      // The other readouts place their text on the default baseline; a leaked 'middle' drops it below their pill's centre.
      context.textBaseline = 'alphabetic';
    };

    const drawRectMeasurement = (rect: RectShape) => drawSizeChip(rect, (box) => rectMeasurementPlacement(
      toScreen({ x: rect.x, y: rect.y }),
      { height: rect.h * viewport.zoom, width: rect.w * viewport.zoom },
      box,
      canvasSize,
    ));

    const canvasBox = {
      left: showRulers ? RULER_LEFT_WIDTH : 0,
      right: canvasSize.width,
      top: showRulers ? RULER_TOP_HEIGHT : 0,
      bottom: canvasSize.height,
    };
    /** Set by the frame painters each repaint; null when nothing on screen has a handle to keep clear. */
    let handleClaim: HandleClaim | null = null;
    /** The floating controls' boxes as of the last claim. */
    let floatingSeats: ReturnType<typeof handleChromeYield.sync> = [];
    /** Clears the floating controls off a frame's handles; returns what its readouts must stay off. */
    const claimHandles = (claim: HandleClaim) => {
      handleClaim = claim;
      floatingSeats = handleChromeYield.sync(overlay, claim, performance.now());
      return claim.drag ? [...claim.zones, ...floatingSeats, pointerZone(claim.drag)] : [...claim.zones, ...floatingSeats];
    };
    /** The angle beside the pointer during a turn, clear of the frame's handles and the floating controls. */
    const drawAnglePill = (angle: number, pointer: LocalPoint, zones: HandleClaim['zones']) =>
      drawHudPill(rotationAngleText(angle), pointer, [...zones, ...floatingSeats]);
    /** The size readout of a frame with handles, given its corners on screen. */
    const drawFrameSize = (corners: TransformCorners, size: { w: number; h: number }, avoid: ReturnType<typeof claimHandles>) => {
      drawSizeChip(size, (box) => sizeLabelPlacement(corners, box, canvasBox, avoid));
    };

    const drawCropShield = (rect: RectShape, dragging: boolean) => {
      if (!document) {
        return;
      }

      const crop = clampRectToDocument(rect, document);

      if (!rectHasArea(crop)) {
        return;
      }

      const documentOrigin = toScreen({ x: 0, y: 0 });
      const documentWidth = document.width * viewport.zoom;
      const documentHeight = document.height * viewport.zoom;
      const cropOrigin = toScreen({ x: crop.x, y: crop.y });
      const cropWidth = crop.w * viewport.zoom;
      const cropHeight = crop.h * viewport.zoom;

      context.save();
      context.fillStyle = cropShadeFill(dragging);
      context.beginPath();
      context.rect(documentOrigin.x, documentOrigin.y, documentWidth, documentHeight);
      context.rect(cropOrigin.x, cropOrigin.y, cropWidth, cropHeight);
      context.fill('evenodd');
      context.restore();
    };

    // Draws the general transform quad: a rotated box and a perspective quad are
    // the same four document-space corners (ADR 0012). Square handles mark the
    // corners (perspective), diamonds the edge midpoints (skew), circles rotate.
    // The handle being dragged fills with the outline's ink; the rotate circles step aside while a side or corner moves.
    const drawTransformQuad = (quadCorners: TransformCorners, drag: { mode: string; handleIndex?: number } | null = null) => {
      const stateOf = (kind: 'corner' | 'edge' | 'rotate', index: number): HandleState => (
        drag?.mode === kind && drag.handleIndex === index ? 'active'
          : !drag && hovered?.kind === kind && hovered.index === index ? 'hover' : 'rest'
      );
      const [a, b, c, d] = quadCorners.map(toScreen) as [LocalPoint, LocalPoint, LocalPoint, LocalPoint];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      // An upright box sits on whole pixels, which keeps its hairline one row wide; a tilted one is smoothed anyway.
      const upright = a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x;
      const at = (value: number) => (upright ? crispLine(value, canvasInk) : value);
      context.beginPath();
      context.moveTo(at(a.x), at(a.y));
      for (const corner of [b, c, d]) context.lineTo(at(corner.x), at(corner.y));
      context.closePath();
      strokeCased(context, canvasInk);

      transformEdgeMidpoints(quadCorners).map(toScreen).forEach((midpoint, index) => {
        drawHandle(context, 'side', midpoint, canvasInk, stateOf('edge', index), upright ? 0 : angle);
      });
      [a, b, c, d].forEach((corner, index) => {
        drawHandle(context, 'corner', corner, canvasInk, stateOf('corner', index), upright ? 0 : angle);
      });

      if (drag?.mode === 'rotate') drawTargetMark(context, toScreen(quadCentroid(quadCorners)), canvasInk, 5);
      if (drag && drag.mode !== 'rotate') return;
      transformRotateHandles(quadCorners, viewport.zoom).map(toScreen).forEach((handle, index) => {
        drawHandle(context, 'round', handle, canvasInk, stateOf('rotate', index));
      });
    };

    const drawPixelGrid = () => {
      if (document && showPixelGrid) drawPixelGridLines(context, document, viewport, canvasSize);
    };

    let snapMarks: readonly GuideSnapMark[] | null = null;
    let hovered: HoveredHandle | null = null;
    let hoveredAt: { readonly cursor: LocalPoint | null; readonly viewport: typeof viewport } | null = null;
    const drawGuides = () => {
      if (!document || !showGuides) {
        return;
      }

      const documentLeft = viewport.panX;
      const documentTop = viewport.panY;
      const documentWidth = document.width * viewport.zoom;
      const documentHeight = document.height * viewport.zoom;

      if (
        documentLeft >= canvasSize.width ||
        documentTop >= canvasSize.height ||
        documentLeft + documentWidth <= 0 ||
        documentTop + documentHeight <= 0
      ) {
        return;
      }

      context.save();
      context.beginPath();
      context.rect(documentLeft, documentTop, documentWidth, documentHeight);
      context.clip();
      context.setLineDash([]);
      context.lineWidth = 1;

      for (const guide of guidesWithDraft(document.guides, guideDraft)) {
        const active = guide.id === selectedGuideId || guide.id === CANVAS_GUIDE_DRAFT_ID || guide.id === guideDraft?.guideId
          || Boolean(snapMarks?.some((mark) => mark.orientation === guide.orientation && mark.position === guide.position));
        const position = Math.round(
          (guide.orientation === 'vertical' ? viewport.panX : viewport.panY) + guide.position * viewport.zoom,
        ) + 0.5;

        const stroke = guideStrokeStyle(active, canvasInk);
        context.beginPath();

        if (guide.orientation === 'vertical') {
          context.moveTo(position, documentTop);
          context.lineTo(position, documentTop + documentHeight);
        } else {
          context.moveTo(documentLeft, position);
          context.lineTo(documentLeft + documentWidth, position);
        }

        context.lineWidth = stroke.lineWidth + 2;
        context.strokeStyle = stroke.casingStyle;
        context.stroke();
        context.lineWidth = stroke.lineWidth;
        context.strokeStyle = stroke.strokeStyle;
        context.stroke();
      }

      // A focused guide widened the shared stroke; the layout frames below draw
      // their own dashes and colours but never their own width.
      context.lineWidth = 1;

      for (const frame of document.layoutFrames) {
        if (!frame.visible) continue;
        const left = viewport.panX + frame.x * viewport.zoom;
        const top = viewport.panY + frame.y * viewport.zoom;
        const width = frame.width * viewport.zoom;
        const height = frame.height * viewport.zoom;
        context.beginPath();
        context.rect(crisp(left), crisp(top), width, height);
        strokeCased(context, canvasInk, { alpha: 0.82, dash: [5, 4], width: 1 });
        const safeLeft = left + frame.safeArea.left * viewport.zoom;
        const safeTop = top + frame.safeArea.top * viewport.zoom;
        const safeWidth = width - (frame.safeArea.left + frame.safeArea.right) * viewport.zoom;
        const safeHeight = height - (frame.safeArea.top + frame.safeArea.bottom) * viewport.zoom;
        // One ink for the frame and its safe area: the finer dash tells them apart.
        context.beginPath();
        context.rect(crisp(safeLeft), crisp(safeTop), Math.max(0, safeWidth), Math.max(0, safeHeight));
        strokeCased(context, canvasInk, { alpha: 0.78, dash: [2, 3], width: 1 });
        // Column strokes are deliberately clipped to the frame's content box.
        // A half-pixel canvas stroke otherwise leaks into the margin at every
        // zoom level, despite `layoutFrameColumns` itself returning geometry
        // that is mathematically inside that box.
        const contentLeft = left + frame.margin.left * viewport.zoom;
        const contentTop = top + frame.margin.top * viewport.zoom;
        const contentWidth = Math.max(0, width - (frame.margin.left + frame.margin.right) * viewport.zoom);
        const contentHeight = Math.max(0, height - (frame.margin.top + frame.margin.bottom) * viewport.zoom);
        context.save();
        context.beginPath();
        context.rect(contentLeft, contentTop, contentWidth, contentHeight);
        context.clip();
        for (const column of layoutFrameColumns(frame)) {
          const x = viewport.panX + column.x * viewport.zoom;
          const y = viewport.panY + column.y * viewport.zoom;
          const columnWidth = column.width * viewport.zoom;
          const columnHeight = column.height * viewport.zoom;
          context.beginPath();
          context.rect(crisp(x), crisp(y), columnWidth, columnHeight);
          strokeCased(context, canvasInk, { alpha: 0.4, dash: [2, 3], width: 1 });
        }
        context.restore();
      }

      context.restore();
    };

    const drawSymmetryAxes = () => {
      if (
        !document ||
        (activeTool !== 'brush' && activeTool !== 'pencil' && activeTool !== 'eraser')
      ) {
        return;
      }

      const documentLeft = viewport.panX;
      const documentTop = viewport.panY;
      const documentWidth = document.width * viewport.zoom;
      const documentHeight = document.height * viewport.zoom;
      const centreX = documentLeft + documentWidth / 2;
      const centreY = documentTop + documentHeight / 2;
      const mode = toolOptions.symmetryMode;

      context.save();
      context.beginPath();
      context.rect(documentLeft, documentTop, documentWidth, documentHeight);
      context.clip();

      const strokeGuide = (
        startX: number,
        startY: number,
        endX: number,
        endY: number,
        accentAlpha = 0.72,
        dash: readonly number[] = [6, 4],
      ) => {
        context.beginPath();
        context.moveTo(startX, startY);
        context.lineTo(endX, endY);
        context.setLineDash([...dash]);
        context.lineWidth = 3;
        context.strokeStyle = inkCasing(canvasInk, 0.58);
        context.stroke();
        context.lineWidth = 1;
        context.strokeStyle = inkAlpha(canvasInk.ink, accentAlpha);
        context.stroke();
      };

      switch (mode) {
        case 'off':
          break;
        case 'vertical':
          strokeGuide(centreX, documentTop, centreX, documentTop + documentHeight, 0.9);
          break;
        case 'horizontal':
          strokeGuide(documentLeft, centreY, documentLeft + documentWidth, centreY, 0.9);
          break;
        case 'both':
          strokeGuide(centreX, documentTop, centreX, documentTop + documentHeight, 0.9);
          strokeGuide(documentLeft, centreY, documentLeft + documentWidth, centreY, 0.9);
          break;
        case 'radial': {
          const segments = normalizeRadialSymmetrySegments(toolOptions.symmetrySegments);
          if (segments <= 1) break;

          const guideCount = toolOptions.symmetryMirror ? segments * 2 : segments;
          const radius = Math.hypot(documentWidth, documentHeight);
          for (let index = 0; index < guideCount; index += 1) {
            const angle = -Math.PI / 2 + Math.PI * 2 * index / guideCount;
            const secondary = toolOptions.symmetryMirror && index % 2 === 1;
            strokeGuide(
              centreX,
              centreY,
              centreX + Math.cos(angle) * radius,
              centreY + Math.sin(angle) * radius,
              index === 0 ? 0.9 : secondary ? 0.36 : 0.56,
              secondary ? [2, 5] : [6, 4],
            );
          }

          context.setLineDash([]);
          context.beginPath();
          context.arc(centreX, centreY, 4, 0, Math.PI * 2);
          context.lineWidth = 3;
          context.strokeStyle = inkCasing(canvasInk, 0.7);
          context.stroke();
          context.lineWidth = 1;
          context.strokeStyle = inkAlpha(canvasInk.ink, 0.9);
          context.stroke();
          break;
        }
        default: {
          const exhaustive: never = mode;
          context.restore();
          return exhaustive;
        }
      }

      context.restore();
    };

    const drawPickerSampleFootprint = () => {
      const cursor = brushCursorRef.current;

      if (!document || activeTool !== 'picker' || !cursor) {
        return;
      }

      const sampleSize = toolOptions.pickerSampleSize;
      const radius = Math.floor(sampleSize / 2);
      const docX = Math.floor((cursor.x - viewport.panX) / viewport.zoom);
      const docY = Math.floor((cursor.y - viewport.panY) / viewport.zoom);

      if (docX < 0 || docY < 0 || docX >= document.width || docY >= document.height) {
        return;
      }

      let rect: RectShape = {
        x: docX - radius,
        y: docY - radius,
        w: sampleSize,
        h: sampleSize,
      };
      let footprintCorners: LocalPoint[] | null = null;

      if (toolOptions.pickerSampleMerged) {
        rect = {
          x: Math.max(0, rect.x),
          y: Math.max(0, rect.y),
          w: Math.min(document.width, rect.x + rect.w) - Math.max(0, rect.x),
          h: Math.min(document.height, rect.y + rect.h) - Math.max(0, rect.y),
        };
      } else {
        const layer = pickerSampleLayer(document);

        if (!layer) {
          return;
        }

        const samplePoint = documentToSourcePoint(layer, { x: docX + 0.5, y: docY + 0.5 });
        const sampleX = Math.floor(samplePoint.x);
        const sampleY = Math.floor(samplePoint.y);
        const sourceSize = layerSourceSize(layer);

        if (sampleX < 0 || sampleY < 0 || sampleX >= sourceSize.w || sampleY >= sourceSize.h) {
          return;
        }

        const localRect = {
          x: Math.max(0, sampleX - radius),
          y: Math.max(0, sampleY - radius),
          w: Math.min(sourceSize.w, sampleX + radius + 1) - Math.max(0, sampleX - radius),
          h: Math.min(sourceSize.h, sampleY + radius + 1) - Math.max(0, sampleY - radius),
        };

        footprintCorners = [
          sourceToDocumentPoint(layer, { x: localRect.x, y: localRect.y }),
          sourceToDocumentPoint(layer, { x: localRect.x + localRect.w, y: localRect.y }),
          sourceToDocumentPoint(layer, { x: localRect.x + localRect.w, y: localRect.y + localRect.h }),
          sourceToDocumentPoint(layer, { x: localRect.x, y: localRect.y + localRect.h }),
        ];
        const xs = footprintCorners.map((point) => point.x);
        const ys = footprintCorners.map((point) => point.y);
        rect = {
          x: Math.min(...xs),
          y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs),
          h: Math.max(...ys) - Math.min(...ys),
        };
      }

      if (rect.w <= 0 || rect.h <= 0) {
        return;
      }

      context.beginPath();
      if (footprintCorners) {
        const screenCorners = footprintCorners.map(toScreen);
        context.moveTo(screenCorners[0]?.x ?? 0, screenCorners[0]?.y ?? 0);
        for (let index = 1; index < screenCorners.length; index += 1) {
          context.lineTo(screenCorners[index]?.x ?? 0, screenCorners[index]?.y ?? 0);
        }
        context.closePath();
      } else {
        const origin = toScreen({ x: rect.x, y: rect.y });
        const width = Math.max(5, rect.w * viewport.zoom);
        const height = Math.max(5, rect.h * viewport.zoom);
        // Zoomed out, the smallest box still centers on the pixels it stands for.
        context.rect(origin.x - (width - rect.w * viewport.zoom) / 2, origin.y - (height - rect.h * viewport.zoom) / 2, width, height);
      }
      strokeCased(context, canvasInk);
    };

    // Where the last pick was taken. The loupe and Tool Options say which colour it was.
    const drawLastPickMark = () => {
      if (!document || activeTool !== 'picker' || !lastPickedColor) {
        return;
      }

      if (lastPickedColor.x < 0 || lastPickedColor.y < 0 || lastPickedColor.x >= document.width || lastPickedColor.y >= document.height) {
        return;
      }

      const anchor = toScreen({ x: lastPickedColor.x + 0.5, y: lastPickedColor.y + 0.5 });
      context.beginPath();
      context.moveTo(anchor.x - 6, anchor.y);
      context.lineTo(anchor.x + 6, anchor.y);
      context.moveTo(anchor.x, anchor.y - 6);
      context.lineTo(anchor.x, anchor.y + 6);
      context.rect(anchor.x - 3, anchor.y - 3, 6, 6);
      strokeCased(context, canvasInk);
    };

    // A one-line readout, offset from a screen point.
    const drawHudPill = (text: string, anchor: { x: number; y: number }, avoid?: ReturnType<typeof claimHandles>) => {
      context.font = READOUT_FONT;
      const pillWidth = hudPanelWidth([readoutTextWidth(context, text)], 16, canvasSize.width);
      const pillHeight = 20;
      const { x: pillX, y: pillY } = avoid ? pointerPillPlacement(anchor, { width: pillWidth, height: pillHeight }, canvasBox, avoid) : {
        x: clampNumber(anchor.x + 14, 6, Math.max(6, canvasSize.width - pillWidth - 6)),
        y: clampNumber(anchor.y + 14, 6, Math.max(6, canvasSize.height - pillHeight - 6)),
      };

      drawReadoutPlate(context, pillX, pillY, pillWidth, pillHeight);
      context.fillStyle = READOUT_TEXT;
      context.fillText(text, pillX + 8, pillY + 14);
      return { left: pillX, right: pillX + pillWidth, top: pillY, bottom: pillY + pillHeight };
    };

    const pickedSource = cloneSourcePoint(cloneSource, document?.id);
    const cloneLayer = activeTool === 'clone' ? activeRasterLayer(document) : null;
    const cloningMask = Boolean(cloneLayer?.hasMask && activeEditTarget?.layerId === cloneLayer.id && activeEditTarget.kind === 'mask');
    // Automatic healing finds its own source, so the picked Clone source is not drawn.
    const sourcePoint = (activeTool === 'heal' && toolOptions.healAutomatic !== false)
      || (activeTool === 'clone' && pickedSource
      && (!document || !clonePaintLayerIsEligible(cloneLayer, cloningMask)
        || !cloneSourceBufferPoint(pickedSource, document, cloneLayer, toolOptions.cloneSampleMerged)))
      ? null : pickedSource;
    const tracksCursor = overlayUsesLiveCursor(activeTool, interaction?.type ?? null);

    const draw = () => {
      /*
        PERF/F10 — read every live input this frame could draw from, then skip
        the frame outright when none of them moved. The early return MUST stay
        above `setTransform`/`clearRect`: clearing and then skipping the painters
        would blank the overlay instead of preserving it.
      */
      viewport = viewportRef.current;
      const quickMaskSession = quickMaskStrokeRef.current;
      const frameNow = performance.now();
      // A mark outlives its drag in the ref; only a live drag shows it.
      snapMarks = moveRef.current !== null || guideDragRef.current !== null ? guideSnapMarksRef.current : null;
      // The effect re-runs for a new document, tool or gesture; between runs only the pointer and the view move.
      const pointer = brushCursorRef.current;
      if (document && (hoveredAt?.cursor !== pointer || hoveredAt.viewport !== viewport)) {
        hoveredAt = { cursor: pointer, viewport };
        hovered = pointer && hoveredHandle({
          activeTool, document, interaction, selectedLayerIds: useEditorStore.getState().selectedLayerIds, zoom: viewport.zoom,
          point: { x: (pointer.x - viewport.panX) / viewport.zoom, y: (pointer.y - viewport.panY) / viewport.zoom },
        });
      }
      const liveSignature: OverlayLiveSignature = {
        hoveredHandle: hoveredHandleKey(hovered),
        reducedMotion: prefersReducedMotionRef.current,
        surfaceWidth: overlay.width,
        surfaceHeight: overlay.height,
        viewportPanX: viewport.panX,
        viewportPanY: viewport.panY,
        viewportZoom: viewport.zoom,
        cursor: tracksCursor ? brushCursorRef.current : null,
        cloneSource: sourcePoint,
        cloneAlignedOffset: cloneAlignedOffsetRef.current,
        cloneStrokeOffset: cloneRef.current?.sampleOffset ?? healStrokeRef.current?.sourceOffset ?? null,
        quickMaskSession,
        quickMaskRevision: quickMaskSession ? quickMaskSession.revision : -1,
        selectionCarry: selectionMoveRef.current?.delta ?? null,
        snapMarks,
        snapFadeStep: snapMarks ? guideSnapFadeStep(Math.max(...snapMarks.map(({ since }) => since)), frameNow, prefersReducedMotionRef.current) : -1,
        moveMarks: moveRef.current?.marks ?? null,
        moveHover: activeTool === 'move' ? moveHoverRef.current : null,
        moveSelection: activeTool === 'move' || activeTool === 'transform' ? useEditorStore.getState().selectedLayerIds : null,
        pressBlocked: pressBlockedRef.current,
        brushRingHidden: brushRingHiddenRef.current,
        brushHud: brushHudRef.current,
        liquifyMark: activeTool === 'liquify'
          ? liquifyRingMark(useEditorStore.getState().toolOptions.liquifyMode, liquifyRef.current ? liquifyRef.current.invertMode : altHeldRef.current)
          : 'none',
        antsCommittedStep: committedAntsPresent ? antsDashStep(frameNow, ANTS_COMMITTED_STEP_MS, prefersReducedMotionRef.current) : 0,
        antsPreviewStep: previewAntsPresent ? antsDashStep(frameNow, ANTS_PREVIEW_STEP_MS, prefersReducedMotionRef.current) : 0,
      };

      const boundaryAdvanced = (committedSelectionBoundary ? advanceSelectionBoundary(committedSelectionBoundary) : false)
        || (wandPreviewBoundary ? advanceSelectionBoundary(wandPreviewBoundary) : false)
        || (overlayPreviewBoundary ? advanceSelectionBoundary(overlayPreviewBoundary) : false);
      if (boundaryAdvanced || cloneCursorPreviewRef.current.consumeDirty()) {
        paintedOverlaySignature = null;
      }

      if (overlayRepaintIsRedundant(paintedOverlaySignature, liveSignature)) {
        // Controls that moved since: repaint next frame so the readout stays off them.
        if (handleChromeYield.recheck(overlay, frameNow)) paintedOverlaySignature = null;
        frame = window.requestAnimationFrame(draw);
        return;
      }

      if (
        boundaryViewport.panX !== viewport.panX
        || boundaryViewport.panY !== viewport.panY
        || boundaryViewport.zoom !== viewport.zoom
      ) {
        boundaryViewport = viewport;
        committedSelectionBoundary = !quickMaskActive && !subjectSelectionPreview && !selectionRefinement.view?.preview && !transformingSelection && !overlayPreviewAlone && document?.selection?.bounds
          ? selectionBoundary(document.selection, viewport, canvasSize, 'committed')
          : null;
        wandPreviewBoundary = !subjectSelectionPreview && wandPreviewSelection?.bounds
          ? selectionBoundary(wandPreviewSelection, viewport, canvasSize, 'preview')
          : null;
        overlayPreviewBoundary = displayedOverlayPreview?.bounds
          ? selectionBoundary(displayedOverlayPreview, viewport, canvasSize, 'preview')
          : null;
      }

      paintedOverlaySignature = liveSignature;
      handleClaim = null;

      context.setTransform(canvasSize.dpr, 0, 0, canvasSize.dpr, 0, 0);
      context.clearRect(0, 0, canvasSize.width, canvasSize.height);

      drawPixelGrid();
      drawGuides();
      if (snapMarks && document) drawGuideSnapMarks(context, viewport, document, snapMarks, { now: frameNow, reducedMotion: liveSignature.reducedMotion }, canvasInk);
      drawSymmetryAxes();
      drawPickerSampleFootprint();

      if (quickMaskActive && quickMaskSession !== null) {
        drawQuickMaskTint(quickMaskSession);
      }

      if (committedSelectionBoundary) {
        // A selection being carried by its tool draws shifted; the mask itself
        // is rebuilt once, on release.
        const carried = liveSignature.selectionCarry as { x: number; y: number } | null;
        if (carried && (carried.x !== 0 || carried.y !== 0)) {
          context.save();
          context.translate(carried.x * viewport.zoom, carried.y * viewport.zoom);
          drawMarchingAnts(context, committedSelectionBoundary, liveSignature.antsCommittedStep);
          context.restore();
          const carriedBounds = document?.selection?.bounds;
          if (carriedBounds && brushCursorRef.current) {
            drawSelectionCarryReadout(context, { x: carriedBounds.x + carried.x, y: carriedBounds.y + carried.y }, brushCursorRef.current, canvasSize);
          }
        } else {
          drawMarchingAnts(context, committedSelectionBoundary, liveSignature.antsCommittedStep);
        }
      }

      if (wandPreviewBoundary) {
        drawMarchingAnts(context, wandPreviewBoundary, liveSignature.antsPreviewStep, 'preview', canvasInk);
      }

      if (overlayPreviewBoundary) {
        drawMarchingAnts(context, overlayPreviewBoundary, liveSignature.antsPreviewStep, 'preview', canvasInk);
      }

      if (interaction?.type === 'marquee') {
        drawMarqueeDragOverlay(context, {
          rect: interaction.rect,
          currentDocPoint: interaction.current,
          shape: toolOptions.marqueeShape,
          documentBounds: document ? { width: document.width, height: document.height } : null,
          toScreen,
          dpr: canvasSize.dpr,
          canvasSize,
          cursorScreen: brushCursorRef.current,
          ink: canvasInk,
        });
        claimHandles({ zones: [], drag: toScreen(interaction.current) });
      } else if (interaction?.type === 'text-placement') {
        drawRect(interaction.rect);
        if (rectHasArea(interaction.rect)) drawSnapLines(context, toScreen, heldPlacementLines('text', interaction.rect, interaction.snapLines), canvasInk);
        drawRectMeasurement(interaction.rect);
      } else if (interaction?.type === 'lasso') {
        drawLassoDragOverlay(context, {
          mode: interaction.mode,
          points: interaction.points,
          preview: interaction.preview,
          toScreen,
          canvasSize,
          cursorScreen: brushCursorRef.current,
          ink: canvasInk,
        });
        const lastPoint = interaction.points[interaction.points.length - 1];
        // Between a polygon's clicks no button is down, so only its closing point claims room.
        if (interaction.mode === 'polygon') claimHandles({ zones: closingPointZones(interaction.points, 3), drag: null });
        else if (lastPoint) claimHandles({ zones: [], drag: toScreen(lastPoint) });
      } else if (interaction?.type === 'magneticLasso') {
        drawMagneticLassoDragOverlay(context, interaction, {
          toScreen,
          canvasSize,
          cursorScreen: brushCursorRef.current,
          ink: canvasInk,
        });
        claimHandles({ zones: closingPointZones(interaction.anchors, 2), drag: null });
      } else if (interaction?.type === 'shape') {
        // Preview the primitive the tool will actually commit, not a generic
        // rubber band: the same `shapePathFromRect` the store calls, flattened.
        const preview = shapePathFromRect(
          toolOptions.shapeKind,
          interaction.rect,
          toolOptions.shapeSides,
          { cornerRadius: toolOptions.shapeCornerRadius },
        );
        const outline = flattenVectorPath(preview);
        // A Line is always a stroke, whatever the two switches say.
        const isLine = toolOptions.shapeKind === 'line';
        if (document && shapeDragHasExtent(toolOptions.shapeKind, interaction.rect)) {
          paintDraftShape(context, toScreen, outline, {
            fill: !isLine && toolOptions.vectorFillEnabled ? foregroundColor : null,
            stroke: isLine || toolOptions.vectorStrokeEnabled ? { color: backgroundColor, width: toolOptions.vectorStrokeWidth } : null,
          }, { zoom: viewport.zoom, size: document });
          drawSnapLines(context, toScreen, heldPlacementLines(toolOptions.shapeKind, interaction.rect, interaction.snapLines), canvasInk);
        }
        strokeDocumentPolylines(context, toScreen, outline, canvasInk);
        // A line's box is signed and often has no height, so it reads out its own
        // length and angle at the end being dragged.
        const box = interaction.rect;
        if (toolOptions.shapeKind !== 'line') {
          drawRectMeasurement(box);
        } else if (Math.hypot(box.w, box.h) >= 1) {
          drawHudPill(lineMeasureText(box.w, box.h), toScreen({ x: box.x + box.w, y: box.y + box.h }));
        }
      } else if (interaction?.type === 'pen') {
        const draft = penDraftToVectorPath(interaction.anchors, interaction.closed);

        if (draft) {
          strokeDocumentPolylines(context, toScreen, flattenVectorPath(draft), canvasInk);
        }

        // Rubber band from the last anchor to the cursor so the next segment is visible
        // before it is committed.
        const nextSegment = interaction.drag
          ? null
          : penNextSegment(interaction.anchors, interaction.cursor, viewport.zoom);

        if (nextSegment) {
          strokeDocumentPolylines(context, toScreen, flattenVectorPath(nextSegment), canvasInk, { dash: [4, 4] });
        }

        drawPenAnchors(context, toScreen, interaction.anchors, interaction.cursor, canvasInk);

        const closeCue = interaction.drag ? null : penCloseCue(interaction.anchors, interaction.cursor, viewport.zoom);
        const firstAnchor = interaction.anchors[0];
        if (closeCue && firstAnchor) drawHudPill(closeCue, toScreen(firstAnchor));
      } else if (interaction?.type === 'gradient') {
        drawGradientLine(context, toScreen(interaction.start), toScreen(interaction.current), canvasInk);
        const dx = interaction.current.x - interaction.start.x;
        const dy = interaction.current.y - interaction.start.y;
        if (Math.hypot(dx, dy) >= 1) drawHudPill(lineMeasureText(dx, dy), toScreen(interaction.current));
      } else if (interaction?.type === 'crop') {
        const cropRect = document ? cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false) : interaction.rect;

        if (rectHasArea(cropRect)) {
          const turning = interaction.turn !== undefined || interaction.horizon !== undefined || interaction.turning === true;
          drawCropShield(cropRect, turning || interaction.drag !== undefined);
          const origin = toScreen({ x: cropRect.x, y: cropRect.y });
          const box = { x: origin.x, y: origin.y, w: cropRect.w * viewport.zoom, h: cropRect.h * viewport.zoom };
          drawCropGrid(context, box, turning ? 'turning' : interaction.drag ? 'dragging' : 'rest', useCropSession.getState().overlay);
          drawCropFrame(context, box, interaction.drag?.kind ?? null, hovered?.kind === 'crop' ? hovered.grip : null);
          const held = interaction.horizon?.current ?? (interaction.drag || interaction.turn ? interaction.current : null);
          const avoid = claimHandles({ zones: cropHandleZones(box), drag: held && toScreen(held) });
          if (interaction.horizon) {
            const start = toScreen(interaction.horizon.start), end = toScreen(interaction.horizon.current);
            drawHorizonLine(context, start, end);
            avoid.push(drawAnglePill(interaction.horizon.proposed ?? interaction.angle ?? 0, end, cropHandleZones(box)));
          }
          if (interaction.turn) avoid.push(drawAnglePill(interaction.angle ?? 0, toScreen(interaction.current), cropHandleZones(box)));
          drawFrameSize(cropFrameCorners(box), cropRect, avoid);
        }
      } else if (interaction?.type === 'transform') {
        const corners = interaction.corners ?? null;

        // Live quad drags carry their corners; a legacy box-scale or rotate drag
        // is described by its rect plus the scalar angle.
        const quad = corners ?? transformCorners({
          offset: { x: interaction.rect.x, y: interaction.rect.y },
          rotation: interaction.rotation,
          size: { w: interaction.rect.w, h: interaction.rect.h },
        });
        drawTransformQuad(quad, interaction);
        const shown = cornersOnScreen(quad);
        const zones = transformHandleZones(shown);
        const pointer = toScreen(interaction.current);
        const avoid = claimHandles({ zones, drag: pointer });

        if (interaction.mode === 'rotate') {
          avoid.push(drawAnglePill(interaction.rotation, pointer, zones));
        }
        drawFrameSize(shown, corners ? transformMeasurement(corners) : interaction.rect, avoid);
      } else if (activeTool === 'transform' && document) {
        const set = layerSetTarget(document, document.activeLayerId, useEditorStore.getState().selectedLayerIds);
        const setFrame = set && layerSetFrame(set);
        const layer = set ? null : activeRasterLayer(document);

        if (setFrame) {
          drawTransformQuad(setFrame);
          const shown = cornersOnScreen(setFrame);
          drawFrameSize(shown, transformMeasurement(setFrame), claimHandles({ zones: transformHandleZones(shown), drag: null }));
        } else if (layer) {
          const quad = layerContentCorners(layer);
          drawTransformQuad(quad);
          const shown = cornersOnScreen(quad);
          drawFrameSize(shown, layer.quad ? transformMeasurement(quad) : layerContentFrame(layer).size, claimHandles({ zones: transformHandleZones(shown), drag: null }));
        }
      }

      // Committed vector geometry, drawn for the two tools that care about it.
      //
      // Pen (P) shows it read-only, as orientation while you draw: v1 of the pen never edited
      // committed anchors. Direct Selection (A) is the tool that does edit them (IMP33): it shows
      // the same overlay plus its selection highlight, and during a drag the overlay renders the
      // interaction's previewContent — derived fresh from the pre-drag content every frame — so the
      // grabbed anchor visibly follows the pointer while the committed document stays untouched.
      if ((activeTool === 'pen' || activeTool === 'directSelect') && interaction?.type !== 'pen') {
        const vectorLayer = activeVectorLayer(document);

        if (vectorLayer?.vector) {
          const vectorEdit = interaction?.type === 'vectorEdit' && interaction.layerId === vectorLayer.id
            ? interaction
            : null;
          const content = vectorEdit ? vectorEdit.previewContent : vectorLayer.vector;
          const rounding = vectorEdit?.kind === 'radius' ? vectorEdit : null;
          const selected = activeTool === 'directSelect' && !rounding ? vectorEdit?.ref ?? vectorSelection : null;
          strokeDocumentPolylines(context, toScreen, vectorPolylinesInDocumentSpace(vectorLayer, content), canvasInk, { alpha: 0.8 });
          const editAnchors = vectorAnchorsInDocumentSpace(vectorLayer, content);
          drawVectorEditAnchors(context, toScreen, editAnchors, selected, canvasInk, hovered?.kind === 'vector' ? hovered : null);

          if (activeTool === 'directSelect' && (!vectorEdit || rounding)) {
            for (const grip of rectCornerGrips(vectorLayer, content, viewport.zoom)) {
              const at = toScreen(grip.documentPoint);
              const held = rounding !== null && sameAnchorRef(grip.ref, rounding.ref);
              const over = hovered?.kind === 'vector' && hovered.part === 'radius' && sameAnchorRef(grip.ref, hovered.ref);
              drawHandle(context, 'round', at, canvasInk, held ? 'active' : over ? 'hover' : 'rest');
              const radius = held ? roundedRectOf(content.shapes[grip.ref.shapeIndex]!.path)?.radius : undefined;
              if (rounding && radius !== undefined) drawHudPill(cornerRadiusText(radius), toScreen(rounding.currentDocument));
            }
          }

          const dragged = vectorEdit?.kind === 'anchor' && content !== vectorEdit.startContent
            ? editAnchors.find((anchor) => sameAnchorRef(anchor.ref, vectorEdit.ref))
            : undefined;
          if (dragged) drawHudPill(anchorPositionText(dragged.point), toScreen(dragged.point));
        }
      }

      if (!handleClaim) handleChromeYield.sync(overlay, null, frameNow);

      if (activeTool === 'move' && document) {
        const marks = moveRef.current?.marks;
        if (marks) {
          drawMoveOutlines(context, toScreen, marks.outlines, canvasInk, { delta: marks.delta });
          drawSnapLines(context, toScreen, marks.lines, canvasInk);
          drawHudPill(marks.text, toScreen(marks.pointer));
        } else {
          const { selectedLayerIds } = useEditorStore.getState();
          const hovered = liveSignature.moveHover;
          drawMoveOutlines(context, toScreen, moveOutlines(document, selectedLayerIds), canvasInk);
          if (hovered && !selectedLayerIds.includes(hovered)) drawMoveOutlines(context, toScreen, moveOutlines(document, [hovered]), canvasInk, { hover: true });
        }
      }

      drawLastPickMark();

      if (guideDraft && document) {
        drawHudPill(guideDragText(guideDraft), toScreen(guideDraft.point));
      } else if (rulerHover && document?.guides.length === 0 && !interaction) {
        // Until the first guide exists, a ruler says what it is for.
        const top = rulerHover.orientation === 'horizontal';
        drawHudPill(RULER_HINT_TEXT[rulerHover.orientation], { x: top ? rulerHover.point.x : RULER_LEFT_WIDTH - 6, y: top ? RULER_TOP_HEIGHT - 6 : rulerHover.point.y });
      }

      if ((activeTool === 'clone' || activeTool === 'heal') && sourcePoint && document) {
        // The mark rides on the point the next dab copies: the picked source until the pointer or an Aligned offset moves it.
        let mark = sourcePoint;
        if (brushCursorRef.current) {
          const layer = activeRasterLayer(document);
          const cursor = brushCursorRef.current;
          const brushPoint = {
            x: (cursor.x - viewport.panX) / viewport.zoom,
            y: (cursor.y - viewport.panY) / viewport.zoom,
          };
          const destinationIsValid = Boolean(layer && layerContainsDocumentPoint(layer, brushPoint));
          const metrics = brushCursorMetrics(activeTool, toolOptions, viewport.zoom);

          if (layer && destinationIsValid && metrics) {
            // A stroke in progress samples with its own offset, Fixed or Aligned.
            const stroke = cloneRef.current;
            const strokeSamples = stroke?.mode === 'clone' && stroke.layerId === layer.id
              && stroke.sampleSpace === (toolOptions.cloneSampleMerged ? 'document' : 'layer');
            const previewSource = clonePreviewSourcePoint(sourcePoint, brushPoint, {
              aligned: toolOptions.cloneAligned,
              alignedOffset: cloneAlignedOffsetRef.current,
              sampleMerged: toolOptions.cloneSampleMerged,
              targetOffset: layer.offset,
              targetRotation: layer.rotation,
              targetSize: layer.size,
              targetSourceSize: layer.sourceSize,
              activeStrokeOffset: strokeSamples ? stroke.sampleOffset : activeTool === 'heal' ? healStrokeRef.current?.sourceOffset ?? null : null,
            });
            const sourceIsValid = toolOptions.cloneSampleMerged
              ? previewSource.x >= 0 && previewSource.y >= 0 && previewSource.x < document.width && previewSource.y < document.height
              : layerContainsDocumentPoint(layer, previewSource);
            mark = previewSource;

            if (sourceIsValid) {
              const preview = toScreen(previewSource);
              const diameter = Math.max(1, Math.round(metrics.outerRadius * 2 / viewport.zoom));
              const sampleCenter = toolOptions.cloneSampleMerged ? previewSource : documentToSourcePoint(layer, previewSource);
              const sampleSize = toolOptions.cloneSampleMerged ? { w: document.width, h: document.height } : layer.sourceSize;
              // On a resized layer the brush covers its diameter in the layer's own pixels.
              const sampleW = toolOptions.cloneSampleMerged ? diameter : Math.max(1, Math.round(diameter * layer.sourceSize.w / Math.max(1, layer.size.w)));
              const sampleH = toolOptions.cloneSampleMerged ? diameter : Math.max(1, Math.round(diameter * layer.sourceSize.h / Math.max(1, layer.size.h)));
              const sampleRect = { x: Math.floor(sampleCenter.x - sampleW / 2), y: Math.floor(sampleCenter.y - sampleH / 2), w: sampleW, h: sampleH };
              if (sampleRect.x >= 0 && sampleRect.y >= 0 && sampleRect.x + sampleW <= sampleSize.w && sampleRect.y + sampleH <= sampleSize.h) {
                const contextKey = `${document.id}:${document.revision}:${layer.id}:${toolOptions.cloneSampleMerged}`;
                const swatchSize = cloneCursorPreviewResolution(diameter, metrics.outerRadius, canvasSize.dpr);
                const sampleKey = `${sampleRect.x}:${sampleRect.y}:${sampleW}:${sampleH}:${swatchSize}`;
                const requestRect: RegionReadbackRect = {
                  x: sampleRect.x,
                  y: sampleRect.y,
                  w: sampleRect.w,
                  h: sampleRect.h,
                  outputWidth: swatchSize,
                  outputHeight: swatchSize,
                };
                cloneCursorPreviewRef.current.draw(
                  context,
                  sampleKey,
                  (signal) => {
                    const compositor = compositorRef.current;
                    if (!compositor) return null;
                    if (toolOptions.cloneSampleMerged) {
                      return compositor.readCompositeRegionPixelsSrgbAsync(document, requestRect, signal);
                    }
                    if (layer.quad) return null;
                    return compositor.readLayerRegionPixelsSrgbAsync(layer, requestRect);
                  },
                  cursor.x,
                  cursor.y,
                  metrics.outerRadius,
                  contextKey,
                );
              }

              drawSourceRing(context, preview, cursor, metrics, canvasInk);
            }
          }
        }

        drawSourceMark(context, toScreen(mark), canvasSize, canvasInk);
      } else {
        cloneCursorPreviewRef.current.reset();
      }

      // The ring is a registry fact, not a list: `brush-cursor` is exactly the set
      // of tools that draw it, and `brushCursorMetrics` already refuses every other
      // tool, so this gate is only a data-availability check.
      if (toolHasFamily(activeTool, 'brush-cursor') && brushCursorRef.current && document && !pressBlockedRef.current) {
        const cursor = brushCursorRef.current;
        const metrics = brushCursorMetrics(activeTool, toolOptions, viewport.zoom, brushCursorTip);

        const { adjusting = null, trail = null } = liveSignature.brushHud ?? {};
        if (metrics && (adjusting || !liveSignature.brushRingHidden)) {
          const ringInk = activeTool === 'eraser' ? '#ef4444' : activeTool === 'clone' || activeTool === 'heal' ? canvasInk.ink : '#ececf0';
          const light = (alpha: number) => inkAlpha(ringInk, alpha);
          if (adjusting) drawBrushFalloff(context, cursor, metrics, adjusting, (alpha) => inkAlpha(canvasInk.ink, alpha));
          if (trail) drawBrushTrail(context, cursor, toScreen(trail), light);
          // Fainter rings where symmetry will paint too; Quick Mask strokes are never mirrored.
          if (!quickMaskActive && (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser')) {
            const axis = { cx: viewport.panX + document.width * viewport.zoom / 2, cy: viewport.panY + document.height * viewport.zoom / 2 };
            const radial = { mirror: toolOptions.symmetryMirror, segments: toolOptions.symmetrySegments };
            context.globalAlpha = 0.55;
            for (const copy of mirrorPoints(cursor, toolOptions.symmetryMode, axis, radial)) {
              drawBrushRing(context, copy, { ...metrics, innerRadius: null }, light);
            }
            context.globalAlpha = 1;
          }
          drawBrushRing(context, cursor, metrics, light);
          drawLiquifyRingMarks(context, cursor, metrics.outerRadius, liveSignature.liquifyMark);
          if (adjusting) drawHudPill(adjusting.label, { x: cursor.x + metrics.outerRadius * Math.SQRT1_2, y: cursor.y + metrics.outerRadius * Math.SQRT1_2 });
        }
      }

      frame = window.requestAnimationFrame(draw);
    };

    draw();
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener(APPEARANCE_RESOLVED_EVENT, refreshHandleInk);
      cloneCursorPreview.cancelPending();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Whole canvasSize/toolOptions objects would restart the load-order-sensitive overlay rAF for unrelated changes; every scalar render input is listed explicitly.
  }, [advanceSelectionBoundary, drawMarchingAnts, selectionBoundary, handleChromeYield, showRulers, activeEditTarget, activeTool, backgroundColor, foregroundColor, brushCursorRef, canvasSize.dpr, canvasSize.height, canvasSize.width, cloneAlignedOffsetRef, cloneRef, cloneSource, displayedOverlayPreview, document, guideDraft, healStrokeRef, interaction, lastPickedColor, moveHoverRef, moveRef, quickMaskActive, quickMaskStrokeRef, rulerHover, selectionRefinement.view?.preview, transformingSelection, selectedGuideId, selectionMoveRef, showGuides, showPixelGrid, subjectSelectionPreview, themeMode, toolOptions.brushHardness, toolOptions.brushSize, toolOptions.brushTipId, toolOptions.eraserTipId, brushCursorTip, toolOptions.brushTipAngle, toolOptions.eraserTipAngle, toolOptions.cloneAligned, toolOptions.cloneSampleMerged, toolOptions.healAutomatic, toolOptions.healHardness, toolOptions.liquifySize, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize, toolOptions.shapeCornerRadius, toolOptions.shapeKind, toolOptions.shapeSides, toolOptions.symmetryMirror, toolOptions.symmetryMode, toolOptions.symmetrySegments, toolOptions.vectorFillEnabled, toolOptions.vectorStrokeEnabled, toolOptions.vectorStrokeWidth, vectorSelection, wandPreviewSelection, overlayPreviewAlone, toolOptions.quickSelectSize]);

  const thumbnailDocumentId = document?.id ?? null;
  const thumbnailDocumentRevision = document?.revision ?? null;
  type ThumbnailWitness = { resource: LayerResourceResidencyWitnessV1; layerId: string; maskKey: string };
  const [thumbnailRefreshNonce, setThumbnailRefreshNonce] = useState(0);
  useDocumentTabPreview(compositorRef, document, activeDocumentTabId, documentTabsBusy, thumbnailRefreshNonce, sourceDocumentEditIsActive);
  const layerThumbnailRetentionRef = useRef<{
    documentId: string | null;
    entries: Map<string, RetainedLayerThumbnail<ThumbnailWitness>>;
    published: Record<string, LayerThumbnail> | null;
  }>({ documentId: null, entries: new Map(), published: null });

  useEffect(() => {
    const compositor = compositorRef.current;
    const retention = layerThumbnailRetentionRef.current;

    if (!compositor || thumbnailDocumentId === null || thumbnailDocumentRevision === null) {
      retention.documentId = null;
      retention.entries.clear();
      retention.published = null;
      setLayerThumbnails({});
      return undefined;
    }

    // captureLayerThumbnail issues a synchronous GPU readback per layer. During a
    // live preview (slider/scrub drags) the store stamps a transient (negative)
    // revision on every tick — skip the readback until the interaction commits and
    // a real revision lands. Keyed off id + revision so committed edits still refresh.
    if (isTransientRenderRevision(thumbnailDocumentRevision)) {
      return undefined;
    }

    const controller = new AbortController();
    let frame = 0;
    const runThumbnailRetention = () => {
      if (controller.signal.aborted) {
        return;
      }
      if (sourceDocumentEditIsActive() || hasPendingRasterCommit()) {
        frame = window.requestAnimationFrame(runThumbnailRetention);
        return;
      }
      const current = useEditorStore.getState().document;

      if (!current || controller.signal.aborted) {
        return;
      }

      // A different document owns different GPU resources; a proof taken
      // against the previous one must never decide this document's thumbnails.
      if (retention.documentId !== current.id) {
        retention.documentId = current.id;
        retention.entries.clear();
        retention.published = null;
      }

      const layersById = new Map(current.layers.map((layer) => [layer.id, layer] as const));
      // A committed revision advances for selection- and metadata-only edits
      // too, so re-reading every layer here is mostly waste. The engine's own
      // residency proof (texture and mask identity + their storage-mutation
      // generations + the layer source revision + the mask generation) decides
      // which sources actually moved; anything it cannot prove is re-read.
      const maskKey = (layer: Layer) => JSON.stringify(layer.hasMask ? [layer.maskProperties,
        layer.type !== 'raster' || layer.maskProperties?.offset ? [layer.offset, layer.size, layer.rotation, layer.quad] : null] : null);
      void import('@/engine/layerThumbnailRetention').then(({ layerThumbnailSize, retainLayerThumbnailsAsync }) => (
        controller.signal.aborted || useEditorStore.getState().document !== current || compositorRef.current !== compositor ? null : retainLayerThumbnailsAsync<ThumbnailWitness>(
        current.layers.map((layer) => layer.id),
        retention.entries,
        {
          captureWitness: (layerId) => {
            const layer = layersById.get(layerId);

            if (!layer) {
              return null;
            }

            const sourceSize = layerSourceSize(layer);
            const resource = compositor.captureLayerResourceWitness(layerId, sourceSize.w, sourceSize.h);
            return resource ? { resource, layerId, maskKey: maskKey(layer) } : null;
          },
          witnessCurrent: (witness) => {
            const layer = layersById.get(witness.layerId);
            return Boolean(layer && maskKey(layer) === witness.maskKey && compositor.layerResourceWitnessMatches(witness.resource));
          },
          captureImage: async (layerId) => {
            const layer = layersById.get(layerId);

            if (!layer) {
              return {};
            }

            const { width, height } = layerThumbnailSize(layerSourceSize(layer));
            const [layerThumb, maskThumb] = await Promise.all([
              layer.type === 'raster'
                ? compositor.captureLayerThumbnailAsync(layer, false, width, height, controller.signal)
                : Promise.resolve(null),
              layer.hasMask
                ? compositor.captureLayerThumbnailAsync(layer, true, width, height, controller.signal)
                : Promise.resolve(null),
            ]);
            return {
              layer: layerThumb ?? undefined,
              mask: maskThumb ?? undefined,
            };
          },
        },
        controller.signal,
      ))).then((plan) => {
        if (!plan || controller.signal.aborted) {
          return;
        }
        // Republish whenever an image moved, and whenever the store no longer
        // holds the exact object this effect last published — a document install
        // resets the map, and retention must not leave a stale one standing.
        if (plan.changed || useEditorStore.getState().layerThumbnails !== retention.published) {
          const thumbnails: Record<string, LayerThumbnail> = plan.images;
          retention.published = thumbnails;
          setLayerThumbnails(thumbnails);
        }
      });
    };
    frame = window.requestAnimationFrame(runThumbnailRetention);

    return () => {
      controller.abort();
      window.cancelAnimationFrame(frame);
    };
  }, [sourceDocumentEditIsActive, thumbnailDocumentId, thumbnailDocumentRevision, thumbnailRefreshNonce, setLayerThumbnails]);

  const stopAskAreaAnnouncementRef = useRef<() => void>(() => undefined);
  // Stable, so the memoised picker skips CanvasView's renders while closed.
  const layerPickerHandlers = useStableHandlers({
    onClose: () => {
      setLayerPicker(null);
    },
    onSelectLayer: (layerId: string) => {
      useEditorStore.getState().setActiveLayer(layerId);
      setLayerPicker(null);
    },
    onRunCommand: (command: EditorCommandSource, picker: LayerPickerState) => {
      setLayerPicker(null);
      void Promise.resolve(command.run()).catch(() => undefined);
      const area = picker.point;
      if (command.id !== CANVAS_ASK_COMMAND_ID || !area) return;
      stopAskAreaAnnouncementRef.current();
      // The same right-click again, now that Ask is open to mark what was under it.
      stopAskAreaAnnouncementRef.current = announceAreaWhenAskIsReady(() => {
        const live = useEditorStore.getState();
        if (live.hubOpen || live.document?.id !== area.documentId) return 'gone';
        return announceAskArea({ ...area, layerIds: picker.layerIds, pickLayer: () => setLayerPicker({ x: picker.x, y: picker.y, layerIds: picker.layerIds }) }) ? 'taken' : 'waiting';
      });
    },
  });
  useEffect(() => () => stopAskAreaAnnouncementRef.current(), []);

  const showZoomReadout = useCallback((zoom: number) => {
    zoomReadoutControllerRef.current?.(zoom);
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = 'info', action?: ToastAction, details?: readonly NotificationDetail[], policy?: NotificationLifetime | NotificationPolicy) => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    const documentId = document?.id ?? null;
    const resolvedPolicy = typeof policy === 'string' ? conditionNotificationPolicy(documentId, policy)
      : policy ?? operationNotificationPolicy(documentId, tone);
    const notification: EditorNotification = { action, createdAt: Date.now(), id, message, tone, ...resolvedPolicy, ...(details?.length ? { details: snapshotNotificationDetails(details) } : {}) };
    // Mirror error-tone toasts into the local diagnostic ring buffer so an
    // exported bug report counts surfaced failures as well as uncaught throws.
    // Display text can name private files; only a fixed code enters diagnostics.
    // Never records the info/success tones — those are not failures.
    if (tone === 'error') {
      recordDiagnostic({ kind: 'notification', code: 'editor-notification', message: 'editor-notification-error' });
    }
    if (!notification.quiet && !notificationWasUndone(notification, useEditorStore.getState().history.redoStack)) {
      setToasts((current) => appendActiveNotification(current, notification));
    }
    setNotificationHistory((current) => appendNotificationHistory(current, notification));
    // Timed toasts expire inside NotificationCenter, which pauses them under the pointer or focus.
  }, [document?.id]);
  // The grid only draws close up, so turning it on from further out would look broken.
  const pixelGridWasShownRef = useRef(showPixelGrid);
  useEffect(() => {
    const turnedOn = showPixelGrid && !pixelGridWasShownRef.current;
    pixelGridWasShownRef.current = showPixelGrid;
    if (turnedOn && document && viewportRef.current.zoom < PIXEL_GRID_MIN_ZOOM) showToast(PIXEL_GRID_ZOOM_HINT, 'info');
  }, [document, showPixelGrid, showToast]);
  contextRestoreNoticeRef.current = (message) => showToast(message, 'info');
  useEffect(() => {
    if (selectionOutlineFailed) showToast(selectionOutlineLoadFailure, 'error', { label: selectionRetryLabel, run: retrySelectionOutline });
  }, [retrySelectionOutline, selectionOutlineFailed, showToast]);
  const showInlineTextToast = useCallback((message: string, tone: ToastTone, lifetime: NotificationLifetime = 'inline-text-draft') => {
    showToast(message, tone, undefined, undefined, lifetime);
  }, [showToast]);
  inlineTextToastRef.current = showInlineTextToast;

  useNotificationLifetimes({
    documentId: document?.id ?? null,
    inlineTextDraft: inlineTextEdit !== null,
    inlineTextDraftLocked: inlineTextEdit !== null && findLayerById(document?.layers, inlineTextEdit.layerId)?.locked === true,
    annotationPlacement: annotationPlacementActive,
    pixelProvenancePlacement: pixelProvenancePlacementActive,
  }, setToasts, toasts);

  const beginAnnotationPlacement = useCallback(() => {
    if (!useEditorStore.getState().document) {
      return;
    }

    setOpenAnnotationId(null);
    setAnnotationPlacementActive(true);
    showToast('Click the image to place an annotation.', 'info', undefined, undefined, 'annotation-placement');
  }, [showToast]);

  const beginPixelProvenanceInspection = useCallback(() => {
    if (!useEditorStore.getState().document) {
      return;
    }

    setAnnotationPlacementActive(false);
    setPixelProvenanceResult(null);
    setPixelProvenanceInspectorUnavailable(false);
    setPixelProvenancePlacementActive(true);
    showToast('Click the image to inspect its pixel provenance.', 'info', undefined, undefined, 'pixel-provenance-placement');
  }, [showToast]);

  const inspectPixelProvenanceAt = useCallback((
    expectedDocument: EditorDocument,
    x: number,
    y: number,
  ) => {
    const compositor = compositorRef.current;
    if (!compositor) {
      setPixelProvenanceResult({
        status: 'renderer-unavailable',
        message: 'The photo display is unavailable right now, so this pixel can’t be inspected. Try again in a moment.',
      });
      return;
    }

    // The implementation module is not fetched until a human has explicitly
    // armed the one-shot tool and pressed the primary pointer button. In
    // particular, pointer movement cannot schedule GPU work or a readback.
    void import('@/lib/pixelOps/pixelProvenance').then(({ inspectPixelProvenance }) => {
      const result = inspectPixelProvenance(compositor, expectedDocument, x, y);
      const current = useEditorStore.getState().document;
      if (current === expectedDocument && current.revision === expectedDocument.revision) {
        setPixelProvenanceResult(result);
      }
    }).catch(() => {
      const current = useEditorStore.getState().document;
      if (current === expectedDocument) {
        setPixelProvenanceResult({
          status: 'error',
          message: EDITOR_ERROR.inspectPixel,
        });
      }
    });
  }, []);

  // Keep the explicit inspector outside the cold install path, but model a
  // failed first-use import as local UI state. Unlike React.lazy rejection,
  // this cannot escape to the editor's application boundary.
  useEffect(() => {
    if (!pixelProvenanceResult || pixelProvenanceInspector || pixelProvenanceInspectorUnavailable) return;
    let current = true;
    void import('./overlay/PixelProvenanceInspector')
      .then((module) => {
        if (current) setPixelProvenanceInspector(() => module.PixelProvenanceInspector);
      })
      .catch(() => {
        if (current) setPixelProvenanceInspectorUnavailable(true);
      });
    return () => { current = false; };
  }, [pixelProvenanceInspector, pixelProvenanceInspectorUnavailable, pixelProvenanceResult]);

  const dismissNotification = useCallback((id: number) => {
    setToasts((current) => current.filter((notification) => notification.id !== id));
  }, []);

  // Surface a one-time toast when the store reports an edit too large for the undo memory budget. The
  // warning is keyed by a monotonic id, so each oversized push shows exactly one toast; we clear the
  // store flag immediately so it never re-fires on unrelated re-renders.
  useEffect(() => {
    if (!historyMemoryWarning) {
      return;
    }

    showToast(historyMemoryWarning.message, 'info');
    dismissHistoryMemoryWarning();
  }, [dismissHistoryMemoryWarning, historyMemoryWarning, showToast]);

  // Sibling channel for the byte-admission seam: a store-shaped geometry/creation gesture that was
  // refused surfaces here as a one-time error toast (the gesture performed no work), keyed and
  // cleared exactly like the history memory warning above.
  useEffect(() => {
    if (!documentByteAdmissionWarning) {
      return;
    }

    showToast(documentByteAdmissionWarning.message, 'error');
    dismissDocumentByteAdmissionWarning();
  }, [dismissDocumentByteAdmissionWarning, documentByteAdmissionWarning, showToast]);

  /*
    The one condition where the user's work is genuinely unprotected.

    The status-bar chip states it in two words and parks the consequence and the
    remedy in a hover tooltip on an unfocusable span — which a phone cannot
    hover and a keyboard cannot reach. This raises one named notification per
    unprotected document. Recovery outcomes belong to tabs: each warning is
    filed under its own document, so an inactive tab cannot warn over this
    photo, and its explicit condition ending keeps it until that document is
    protected again (or forgotten), when this observer withdraws it.

    The store republishes only on a real transition, so a sibling ref keyed on
    the tab is all the de-duplication a one-shot consumer needs.
  */
  const autosaveUnprotectedTabs = useSyncExternalStore(
    subscribeAutosaveProtection,
    autosaveUnprotectedTabsSnapshot,
    autosaveUnprotectedTabsSnapshot,
  );
  const autosaveSaveProjectActionRef = useRef<(tabId?: string) => void>(() => undefined);
  const reviewRecoveryCopiesRef = useRef<() => void>(() => undefined);
  const autosaveProtectionToastedRef = useRef(new Map<string, { readonly code: UnprotectedAutosaveCode; readonly documentId: string }>());
  useEffect(() => {
    const toasted = autosaveProtectionToastedRef.current;
    const retire = (documentId: string) => {
      setToasts((current) => retireNotificationCondition(current, 'autosave-protection', { kind: 'document', documentId }));
    };

    const unprotectedTabIds = new Set(autosaveUnprotectedTabs.map((entry) => entry.tabId));
    for (const [tabId, shown] of toasted) {
      if (!unprotectedTabIds.has(tabId)) {
        // Protection returning is not news the user has to act on: the chip
        // disappearing says it, and the store already recorded the diagnostic.
        toasted.delete(tabId);
        retire(shown.documentId);
      }
    }

    for (const entry of autosaveUnprotectedTabs) {
      const documentId = entry.tabId === activeDocumentTabId
        ? document?.id ?? null
        : documentTabsRef.current.find((tab) => tab.id === entry.tabId)?.session?.document?.id ?? null;
      if (documentId === null) {
        continue;
      }

      const shown = toasted.get(entry.tabId);
      if (shown?.code === entry.code && shown.documentId === documentId) {
        continue;
      }

      if (shown) retire(shown.documentId);
      toasted.set(entry.tabId, { code: entry.code, documentId });
      const action = entry.code === 'quota' ? {
        label: RECOVERY_STORAGE_FULL_ACTION,
        run: () => { reviewRecoveryCopiesRef.current(); },
      } : {
        label: AUTOSAVE_SAVE_PROJECT_ACTION_LABEL,
        run: () => {
          autosaveSaveProjectActionRef.current(entry.tabId);
        },
      };
      showToast(autosaveDocumentProtectionMessage(entry.code, entry.documentName, entry.requiredBytes), 'error', action,
        undefined, conditionNotificationPolicy(documentId, 'autosave-protection'));
    }
  }, [activeDocumentTabId, autosaveUnprotectedTabs, document?.id, documentTabsRef, showToast]);

  const clearNotificationHistory = useCallback(() => {
    // Clear empties the record, not the facts: a warning whose condition still holds is never raised twice.
    setNotificationHistory((current) => notificationsAfterClear(current, toasts));
    setToasts((current) => notificationsAfterClear(current, toasts));
  }, [toasts]);

  const openNewDocumentSetup = useCallback(() => {
    const command = commandRegistry.getCommands().find((candidate) => candidate.id === NEW_DOCUMENT_COMMAND_ID);

    if (!command?.enabled) {
      showToast('New Canvas setup is still starting. Use File → New Canvas to continue.', 'info');
      return;
    }

    const run = () => {
      try {
        void Promise.resolve(command.run()).catch(() => {
          showToast(EDITOR_ERROR.newDocumentSetup, 'error', {
            label: 'Try Again',
            run,
          });
        });
      } catch {
        showToast(EDITOR_ERROR.newDocumentSetup, 'error', {
          label: 'Try Again',
          run,
        });
      }
    };

    run();
  }, [commandRegistry, showToast]);

  const reopenInlineText = useCallback((edit: InlineTextEditState, session: TextDraftSession) => {
    setLayerPicker(null);
    if (!edit.newLayer) inlineTextVisibilityTargetRef.current = { documentId: edit.documentId, layerId: edit.layerId };
    dirtyRef.current = true;
    setInlineTextEditVersion((version) => version + 1);
    setInlineTextEdit(edit);
    inlineTextDraftSessionRef.current = session;
  }, [setInlineTextEdit, setLayerPicker]);
  const { borrowTextTool, leave: leaveInlineText, noticeEmptied, offerBringBack } = useInlineTextExit({
    containerRef, editRef: inlineTextEditRef, reopen: reopenInlineText, showToast,
  });

  const beginInlineTextEdit = useCallback((layer: Layer, creationCommand?: Command, press?: InlineTextPress) => {
    const currentDocument = useEditorStore.getState().document;
    // The inline plane and pointer hit mapping share the layer's affine or
    // projective transform; the draft still requires an editable live target.
    if (!currentDocument || !layer.text || layerHasLockedAncestry(currentDocument, layer)) {
      return false;
    }

    const sourceSize = layerSourceSize(layer);
    const bounds = textSourceInkBounds(layer.text, sourceSize) ?? {
      x: Math.max(0, layer.text.x),
      y: Math.max(0, layer.text.y),
      w: Math.min(sourceSize.w, Math.max(160, layer.text.fontSize * 6)),
      h: Math.min(sourceSize.h, Math.max(48, layer.text.fontSize * layer.text.lineHeight * 2)),
    };
    useEditorStore.getState().setActiveLayer(layer.id);
    // Selecting another layer can publish a new document object. Fence the
    // text draft against the document after selection settles.
    const editDocument = useEditorStore.getState().document;
    const editLayer = findLayerById(editDocument?.layers, layer.id);
    if (!editDocument || !editLayer?.text || layerHasLockedAncestry(editDocument, editLayer)) return false;
    setLayerPicker(null);
    borrowTextTool();
    inlineTextVisibilityTargetRef.current = {
      documentId: editDocument.id,
      layerId: editLayer.id,
    };
    dirtyRef.current = true;
    // Reopening the same layer starts a new draft with a fresh native selection.
    setInlineTextEditVersion((version) => version + 1);
    setInlineTextEdit({
      creationCommand,
      bounds,
      baseContent: editLayer.text.content,
      baseRevision: editDocument.revision,
      currentText: editLayer.text,
      documentId: editDocument.id,
      expectedDocument: editDocument,
      draft: editLayer.text.content,
      layerId: editLayer.id,
      original: editLayer.text.content,
      splices: [],
      ...(press ? { openedAt: press } : {}),
    });
    inlineTextDraftSessionRef.current = createTextDraftSession(editLayer.text, {
      direction: 'forward',
      end: editLayer.text.content.length,
      start: 0,
    });
    return true;
  }, [borrowTextTool, setInlineTextEdit, setLayerPicker]);

  const cancelInlineTextEdit = useCallback(() => {
    if (inlineTextComposingRef.current) return;
    inlineTextCommitQueuedRef.current = false;
    const edit = inlineTextEditRef.current;
    if (edit?.creationCommand) useEditorStore.getState().cancelTextLayerCreation(edit.layerId, edit.creationCommand);
    else if (edit) offerBringBack(edit, inlineTextDraftSessionRef.current);
    setInlineTextEdit(null);
    leaveInlineText();
  }, [leaveInlineText, offerBringBack, setInlineTextEdit]);

  const editActiveTextOnCanvas = useCallback((documentId: string, layerId: string): boolean => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const document = state.document;
    if (!document || document.id !== documentId || state.activeLayerId !== layerId
      || tabs.busy || tabs.transitioning || state.automationDocumentIsolationActive
      || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine
      || renderHaltedRef.current || guideWorkflowEditIsActive()) return false;

    const layer = findLayerById(document.layers, layerId);
    if (!layer?.text || layerHasLockedAncestry(document, layer) || !layerHasVisibleAncestry(document, layer)) return false;
    const origin = trySourceToDocumentPoint(layer, layer.text);
    const workspace = containerRef.current;
    if (!origin || !workspace || !beginInlineTextEdit(layer)) return false;

    const { panX, panY, zoom } = state.viewport;
    const screenX = panX + origin.x * zoom;
    const screenY = panY + origin.y * zoom;
    if (screenX < 0 || screenX >= workspace.clientWidth || screenY < 0 || screenY >= workspace.clientHeight) {
      state.setViewport({ panX: workspace.clientWidth / 2 - origin.x * zoom, panY: workspace.clientHeight / 2 - origin.y * zoom, zoom });
    }
    return true;
  }, [beginInlineTextEdit, guideWorkflowEditIsActive]);

  const commitInlineTextEdit = useCallback((): InlineTextEditSettlement => {
    // Composition can queue a commit before the Hub takes over the stage.
    if (useEditorStore.getState().hubOpen) return { kind: 'retained', status: 'hub-open' };
    if (inlineTextComposingRef.current) {
      inlineTextCommitQueuedRef.current = true;
      return { kind: 'queued-for-composition' };
    }
    const edit = inlineTextEditRef.current;

    if (!edit) {
      return { kind: 'settled', status: 'inactive' };
    }

    if (edit.newLayer) {
      const status = commitInlineTextPlacement(edit, inlineTextDraftSessionRef.current?.current.currentText ?? edit.currentText);
      if (status !== 'committed' && status !== 'unchanged') {
        showInlineTextToast(textCommitRefusalMessage(status), 'error');
        return { kind: 'retained', status };
      }
      setInlineTextEdit(null);
      leaveInlineText();
      return { kind: 'settled', status };
    }
    const beforeEdit = useEditorStore.getState();
    const layer = findLayerById(beforeEdit.document?.layers, edit.layerId) ?? null;
    if (!beforeEdit.document || !layer?.text || layerHasLockedAncestry(beforeEdit.document, layer)) {
      showInlineTextToast(textCommitRefusalMessage('target-unavailable'), 'error');
      return { kind: 'retained', status: 'target-unavailable' };
    }

    const draftText = inlineTextDraftSessionRef.current?.current.currentText ?? edit.currentText;
    const status = beforeEdit.commitTextSplices(edit.layerId, {
      baseContent: edit.baseContent,
      baseRevision: edit.baseRevision,
      documentId: edit.documentId,
      expectedDocument: edit.expectedDocument,
      layout: draftText,
      ...(draftText.runs === layer.text.runs ? {} : { runs: draftText.runs ?? null }),
      finalContent: inlineTextDraftSessionRef.current?.current.currentText.content ?? edit.draft,
      splices: (inlineTextDraftSessionRef.current?.splices ?? edit.splices).slice(0, inlineTextDraftSessionRef.current?.current.spliceCount ?? edit.splices.length),
    });
    if (status !== 'committed' && status !== 'unchanged') {
      showInlineTextToast(textCommitRefusalMessage(status), 'error');
      return { kind: 'retained', status };
    }
    setInlineTextEdit(null);
    leaveInlineText();
    if (status === 'committed') noticeEmptied(edit.documentId, edit.layerId);
    return { kind: 'settled', status };
  }, [leaveInlineText, noticeEmptied, setInlineTextEdit, showInlineTextToast]);
  // Choosing another tool is moving on: the text is applied, as a click away does. A refused edit stays open and says why.
  useEffect(() => {
    if (activeTool !== 'text' && inlineTextEditRef.current && useEditorStore.getState().activeTool !== 'text') commitInlineTextEdit();
  }, [activeTool, commitInlineTextEdit]);

  const applyInlineTextMutation = useCallback((mutation: TextInputMutation) => {
    const current = inlineTextEditRef.current;
    const session = inlineTextDraftSessionRef.current;
    if (!current || !session) {
      return { ok: false as const, reason: 'unrepresentable-input' as const, restoreValue: '' };
    }
    const applied = applyTextDraftMutation(session, mutation);
    if (!applied.ok) {
      return { ok: false as const, reason: 'unrepresentable-input' as const, restoreSelection: session.current.selection, restoreValue: session.current.currentText.content };
    }
    inlineTextDraftSessionRef.current = applied.session;
    setInlineTextEdit({ ...current, currentText: applied.session.current.currentText, draft: applied.session.current.currentText.content, splices: applied.session.splices.slice(0, applied.session.current.spliceCount) });
    return { ok: true as const };
  }, [setInlineTextEdit]);

  const handleInlineTextComposition = useCallback((change: TextInputCompositionChange) => {
    inlineTextComposingRef.current = change.phase === 'start';
    if (change.phase === 'start' && inlineTextDraftSessionRef.current) {
      inlineTextDraftSessionRef.current = beginTextDraftComposition(setTextDraftSelection(inlineTextDraftSessionRef.current, change.selection));
    }
    if (change.phase === 'end') {
      const current = inlineTextEditRef.current;
      const session = inlineTextDraftSessionRef.current;
      const liveDocument = useEditorStore.getState().document;
      if (!current || !session) {
        inlineTextCommitQueuedRef.current = false;
        return;
      }
      const finished = finishTextDraftComposition(setTextDraftSelection(session, change.selection));
      inlineTextDraftSessionRef.current = finished;
      setInlineTextEdit({ ...current, currentText: finished.current.currentText, draft: finished.current.currentText.content, splices: finished.splices.slice(0, finished.current.spliceCount) });
      if (liveDocument !== current.expectedDocument) {
        inlineTextCommitQueuedRef.current = false;
        showInlineTextToast(textCommitRefusalMessage('document-stale'), 'error');
        return;
      }
    }
    if (change.phase === 'end' && inlineTextCommitQueuedRef.current) {
      inlineTextCommitQueuedRef.current = false;
      queueMicrotask(commitInlineTextEdit);
    }
  }, [commitInlineTextEdit, setInlineTextEdit, showInlineTextToast]);

  const focusInlineText = useInlineTextFocus({ active: inlineTextEdit !== null, inputRef: inlineTextAreaRef, onHistoryIntent: inlineTextBox.stepHistory });

  const rejectInlineTextInput = useCallback((rejection: TextInputRejected) => {
    showToast(textInputRefusalMessage(rejection.reason), 'error');
  }, [showToast]);

  const confirmDiscardIfNeeded = useCallback(async (): Promise<boolean> => {
    if (tabTransitionRef.current) {
      return true;
    }

    if (!useEditorStore.getState().dirty) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      setConfirmDiscard({ resolve });
    });
  }, [tabTransitionRef]);

  const deferHeavyWorkRef = useRef(new Set<{
    firstFrame: number | null;
    label: string;
    reject: (reason?: unknown) => void;
    resolve: () => void;
    secondFrame: number | null;
    settled: boolean;
    timer: number | null;
  }>());
  /**
   * The one whole-layer CPU filter Worker host for this canvas (GR1 Lane H).
   *
   * Held in a ref rather than constructed per call so a batch recipe's second filter reuses the
   * warm thread, and so the teardown effect below has one thing to dispose. The host itself
   * constructs and destroys the underlying `Worker`: every cancellation terminates it, because a
   * cancel *message* cannot be read by a worker whose event loop is occupied by a synchronous
   * kernel.
   */
  const wholeLayerWorkerHostRef = useRef<WholeLayerFilterWorkerHost | null>(null);
  /** The exact controller that owns the in-flight cooperative Content-Aware Scale job. */
  const contentAwareScaleOperationRef = useRef<AbortController | null>(null);
  /** Set once the view is tearing down, so a host constructed across an await is not retained. */
  const wholeLayerWorkerClosedRef = useRef(false);
  const selectionSourceCacheRef = useRef(new SelectionSourceCache());
  const wandWorkerHostRef = useRef<WandSelectWorkerHost | null>(null);
  const wandWorkerClosedRef = useRef(false);
  /**
   * The Cancel affordance for the busy overlay, present only while a job that can actually be
   * cancelled is in flight. Every other `deferHeavyWork` caller runs a synchronous kernel on this
   * thread and genuinely cannot be interrupted, so offering them a button would be a lie.
   */
  const [geometryBusyWork, setGeometryBusyWork] = useState<GeometryProgressWork | null>(null);
  const [cancellableBusyWork, setCancellableBusyWorkState] = useState<{ cancel: () => void; label: string; owner: object } | null>(null);
  const cancellableBusyWorkRef = useRef<{ cancel: () => void; label: string; owner: object } | null>(null);
  const setCancellableBusyWork = useCallback((
    next: SetStateAction<{ cancel: () => void; label: string; owner: object } | null>,
  ) => {
    const resolved = typeof next === 'function' ? next(cancellableBusyWorkRef.current) : next;
    cancellableBusyWorkRef.current = resolved;
    setCancellableBusyWorkState(resolved);
  }, []);
  const cancelContentAwareScale = useCallback((controller: AbortController): void => {
    if (contentAwareScaleOperationRef.current !== controller) return;
    controller.abort();
    window.requestAnimationFrame(() => globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true }));
  }, []);
  const saveLinkedProjectRef = useRef<LinkedProjectSaveAction | null>(null);
  const saveCurrentDocumentRef = useRef<(() => Promise<boolean>) | null>(null);
  const saveLinkedProjectForClose = useCallback<LinkedProjectSaveAction>((doc, link) =>
    saveLinkedProjectRef.current?.(doc, link) ?? Promise.resolve(false), []);
  const documentLifecycle = useDocumentLifecycle({
    ensureRendererReady,
    activeDocumentTabIdRef,
    activeSpatialContentAwareFillLeaseRef,
    activeSpatialDocumentIsolationRef,
    captureRecentAssetRef,
    pendingHandlesRef,
    latestRecentCaptureTokensRef,
    activeRecentCaptureTokensRef,
    recentCapturePredecessorsRef,
    recentCaptureStatesRef,
    cloneRef,
    closeLoadedProjectLayers,
    compositorRef,
    confirmDiscardIfNeeded,
    deferHeavyWorkRef,
    dirtyRef,
    document,
    documentFileHandlesRef,
    documentFileHandleDocumentsRef,
    saveInFlightRef,
    documentTabsRef,
    fileInputRef,
    onSampleLayersHydrated: () => setThumbnailRefreshNonce((n) => n + 1),
    filePickerModeRef,
    inlineTextEditRef,
    interactionRef,
    isPhotoshop: isPhotoshopFileCandidate,
    liquifyRef,
    moveRef,
    normalizeProjectFileName,
    remapImportedProjectIds,
    setCloseDocumentRequest,
    saveLinkedProject: saveLinkedProjectForClose,
    showToast,
    sourceDocumentDraftIsActive,
    sourceDocumentEditIsActive,
    strokeRef,
    tabOperationBusyRef,
    tabTransitionRef,
  });
  const {
    closeDocumentTab,
    createNewDocumentInTab,
    createSampleInTab,
    duplicateDocumentTab,
    exportFlattenedOpenRaster,
    exportOpenRaster,
    exportPhotoshop,
    openImageInDocumentTab,
    openOpenRasterInDocumentTab,
    openPhotoshopInDocumentTab,
    openProject,
    openProjectInDocumentTab,
    commitSmartObjectContents,
    editSmartObjectContents,
    openSampleTour,
    placeFilePicker,
    replaceContentsFilePicker,
    runAsNewDocumentTab,
    readProjectSaveDestination,
    saveProject,
    leaveEditorForProjectHub,
    setLoadedDocument,
    switchDocumentTab,
    prepareAskSetPaging,
    refreshPagedTabBytes,
    syncLiveDocumentTab,
    withRevertedDocumentState,
    withTransientDocumentLease,
    withTransientImageDocument,
  } = documentLifecycle;
  const projectSaveFeedback = useProjectSaveFeedback({
    activeDocumentTabId,
    document,
    nativeSave: saveProject,
    readDestination: readProjectSaveDestination,
  });
  autosaveSaveProjectActionRef.current = (tabId?: string) => {
    // Write straight to the opened `.gimpshop` file handle or download a `.gimpshop` file,
    // bypassing IndexedDB Library storage when browser storage itself is unavailable or failing.
    if (tabId && tabId !== activeDocumentTabIdRef.current && documentTabsRef.current.some((tab) => tab.id === tabId)) {
      void (async () => {
        await switchDocumentTab(tabId);
        if (activeDocumentTabIdRef.current === tabId) {
          await projectSaveFeedback.save();
        }
      })();
      return;
    }
    void projectSaveFeedback.save();
  };
  const deferredRecoveryCleanupRef = useRef(createRecoveryDeferredCleanup());
  const runDeferredRecoveryCleanup = useCallback((entry: DeferredRecoveryCleanupEntry) => {
    void clearRecoveryCheckpointAfterCompletedAction(
      entry.tabId,
      cleanupRecoveryCheckpoint,
      (retry) => showToast(recoveryCleanupFailureMessage(), 'error', retry ? { label: recoveryCleanupRetryLabel, run: retry } : undefined),
      entry.witness,
    );
  }, [showToast]);
  // Crash recovery is intentionally separate from ordinary live tab switching.
  // Every dirty tab gets one structured metadata record plus fingerprinted
  // RGBA8 tiles; clean tabs remove only their own record/tile document. This is
  // a last-resort 8-bit checkpoint, not the transport used by tab switches.
  const autosaveRecovery = useCallback(async (): Promise<RecoveryCheckpointResult> => {
    const compositor = compositorRef.current;
    const refused = (): RecoveryCheckpointResult => ({ ok: false, saved: 0, failed: documentTabsRef.current.filter((tab) => tab.session?.dirty).map((tab) => tab.title) });
    let signatureAtStart = null as string | null;
    // A lost, degraded or half-restored context holds no pixels that belong to
    // the live documents: it must never overwrite the stored recovery copy or
    // the raw checkpoint a later restore resumes from. Checked behind every await.
    // A live Mask Properties drag ends when the session is captured, so autosave waits for it.
    const captureStillAllowed = (): boolean => !hasActiveMaskPropertiesDraft() && contextAutosaveStillAllowed({
      compositorLive: !!compositor && compositor === compositorRef.current && !compositor.isContextLost(),
      halted: renderHaltedRef.current || contextRestorePendingRef.current,
      tabTransitionActive: tabTransitionRef.current,
      isolationActive: useEditorStore.getState().automationDocumentIsolationActive,
      storeBusy: contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),
      signatureAtStart,
      signatureNow: signatureAtStart === null ? '' : resourceCheckpointSignature(documentTabsRef.current),
    });
    if (!compositor || !captureStillAllowed()) return refused();

    const paging = await import('./hooks/documentTabPaging');
    const releaseCheckpointVisit = await paging.acquireDocumentResourceVisit(compositor);
    try {
      if (!captureStillAllowed()) return refused();
      const active = useEditorStore.getState().document;
      if (active) await paging.hydrateDocumentResources(compositor, active);
      if (!captureStillAllowed()) return refused();
      syncLiveDocumentTab(activeDocumentTabIdRef.current);

      const signatureBeforeCapture = resourceCheckpointSignature(documentTabsRef.current);
      signatureAtStart = signatureBeforeCapture;
      const tabsBeforeCapture = documentTabsRef.current;
      const activeTabIdBeforeCapture = activeDocumentTabIdRef.current;
      const savedSelectionsBeforeCapture = useEditorStore.getState().savedSelections;
      const pagedSignatureBeforeCapture = compositor.resources.pagedResourceSignature();
      const captureBasis: ContextCheckpointCaptureBasis = {
        signature: signatureBeforeCapture,
        pagedSignature: pagedSignatureBeforeCapture,
        activeTabId: activeTabIdBeforeCapture,
        savedSelections: savedSelectionsBeforeCapture,
        document: useEditorStore.getState().document,
        history: useEditorStore.getState().history,
      };
      // Judged against the store's live state: the tab list lags it by a render
      // and does not move at all during a stroke.
      const captureStillCurrent = () => {
        const store = useEditorStore.getState();
        return !hasActiveMaskPropertiesDraft() && contextCheckpointCaptureStillCurrent(captureBasis, {
          signature: resourceCheckpointSignature(documentTabsRef.current),
          pagedSignature: compositor.resources.pagedResourceSignature(),
          activeTabId: activeDocumentTabIdRef.current,
          savedSelections: store.savedSelections,
          document: store.document,
          history: store.history,
          compositorLive: compositor === compositorRef.current && !compositor.isContextLost(),
          halted: renderHaltedRef.current || contextRestorePendingRef.current,
          tabTransitionActive: tabTransitionRef.current,
          sourceEditActive: sourceDocumentEditIsActive() || hasPendingRasterCommit(),
          storeBusy: contextRestoreStoreBusy(store, useDocumentTabsStore.getState()),
        });
      };

      // The raw GPU checkpoint is the most expensive part of an autosave: float32
      // readback, 16 B/px, of whatever changed among the live resources and
      // retained history backups. The context-restore path refuses any checkpoint whose
      // signature no longer matches the live tabs, so a checkpoint already held
      // under this exact signature is precisely as restorable as a fresh one:
      // re-reading it would burn the readback to produce an interchangeable
      // snapshot. Skip the capture and keep the one we have; the per-tab tiled
      // checkpoints below still run.
      const pagedSignature = pagedSignatureBeforeCapture;
      // A checkpoint never holds an open opacity or effect preview: resuming one would publish it as a conflict.
      if (captureStillCurrent() && (resourceCheckpointRef.current?.signature !== signatureBeforeCapture || resourceCheckpointRef.current.pagedSignature !== pagedSignature)) {
        while (isAskUserTyping()) {
          await yieldToAskInput(undefined, { background: true });
        }
        if (!captureStillAllowed()) return refused();
        // An edit, draft or stroke may have started while the capture waited for typing to pause.
        if (captureStillCurrent()) try {
          const captureStartedAt = performance.now();
          const snapshot = typeof compositor.captureResidentResourceSnapshotAsync === 'function'
            // The last checkpoint stays restorable until this capture is about to rewrite its pixel arrays.
            ? await compositor.captureResidentResourceSnapshotAsync(CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES, undefined, () => { resourceCheckpointRef.current = null; })
            : compositor.captureResidentResourceSnapshot(CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES);

          if (captureStillCurrent()) {
            resourceCheckpointRef.current = {
              capturedAt: Date.now(),
              signature: signatureBeforeCapture,
              pagedSignature,
              snapshot,
              tabs: tabsBeforeCapture,
              activeTabId: activeTabIdBeforeCapture,
              savedSelections: savedSelectionsBeforeCapture,
            };
            // A covered document resumes from this checkpoint now, so its open source is no longer held.
            const coveredDocumentIds = tabsBeforeCapture.flatMap((tab) => tab.session?.document ? [tab.session.document.id] : []);
            forgetContextReopenSources(coveredDocumentIds);
            pruneContextReopenSources(new Set(coveredDocumentIds));
            pruneSavedRevertFiles(new Set(coveredDocumentIds));
            // Read by the context-loss proof to judge the cost of the early first checkpoint.
            try { performance.measure('gimpshop:context-checkpoint', { start: captureStartedAt, end: performance.now() }); } catch { /* Timing only. */ }
          }
        } catch {
          // Refused with nothing moved, so for the photo itself (too large), and every later capture will be too: the
          // last checkpoint would only get older. A loss or edit during the capture keeps it, untouched, to resume from.
          if (captureStillCurrent()) resourceCheckpointRef.current = null;
        }
      }

    } catch {
      resourceCheckpointRef.current = null;
      return { ok: false, saved: 0, failed: documentTabsRef.current.filter(tab => tab.session?.dirty).map(tab => tab.title) };
    } finally { releaseCheckpointVisit(); }

    // The capture may have been dropped or refused; the stored copy is written
    // only from the context and tab list this run started from.
    if (!captureStillAllowed()) return refused();
    // The stored copy is about to be newer than a checkpoint of earlier edits. Resuming that one after a display loss
    // would let the next autosave overwrite or clear the newer copy, so it goes, whatever stopped the capture.
    if (resourceCheckpointRef.current?.signature !== signatureAtStart) resourceCheckpointRef.current = null;
    let releaseResourceVisit: (() => void) | undefined;
    const savedTabIds: string[] = [];
    const result = await writeRecoveryCheckpointTabs(
      () => { syncLiveDocumentTab(activeDocumentTabIdRef.current); return documentTabsRef.current; },
      // During a live mask drag the tab still holds the last committed session; capturing would end the drag.
      (id) => id === activeDocumentTabIdRef.current && !hasActiveMaskPropertiesDraft()
        ? useEditorStore.getState().captureDocumentSession()
        : documentTabsRef.current.find((tab) => tab.id === id)?.session ?? null,
      {
        ...checkpointPixels(compositor),
        onLostMasks: (settled) => { reportLostMasks(settled, 'noticed', showToast); },
        onTabSaved: (tabId) => { savedTabIds.push(tabId); },
        prepareDocument: async document => {
          if (document?.layers.some(layer => compositor.resources.isLayerResourcePaged(layer.id))) {
            const paging = await import('./hooks/documentTabPaging');
            releaseResourceVisit = await paging.acquireDocumentResourceVisit(compositor);
            if (tabTransitionRef.current) throw new Error('Recovery waits for the photo change.');
            await paging.hydrateDocumentResources(compositor, document);
          }
        },
        releaseDocument: async document => {
          if (releaseResourceVisit) {
            try { if (document) await (await import('./hooks/documentTabPaging')).pageInactiveDocument(compositor, document); }
            finally {
              try { await refreshPagedTabBytes(); }
              finally { releaseResourceVisit(); releaseResourceVisit = undefined; }
            }
          }
        },
      },
    );
    if (savedTabIds.length > 0 && !tabTransitionRef.current && !renderHaltedRef.current && !contextRestorePendingRef.current && !compositor.isContextLost()) {
      deferredRecoveryCleanupRef.current.drainTabs(savedTabIds, runDeferredRecoveryCleanup);
    }
    return { ...result, ok: result.ok && !tabTransitionRef.current && !renderHaltedRef.current && !contextRestorePendingRef.current && !compositor.isContextLost() };
  }, [activeDocumentTabIdRef, documentTabsRef, refreshPagedTabBytes, runDeferredRecoveryCleanup, showToast, sourceDocumentEditIsActive, syncLiveDocumentTab, tabTransitionRef]);

  useEffect(() => registerRecoveryCheckpointWriter(autosaveRecovery), [autosaveRecovery]);

  useEffect(() => {
    const reconcile = () => {
      const tabs = useDocumentTabsStore.getState().tabs;
      deferredRecoveryCleanupRef.current.reconcileTabs(tabs, (tabId) => {
        const doc = (activeDocumentTabIdRef.current === tabId
          ? useEditorStore.getState().document
          : tabs.find((tab) => tab.id === tabId)?.session?.document) ?? null;
        const savedSelections = doc ? useEditorStore.getState().savedSelectionsForDocument(doc.id) : undefined;
        return recoverySavepointCovers(tabId, doc, savedSelections);
      }, runDeferredRecoveryCleanup);
    };
    const unsubscribeTabs = useDocumentTabsStore.subscribe(reconcile);
    const unsubscribeLibrarySave = useProjectCollectionSaveStore.subscribe(reconcile);
    return () => {
      unsubscribeTabs();
      unsubscribeLibrarySave();
    };
  }, [activeDocumentTabIdRef, runDeferredRecoveryCleanup]);

  const restoreTiledSession = useCallback(async (offered: StoredTiledSession, transitionToken?: DocumentTransitionToken) => {
    const compositor = compositorRef.current;

    if (!compositor) {
      throw new Error('The WebGL compositor is unavailable for tiled recovery.');
    }

    const snapshot = await loadTiledRecoverySnapshot(offered);
    if (!snapshot) throw new Error(recoveryCheckpointUnavailableMessage);

    try {
      const session = snapshot.session;
      const initialSavedSelections = await hydrateRecoverySavedSelections(session);
      const storedSelection = session.document.selection;
      let selection: Selection | null = null;

      if (storedSelection) {
        if (!session.selectionResource) {
          throw new Error('The recovery checkpoint is missing its selection tile manifest.');
        }

        const selectionMask = await loadTiledRecoveryMaskFloat32(snapshot, session.selectionResource);

        if (!selectionMask) {
          throw new Error('The recovery selection tiles are incomplete.');
        }

        selection = createSelectionFromMask(
          storedSelection.width,
          storedSelection.height,
          selectionMask.data,
          storedSelection.feather,
        );
      }

      // Read before the document goes live; a missing project or photo restores unlinked.
      const linkRestoredDocument = await prepareRecoveryProjectLink(session.projectLink);
      const settled = await settleRestoredMasks(session, {
        ...migrateRecoveryDocumentMetadata(session.document),
        selection,
      });
      const sourceDocument: EditorDocument = settled.document;
      assertDocumentFitsTextureLimit(sourceDocument, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(sourceDocument);
      const referencesByLayerId = new Map(session.layerResources.map((references) => [references.layerId, references]));
      const createdResourceIds: string[] = [];

      try {
        const layers = runtimeProject.document.layers;
        for (const layer of layers) {
          const storedLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const references = storedLayerId ? referencesByLayerId.get(storedLayerId) : null;
          if (layer.type === 'raster' && !references?.source) {
            throw new Error(`The recovery checkpoint is missing pixels for layer "${layer.name}".`);
          }
          const keptMask = storedLayerId ? settled.pixels.get(storedLayerId) : undefined;
          if (!keptMask && layer.hasMask && !references?.mask) {
            throw new Error(`The recovery checkpoint is missing the mask for layer "${layer.name}".`);
          }
        }

        // Decode up to poolSize layers concurrently and upload + null each buffer on
        // arrival so peak transient RAM stays bounded near 450 MB on 24 MP documents.
        const concurrency = Math.min(getRecoveryResourcePoolSize(), layers.length);
        let nextLayerIndex = 0;
        let firstError: unknown = null;

        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (firstError === null && nextLayerIndex < layers.length) {
              const layer = layers[nextLayerIndex]!;
              nextLayerIndex += 1;
              const storedLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
              const references = storedLayerId ? referencesByLayerId.get(storedLayerId) : null;
              const sourceSize = layerSourceSize(layer);
              let source = null as Uint8Array | null;
              let mask = null as Float32Array | null;
              let resourceTracked = false;

              try {
                if (layer.type === 'raster') {
                  if (!references?.source) {
                    throw new Error(`The recovery checkpoint is missing pixels for layer "${layer.name}".`);
                  }
                  const pixels = await loadTiledRecoveryPixels(snapshot, references.source);
                  if (firstError !== null) {
                    return;
                  }
                  if (!pixels || pixels.width !== sourceSize.w || pixels.height !== sourceSize.h) {
                    throw new Error(`The recovery tiles for layer "${layer.name}" are incomplete.`);
                  }
                  source = pixels.data;
                  createdResourceIds.push(layer.id);
                  resourceTracked = true;
                  compositor.uploadPixelsToLayer(layer.id, sourceSize.w, sourceSize.h, source);
                  source = null;
                }

                const keptMask = storedLayerId ? settled.pixels.get(storedLayerId) : undefined;
                if (keptMask) {
                  mask = keptMask;
                } else if (layer.hasMask) {
                  if (!references?.mask) {
                    throw new Error(`The recovery checkpoint is missing the mask for layer "${layer.name}".`);
                  }
                  const maskPixels = await loadTiledRecoveryMaskFloat32(snapshot, references.mask);
                  if (firstError !== null) {
                    return;
                  }
                  if (!maskPixels || maskPixels.width !== sourceSize.w || maskPixels.height !== sourceSize.h) {
                    throw new Error(`The recovery mask tiles for layer "${layer.name}" are incomplete.`);
                  }
                  mask = maskPixels.data;
                }

                if (mask) {
                  if (!resourceTracked) {
                    createdResourceIds.push(layer.id);
                    compositor.resources.ensureLayerSourceTexture(layer);
                  }
                  compositor.resources.uploadMaskDataTopDown(
                    layer.id,
                    sourceSize.w,
                    sourceSize.h,
                    mask,
                  );
                  mask = null;
                }
              } catch (error) {
                source = null;
                mask = null;
                if (firstError === null) {
                  firstError = error;
                }
                return;
              }
            }
          }),
        );

        if (firstError !== null) {
          throw firstError;
        }

        compositor.resources.updateSelectionTexture(
          runtimeProject.document.width,
          runtimeProject.document.height,
          runtimeProject.document.selection?.data ?? null,
        );
        installRecoveredDocument(runtimeProject.document, { dirty: true, savedProjectName: null, transitionToken, initialSavedSelections },
          { install: setLoadedDocument, link: linkRestoredDocument });
        compositor.invalidate();
        // Not tied to a document: a notice for the one open before the restore is dropped as soon as this one opens.
        reportLostMasks(settled, 'restored', (message, tone) => {
          showToast(message, tone, undefined, undefined, { ...operationNotificationPolicy(null, 'error'), subject: { kind: 'application', key: 'restored-mask' } });
        });
        return { keepCheckpoint: settled.unreadable.length > 0 };
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }

        throw error;
      }
    } finally {
      snapshot.release();
    }
  }, [setLoadedDocument, showToast]);

  const restoreSessions = useCallback(async (sessions: StoredSession[], controls: RecoveryRestoreBatchControls): Promise<RecoveryRestoreReviewResult> => {
    const result = await restoreRecoveryBatch(sessions, async (session) => {
      const refusal = recoveryRestoreRefusal(session, documentTabsRef.current, activeDocumentTabIdRef.current, useEditorStore.getState().document !== null);
      if (refusal) return refusal;
      const cleanupWitness = recoveryCheckpointWitnessFromOffer(session);
      let keepCheckpoint = false;
      let restoredTabId = null as string | null;
      const opened = await runAsNewDocumentTab(session.name, async (transitionToken) => {
        if (isTiledRecoverySession(session)) {
          ({ keepCheckpoint } = await restoreTiledSession(session, transitionToken));
        } else {
          const fileName = (session.name.trim() || 'Recovered session') + '.gimpshop';
          const file = new File([uint8ArrayToArrayBuffer(session.archive)], fileName, { type: 'application/x-gimpshop' });
          await openProject(file, {
            announce: false,
            dirty: true,
            rememberRecent: false,
            savedProjectName: null,
            transitionToken,
          });
        }
      }, {
        allowSessionByteCeiling: true,
        origin: { kind: 'recovered', name: session.name },
        onPermanentPublication: (publication) => { restoredTabId = publication.tabId; },
      });

      if (opened) {
        recoverySuccessObserverRef.current?.(session);
        // The new tab cannot hold a mask that was not read, so the checkpoint is still its only copy.
        // Keep the old checkpoint until the restored tab writes its own (or is explicitly saved or closed).
        if (cleanupWitness && !keepCheckpoint && restoredTabId) {
          deferredRecoveryCleanupRef.current.enqueue(restoredTabId, {
            tabId: session.tabId ?? 'current',
            witness: cleanupWitness,
          });
        }
      }
      return opened ? 'restored' : 'unconfirmed';
    }, controls);

    const notice = recoveryRestoreBatchSummary(result.statuses);
    if (controls.canPresent()) {
      const restored = result.statuses.includes('restored');
      showToast(notice + (restored ? ' ' + RECOVERY_REVIEW_BOUNDARY : ''), result.retained.length > 0 || (!restored && result.statuses.includes('kept')) ? 'error' : 'info');
    }
    return { retained: result.retained, unattempted: result.unattempted, notice };
  }, [activeDocumentTabIdRef, documentTabsRef, openProject, recoverySuccessObserverRef, restoreTiledSession, runAsNewDocumentTab, showToast]);

  const autosaveDeferMs = useCallback((): number => {
    const deferMs = contextCheckpointDeferMs({
      now: Date.now(),
      lastViewportActivityAt: lastViewportActivityAtRef.current,
      gestureActive: canvasInteractionState.panRef.current !== null
        || pinchRef.current !== null
        || sourceDocumentEditIsActive()
        || hasPendingRasterCommit()
        || hasActiveMaskPropertiesDraft()
        || contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),
    });
    return deferMs;
  }, [canvasInteractionState.panRef, pinchRef, sourceDocumentEditIsActive]);
  const autosaveRetryPortRef = useRef({ deferMs: autosaveDeferMs, write: autosaveRecovery });
  autosaveRetryPortRef.current = { deferMs: autosaveDeferMs, write: autosaveRecovery };
  const [autosaveStorageRetry] = useState(() => createRecoveryStorageRetry({
    deferMs: () => autosaveRetryPortRef.current.deferMs(),
    write: () => autosaveRetryPortRef.current.write(),
  }));
  useEffect(() => autosaveStorageRetry.cancel, [autosaveStorageRetry]);

  const recoveryReview = useRecoveryReview(restoreSessions, showToast, autosaveStorageRetry.request);
  reviewRecoveryCopiesRef.current = recoveryReview.review;
  const { observeHandled: observeRecoveryHandled } = recoveryReview;
  useLayoutEffect(() => {
    recoverySuccessObserverRef.current = observeRecoveryHandled;
    return () => {
      if (recoverySuccessObserverRef.current === observeRecoveryHandled) recoverySuccessObserverRef.current = null;
    };
  }, [observeRecoveryHandled]);

  // Re-arm the debounced snapshot on every document revision. IndexedDB writes
  // remain dirty-only inside autosaveRecovery. Defer while a pan, pinch, wheel
  // zoom, or paint/transform gesture is active so synchronous GPU readback
  // never stalls an in-flight interaction.
  useEffect(() => {
    if (!document) {
      return;
    }

    let timer = 0;
    const runOrDefer = () => {
      const deferMs = autosaveDeferMs();
      if (deferMs > 0) {
        timer = window.setTimeout(runOrDefer, deferMs);
        return;
      }
      void autosaveRecovery();
    };
    timer = window.setTimeout(runOrDefer, contextCheckpointDelayMs(resourceCheckpointRef.current?.tabs, document.id));

    return () => window.clearTimeout(timer);
  }, [autosaveDeferMs, autosaveRecovery, dirty, document, history]);

  const hasInlineTextDraft = useCallback((documentId: string) => inlineTextEditRef.current?.documentId === documentId, []);
  const {
    copyCompositeToClipboard,
    deepColorExportAvailable,
    readExportPreviewPixels,
    discardPreparedExport,
    downloadPreparedExport,
    exportComposite,
    exportCompositeWithMetadata,
    prepareReviewedExport,
    quickExportPng,
  } = useCompositeExport({
    compositeSnapshotIdentityMatches,
    compositorRef,
    consumedReviewedExportsRef,
    hasInlineTextDraft,
    rememberRecentFile,
    reviewedExportSourceFitsBound,
    reviewedExportsRef,
    showToast,
  });

  const placeDocumentCompositeCopy = useCallback(async (request: PlaceDocumentCompositeCopyRequest): Promise<PlaceDocumentCompositeCopyResult> => {
    return automationExecutionGate.runExclusive(async () => {
      const compositor = compositorRef.current;
      const source = request.expectedSourceDocument;
      const target = request.expectedTargetDocument;
      const targetCurrent = useEditorStore.getState().document;
      const sourceResident = documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision);
      if (!compositor || !sourceResident || source === target || !compositeSnapshotIdentityMatches(targetCurrent, target, target.id, request.expectedTargetRevision)) return Object.freeze({ status: 'stale' as const });
      if (!placeDocumentCompositeCopyFitsReadbackBound(source.width, source.height)) return Object.freeze({ status: 'limit-exceeded' as const });
      const historyBefore = useEditorStore.getState().history;
      const initialBridge = useEditorStore.getState().resourceBridge;
      if (!initialBridge || typeof initialBridge.installLayerPixelsChecked !== 'function') return Object.freeze({ status: 'unavailable' as const });
      let pixels: ReadbackPixels;
      try {
        pixels = readPixelOnlyDocumentOutput(
          'inter-document-composite-copy',
          source,
          (target) => compositor.readCompositePixelsSrgb(target),
        );
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Placed document composite');
        if (pixels.width !== source.width || pixels.height !== source.height || !placeDocumentCompositeCopyFitsReadbackBound(pixels.width, pixels.height)) return Object.freeze({ status: 'limit-exceeded' as const });
      } catch { return Object.freeze({ status: 'failed' as const }); }
      const sourceDigest = await digestPlacedDocumentCompositePixels(pixels.data);
      const targetStillCurrent = useEditorStore.getState().document;
      const sourceStillResident = documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision);
      if (!sourceStillResident || !compositeSnapshotIdentityMatches(targetStillCurrent, target, target.id, request.expectedTargetRevision)) return Object.freeze({ status: 'stale' as const });
      // This caller-owned predicate is a one-shot revocation fence only. It
      // is checked after async readback/digest work and before every point
      // that could install a resource or publish history.
      if (!placeDocumentCompositeCopyIsCurrent(request.assertCurrent)) return Object.freeze({ status: 'stale' as const });
      const layer = createRasterLayer({ name: sanitizeFileName(request.layerName?.trim() || 'Placed composite'), width: pixels.width, height: pixels.height });
      const draft = addLayer(target, layer);
      const after = { ...draft, revision: target.revision };
      const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
      const install = () => {
        const bridge = useEditorStore.getState().resourceBridge;
        if (!bridge || bridge.installLayerPixelsChecked?.(layer, pixels.width, pixels.height, pixels.data) !== true) throw new Error('The placed composite could not be installed exactly.');
        installedBridgeRef.current = bridge;
      };
      const undo = () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id);
      if (!placeDocumentCompositeCopyIsCurrent(request.assertCurrent)) return Object.freeze({ status: 'stale' as const });
      try { install(); } catch { return Object.freeze({ status: 'failed' as const }); }
      if (!retainPlacedDocumentCompositeResource(request.assertCurrent, () => installedBridgeRef.current?.disposeLayer(layer.id))) {
        return Object.freeze({ status: 'stale' as const });
      }
      if (useEditorStore.getState().resourceBridge !== initialBridge || !documentTabsRef.current.some((tab) => tab.session?.document === source && source.revision === request.expectedSourceRevision) || !compositeSnapshotIdentityMatches(useEditorStore.getState().document, target, target.id, request.expectedTargetRevision)) {
        try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* checked installer already owns best-effort cleanup */ }
        return Object.freeze({ status: 'stale' as const });
      }
      const label = 'Place document composite';
      if (!retainPlacedDocumentCompositeResource(request.assertCurrent, () => installedBridgeRef.current?.disposeLayer(layer.id))) {
        return Object.freeze({ status: 'stale' as const });
      }
      try {
        const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(label, target, after, install, undo, undefined, pixels.data.byteLength);
        const publishedState = useEditorStore.getState();
        const publishedTarget = publishedState.document;
        const publishedCommand = publishedState.history.undoStack[publishedState.history.undoStack.length - 1];
        // Return the document published by this exact synchronous command,
        // together with its immediately-adjacent history transition. Do not
        // ask a tab/session mirror to reconstruct this after React catches up.
        if (witness?.documentId === target.id
          && witness.revision === target.revision + 1
          && publishedTarget
          && publishedTarget !== target
          && publishedTarget.id === target.id
          && publishedTarget.revision === witness.revision
          && publishedState.history.undoStack.length === historyBefore.undoStack.length + 1
          && publishedCommand?.label === label) {
          return Object.freeze({ status: 'placed' as const, historyLabel: label, sourceDigest, targetRevisionAfter: witness.revision, publicationWitness: Object.freeze({ targetAfter: publishedTarget, documentId: target.id, revisionBefore: target.revision, revisionAfter: witness.revision, generationBefore: request.expectedTargetGeneration, generationAfter: request.expectedTargetGeneration + 1, historyEntryId: `place-document-composite-${witness.revision}` }) });
        }
        const live = useEditorStore.getState();
        if (live.document?.id === target.id && live.document.revision === target.revision + 1 && live.document.layers.some((candidate) => candidate.id === layer.id) && live.history !== historyBefore) return Object.freeze({ status: 'uncertain' as const });
      } catch {
        const live = useEditorStore.getState();
        if (live.document?.id === target.id && live.document.revision === target.revision + 1 && live.document.layers.some((candidate) => candidate.id === layer.id) && live.history !== historyBefore) return Object.freeze({ status: 'uncertain' as const });
      }
      try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* no publication witness: clean provisional resource */ }
      return Object.freeze({ status: 'failed' as const });
    }).catch(() => Object.freeze({ status: 'unavailable' as const }));
  }, [documentTabsRef]);

  const generalImage = useMemo(() => createLazyGeneralImageCanvasPort(
    () => __AGENTIC_PROVIDERS__
      ? import('./agent/generalImage/generalImageCanvasHost')
        .then(({ createGeneralImageCanvasPort }) => createGeneralImageCanvasPort({ compositor: () => compositorRef.current, generation: () => canvasGenerationRef.current }))
      : Promise.resolve({ capture: async () => null, publish: async () => ({ status: 'stale' as const }) }),
    () => {
      const document = useEditorStore.getState().document;
      const revision = document?.revision;
      const selection = document?.selection;
      const compositor = compositorRef.current;
      const generation = canvasGenerationRef.current;
      return () => document !== null && useEditorStore.getState().document === document
        && document.revision === revision && document.selection === selection
        && compositorRef.current === compositor && canvasGenerationRef.current === generation;
    },
  ), []);

  const repairOpenBusyRef = useRef(false);
  const openGeneralImageCollectionLearningSource = useCallback(async (request: import('@/lib/automation/generalImage/collection/collectionLearningTypes').CollectionLearningSourceRequest, signal: AbortSignal) => {
    if (!__AGENTIC_PROVIDERS__) return { status: 'not-opened' as const, reason: 'source-unavailable' as const };
    if (repairOpenBusyRef.current) return { status: 'not-opened' as const, reason: 'busy' as const };
    repairOpenBusyRef.current = true;
    try {
      const { openGeneralImageCollectionLearningSource: openLearning } = await import('./agent/generalImage/openGeneralImageCollectionLearningSource');
      return await openLearning(request, signal, {
        open: (file, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication) => openImageInDocumentTab(file, 'open', { recordRecent: false, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication }),
        capture: generalImage.capture,
        generationIsCurrent: generation => canvasGenerationRef.current === generation && compositorRef.current !== null,
        ownerIsCurrent: owner => {
          const state = useEditorStore.getState();
          return activeDocumentTabIdRef.current === owner.tabId && state.document === owner.document?.deref()
            && state.documentReplacementEpoch === owner.epoch;
        },
      });
    } finally { repairOpenBusyRef.current = false; }
  }, [activeDocumentTabIdRef, generalImage, openImageInDocumentTab]);

  const openGeneralImageCollectionIndividualSource = useCallback(async (request: import('@/lib/automation/generalImage/collection/collectionIndividualEditTypes').CollectionIndividualSourceRequest, signal: AbortSignal) => {
    if (!__AGENTIC_PROVIDERS__) return { status: 'not-opened' as const, reason: 'source-unavailable' as const };
    if (repairOpenBusyRef.current) return { status: 'not-opened' as const, reason: 'busy' as const };
    repairOpenBusyRef.current = true;
    try {
      const { openGeneralImageCollectionIndividualSource: openIndividual } = await import('./agent/generalImage/openGeneralImageCollectionIndividualSource');
      return await openIndividual(request, signal, {
        open: (file, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication) => openImageInDocumentTab(file, 'open', { recordRecent: false, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication }),
        capture: generalImage.capture,
        generationIsCurrent: generation => canvasGenerationRef.current === generation && compositorRef.current !== null,
        ownerIsCurrent: owner => {
          const state = useEditorStore.getState();
          return activeDocumentTabIdRef.current === owner.tabId && state.document === owner.document?.deref()
            && state.documentReplacementEpoch === owner.epoch;
        },
      });
    } finally { repairOpenBusyRef.current = false; }
  }, [activeDocumentTabIdRef, generalImage, openImageInDocumentTab]);

  const openGeneralImageCollectionRevisionSource = useCallback(async (request: import('@/lib/automation/generalImage/collection/collectionRevisionSourceTypes').CollectionRevisionSourceRequest, signal: AbortSignal) => {
    if (!__AGENTIC_PROVIDERS__) return { status: 'not-opened' as const, reason: 'source-unavailable' as const };
    if (repairOpenBusyRef.current) return { status: 'not-opened' as const, reason: 'busy' as const };
    repairOpenBusyRef.current = true;
    try {
      const { openGeneralImageCollectionRevisionSource: openRevision } = await import('./agent/generalImage/openGeneralImageCollectionRevisionSource');
      return await openRevision(request, signal, {
        open: (file, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication) => openImageInDocumentTab(file, 'open', { recordRecent: false, beforeRepairPublication, repairPublicationStillAllowed, onRepairPublication }),
        capture: generalImage.capture,
        generationIsCurrent: generation => canvasGenerationRef.current === generation && compositorRef.current !== null,
        ownerIsCurrent: owner => {
          const state = useEditorStore.getState();
          return activeDocumentTabIdRef.current === owner.tabId && state.document === owner.document?.deref()
            && state.documentReplacementEpoch === owner.epoch;
        },
      });
    } finally { repairOpenBusyRef.current = false; }
  }, [activeDocumentTabIdRef, generalImage, openImageInDocumentTab]);

  const snapshotComposite = useCallback(
    async (
      { background, documentId, expectedDocument, expectedRevision, includeDataUrl = true, includeSourceRawDigest = false, maxBytes, maxEdge, minEdge, rect, scope = 'document' }: CompositeSnapshotRequest = {},
      pixelOutputPurpose: PixelOutputPurpose = 'bounded-composite-snapshot',
      options?: Readonly<{ asyncReadback?: boolean }>,
    ): Promise<CompositeSnapshot | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const capturedDocument = expectedDocument ?? currentDocument;
      const capturedDocumentId = documentId ?? capturedDocument?.id;
      const capturedRevision = expectedRevision ?? capturedDocument?.revision;
      const documentIsCurrent = () => !!capturedDocument && (
        compositeSnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, capturedDocumentId, capturedRevision)
        || documentTabsRef.current.some((tab) => tab.session?.document === capturedDocument && capturedDocument.revision === capturedRevision)
      );
      if (!compositor || !capturedDocument || !documentIsCurrent()) return null;
      // ADR 0033 close-up crop: the trusted-rect idiom — the request rect is
      // re-parsed against this exact captured document's bounds, and anything
      // out of bounds, unbounded, or off the document composite fails closed.
      const trustedCropRect = rect && parseAgentDocumentPixelRectV2({ ...rect }, { width: capturedDocument.width, height: capturedDocument.height });
      if (rect && (!trustedCropRect || scope !== 'document' || includeSourceRawDigest || maxBytes === undefined)) return null;
      try {
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        let sourceRawDigest: string | undefined;
        if (includeSourceRawDigest) {
          if (scope !== 'document' || !placeDocumentCompositeCopyFitsReadbackBound(capturedDocument.width, capturedDocument.height)) return null;
          const raw = readPixelOnlyDocumentOutput(
            pixelOutputPurpose,
            capturedDocument,
            (target) => compositor.readCompositePixelsSrgb(target),
          );
          if (raw.width !== capturedDocument.width || raw.height !== capturedDocument.height || !placeDocumentCompositeCopyFitsReadbackBound(raw.width, raw.height) || !documentIsCurrent()) return null;
          sourceRawDigest = await digestPlacedDocumentCompositePixels(raw.data);
          if (!documentIsCurrent()) return null;
        }
        if (maxBytes !== undefined) {
          const boundedEdge = Math.max(64, Math.floor(maxEdge ?? 768));
          const useAsyncDocumentSample = options?.asyncReadback === true
            && scope === 'document'
            && !trustedCropRect
            && typeof compositor.captureCompositeSampleAsync === 'function';
          const asyncPixels = useAsyncDocumentSample
            ? await readPixelOnlyDocumentOutput(
                pixelOutputPurpose,
                capturedDocument,
                (target) => compositor.captureCompositeSampleAsync(target, boundedEdge),
              )
            : null;
          if (useAsyncDocumentSample && (!asyncPixels || !documentIsCurrent())) {
            return null;
          }
          const snapshot = await encodeBoundedCompositeSnapshot({
            includeDataUrl,
            isCurrent: documentIsCurrent,
            maxBytes,
            maxEdge: boundedEdge,
            minEdge: Math.max(1, Math.floor(minEdge ?? 128)),
            readPixels: () => {
              if (scope === 'document') {
                // A crop reads 1:1 through the bounded rect-sample path with a
                // pixel budget that keeps BOTH edges within `maxEdge` after the
                // sampler's uniform scale (the budget is the post-scale area).
                const cropScale = trustedCropRect ? Math.min(1, boundedEdge / Math.max(trustedCropRect.width, trustedCropRect.height)) : 1;
                const pixels = asyncPixels ?? readPixelOnlyDocumentOutput(
                  pixelOutputPurpose,
                  capturedDocument,
                  (target) => trustedCropRect
                    ? compositor.captureCompositeRectSample(target, trustedCropRect, Math.max(1, Math.floor(trustedCropRect.width * cropScale) * Math.floor(trustedCropRect.height * cropScale)))
                    : compositor.captureCompositeSample(target, boundedEdge),
                );
                if (!documentIsCurrent()) throw new Error('Document changed during bounded preview readback.');
                checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
                return pixels;
              }
              const pixels = scopedExportPixels(compositor, capturedDocument, scope);
              checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
              return pixels;
            },
            prepareSource: prepareBoundedPngSource,
            encode: (source, candidateScale) => encodePreparedBoundedPng(source, candidateScale, matte, flattenAlpha),
            toDataUrl: blobToDataUrl,
          });
          return snapshot ? attachSourceRawDigest(snapshot, sourceRawDigest) : null;
        }
        const boundedEdge = Math.max(64, Math.floor(maxEdge ?? 768));
        const useDirectSample = scope === 'document'
          && !trustedCropRect
          && Math.max(capturedDocument.width, capturedDocument.height) > boundedEdge;
        const pixels = useDirectSample
          ? readPixelOnlyDocumentOutput(
              pixelOutputPurpose,
              capturedDocument,
              (target) => compositor.captureCompositeSample(target, boundedEdge),
            )
          : await scopedExportPixelsAsync(compositor, capturedDocument, scope, documentIsCurrent);
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
        const scale = Math.min(1, boundedEdge / Math.max(pixels.width, pixels.height));
        const width = Math.max(1, Math.round(pixels.width * scale));
        const height = Math.max(1, Math.round(pixels.height * scale));
        const originalWidth = useDirectSample ? capturedDocument.width : pixels.width;
        const originalHeight = useDirectSample ? capturedDocument.height : pixels.height;
        const blob = await encodePixelsToBlob(pixels, { format: 'png', scale, matte, flattenAlpha, resolution: capturedDocument.dpi });
        const dataUrl = includeDataUrl ? await blobToDataUrl(blob) : '';
        return documentIsCurrent() ? attachSourceRawDigest(createExactCompositeSnapshot(blob, dataUrl, height, originalHeight, originalWidth, width), sourceRawDigest) : null;
      } catch { return null; }
    },
    [documentTabsRef],
  );

  const captureHistoryThumbnail = useCallback(async (
    request: { entryIndex: number; signal: AbortSignal },
  ): Promise<{ dataUrl: string } | null> => {
    while (!request.signal.aborted && (sourceDocumentEditIsActive() || hasPendingRasterCommit())) {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    }
    if (request.signal.aborted) return null;
    const state = useEditorStore.getState();
    const documentAtRequest = state.document;
    // History stores reversible commands rather than independent raster
    // snapshots. Capture only when this exact state is installed; replaying a
    // command here would mutate document/history and violate scrub semantics.
    if (!documentAtRequest || currentHistoryIndex(state.history) !== request.entryIndex) return null;

    const snapshot = await snapshotComposite({
      expectedDocument: documentAtRequest,
      expectedRevision: documentAtRequest.revision,
      includeDataUrl: true,
      maxBytes: 48 * 1024,
      maxEdge: HISTORY_THUMBNAIL_MAX_EDGE,
      minEdge: 64,
      scope: 'document',
    }, 'history-thumbnail', { asyncReadback: true });
    if (request.signal.aborted) return null;
    const latest = useEditorStore.getState();
    return snapshot
      && latest.document === documentAtRequest
      && latest.document.revision === documentAtRequest.revision
      && currentHistoryIndex(latest.history) === request.entryIndex
      ? { dataUrl: snapshot.dataUrl }
      : null;
  }, [snapshotComposite, sourceDocumentEditIsActive]);

  useEffect(() => {
    if (!historyThumbnailCaptureTarget) {
      return undefined;
    }

    // The continuous renderer owns the first frame. Queueing after it means
    // the exact pushed state has been composited before this cache asks for
    // idle readback; the cache then coalesces rapid edits.
    const frame = window.requestAnimationFrame(() => {
      const current = useEditorStore.getState();
      const target = historyThumbnailCaptureTarget;
      if (
        current.document !== target.document
        || current.document?.revision !== target.revision
        || current.history.undoStack.length - 1 !== target.entryIndex
      ) {
        return;
      }

      historyThumbnailCache.retain(new Set(historyTimelineEntries(current.history).map((entry) =>
        historyThumbnailKey(target.document.id, entry.command, entry.index),
      )));
      historyThumbnailCache.schedule(target.key, (signal) => captureHistoryThumbnail({
        entryIndex: target.entryIndex,
        signal,
      }));
    });

    return () => {
      window.cancelAnimationFrame(frame);
      historyThumbnailCache.cancelScheduledCapture();
    };
  }, [captureHistoryThumbnail, historyThumbnailCache, historyThumbnailCaptureTarget]);

  /*
   * ── CR8 Cut B: the editor coach's one additive seam ──────────────────────
   *
   * Everything below is input to the coach. The coach itself — the evidence cache, the
   * evaluator edge, the correction compiler, the copy, the commit — lives under
   * `editor-coach-lazy/` and is fetched from a committed editor edit.
   *
   * The eligibility fact is the retained, explicit, session-only keyless choice
   * (§2.1 constraint 1). It is published into `CanvasActionsContext` by the
   * surface that owns the run-source control; when nothing has published it the
   * value is `false` and the whole seam below is inert.
   */
  const editorCoachEligible = useEditorCoachKeylessSessionV1();
  const editorGuardObservation = useMemo(() => ({
    activeLayerId: document?.activeLayerId ?? null,
    document,
    // One opened document per tab. A tab switch or a document replace is a new
    // session id, and the cache discards every entry rather than attaching a
    // true measurement to the wrong photo.
    documentSessionId: `${activeDocumentTabId}:${document?.id ?? 'none'}`,
    eligible: editorCoachEligible,
    liveCommands: [...history.undoStack, ...history.redoStack],
    // A composite readback while a pointer owns the canvas competes with the
    // tool for the same GPU. This is the same predicate the transient-document
    // seam already uses to decide that a gesture is mid-flight.
    pointerActive: sourceDocumentEditIsActive(),
    target: historyThumbnailCaptureTarget,
  }), [
    activeDocumentTabId, document, editorCoachEligible, history.redoStack, history.undoStack,
    historyThumbnailCaptureTarget, sourceDocumentEditIsActive,
  ]);


  const previewHistorySnapshot = useCallback((preview: HistoryScrubPreview | null) => {
    const current = historyScrubPreviewRef.current;
    if (current?.dataUrl === preview?.dataUrl && current?.label === preview?.label) return;
    // A History scrub is a human-owned view of different pixels; the
    // speculative frame yields before it installs.
    if (preview) {
      clearLayerBlendSession();
      clearActiveTransientDocumentPreview('replaced');
    }
    historyScrubPreviewRef.current = preview;
    historyScrubPreviewDocumentRef.current = preview ? useEditorStore.getState().document : null;
    setHistoryScrubPreview(preview);
  }, [clearActiveTransientDocumentPreview, clearLayerBlendSession]);

  // Agent-run-only sampling bounds (max-edge, readback cap, selection mask):
  // one memoized dynamic import keeps the module out of the precached entry;
  // an import failure reads as an absent capture seam and every inspection
  // path below fails closed to null, exactly like the coverage module.
  const agentInspectionSampleModuleRef = useRef<Promise<typeof import('./agent/agentImageInspectionSample') | null> | null>(null);
  const resolveAgentInspectionSampleModule = useCallback(
    () => agentInspectionSampleModuleRef.current ??= import('./agent/agentImageInspectionSample').catch(() => null),
    [],
  );

  const inspectImage = useCallback(
    async ({ documentId, expectedDocument, expectedRevision, maxReadbackSamples, metrics, scope, rect }: AgentImageInspectionRequest) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const capturedDocument = expectedDocument ?? currentDocument;
      const capturedDocumentId = documentId ?? currentDocument?.id;
      const capturedRevision = expectedRevision ?? currentDocument?.revision;

      // Bind the local observation to the exact live object, ID, and committed
      // revision before the single GPU readback. This prevents ABA tab/document
      // replacement from becoming a valid inspection input.
      const rectData = rect !== null && typeof rect === 'object'
        ? (() => { const source = rect as unknown as Record<string, unknown>; const x = Object.getOwnPropertyDescriptor(source, 'x')?.value; const y = Object.getOwnPropertyDescriptor(source, 'y')?.value; const width = Object.getOwnPropertyDescriptor(source, 'width')?.value; const height = Object.getOwnPropertyDescriptor(source, 'height')?.value; return { x, y, width, height }; })()
        : rect;
      const trustedRect = scope === 'rect'
        ? parseAgentDocumentPixelRectV2(rectData, { width: currentDocument?.width ?? 0, height: currentDocument?.height ?? 0 })
        : undefined;
      if (!compositor || !currentDocument || !capturedDocument || (scope === 'rect' && !trustedRect) || !compositeSnapshotIdentityMatches(currentDocument, capturedDocument, capturedDocumentId, capturedRevision)) {
        return null;
      }

      try {
        const sampleModule = await resolveAgentInspectionSampleModule();
        if (!sampleModule) return null;
        // CR6 — a caller may ask for FEWER sampled pixels than the shipped
        // per-call ceiling, so a ten-read batch can fit inside one 256 KiB
        // envelope. The helper clamps; nothing here can raise the cap.
        const maxSamples = sampleModule.agentImageInspectionBoundedMaxSamples(maxReadbackSamples);
        const maxEdge = sampleModule.agentImageInspectionMaxEdgeForSamples(currentDocument.width, currentDocument.height, maxSamples);
        if (maxEdge === null) return null;
        // ADR 0031: coverage math is agent-run traffic — resolved lazily so it
        // stays out of the precached entry; an unavailable module reads as an
        // absent seam and the metric fails closed inside the inspector.
        const coverageModule = await import('./agent/agentSelectionCoverageCompute').catch(() => null);
        const { captureAgentImageInspectionV1, captureAgentRectInspectionV2 } = await import('@/lib/automation/agent/agentImageInspection');
        return await (scope === 'rect' ? captureAgentRectInspectionV2 : captureAgentImageInspectionV1)(
          { metrics, scope, ...(trustedRect ? { rect: trustedRect } : {}) },
          {
            isCurrent: () => compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, capturedDocumentId, capturedRevision),
            // ADR 0031 `selection-coverage`: host-computed from the live
            // Selection model on a bounded grid; a missing or degenerate
            // selection fails the metric closed inside the inspector.
            readSelectionCoverage: () => coverageModule?.readAgentSelectionCoverageV1(currentDocument) ?? null,
            readPixels: () => {
              // captureCompositeSample downsamples in GL before readPixels, so an
              // inspection never allocates a document-sized CPU readback.
              let sampledDocument = currentDocument;
              if (scope === 'active-layer') {
                const active = activeLayerOf(currentDocument);
                if (!active || active.type === 'adjustment') throw new Error('Select a pixel layer before inspecting it.');
                const includedIds = active.type === 'group'
                  ? getLayerAndDescendantIds(currentDocument, active.id)
                  : new Set([active.id]);
                sampledDocument = {
                  ...currentDocument,
                  activeLayerId: active.id,
                  layers: currentDocument.layers.filter((layer) => includedIds.has(layer.id)).map((layer) => layer.id === active.id ? { ...layer, clipToBelow: false, parentId: null } : layer),
                  revision: currentDocument.revision + 1_000_013,
                  selection: null,
                };
              }
              const sampled = readPixelOnlyDocumentOutput(
                'agent-observation-preview',
                sampledDocument,
                (target) => scope === 'rect'
                  ? compositor.captureCompositeRectSample(target, trustedRect!, maxSamples)
                  : compositor.captureCompositeSample(target, maxEdge),
              );
              if (!sampleModule.agentImageInspectionReadbackIsBounded(sampled)) throw new Error('Image inspection sample exceeded its local readback limit.');
              if (scope === 'rect') return sampled;
              if (scope !== 'selection') return sampled;
              const selection = currentDocument.selection;
              if (!selection?.bounds) throw new Error('Make a selection before inspecting the selection.');
              const masked = sampleModule.maskAgentImageInspectionSelectionSample(sampled, currentDocument.width, currentDocument.height, selection);
              if (!masked) throw new Error('The selection inspection sample was unavailable.');
              return masked;
            },
          },
        );
      } catch {
        return null;
      }
    },
    [resolveAgentInspectionSampleModule],
  );

  const editorGuardPorts = useMemo(() => ({
    announce: (message: string) => { setTransientDocumentPreviewAnnouncement(message); },
    captureHistogram: () => {
      const state = useEditorStore.getState();
      const layer = activeLayerOf(state.document);
      return !layer || layer.type === 'group' ? null : state.resourceBridge?.captureHistogram(layer) ?? null;
    },
    inspectCommitted: async (metrics: readonly AgentImageInspectionRequest['metrics'][number][]) => {
      const current = useEditorStore.getState().document;
      if (!current) return null;
      return inspectImage({
        documentId: current.id,
        expectedDocument: current,
        expectedRevision: current.revision,
        metrics,
        scope: 'document',
      });
    },
    /*
     * The Guard's two offer-side callbacks. Both refuse.
     *
     * Staging a candidate means showing a speculative document through cr1's
     * ONE canvas slot, which is `{ owner, lease }`-keyed: the Guard holds no
     * owner token and minting a second slot is exactly what binding rule 7
     * forbids. `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1` ships `false`, so the
     * verification pass that would need these never runs in this build; the
     * controller's own tests drive both through injected ports. Wiring them to
     * a real registration is the lane that owns cr1's slot registration.
     */
    inspectStaged: async () => null,
    showStagedDocument: () => false,
  }), [inspectImage]);

  /**
   * CR3 — the displayed-frame readback port.
   *
   * It reads the pixels the compositor just presented for one exact frame, and
   * refuses everything else. There is deliberately **no** fallback to
   * `inspectImage`'s store-bound document above: a result labelled as the
   * displayed frame must never quietly contain the committed one.
   */
  const inspectDisplayedTransientFrame = useCallback(async (
    frame: DisplayedTransientFrameV1,
    request: DisplayedTransientFrameInspectionRequestV1,
  ): Promise<AgentImageInspectionV1 | null> => {
    if (!isCompositeChannelView(useEditorStore.getState().channelView)) return null;
    const orchestration = await import('./agent/agentDisplayedTransientFrameInspection').catch(() => null);
    if (!orchestration) return null;
    return orchestration.inspectDisplayedTransientFrameV1(frame, request, {
      liveFrame: () => presentedTransientFrameRef.current,
      loadEvaluator: async (scope) => {
        const sampleModule = await resolveAgentInspectionSampleModule();
        if (!sampleModule) return null;
        const { captureAgentImageInspectionV1, captureAgentRectInspectionV2 } = await import('@/lib/automation/agent/agentImageInspection');
        return scope === 'rect' ? captureAgentRectInspectionV2 : captureAgentImageInspectionV1;
      },
      captureOnFrame: async (target) => {
        const compositor = compositorRef.current;
        const live = transientDocumentPreviewRef.current;
        const sampleModule = await resolveAgentInspectionSampleModule();
        if (!compositor || compositor.isContextLost() || !sampleModule || !live) return null;
        if (live.leaseToken !== target.leaseToken) return null;
        const maxEdge = sampleModule.agentImageInspectionMaxEdge(
          live.previewDocument.width,
          live.previewDocument.height,
        );
        if (maxEdge === null) return null;
        const rect = request.scope === 'rect'
          ? parseAgentDocumentPixelRectV2(request.rect, {
            width: live.previewDocument.width,
            height: live.previewDocument.height,
          })
          : null;
        if (request.scope === 'rect' && !rect) return null;
        // Only one readback may be in flight: a second would repaint the same
        // frame twice and could resolve against a tick it did not queue.
        if (pendingDisplayedFrameCaptureRef.current) return null;
        return new Promise((resolve) => {
          pendingDisplayedFrameCaptureRef.current = Object.freeze({
            frame: target,
            scope: request.scope,
            rect,
            maxEdge,
            isBounded: sampleModule.agentImageInspectionReadbackIsBounded,
            settle: resolve,
          });
          // The one-shot repaint. The capture happens in the render callback,
          // immediately after `compositor.render` returns for this exact frame.
          dirtyRef.current = true;
        });
      },
    });
  }, [resolveAgentInspectionSampleModule]);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const eventName = 'gimpshop:a180-displayed-frame-test';
    const handler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail as {
        frame?: DisplayedTransientFrameV1;
        kind?: string;
        leaseToken?: string;
        ownerToken?: string;
        settle?: (value: DisplayedTransientFrameV1 | AgentImageInspectionV1 | null | TransientDocumentPreviewActionResult | { proof: boolean; pendingCapture: boolean; rendererHealthy: boolean; waiters: number }) => void;
      } | null;
      if (!detail || typeof detail.settle !== 'function' || typeof detail.ownerToken !== 'string') return;
      if (detail.kind === 'show') {
        const source = useEditorStore.getState().document;
        if (!source) { detail.settle({ code: 'stale' }); return; }
        detail.settle(previewTransientDocument({
          kind: 'show', ownerToken: detail.ownerToken, sourceDocument: source,
          previewDocument: { ...source, layers: [...source.layers] }, affectedEffectNodeIds: [],
          presentation: { announceCleared: '', announceShown: '', visualLabel: 'Test preview' },
        }));
        return;
      }
      if (detail.kind === 'await' && typeof detail.leaseToken === 'string') {
        void awaitDisplayedTransientFrame(detail.ownerToken, detail.leaseToken).then(detail.settle);
        return;
      }
      if (detail.kind === 'inspect' && detail.frame) {
        void inspectDisplayedTransientFrame(detail.frame, {
          metrics: ['contrast'],
          scope: 'document',
        }).then(detail.settle);
        return;
      }
      if (detail.kind === 'status') {
        const compositor = compositorRef.current;
        detail.settle({
          proof: presentedTransientFrameRef.current !== null,
          pendingCapture: pendingDisplayedFrameCaptureRef.current !== null,
          rendererHealthy: Boolean(compositor && !renderHaltedRef.current && !compositor.isContextLost()),
          waiters: presentedTransientFrameWaitersRef.current.length,
        });
      }
    };
    window.addEventListener(eventName, handler);
    return () => window.removeEventListener(eventName, handler);
  }, [awaitDisplayedTransientFrame, inspectDisplayedTransientFrame, previewTransientDocument]);

  // Jobs share the lazy module load, but each capture owns its baseline so
  // another capture cannot revoke its one-use capability.
  const agentCheckpointBaselineFactoryRef = useRef<Promise<(() => AgentCheckpointDiffBaselineStoreV1) | null> | null>(null);
  const resolveAgentCheckpointBaselineFactory = useCallback(() => agentCheckpointBaselineFactoryRef.current ??= Promise.all([
    import('@/lib/automation/agent/agentCheckpointDiff'),
    import('@/lib/automation/agent/agentColorDifference')
      .then((module) => module.deltaE2000Srgb8 as AgentCheckpointDeltaESamplerV1 | null, () => null),
  ]).then(
    ([diffModule, sampler]) => () => new diffModule.AgentCheckpointDiffBaselineStoreV1(sampler),
    () => null,
  ), []);
  const privateCheckpointBaselinesRef = useRef(new WeakMap<object, Readonly<{
    store: AgentCheckpointDiffBaselineStoreV1;
    capability: AgentCheckpointDiffCapabilityV1;
  }>>());
  const readCheckpointDiffCapture = useCallback(async (
    { documentId, expectedDocument, expectedRevision, previewDigest, samplerVersion, scope }:
    import('./CanvasActionsContext').AgentCheckpointDiffRequest,
  ) => {
    const sampleModule = await resolveAgentInspectionSampleModule();
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    if (!sampleModule || scope !== 'document' || !compositor || !currentDocument) return null;
    if (!compositeSnapshotIdentityMatches(currentDocument, expectedDocument, documentId, expectedRevision)) return null;
    const maxEdge = sampleModule.agentImageInspectionMaxEdge(currentDocument.width, currentDocument.height);
    if (maxEdge === null) return null;
    const pixels = readPixelOnlyDocumentOutput(
      'agent-observation-preview',
      currentDocument,
      (target) => compositor.captureCompositeSample(target, maxEdge),
    );
    if (!sampleModule.agentImageInspectionReadbackIsBounded(pixels)) return null;
    // Re-fence after the readback: the store may have moved under it.
    if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, documentId, expectedRevision)) return null;
    return {
      document: currentDocument,
      documentHeight: currentDocument.height,
      documentId,
      documentWidth: currentDocument.width,
      pixels,
      previewDigest,
      revision: currentDocument.revision,
      samplerVersion,
      scope,
    } as const;
  }, [resolveAgentInspectionSampleModule]);
  const capturePrivateCheckpointBaseline = useCallback(async (
    request: import('./CanvasActionsContext').AgentCheckpointDiffRequest,
  ) => {
    try {
      const createBaseline = await resolveAgentCheckpointBaselineFactory();
      if (!createBaseline) return null;
      const input = await readCheckpointDiffCapture(request);
      if (!input) return null;
      const store = createBaseline();
      const captured = store.captureWithCapability(input);
      if (!captured) return null;
      // A frozen null-prototype token: unforgeable from a stored record, and
      // meaningless outside this WeakMap.
      const handle = Object.freeze(Object.create(null)) as import('./CanvasActionsContext').PrivateCheckpointBaselineHandleV1;
      privateCheckpointBaselinesRef.current.set(handle, Object.freeze({ capability: captured.capability, store }));
      return handle;
    } catch { return null; }
  }, [readCheckpointDiffCapture, resolveAgentCheckpointBaselineFactory]);
  const diffPrivateCheckpoint = useCallback(async (
    handle: import('./CanvasActionsContext').PrivateCheckpointBaselineHandleV1,
    request: import('./CanvasActionsContext').AgentCheckpointDiffRequest,
  ) => {
    const held = privateCheckpointBaselinesRef.current.get(handle);
    // Consume first: a failed diff must not leave a replayable token behind.
    privateCheckpointBaselinesRef.current.delete(handle);
    if (!held) return null;
    try {
      const input = await readCheckpointDiffCapture(request);
      return input ? held.store.diffWithCapability(held.capability, input) : null;
    } catch { return null; }
  }, [readCheckpointDiffCapture]);
  const releasePrivateCheckpointBaseline = useCallback((
    handle: import('./CanvasActionsContext').PrivateCheckpointBaselineHandleV1,
  ) => {
    privateCheckpointBaselinesRef.current.delete(handle);
  }, []);

  // Best-effort side-table capture for the Home recents cards. Runs alongside the
  // localStorage MRU write (rememberRecentFile): snapshots a small composite
  // thumbnail and pairs it with any handle captured during the picker/drop. The
  // handle is consumed (deleted) so a later same-name save can't reuse a stale
  // one. Everything is caught — a snapshot/IDB failure must never break an open.
  const captureRecentAsset = useCallback((name: string, kind: RecentFileKind, token?: object) => {
    if (token) {
      if (recentCaptureStatesRef.current.get(token) !== 'pending') return;
      // This call is the one and only consumption witness. It runs before the
      // thumbnail await so `openFileByMode` can hand lifetime ownership over
      // to this exact capture, independent of whether it has a file handle.
      recentCaptureStatesRef.current.set(token, 'consumed');
    }
    const pending = token ? pendingHandlesRef.current.get(token) : undefined;
    if (token) pendingHandlesRef.current.delete(token);
    const handle = pending?.handle;
    const id = recentAssetId(name, kind);
    // A newer admitted same-name open supersedes this work immediately. Do not
    // let a delayed thumbnail from A overwrite B's exact handle later.
    const captureLedger = {
      active: activeRecentCaptureTokensRef.current,
      latest: latestRecentCaptureTokensRef.current,
      predecessors: recentCapturePredecessorsRef.current,
    };
    if (token && !isCurrentRecentCapture(captureLedger, id, token)) {
      retireRecentCapture(captureLedger, id, token);
      recentCaptureStatesRef.current.delete(token);
      return;
    }

    const expectedDocument = useEditorStore.getState().document ?? undefined;
    const expectedRevision = expectedDocument?.revision;

    void (async () => {
      try {
        // Yield until after the opened photo presents its first frame so thumbnail
        // readback never competes with shader warmup or first composite paint.
        await afterImagePaint();
        if (token && !isCurrentRecentCapture(captureLedger, id, token)) return;
        const snapshot = await snapshotComposite({
          expectedDocument,
          expectedRevision,
          maxBytes: MAX_LIBRARY_THUMBNAIL_BYTES,
          maxEdge: 192,
          minEdge: 48,
        }, undefined, { asyncReadback: true });
        let thumbnail = snapshot?.dataUrl;

        // Drop an oversized thumbnail rather than let saveRecentAsset reject the
        // whole record — keeping the handle (for lossless reopen) is worth more.
        if (thumbnail && new TextEncoder().encode(thumbnail).byteLength > MAX_LIBRARY_THUMBNAIL_BYTES) {
          thumbnail = undefined;
        }

        if (token && !isCurrentRecentCapture(captureLedger, id, token)) return;
        // An intentional empty record is meaningful: a later no-handle open
        // must clear an older same-name side-table handle even when thumbnail
        // capture is unavailable or over the size cap.
        await putRecentAsset(id, { id, thumbnail, handle, updatedAt: Date.now() });
      } catch {
        /* best-effort — never surfaces to the open/save flow */
      } finally {
        if (token) {
          retireRecentCapture(captureLedger, id, token);
          recentCaptureStatesRef.current.delete(token);
        }
      }
    })();
  }, [putRecentAsset, snapshotComposite]);
  captureRecentAssetRef.current = captureRecentAsset;

  const fitSelectionFromHud = useCallback(() => {
    const bounds = document?.selection?.bounds;

    if (!document || !bounds) {
      showToast('Make a selection before fitting the view to it.', 'error');
      return;
    }

    const nextViewport = navigatorFitRectViewport(
      bounds,
      document.width,
      document.height,
      canvasSize.width,
      canvasSize.height,
    );

    if (!nextViewport) {
      showToast('The view could not zoom to the selection. Try zooming by hand.', 'error');
      return;
    }

    glideViewportChange(useEditorStore.getState, () => setViewport(nextViewport));
  }, [canvasSize.height, canvasSize.width, document, setViewport, showToast]);

  const cutPixelsToClipboard = useCallback(async (requestedScale?: ClipboardImageScale) => {
    if (refuseLayerEditDuringQuickMask(useEditorStore.getState().quickMaskActive, showToast)) {
      return;
    }
    flushPendingRasterCommit();
    const compositor = compositorRef.current;
    const { document: currentDocument, resourceBridge } = useEditorStore.getState();
    const layer = activeRasterLayer(currentDocument);

    if (!compositor || !currentDocument || !resourceBridge || !layer) {
      showToast('Select an unlocked raster layer to cut pixels.', 'error');
      return;
    }
    const blocked = fullResolutionBlockReason(currentDocument.id);
    if (blocked) {
      showToast(blocked, 'info');
      return;
    }

    try {
      const sourceSize = layerSourceSize(layer);
      const selection = currentDocument.selection;
      const sourceRevision = compositor.getSourceRevision(layer.id);
      const stillCurrent = () => compositorRef.current === compositor
        && useEditorStore.getState().document === currentDocument
        && compositor.getSourceRevision(layer.id) === sourceRevision
        && !resourceBridge.isDocumentEditActive?.();
      const prepared = await copyLayerPixelsForCut({ compositor, document: currentDocument, layer, requestedScale, stillCurrent });
      if (!prepared.copied) {
        showToast(prepared.message, prepared.tone);
        return;
      }
      const { scale } = prepared;

      const target = { layer, kind: 'layer' as const, width: sourceSize.w, height: sourceSize.h, offset: layer.offset };
      const coverage = eraseCoverageForTarget(target, selection);
      const onSettled = (witness: DocumentCommitWitness | null) => {
        const committed = useEditorStore.getState().document;
        if (witness && committed) compositor.adoptCachedCompositeRevision(committed);
        showDocumentEditSuccess(showToast, clipboardImageSuccessMessage('cut-pixels', scale), witness);
      };
      if (coverage) {
        applySelectionEdit({
          target,
          coverage,
          label: 'Cut pixels',
          color: [0, 0, 0, 0],
          erase: true,
          keepUnchanged: true,
          onApplied: () => { dirtyRef.current = true; },
          onSettled,
        });
      } else {
        onSettled(commitCompletedResourceCommand('Cut pixels', () => {}, () => {}));
      }
    } catch {
      showToast(EDITOR_ERROR.cut, 'error');
    }
  }, [commitCompletedResourceCommand, showToast]);

  // Heavy CPU ops (seam-carve, inpaint, dehaze, CLAHE, …) block the main thread,
  // so a spinner shown right before them would never paint. deferHeavyWork sets the
  // busy label, yields two frames so the overlay actually renders, then runs the op.
  // A timeout fallback guarantees the op still runs if rAF is paused (backgrounded
  // tab), where the invisible spinner does not matter.
  const deferHeavyWork = useCallback((label: string, work: () => void | Promise<void>): Promise<void> => new Promise((resolve, reject) => {
    setBusyLabel(label);

    const pending = {
      firstFrame: null as number | null,
      label,
      reject,
      resolve,
      secondFrame: null as number | null,
      settled: false,
      timer: null as number | null,
    };
    const cancelTimers = () => {
      if (pending.firstFrame !== null) {
        window.cancelAnimationFrame(pending.firstFrame);
        pending.firstFrame = null;
      }
      if (pending.secondFrame !== null) {
        window.cancelAnimationFrame(pending.secondFrame);
        pending.secondFrame = null;
      }
      if (pending.timer !== null) {
        window.clearTimeout(pending.timer);
        pending.timer = null;
      }
    };
    const finishBusyState = () => {
      deferHeavyWorkRef.current.delete(pending);
      const remaining = Array.from(deferHeavyWorkRef.current);
      setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
    };
    const run = () => {
      if (pending.settled) {
        return;
      }

      pending.settled = true;
      cancelTimers();

      let asyncWork: void | Promise<void>;
      try {
        asyncWork = work();
      } catch (error) {
        reject(error);
        finishBusyState();
        return;
      }
      if (asyncWork && typeof asyncWork.then === 'function') {
        asyncWork.then(
          () => {
            resolve();
            finishBusyState();
          },
          (error: unknown) => {
            reject(error);
            finishBusyState();
          },
        );
        return;
      }
      resolve();
      finishBusyState();
    };

    deferHeavyWorkRef.current.add(pending);
    pending.firstFrame = window.requestAnimationFrame(() => {
      pending.firstFrame = null;
      pending.secondFrame = window.requestAnimationFrame(run);
    });
    pending.timer = window.setTimeout(run, 250);
  }), []);

  /**
   * Abort an in-flight whole-layer filter the moment its document stops being current.
   *
   * The publication fence would refuse the result anyway — it compares the exact document object —
   * so this changes no outcome. What it changes is *when*: without it a worker keeps burning a
   * core for up to a second or two on a result that can never be applied, and the operator is told
   * only when it finishes. Cancelling here also invalidates the generation, which is the arm that
   * survives an A→B→A switch back to a structurally identical document.
   *
   * Keyed on the document OBJECT, so it fires on any mutation, not only a tab change. That is the
   * right granularity precisely because the fence's granularity is the same.
   */
  useEffect(() => {
    const host = wholeLayerWorkerHostRef.current;
    if (host?.busy) host.cancel('The active document changed, so the filter was canceled.');
    contentAwareScaleOperationRef.current?.abort();
  }, [document]);

  useEffect(() => {
    const wandHost = wandWorkerHostRef.current;
    if (wandHost?.busy) wandHost.cancel('The active document changed.');
  }, [document]);

  useEffect(() => {
    selectionSourceCacheRef.current.clear();
    const wandHost = wandWorkerHostRef.current;
    if (wandHost?.busy) wandHost.cancel('The active document changed.');
  }, [document?.id]);

  useEffect(() => {
    const cancelOnUnhandledEscape = (event: KeyboardEvent) => {
      const controller = contentAwareScaleOperationRef.current;
      const busyWork = cancellableBusyWorkRef.current;
      if (editorSurfaceKeysSuspended() || event.key !== 'Escape' || event.defaultPrevented
        || event.repeat || (!controller && !busyWork) || isEditableTarget(event.target)) return;
      const target = event.target;
      if (target instanceof Element && target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
      // Recent notifications owns Escape with a window listener but is not a
      // portalled focus layer. Explicitly yield before it can close and this
      // operation can cancel in the same physical keypress.
      if (globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
        || globalThis.document.querySelector('[data-notification-center-open="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (controller) {
        cancelContentAwareScale(controller);
        return;
      }
      busyWork?.cancel();
      window.requestAnimationFrame(() => globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true }));
    };
    window.addEventListener('keydown', cancelOnUnhandledEscape);
    return () => window.removeEventListener('keydown', cancelOnUnhandledEscape);
  }, [cancelContentAwareScale]);

  useEffect(() => {
    // The cache object is created once and never replaced, so the instance read here is the one to clear.
    const selectionSourceCache = selectionSourceCacheRef.current;
    wandWorkerClosedRef.current = false;
    // Cleared on EVERY mount, not just the first. React 18 StrictMode mounts, unmounts and mounts
    // again in development, so a closed flag that is only ever set would stay set for the life of
    // the second tree and refuse every filter with "the active document changed" — a defect that
    // reproduces in `npm run dev` and in nothing else.
    wholeLayerWorkerClosedRef.current = false;
    // Captured at mount rather than read in the cleanup: `useRef(new Set())` creates this Set once
    // and nothing reassigns `.current`, so the two are the same object — but the exhaustive-deps
    // rule cannot know that, and reading a ref's `.current` inside a cleanup is the pattern it is
    // right to flag in general.
    const pendingHeavyWork = deferHeavyWorkRef.current;
    return () => {
      for (const pending of pendingHeavyWork) {
        if (pending.firstFrame !== null) {
          window.cancelAnimationFrame(pending.firstFrame);
        }
        if (pending.secondFrame !== null) {
          window.cancelAnimationFrame(pending.secondFrame);
        }
        if (pending.timer !== null) {
          window.clearTimeout(pending.timer);
        }

        pending.settled = true;
        pending.reject(new Error('Canvas work was canceled because the editor view closed.'));
      }

      pendingHeavyWork.clear();
      // A running Worker outlives the React tree that started it, and its reply would arrive to a
      // publication path whose compositor and resource bridge are gone. Terminate it here rather
      // than relying on the stale-generation drop, which only protects a host that still exists.
      wholeLayerWorkerClosedRef.current = true;
      wholeLayerWorkerHostRef.current?.dispose();
      wholeLayerWorkerHostRef.current = null;
      contentAwareScaleOperationRef.current?.abort();
      contentAwareScaleOperationRef.current = null;
      wandWorkerClosedRef.current = true;
      wandWorkerHostRef.current?.dispose();
      wandWorkerHostRef.current = null;
      selectionSourceCache.clear();
    };
  }, []);

  const runSelectionFill = useCallback(
    async (
      kind: SelectionFillKind,
      label: string,
      messages: { noLayer: string; noSelection: string; success: string },
      options?: CanvasMutationOptions,
    ): Promise<CanvasActionOutcome> => {
      const compositor = compositorRef.current;
      const { document: currentDocument, resourceBridge } = useEditorStore.getState();
      const layer = activeRasterLayer(currentDocument);
      const revisionBefore = currentDocument?.revision ?? null;

      if (!options?.mutationAuthority && refuseLayerEditDuringQuickMask(useEditorStore.getState().quickMaskActive, showToast)) {
        return canvasActionNoOp(QUICK_MASK_LAYER_EDIT_REFUSAL, revisionBefore);
      }
      if (!compositor || !currentDocument || !resourceBridge || !layer) {
        showToast(messages.noLayer, 'error');
        return canvasActionNoOp(messages.noLayer, revisionBefore);
      }
      if (!layerHasVisibleAncestry(currentDocument, layer)) {
        showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
        return canvasActionNoOp(HIDDEN_DRAWABLE_EDIT_NOTICE, revisionBefore);
      }
      const selection = currentDocument.selection;
      if (!selection?.bounds) {
        showToast(messages.noSelection, 'info');
        return canvasActionNoOp(messages.noSelection, revisionBefore);
      }
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);

      /**
       * True while a pointer-driven paint, clone or liquify gesture owns this layer's GPU pixels.
       *
       * Those tools write coverage on every pointer event and publish to history only when the
       * gesture ends, so `document.revision` can be unchanged while the layer's pixels are not.
       * Same predicate, and the same reason, as `runWholeLayerPixelOp` and the reviewed
       * Content-Aware Fill / Regional Blur paths above.
       */
      const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId
        || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
        || liquifyRef.current?.layerId === layerId;

      if (hasActiveRasterEditSession(layer.id)) {
        // 'info', not 'error': an unfinished gesture is a "not yet", not a failure. Refusing here
        // rather than inside the callback also saves the two-frame yield and the GPU readback.
        const reason = 'Finish the active brush, clone or liquify stroke before filling.';
        showToast(reason, 'info');
        return canvasActionNoOp(reason, revisionBefore);
      }

      if (contentAwareScaleOperationRef.current) {
        showToast(contentAwareScaleAlreadyRunningMessage, 'info');
        return canvasActionNoOp(contentAwareScaleAlreadyRunningMessage, revisionBefore);
      }
      // Shares Content-Aware Scale's slot, which Escape, a changed document and a closing editor already abort.
      const controller = new AbortController();
      contentAwareScaleOperationRef.current = controller;
      const signal = options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
      const showProgress = (progressLabel: string): void => {
        setBusyLabel(progressLabel);
        setCancellableBusyWork({ cancel: () => cancelContentAwareScale(controller), label: progressLabel, owner: controller });
      };
      let noOpReason: string | null = null;

      await deferHeavyWork(label, async () => {
        showProgress(label);
        const engine = await import('./pixelOps/selectionFillWorkerFactory').catch(() => null);
        if (!engine) {
          noOpReason = 'The fill could not load. Your photo is unchanged. Check your connection and try again.';
          showToast(noOpReason, 'error');
          return;
        }
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        // Refuse if any tab, revision, active layer, bridge, or live raster gesture changed
        // before a scoped upload or History publication can begin. `hasActiveRasterEditSession`
        // is not redundant with the revision check: a stroke writes GPU coverage on every pointer
        // move and publishes to history only when it ends, so the revision can be unchanged while
        // the layer's pixels are not.
        const readLiveLayer = () => {
          const live = useEditorStore.getState();
          const liveLayer = activeRasterLayer(live.document);
          if (live.document !== currentDocument || live.document.revision !== currentDocument.revision || live.resourceBridge !== resourceBridge || !liveLayer || liveLayer.id !== layer.id || liveLayer.locked || hasActiveRasterEditSession(liveLayer.id)) {
            return null;
          }
          return liveLayer;
        };
        const liveLayer = readLiveLayer();
        if (!liveLayer) {
          noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
          return;
        }
        // Read only after the fence has established the live document, layer and bridge and the
        // absence of a concurrent raster edit session. A pre-yield readback would both stall the
        // frame the busy overlay needs to paint and let the ~250ms yield strand the snapshot: the
        // full-layer fallback below rewrites EVERY texel from it, so a stroke painted during the
        // yield would be silently discarded under a success toast and a clean history entry.
        // Only the selection and its surround are read; a perspective layer cannot be read by
        // region, so it is read whole and the fill crops it.
        const layerSize = layerSourceSize(liveLayer);
        const sourcePixels = (rect: RectShape) => compositor.readLayerRegionPixelsSrgb(liveLayer, rect) ?? compositor.readLayerPixelsSrgb(liveLayer);
        const prepared = engine.prepareSelectionFill(liveLayer, sourcePixels, selection, kind);
        if ('skip' in prepared) {
          showToast(prepared.skip.message, prepared.skip.tone);
          noOpReason = prepared.skip.message;
          return;
        }
        let shown = 0;
        const filled = await engine.runSelectionFillWorker(engine.createSelectionFillWorker, prepared, {
          signal,
          // Quarters only: each change is also read out by a screen reader.
          onProgress: (fraction) => {
            const quarter = Math.min(3, Math.floor(fraction * 4));
            if (quarter > shown) { shown = quarter; showProgress(`${label} · ${quarter * 25}%`); }
          },
        });
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        // The editor stayed usable while the worker ran, so the same fence decides again before anything is written.
        if (filled.kind !== 'ok' || !readLiveLayer()) {
          noOpReason = filled.kind === 'failed' ? filled.reason : `${label} was canceled.`;
          showToast(noOpReason, filled.kind === 'failed' ? 'error' : 'info');
          return;
        }
        const result = engine.applySelectionFill(prepared, filled.pixels);

        const backupId = createId('fill-backup');
        const isolation = options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined;
        resourceBridge.copyLayer(layer.id, backupId);
        // Prefer the scissored region upload: rewriting the whole layer from an
        // 8-bit buffer requantises every texel outside the selection, which both
        // loses precision and would make a selection-scoped tile diff wrong.
        const regionUploaded = resourceBridge.applyImageRegion?.(
          layer.id,
          'layer',
          backupId,
          layerSize.w,
          layerSize.h,
          result.rect,
          result.output,
          1,
          true,
        ) === true;

        if (!regionUploaded) {
          // Rare: no region upload, so the whole layer is read once more and rewritten.
          const whole = compositor.readLayerPixelsSrgb(liveLayer);
          if (!whole || whole.width !== layerSize.w || whole.height !== layerSize.h) {
            resourceBridge.disposeBackup(backupId);
            noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable;
            showToast(noOpReason, 'error');
            return;
          }
          const rowBytes = result.rect.w * 4;
          for (let y = 0; y < result.rect.h; y += 1) {
            whole.data.set(result.output.subarray(y * rowBytes, (y + 1) * rowBytes), ((result.rect.y + y) * layerSize.w + result.rect.x) * 4);
          }
          compositor.uploadPixelsToLayer(layer.id, layerSize.w, layerSize.h, whole.data);
        }

        dirtyRef.current = true;
        const plan = regionUploaded
          ? planLayerTileHistory(layer.id, backupId, result.rect, layerSize.w, layerSize.h)
          : ({ status: 'unavailable' } as const);

        let witness: DocumentCommitWitness | null;
        if (plan.status === 'tiles') {
          witness = commitLayerTileCommand(label, layer.id, plan.diff, isolation);
          resourceBridge.disposeBackup(backupId);
        } else {
          // A byte-identical result keeps the existing full-layer command so the
          // action still publishes exactly one history state and commit witness.
          const finalId = createId('fill-final');
          resourceBridge.copyLayer(layer.id, finalId);
          witness = commitCompletedResourceCommand(
            label,
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(layerSize.w, layerSize.h),
            isolation,
          );
        }

        showDocumentEditSuccess(showToast, messages.success, witness);
      }).finally(() => {
        if (contentAwareScaleOperationRef.current === controller) contentAwareScaleOperationRef.current = null;
        setCancellableBusyWork((current) => current?.owner === controller ? null : current);
      });

      return noOpReason
        ? canvasActionNoOp(noOpReason, revisionBefore)
        : canvasActionApplied(label, revisionBefore);
    },
    [cancelContentAwareScale, healStrokeRef, cloneRef, commitCompletedResourceCommand, commitLayerTileCommand, deferHeavyWork, liquifyRef, planLayerTileHistory, setCancellableBusyWork, showToast, strokeRef],
  );

  const contentAwareFill = useCallback((options?: CanvasMutationOptions) => {
    return runSelectionFill(
      'texture',
      'Content-aware fill',
      {
        noLayer: 'Select an unlocked raster layer to fill.',
        noSelection: 'Make a selection to use Content-Aware Fill.',
        success: 'Content-aware fill applied',
      }, options,
    );
  }, [runSelectionFill]);

  const contentAwareFillReviewedMask = useCallback(async (
    request: SpatialContentAwareFillRequest,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Content-Aware Fill could run.';

    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '',
      revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0,
      height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) {
      return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    }
    const snapshot = snapshotResult.snapshot;

    try {
      snapshot.lease.assertActive();
    } catch {
      return canvasActionNoOp(driftReason, revisionBefore);
    }

    const mask = selectionFromSpatialContentAwareFillMask(snapshot, initialDocument!.width, initialDocument!.height);
    if (!mask.ok) {
      return canvasActionNoOp(mask.reason, revisionBefore);
    }

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => (
      strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId
    );
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      const reason = 'Select an unlocked raster layer to fill.';
      return canvasActionNoOp(reason, revisionBefore);
    }

    const { inpaint } = await import('@/lib/patchMatch');
    let noOpReason: string | null = null;
    const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
    await deferHeavyWork('Content-aware fill', () => {
      // Recheck after the heavy-work yield and immediately before touching GPU pixels.
      const currentState = useEditorStore.getState();
      const currentDocument = currentState.document;
      const currentLayer = activeRasterLayer(currentDocument);
      try {
        snapshot.lease.assertActive();
      } catch {
        noOpReason = driftReason;
        return;
      }
      if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge || !spatialContentAwareFillMutationIsAllowed(snapshot, {
        documentId: currentDocument.id,
        revision: currentDocument.revision,
        activeRasterLayerId: currentDocument.activeLayerId,
        width: currentDocument.width,
        height: currentDocument.height,
      }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }

      // Read only after deferred work has established the exact live lease,
      // document/layer fence, and no concurrent raster edit session.
      const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
      if (!sourcePixels) {
        noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable;
        return;
      }

      const result = fillSelectionRegion(
        currentLayer,
        sourcePixels,
        mask.selection,
        { margin: (w, h) => Math.min(256, Math.max(24, Math.round(0.6 * Math.max(w, h)))), cap: 384 },
        (region, holeMask) => inpaint(region, holeMask, { seed: 1, patchSize: 7, iterations: 6 }),
      );
      if ('skip' in result) {
        noOpReason = result.skip.message;
        return;
      }

      // The source/session is checked again directly before the pixel mutation.
      const beforeMutation = useEditorStore.getState();
      try {
        snapshot.lease.assertActive();
      } catch {
        noOpReason = driftReason;
        return;
      }
      const mutationDocument = beforeMutation.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge || !spatialContentAwareFillMutationIsAllowed(snapshot, {
        documentId: mutationDocument.id,
        revision: mutationDocument.revision,
        activeRasterLayerId: mutationDocument.activeLayerId,
        width: mutationDocument.width,
        height: mutationDocument.height,
      }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }

      const backupId = createId('fill-backup');
      const finalId = createId('fill-final');
      try {
        commitSpatialContentAwareFillResourceTransaction({
          backupId,
          finalId,
          layerId: currentLayer.id,
          original: sourcePixels,
          copyLayer: copyLayerChecked,
          upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, result.output),
          readback: () => compositor.readLayerPixelsSrgb(currentLayer),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const isolation = activeSpatialDocumentIsolationRef.current;
            commitResult.witness = commitCompletedResourceCommand(
              'Content-aware fill',
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
              [finalId, backupId],
              fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
              isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
            );
          },
        });
        dirtyRef.current = true;
      } catch (error) {
        if (error instanceof SpatialContentAwareFillIntegrityError) {
          throw error;
        }
        noOpReason = 'Could not apply Content-Aware Fill.';
      }
    });

    if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
    const commitWitness = commitResult.witness;
    if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
      || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
      return canvasActionNoOp('Could not confirm the Content-Aware Fill revision.', revisionBefore);
    }
    return canvasActionAppliedAtRevision('Content-aware fill', revisionBefore, commitWitness.revision);
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  const opaqueCoverReviewedMask = useCallback(async (
    request: SpatialOpaqueCoverRequest,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Opaque cover could run.';

    // The shared snapshot routine copies untrusted alpha bytes before this
    // async action yields, and requires the same frozen transient lease.
    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '',
      revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0,
      height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    const snapshot = snapshotResult.snapshot;

    try {
      snapshot.lease.assertActive();
    } catch {
      return canvasActionNoOp(driftReason, revisionBefore);
    }
    // This also enforces nonempty/nonfull/at-most-50%-coverage before any
    // source raster is read or touched.
    const mask = selectionFromSpatialContentAwareFillMask(snapshot, initialDocument!.width, initialDocument!.height);
    if (!mask.ok) return canvasActionNoOp(mask.reason, revisionBefore);

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => (
      strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId
    );
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer
      || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      return canvasActionNoOp('Select an unlocked raster layer to cover.', revisionBefore);
    }

    let noOpReason: string | null = null;
    const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
    await deferHeavyWork('Opaque cover', () => {
      const currentState = useEditorStore.getState();
      const currentDocument = currentState.document;
      const currentLayer = activeRasterLayer(currentDocument);
      try {
        snapshot.lease.assertActive();
      } catch {
        noOpReason = driftReason;
        return;
      }
      if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: currentDocument.id,
          revision: currentDocument.revision,
          activeRasterLayerId: currentDocument.activeLayerId,
          width: currentDocument.width,
          height: currentDocument.height,
        }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }

      const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
      if (!sourcePixels) {
        noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable;
        return;
      }
      const result = applyOpaqueCoverReviewedMask(currentLayer, sourcePixels, snapshot);
      if (!result.ok) {
        noOpReason = result.reason;
        return;
      }

      // Fence the exact live lease/document/layer immediately before upload.
      const beforeMutation = useEditorStore.getState();
      const mutationDocument = beforeMutation.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      try {
        snapshot.lease.assertActive();
      } catch {
        noOpReason = driftReason;
        return;
      }
      if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: mutationDocument.id,
          revision: mutationDocument.revision,
          activeRasterLayerId: mutationDocument.activeLayerId,
          width: mutationDocument.width,
          height: mutationDocument.height,
        }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }

      const backupId = createId('opaque-cover-backup');
      const finalId = createId('opaque-cover-final');
      try {
        commitSpatialOpaqueCoverResourceTransaction({
          backupId,
          finalId,
          layerId: currentLayer.id,
          original: sourcePixels,
          expected: { width: sourcePixels.width, height: sourcePixels.height, data: result.output },
          copyLayer: copyLayerChecked,
          upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, result.output),
          readback: () => compositor.readLayerPixelsSrgb(currentLayer),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const isolation = activeSpatialDocumentIsolationRef.current;
            commitResult.witness = commitCompletedResourceCommand(
              'Opaque cover',
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
              [finalId, backupId],
              fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
              isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
            );
          },
        });
        dirtyRef.current = true;
      } catch (error) {
        if (error instanceof SpatialOpaqueCoverIntegrityError) throw error;
        noOpReason = 'Could not apply Opaque cover.';
      }
    });

    if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
    const commitWitness = commitResult.witness;
    if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
      || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
      return canvasActionNoOp('Could not confirm the Opaque Cover revision.', revisionBefore);
    }
    return canvasActionAppliedAtRevision('Opaque cover', revisionBefore, commitWitness.revision);
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  const regionalGaussianBlurReviewedMask = useCallback(async (
    request: SpatialRegionalGaussianBlurRequest,
    approvedMaskAuthority?: import('./pixelOps/spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedAuthority,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Regional Blur could run.';
    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '', revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0, height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    const snapshot = snapshotResult.snapshot;
    const {
      commitSpatialRegionalGaussianBlurResourceTransaction,
      regionalGaussianBlurOutsideMaskBytesMatch,
      regionalGaussianBlurMaskOverlapsSource,
      regionalGaussianBlurSourceFitsBound,
      SpatialRegionalGaussianBlurIntegrityError,
      validateRegionalGaussianBlurMask,
    } = await import('./pixelOps/spatialRegionalGaussianBlur');
    try { snapshot.lease.assertActive(); } catch { return canvasActionNoOp(driftReason, revisionBefore); }
    const reviewedMask = validateRegionalGaussianBlurMask(snapshot);
    if (!reviewedMask.ok) return canvasActionNoOp(reviewedMask.reason, revisionBefore);

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId || liquifyRef.current?.layerId === layerId;
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer
      || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      return canvasActionNoOp('Select an unlocked raster layer to blur.', revisionBefore);
    }
    let invertStoredMask = false;
    if (approvedMaskAuthority) {
      const approved = approvedMaskAuthority;
      const { consumeApprovedMaskCapabilityV1, consumeApprovedMaskCapabilityV2 } = await import('@/lib/automation/spatial/approvedMaskAuthority');
      if ('acceptedProvenanceDigest' in approved.context) {
        const polarity = await consumeApprovedMaskCapabilityV2(approved.capability, { ...approved.context, alpha8: snapshot.alpha8, width: snapshot.width, height: snapshot.height, family: 'regional-gaussian-blur', stdDev: 8, hashMask: approved.hashMask });
        if (polarity !== 'background-complement') return canvasActionNoOp('The approved Regional Blur mask is no longer current.', revisionBefore);
        invertStoredMask = true;
      } else {
        const consumed = await consumeApprovedMaskCapabilityV1(approved.capability, { ...approved.context, alpha8: snapshot.alpha8, width: snapshot.width, height: snapshot.height, family: 'regional-gaussian-blur', stdDev: 8, hashMask: approved.hashMask });
        if (!consumed) return canvasActionNoOp('The approved Regional Blur mask is no longer current.', revisionBefore);
      }
    }

    let noOpReason: string | null = null;
    const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
    await deferHeavyWork('Regional Blur', () => {
      const currentState = useEditorStore.getState();
      const currentDocument = currentState.document;
      const currentLayer = activeRasterLayer(currentDocument);
      try { snapshot.lease.assertActive(); } catch { noOpReason = driftReason; return; }
      if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: currentDocument.id, revision: currentDocument.revision,
          activeRasterLayerId: currentDocument.activeLayerId, width: currentDocument.width, height: currentDocument.height,
        }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }
      // This metadata-only fence intentionally precedes readLayerPixelsSrgb:
      // a too-large source must not trigger a GPU→CPU readback/allocation.
      if (!regionalGaussianBlurSourceFitsBound(currentLayer.sourceSize.w, currentLayer.sourceSize.h)) {
        noOpReason = 'The active layer is too large for fixed Regional Blur.';
        return;
      }
      if (!regionalGaussianBlurMaskOverlapsSource(currentLayer, currentLayer.sourceSize.w, currentLayer.sourceSize.h, snapshot, invertStoredMask)) {
        noOpReason = 'No reviewed pixels overlap the active layer.';
        return;
      }
      const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
      if (!sourcePixels) { noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable; return; }
      // Retain the post-readback check as a defensive fence against a stale or
      // malformed compositor resource dimension.
      if (!regionalGaussianBlurSourceFitsBound(sourcePixels.width, sourcePixels.height)) {
        noOpReason = 'The active layer is too large for fixed Regional Blur.';
        return;
      }
      const expected = compositor.regionalGaussianBlurReviewedMask(currentLayer, snapshot.alpha8, snapshot.width, snapshot.height, invertStoredMask);
      if (!expected || !regionalGaussianBlurOutsideMaskBytesMatch(currentLayer, sourcePixels, expected, snapshot, invertStoredMask)) {
        noOpReason = 'Could not verify the reviewed Regional Blur output.';
        return;
      }
      const beforeMutation = useEditorStore.getState();
      const mutationDocument = beforeMutation.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      try { snapshot.lease.assertActive(); } catch { noOpReason = driftReason; return; }
      if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: mutationDocument.id, revision: mutationDocument.revision,
          activeRasterLayerId: mutationDocument.activeLayerId, width: mutationDocument.width, height: mutationDocument.height,
        }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }
      const backupId = createId('regional-blur-backup');
      const finalId = createId('regional-blur-final');
      try {
        commitSpatialRegionalGaussianBlurResourceTransaction({
          backupId, finalId, layerId: currentLayer.id, original: sourcePixels, expected,
          copyLayer: copyLayerChecked,
          upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, expected.data),
          readback: () => compositor.readLayerPixelsSrgb(currentLayer),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const isolation = activeSpatialDocumentIsolationRef.current;
            commitResult.witness = commitCompletedResourceCommand(
              'Regional Blur',
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
              [finalId, backupId], fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
              isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
            );
          },
        });
        dirtyRef.current = true;
      } catch (error) {
        if (error instanceof SpatialRegionalGaussianBlurIntegrityError) throw error;
        noOpReason = 'Could not apply Regional Blur.';
      }
    });
    if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
    const commitWitness = commitResult.witness;
    if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
      || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
      return canvasActionNoOp('Could not confirm the Regional Blur revision.', revisionBefore);
    }
    return canvasActionAppliedAtRevision('Regional Blur', revisionBefore, commitWitness.revision);
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  const regionalGaussianBlurApprovedMask = useCallback(async (
    request: import('./pixelOps/spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedRequest,
  ): Promise<CanvasActionOutcome> => {
    const parsed = (await import('./pixelOps/spatialRegionalGaussianBlur')).parseSpatialRegionalGaussianBlurApprovedRequest(request);
    if (!parsed) {
      const revision = useEditorStore.getState().document?.revision ?? null;
      return canvasActionNoOp('An approved Regional Blur capability is required.', revision);
    }
    return regionalGaussianBlurReviewedMask(parsed.request, parsed.approvedMaskAuthority);
  }, [regionalGaussianBlurReviewedMask]);

  const smoothFill = useCallback(() => {
    return runSelectionFill(
      'smooth',
      'Smooth fill',
      {
        noLayer: 'Select an unlocked raster layer to fill.',
        noSelection: 'Make a selection to use Smooth Fill.',
        success: 'Smooth fill applied',
      },
    );
  }, [runSelectionFill]);

  const redEyeRemoval = useCallback(async (): Promise<CanvasActionOutcome> => {
    const compositor = compositorRef.current;
    const initial = useEditorStore.getState();
    const document = initial.document;
    const layer = activeRasterLayer(document);
    const bridge = initial.resourceBridge;
    if (refuseLayerEditDuringQuickMask(initial.quickMaskActive, showToast)) {
      return canvasActionNoOp(QUICK_MASK_LAYER_EDIT_REFUSAL, document?.revision ?? null);
    }
    if (!compositor || !document || !layer || !bridge || !bridge.captureDrawableTiles || !bridge.restoreDrawableTilesChecked
      || !bridge.applyImageRegion || !document.selection) {
      showToast('Select an unlocked raster layer and make a selection around the eye first.', 'info');
      return canvasActionNoOp('Select an unlocked raster layer and make a selection around the eye first.', document?.revision ?? null);
    }
    if (!layerHasVisibleAncestry(document, layer)) {
      showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
      return canvasActionNoOp(HIDDEN_DRAWABLE_EDIT_NOTICE, document.revision);
    }
    const plan = redEyeSelectionRegion(layer, document.selection);
    if (!plan) {
      showToast('Red-eye removal needs a small selection around the eye, on a photo layer that isn’t rotated or distorted.', 'info');
      return canvasActionNoOp('Red-eye removal needs a small selection around the eye, on a photo layer that isn’t rotated or distorted.', document.revision);
    }
    const { removeRedEyeRegion } = await import('@/tools/paint/redEye');
    if (useEditorStore.getState().document !== document || sourceDocumentEditIsActive()) return canvasActionNoOp(featureLoadDocumentChanged, document.revision);
    // This readback is strictly the selected source rectangle; no full-layer
    // 8-bit buffer is created or later re-uploaded.
    const original = compositor.readLayerRegionPixelsSrgb(layer, plan.rect);
    if (!original) {
      showToast(PIXEL_EDIT_FAILURE_COPY.unreadable, 'error');
      return canvasActionNoOp(PIXEL_EDIT_FAILURE_COPY.unreadable, document.revision);
    }
    const expected = { ...original, data: removeRedEyeRegion(original, plan.coverage) };
    let changed = false;
    for (let index = 0; index < original.data.length; index += 1) {
      if (original.data[index] !== expected.data[index]) { changed = true; break; }
    }
    if (!changed) {
      showToast('No red-eye pixels were found in the selection.', 'info');
      return canvasActionNoOp('No red-eye pixels were found in the selection.', document.revision);
    }
    // There is no await between this exact identity fence and the transaction.
    const live = useEditorStore.getState();
    const liveLayer = activeRasterLayer(live.document);
    if (live.document !== document || live.document.revision !== document.revision || live.resourceBridge !== bridge
      || !liveLayer || liveLayer.id !== layer.id || liveLayer.locked) {
      showToast(PIXEL_EDIT_FAILURE_COPY.changedBeforeStart, 'info');
      return canvasActionNoOp(PIXEL_EDIT_FAILURE_COPY.changedBeforeStart, document.revision);
    }
    const sourceSize = layerSourceSize(layer);
    let committed = false;
    try {
      const commitWitness = commitBoundedRegionPixelOpTransaction({
        expectedDocumentId: document.id,
        expectedRevision: document.revision + 1,
        original,
        expected,
        rects: regionTileRects(plan.rect, sourceSize.w, sourceSize.h),
        captureTiles: (rects) => bridge.captureDrawableTiles!(layer.id, 'layer', layer.id, rects, { preferHalfFloat: true }),
        // Replace mode has no source read, so use the live id without creating
        // a full-drawable staging copy.
        uploadReplaceRegion: () => bridge.applyImageRegion!(layer.id, 'layer', layer.id, sourceSize.w, sourceSize.h, plan.rect, expected.data, 1, true),
        readbackRegion: () => compositor.readLayerRegionPixelsSrgb(layer, plan.rect),
        restoreTilesChecked: (desired, current) => bridge.restoreDrawableTilesChecked!(layer.id, 'layer', desired, current),
        commit: (diff) => {
          commitLayerTileCommand('Red-eye removal', layer.id, diff, { consumesFreshCanvas: true });
          const committed = useEditorStore.getState().document;
          return committed ? { documentId: committed.id, revision: committed.revision } : null;
        },
      });
      committed = true;
      dirtyRef.current = true;
      showDocumentEditSuccess(showToast, 'Red-eye removal applied', live);
      return canvasActionAppliedAtRevision('Red-eye removal', document.revision, commitWitness.revision);
    } catch (error) {
      // A failed rollback means the pixel state is uncertain. Do not convert
      // that into a harmless no-op receipt; the caller/error boundary must
      // quarantine it as an integrity failure.
      if (error instanceof BoundedRegionPixelOpIntegrityError) throw error;
      // Only an error before the commit was rolled back and checked.
      const reason = committed ? PIXEL_EDIT_FAILURE_COPY.unconfirmed : PIXEL_EDIT_FAILURE_COPY.failed;
      showToast(reason, 'error');
      return canvasActionNoOp(reason, document.revision);
    }
  }, [commitLayerTileCommand, showToast, sourceDocumentEditIsActive]);

  /**
   * Runs one whole-layer CPU filter in a Worker; this function owns only what must stay on this
   * thread — the GPU readback, the identity and live-raster fences, and the checked transaction.
   *
   * Three yields exist, each followed by a full re-fence: `deferHeavyWork` (two animation frames,
   * so the spinner paints, with the readback inside its synchronous callback after the first
   * fence), `host.run` (the worker round trip), and nothing after — the publication fence and
   * `commitWholeLayerPixelOpTransaction` are one synchronous run with no await between them.
   *
   * A document/revision check is NOT enough. `commitCompletedResourceCommand`'s resource-only
   * commit cannot use the store's exact-predecessor check, because the GPU has already been
   * mutated by the time it runs, so a stale worker result is not rejected downstream — the fence
   * must stop the upload happening at all. Hence the exact document OBJECT, compared by identity
   * rather than `{id, revision}`, so an A→B→A switch producing a structurally equal document
   * cannot revive this job; plus `hasActiveRasterEditSession`, because a paint/clone/liquify
   * gesture writes GPU coverage with no revision bump and only publishes on gesture completion
   * (the same predicate the reviewed Regional Blur path uses). The worker's `generation` is the
   * third arm: a cancel terminates the thread and invalidates every identity minted before it.
   */
  const runWholeLayerPixelOp = useCallback(
    async (
      entry: WholeLayerFilterCatalogEntry,
      method: WholeLayerFilterMethod,
      params: EditorCommandParameters,
      selectionScope: WholeLayerFilterSelectionScope,
      options?: CanvasMutationOptions,
    ): Promise<CanvasActionOutcome> => {
      const { noLayerMsg, successMsg } = entry;
      // The History entry names the parameters the operator actually chose (IMP32). At defaults
      // this is byte-identical to the catalogue label, so nothing existing changes.
      const label = photoActionHistoryLabel(method, entry.label, params);
      const compositor = compositorRef.current;
      const { document: currentDocument, resourceBridge } = useEditorStore.getState();
      const layer = activeRasterLayer(currentDocument);
      const revisionBefore = currentDocument?.revision ?? null;
      const copyLayerChecked = resourceBridge?.copyLayerChecked;
      const restoreLayerChecked = resourceBridge?.restoreLayerChecked;

      if (!options?.mutationAuthority && refuseLayerEditDuringQuickMask(useEditorStore.getState().quickMaskActive, showToast)) {
        return canvasActionNoOp(QUICK_MASK_LAYER_EDIT_REFUSAL, revisionBefore);
      }
      if (!compositor || !currentDocument || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer) {
        showToast(noLayerMsg, 'error');
        return canvasActionNoOp(noLayerMsg, revisionBefore);
      }
      const sourceRefusal = bakedFilterSourceRefusal(layer);
      if (sourceRefusal) {
        showToast(sourceRefusal, 'info');
        return canvasActionNoOp(sourceRefusal, revisionBefore);
      }
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);

      let host = wholeLayerWorkerHostRef.current;
      if (!host) {
        try {
          const { createWholeLayerFilterWorkerHost } = await import('./pixelOps/wholeLayerFilterWorkerFactory');
          host = createWholeLayerFilterWorkerHost();
        } catch {
          const reason = PIXEL_EDIT_FAILURE_COPY.couldNotStart;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }
        if (wholeLayerWorkerClosedRef.current) {
          host.dispose();
          const reason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
          return canvasActionNoOp(reason, revisionBefore);
        }
        wholeLayerWorkerHostRef.current ??= host;
        host = wholeLayerWorkerHostRef.current;
      }
      const workerHost = host;
      if (workerHost.busy) {
        const reason = PIXEL_EDIT_FAILURE_COPY.busy;
        showToast(reason, 'info');
        return canvasActionNoOp(reason, revisionBefore);
      }
      if (contentAwareScaleOperationRef.current) {
        const reason = contentAwareScaleAlreadyRunningMessage;
        showToast(reason, 'info');
        return canvasActionNoOp(reason, revisionBefore);
      }

      // Minted HERE, before the Cancel control below is exposed, and deliberately not after the
      // two-frame yield. `cancel()` bumps the host generation unconditionally, but with no pending
      // job it leaves no other record; an identity minted after the yield would carry the bumped
      // generation and `run` would admit the very job the operator just cancelled. Minted from the
      // retained pre-defer captures, which the in-defer fence below proves are still the live
      // document/layer/revision, so every scalar is byte-identical to the old post-defer mint on
      // every path that proceeds. Nothing else crosses: no registry function, no store, no GPU
      // resource, no authority object.
      const identity = workerHost.nextIdentity(currentDocument.id, layer.id, currentDocument.revision);

      /**
       * True while a pointer-driven raster gesture owns this layer's GPU pixels.
       *
       * Those tools write coverage on every pointer event and publish to history only when the
       * gesture completes, so the document revision can be unchanged while the layer's pixels are
       * not. Follows the reviewed Regional Blur precedent exactly.
       */
      const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId
        || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
        || liquifyRef.current?.layerId === layerId;

      let noOpReason: string | null = null;
      let cancelledBeforeAdmission = false;
      const staged: {
        original: StagedWholeLayerReadback | null;
        coverage: { width: number; height: number; value: WholeLayerFilterCoverage } | null;
      } = { original: null, coverage: null };

      const readbackAbort = new AbortController();
      const abortReadback = () => { readbackAbort.abort(); };
      options?.signal?.addEventListener('abort', abortReadback, { once: true });

      // The busy label is registered here, around the whole asynchronous job, so it survives the
      // worker round trip; `deferHeavyWork` below pushes and pops its own entry underneath it.
      // `reject` is what the teardown effect calls, so unmount terminates the worker.
      const busyEntry = {
        firstFrame: null as number | null,
        label: entry.label,
        reject: () => {
          readbackAbort.abort();
          workerHost.cancel('The filter was canceled because the editor view closed.');
        },
        resolve: () => { /* settled by this function's own control flow */ },
        secondFrame: null as number | null,
        settled: false,
        timer: null as number | null,
      };
      deferHeavyWorkRef.current.add(busyEntry);
      // The filter's name alone: its settings belong to the History row, not to a wait or to Cancel's name.
      setBusyLabel(entry.label);
      setCancellableBusyWork({
        cancel: () => {
          readbackAbort.abort();
          workerHost.cancel('The filter was canceled.');
        },
        label: entry.label,
        owner: busyEntry,
      });

      try {
        await deferHeavyWork(entry.label, async () => {
          // This is deliberately the first work after the two-frame yield. Do
          // not move a GPU readback, CPU process, or resource allocation above
          // this exact identity/revision fence.
          // First instruction after deferHeavyWork resolves: Stop must win
          // before identity checks, readback, allocation, or processing.
          assertCanvasMutationActive(options);
          useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
          // Cancel is clickable from the moment the busy overlay first paints, which is a whole
          // frame before this callback runs. `cancel()` on an idle host records nothing except the
          // generation bump, so this comparison against the pre-yield identity is the only thing
          // that sees such a click — and seeing it here is what saves the operator the full-layer
          // GPU readback below. `run`'s own stale-identity refusal remains the backstop.
          if (workerHost.generation !== identity.generation) {
            cancelledBeforeAdmission = true;
            return;
          }
          const liveState = useEditorStore.getState();
          const liveDocument = liveState.document;
          const liveLayer = activeRasterLayer(liveDocument);
          if (compositorRef.current !== compositor
            || liveState.resourceBridge !== resourceBridge
            || liveDocument !== currentDocument
            || liveDocument.revision !== currentDocument.revision
            || !liveLayer
            || liveLayer.id !== layer.id
            || hasActiveRasterEditSession(liveLayer.id)) {
            noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
            return;
          }

          // Fail fast before paying for a full-layer GPU→CPU readback when the selection misses this layer,
          // and keep the computed mask so the worker call below does not scan 24 MP a second time.
          const liveSourceSize = layerSourceSize(liveLayer);
          const coverage = wholeLayerFilterCoverage(
            method,
            selectionScope,
            liveLayer,
            { width: liveSourceSize.w, height: liveSourceSize.h },
            liveDocument.selection,
          );
          if (coverage === 'none') {
            noOpReason = 'The selection does not overlap the active layer.';
            return;
          }
          staged.coverage = { width: liveSourceSize.w, height: liveSourceSize.h, value: coverage };

          // Re-check immediately before the first expensive GPU→CPU readback.
          assertCanvasMutationActive(options);
          const sourcePixels = liveLayer.size.w * liveLayer.size.h > 262_144
            ? await compositor.readLayerPixelsSrgbAsync(liveLayer, readbackAbort.signal)
            : compositor.readLayerPixelsSrgb(liveLayer);
          if (!sourcePixels) {
            if (readbackAbort.signal.aborted && !options?.signal?.aborted) {
              cancelledBeforeAdmission = true;
              return;
            }
            assertCanvasMutationActive(options);
            noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable;
            return;
          }
          // The readback's own buffer crosses to the worker; nothing here reads it again. Rollback
          // is verified on the GPU against the backup (`verifyRollback`), so no CPU copy is kept.
          staged.original = stageWholeLayerReadbackForWorker(sourcePixels);
        });

        if (cancelledBeforeAdmission) {
          // 'info', not 'error': the operator asked for this, exactly as with the worker's own
          // `kind: 'cancelled'` outcome. `noOpReason` is deliberately not reused — it is surfaced
          // as an error, and an honoured Cancel is not a failure.
          const reason = 'The filter was canceled.';
          showToast(reason, 'info');
          return canvasActionNoOp(reason, revisionBefore);
        }

        const sourcePixels = staged.original;
        if (noOpReason || !sourcePixels) {
          const reason = noOpReason ?? PIXEL_EDIT_FAILURE_COPY.unreadable;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }

        const runCoverage = staged.coverage
          && staged.coverage.width === sourcePixels.width
          && staged.coverage.height === sourcePixels.height
          ? staged.coverage.value
          : wholeLayerFilterCoverage(method, selectionScope, layer, sourcePixels, currentDocument.selection);
        const outcome = await workerHost.run({
          coverage: runCoverage,
          height: sourcePixels.height,
          identity,
          method,
          // Resolved here, against the authoritative descriptor table, so the worker carries no
          // copy of it and only the closed scalar vocabulary crosses.
          params: resolveWholeLayerFilterParams(method, params),
          pixels: sourcePixels.pixels,
          width: sourcePixels.width,
        }, options?.signal);

        if (outcome.kind !== 'ok') {
          showToast(outcome.reason, outcome.kind === 'cancelled' ? 'info' : 'error');
          return canvasActionNoOp(outcome.reason, revisionBefore);
        }
        if (outcome.width !== sourcePixels.width
          || outcome.height !== sourcePixels.height
          || outcome.data.byteLength !== sourcePixels.byteLength) {
          const reason = PIXEL_EDIT_FAILURE_COPY.failed;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }
        const output = new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
        const backupId = createId('op-backup');
        const finalId = createId('op-final');
        // With a selection, write back only its rectangle: a full 8-bit upload would requantise
        // every stored texel outside it. Whole scope keeps exactly the full-layer path.
        const uploadPlan = planWholeLayerFilterUpload({
          coverage: runCoverage,
          width: sourcePixels.width,
          height: sourcePixels.height,
          regionSupported: !layer.quad && !!resourceBridge.applyImageRegion
            && !!resourceBridge.captureDrawableTiles && !!resourceBridge.restoreDrawableTilesChecked,
        });
        const regionPlan = uploadPlan.kind === 'region' ? uploadPlan : null;
        const regionExpected = regionPlan
          ? { width: regionPlan.rect.w, height: regionPlan.rect.h, data: imagePixelsRegion(output, sourcePixels.width, regionPlan.rect) }
          : null;
        const preparedUpload = !regionPlan && output.byteLength > 1_048_576
          && await compositor.prepareWholeLayerPixelsAsync(
            backupId,
            finalId,
            sourcePixels.width,
            sourcePixels.height,
            output,
            readbackAbort.signal,
          );
        let historyOwnsSnapshots = false;

        try {
          // ── THE PUBLICATION FENCE ────────────────────────────────────────────────────────────────
          // Everything from here to the transaction is one synchronous run. No await, no yield, no
          // allocation that could trigger one. The store's resource-only commit cannot reject a
          // stale result after the GPU has been written, so this is the only thing standing between
          // a superseded computation and the wrong layer's pixels.
          assertCanvasMutationActive(options);
          useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
          const mutationState = useEditorStore.getState();
          const mutationDocument = mutationState.document;
          const mutationLayer = activeRasterLayer(mutationDocument);
          if (workerHost.generation !== identity.generation) {
            const reason = 'The filter was canceled.';
            showToast(reason, 'info');
            return canvasActionNoOp(reason, revisionBefore);
          }
          if (compositorRef.current !== compositor
            || compositor.isContextLost()
            || mutationState.resourceBridge !== resourceBridge
            || mutationDocument !== currentDocument
            || mutationDocument.revision !== currentDocument.revision
            || !mutationLayer
            || mutationLayer.id !== layer.id
            || hasActiveRasterEditSession(mutationLayer.id)) {
            const reason = PIXEL_EDIT_FAILURE_COPY.changedBeforeApply;
            showToast(reason, 'error');
            return canvasActionNoOp(reason, revisionBefore);
          }

          // Region write-back (selection scope only): read the live rect inside this fence, upload
          // only that rect, and verify the same rect. Undo/redo then never touch texels outside it.
          const regionOriginal = regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null;
          if (regionPlan && regionExpected && (!regionOriginal || wholeLayerPixelOpReadbackMatches(regionExpected, regionOriginal))) {
            const reason = regionOriginal ? 'The filter did not change the selected area.' : PIXEL_EDIT_FAILURE_COPY.unreadable;
            showToast(reason, regionOriginal ? 'info' : 'error');
            return canvasActionNoOp(reason, revisionBefore);
          }
          const uploadRegion = (): boolean => !!regionPlan && !!regionExpected && resourceBridge.applyImageRegion?.(
            layer.id, 'layer', layer.id, sourcePixels.width, sourcePixels.height, regionPlan.rect, regionExpected.data, 1, true,
          ) === true;
          const readRegion = () => regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null;
          const isolation = options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined;

          let commitWitness: DocumentCommitWitness;
          try {
            if (regionPlan?.history === 'tiles' && regionOriginal && regionExpected) commitWitness = commitBoundedRegionPixelOpTransaction({
              expectedDocumentId: currentDocument.id,
              expectedRevision: currentDocument.revision + 1,
              original: regionOriginal,
              expected: regionExpected,
              rects: regionPlan.tileRects,
              captureTiles: (rects) => resourceBridge.captureDrawableTiles!(layer.id, 'layer', layer.id, rects, { preferHalfFloat: true }),
              uploadReplaceRegion: uploadRegion,
              readbackRegion: readRegion,
              restoreTilesChecked: (desired, current) => resourceBridge.restoreDrawableTilesChecked!(layer.id, 'layer', desired, current),
              commit: (diff) => commitLayerTileCommand(label, layer.id, diff, isolation),
            });
            else commitWitness = commitWholeLayerPixelOpTransaction({
              backupId,
              finalId,
              layerId: layer.id,
              expectedDocumentId: currentDocument.id,
              expectedRevision: currentDocument.revision + 1,
              original: null,
              expected: { width: sourcePixels.width, height: sourcePixels.height, data: output },
              copyLayer: (sourceId, targetId) => (
                preparedUpload && sourceId === layer.id && targetId === finalId
                  ? compositor.verifyLayerMatchesBackupBitExact(layer.id, finalId)
                  : copyLayerChecked(sourceId, targetId)
              ),
              upload: () => compositor.uploadPixelsToLayer(layer.id, sourcePixels.width, sourcePixels.height, output),
              readback: () => compositor.readLayerPixelsSrgb(layer),
              uploadAndVerify: () => regionExpected
                ? uploadRegion() && wholeLayerPixelOpReadbackMatches(regionExpected, readRegion())
                : preparedUpload
                ? compositor.installPreparedWholeLayerPixelsChecked(layer.id, finalId, sourcePixels.width, sourcePixels.height)
                : compositor.uploadAndVerifyPixelsToLayerChecked(layer.id, sourcePixels.width, sourcePixels.height, output),
              verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),
              restoreLayer: restoreLayerChecked,
              disposeBackup: resourceBridge.disposeBackup,
              commit: () => {
                const witness = commitCompletedResourceCommand(
                  label,
                  () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
                  () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
                  [finalId, backupId],
                  fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
                  isolation,
                );
                if (witness) historyOwnsSnapshots = true;
                return witness;
              },
            });
          } catch (error) {
            if (error instanceof WholeLayerPixelOpIntegrityError || error instanceof BoundedRegionPixelOpIntegrityError) {
              historyOwnsSnapshots = true;
              throw error;
            }
            const reason = PIXEL_EDIT_FAILURE_COPY.failed;
            showToast(reason, 'error');
            return canvasActionNoOp(reason, revisionBefore);
          }

          const publishedState = useEditorStore.getState();
          const published = publishedState.document;
          const publishedCommand = commandPublishedForDocument(published);
          const publication = {
            witness: commitWitness,
            published,
            publishedCommand,
            topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
          };
          if (!wholeLayerPixelOpPublicationIsExact(publication)) {
            const reason = PIXEL_EDIT_FAILURE_COPY.unconfirmed;
            showToast(reason, 'error');
            return canvasActionNoOp(reason, revisionBefore);
          }
          try { options?.onCheckedDocumentSuccessor?.(publication.published); } catch { /* publication is already proven */ }

          showDocumentEditSuccess(showToast, successMsg, commitWitness);
          dirtyRef.current = true;
          return canvasActionAppliedAtRevision(label, revisionBefore, commitWitness.revision);
        } finally {
          if (preparedUpload && !historyOwnsSnapshots) {
            try { resourceBridge.disposeBackup(finalId); } catch { /* best-effort cleanup */ }
            try { resourceBridge.disposeBackup(backupId); } catch { /* best-effort cleanup */ }
          }
        }
      } finally {
        options?.signal?.removeEventListener('abort', abortReadback);
        busyEntry.settled = true;
        deferHeavyWorkRef.current.delete(busyEntry);
        const remaining = Array.from(deferHeavyWorkRef.current);
        setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
        setCancellableBusyWork((current) => current?.owner === busyEntry ? null : current);
      }
    },
    [healStrokeRef, cloneRef, commitCompletedResourceCommand, commitLayerTileCommand, deferHeavyWork, liquifyRef, setCancellableBusyWork, showToast, strokeRef],
  );

  const wholeLayerFilterActions = useMemo(
    () => createWholeLayerFilterActions(runWholeLayerPixelOp),
    [runWholeLayerPixelOp],
  );

  const [matchColorReview, setMatchColorReview] = useState<MatchColorReview | null>(null);
  const closeMatchColorReview = useCallback(() => setMatchColorReview(null), []);
  const turnOffCompareForMatchColor = useCallback(() => {
    setCompareEffectsPeek(false);
    setCompareEffectsEnabled(false);
  }, [setCompareEffectsEnabled, setCompareEffectsPeek]);
  const openMatchColorReference = useCallback(() => {
    const { document } = useEditorStore.getState();
    const target = activeRasterLayer(document);
    const tabs = useDocumentTabsStore.getState();
    if (!document || !target || tabs.busy || tabs.transitioning || sourceDocumentEditIsActive() || hasPendingRasterCommit()) return;
    const references = matchColorReferences(document, tabs.tabs, tabs.activeTabId);
    if (references.length) setMatchColorReview({ source: document, target, references });
  }, [sourceDocumentEditIsActive]);

  const matchColorSourceIsCurrent = useCallback((review: MatchColorReview, reference: MatchColorReference) => {
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    return state.document === review.source && activeRasterLayer(state.document) === review.target
      && !tabs.busy && !tabs.transitioning && !tabs.automationIsolation && !tabs.automationLease
      && !sourceDocumentEditIsActive() && !hasPendingRasterCommit()
      && (reference.kind === 'layer' || tabs.tabs.some(tab =>
        `tab:${tab.id}` === reference.key && tab.session?.document === reference.document));
  }, [sourceDocumentEditIsActive]);

  const sampleMatchColor = useCallback(async (review: MatchColorReview, reference: MatchColorReference, signal: AbortSignal) => {
    const renderer = compositorRef.current;
    if (!renderer) return null;
    const current = () => !signal.aborted && compositorRef.current === renderer
      && !renderer.isContextLost() && matchColorSourceIsCurrent(review, reference);
    if (!current()) return null;
    await awaitPendingFullResolutionUpgrade(review.source.id);
    if (reference.kind === 'tab') await awaitPendingFullResolutionUpgrade(reference.document.id);
    if (!current()) return null;
    const target = renderer.captureLayerEffectInputSample(review.source, review.target, 512);
    if (!target) return null;
    let pixels: ReadbackPixels | null;
    if (reference.kind === 'layer') {
      pixels = renderer.captureLayerEffectInputSample(review.source, reference.layer, 512);
    } else {
      const { acquireDocumentResourceVisit, hydrateDocumentResources, pageInactiveDocument } = await import('./hooks/documentTabPaging');
      const release = await acquireDocumentResourceVisit(renderer);
      try {
        if (!current()) return null;
        await hydrateDocumentResources(renderer, reference.document);
        try {
          pixels = current() ? await renderer.captureCompositeSampleAsync(reference.document, 512, signal, current) : null;
        } finally {
          await pageInactiveDocument(renderer, reference.document);
          await refreshPagedTabBytes();
        }
      } finally {
        release();
      }
    }
    if (!pixels || !current()) return null;
    return {
      target: { ...target, data: new Uint8ClampedArray(target.data) },
      reference: { ...pixels, data: new Uint8ClampedArray(pixels.data) },
    };
  }, [matchColorSourceIsCurrent, refreshPagedTabBytes]);

  const keepMatchColor = useCallback((review: MatchColorReview, reference: MatchColorReference, asset: LutAsset, opacity: number) => {
    if (!matchColorSourceIsCurrent(review, reference)) return false;
    try {
      return useEditorStore.getState().addLutEffect(asset, {
        documentId: review.source.id, revision: review.source.revision, layerId: review.target.id,
      }, { source: review.source, opacity, label: MATCH_COLOR_COPY.history });
    } catch {
      return false;
    }
  }, [matchColorSourceIsCurrent]);

  const matchColorToBelow = useCallback(async (options?: CanvasMutationOptions): Promise<CanvasActionOutcome> => {
    const compositor = compositorRef.current;
    const { document: currentDocument, resourceBridge } = useEditorStore.getState();
    const layer = activeRasterLayer(currentDocument);
    const revisionBefore = currentDocument?.revision ?? null;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;

    if (!options?.mutationAuthority && refuseLayerEditDuringQuickMask(useEditorStore.getState().quickMaskActive, showToast)) {
      return canvasActionNoOp(QUICK_MASK_LAYER_EDIT_REFUSAL, revisionBefore);
    }
    if (!compositor || !currentDocument || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer) {
      const reason = 'Select an unlocked raster layer to match.';
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }
    const sourceRefusal = bakedFilterSourceRefusal(layer);
    if (sourceRefusal) {
      showToast(sourceRefusal, 'info');
      return canvasActionNoOp(sourceRefusal, revisionBefore);
    }

    // Nearest raster sibling below the active layer is the colour reference.
    const activeIndex = currentDocument.layers.findIndex((l) => l.id === layer.id);
    let reference: Layer | null = null;
    for (let i = activeIndex - 1; i >= 0; i -= 1) {
      const cand = currentDocument.layers[i];
      if (cand.parentId === layer.parentId && cand.type === 'raster') {
        reference = cand;
        break;
      }
    }
    if (!reference) {
      const reason = 'No raster layer below to match color from.';
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }

    assertCanvasMutationActive(options);
    useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);

    let host = wholeLayerWorkerHostRef.current;
    if (!host) {
      try {
        const { createWholeLayerFilterWorkerHost } = await import('./pixelOps/wholeLayerFilterWorkerFactory');
        host = createWholeLayerFilterWorkerHost();
      } catch {
        const reason = PIXEL_EDIT_FAILURE_COPY.couldNotStart;
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }
      if (wholeLayerWorkerClosedRef.current) {
        host.dispose();
        return canvasActionNoOp(featureLoadDocumentChanged, revisionBefore);
      }
      wholeLayerWorkerHostRef.current ??= host;
      host = wholeLayerWorkerHostRef.current;
    }
    if (useEditorStore.getState().document !== currentDocument || sourceDocumentEditIsActive()) {
      return canvasActionNoOp(featureLoadDocumentChanged, revisionBefore);
    }
    const workerHost = host;
    if (workerHost.busy) {
      const reason = PIXEL_EDIT_FAILURE_COPY.busy;
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }
    if (contentAwareScaleOperationRef.current) {
      const reason = contentAwareScaleAlreadyRunningMessage;
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const label = 'Match color';
    const referenceLayer = reference;
    const identity = workerHost.nextIdentity(currentDocument.id, layer.id, currentDocument.revision);
    const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId;

    let noOpReason: string | null = null;
    let cancelledBeforeAdmission = false;
    const staged: {
      original: StagedWholeLayerReadback | null;
      targetCopy: Uint8ClampedArray | null;
      refCopy: Uint8ClampedArray | null;
      refWidth: number;
      refHeight: number;
    } = {
      original: null,
      targetCopy: null,
      refCopy: null,
      refWidth: 0,
      refHeight: 0,
    };

    const readbackAbort = new AbortController();
    const abortReadback = () => { readbackAbort.abort(); };
    options?.signal?.addEventListener('abort', abortReadback, { once: true });

    const busyEntry = {
      firstFrame: null as number | null,
      label,
      reject: () => {
        readbackAbort.abort();
        workerHost.cancel('Match color was canceled because the editor view closed.');
      },
      resolve: () => { /* settled by this function's own control flow */ },
      secondFrame: null as number | null,
      settled: false,
      timer: null as number | null,
    };
    deferHeavyWorkRef.current.add(busyEntry);
    setBusyLabel(label);
    setCancellableBusyWork({
      cancel: () => {
        readbackAbort.abort();
        workerHost.cancel('Match color was canceled.');
      },
      label,
      owner: busyEntry,
    });

    try {
      await deferHeavyWork(label, async () => {
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        if (workerHost.generation !== identity.generation) {
          cancelledBeforeAdmission = true;
          return;
        }
        const liveState = useEditorStore.getState();
        const liveDocument = liveState.document;
        const liveLayer = activeRasterLayer(liveDocument);
        const liveRef = liveDocument?.layers.find((cand) => cand.id === referenceLayer.id && cand.type === 'raster') ?? null;
        if (compositorRef.current !== compositor
          || liveState.resourceBridge !== resourceBridge
          || liveDocument !== currentDocument
          || liveDocument.revision !== currentDocument.revision
          || !liveLayer
          || liveLayer.id !== layer.id
          || !liveRef
          || hasActiveRasterEditSession(liveLayer.id)
          || hasActiveRasterEditSession(liveRef.id)) {
          noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
          return;
        }

        assertCanvasMutationActive(options);
        const targetPixels = liveLayer.size.w * liveLayer.size.h > 262_144
          ? await compositor.readLayerPixelsSrgbAsync(liveLayer, readbackAbort.signal)
          : compositor.readLayerPixelsSrgb(liveLayer);
        const refPixels = targetPixels
          ? (liveRef.size.w * liveRef.size.h > 262_144
            ? await compositor.readLayerPixelsSrgbAsync(liveRef, readbackAbort.signal)
            : compositor.readLayerPixelsSrgb(liveRef))
          : null;
        if (!targetPixels || !refPixels) {
          if (readbackAbort.signal.aborted && !options?.signal?.aborted) {
            cancelledBeforeAdmission = true;
            return;
          }
          assertCanvasMutationActive(options);
          noOpReason = PIXEL_EDIT_FAILURE_COPY.unreadable;
          return;
        }
        // Both readbacks' own buffers cross to the worker; neither is read here again.
        staged.original = stageWholeLayerReadbackForWorker(targetPixels);
        staged.targetCopy = staged.original.pixels;
        staged.refCopy = stageWholeLayerReadbackForWorker(refPixels).pixels;
        staged.refWidth = refPixels.width;
        staged.refHeight = refPixels.height;
      });

      if (cancelledBeforeAdmission) {
        const reason = 'Match color was canceled.';
        showToast(reason, 'info');
        return canvasActionNoOp(reason, revisionBefore);
      }

      const targetPixels = staged.original;
      const targetCopy = staged.targetCopy;
      const refCopy = staged.refCopy;
      if (noOpReason || !targetPixels || !targetCopy || !refCopy) {
        const reason = noOpReason ?? PIXEL_EDIT_FAILURE_COPY.unreadable;
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      const outcome = await workerHost.runMatchColor({
        identity,
        width: targetPixels.width,
        height: targetPixels.height,
        pixels: targetCopy,
        referenceWidth: staged.refWidth,
        referenceHeight: staged.refHeight,
        referencePixels: refCopy,
      }, options?.signal);

      if (outcome.kind !== 'ok') {
        showToast(outcome.reason, outcome.kind === 'cancelled' ? 'info' : 'error');
        return canvasActionNoOp(outcome.reason, revisionBefore);
      }
      if (outcome.width !== targetPixels.width
        || outcome.height !== targetPixels.height
        || outcome.data.byteLength !== targetPixels.byteLength) {
        const reason = PIXEL_EDIT_FAILURE_COPY.failed;
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }
      const output = new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
      const backupId = createId('match-backup');
      const finalId = createId('match-final');
      const preparedUpload = output.byteLength > 1_048_576
        && await compositor.prepareWholeLayerPixelsAsync(
          backupId,
          finalId,
          targetPixels.width,
          targetPixels.height,
          output,
          readbackAbort.signal,
        );
      let historyOwnsSnapshots = false;

      try {
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        const mutationState = useEditorStore.getState();
        const mutationDocument = mutationState.document;
        const mutationLayer = activeRasterLayer(mutationDocument);
        if (workerHost.generation !== identity.generation) {
          const reason = 'Match color was canceled.';
          showToast(reason, 'info');
          return canvasActionNoOp(reason, revisionBefore);
        }
        if (compositorRef.current !== compositor
          || compositor.isContextLost()
          || mutationState.resourceBridge !== resourceBridge
          || mutationDocument !== currentDocument
          || mutationDocument.revision !== currentDocument.revision
          || !mutationLayer
          || mutationLayer.id !== layer.id
          || hasActiveRasterEditSession(mutationLayer.id)) {
          const reason = PIXEL_EDIT_FAILURE_COPY.changedBeforeApply;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }

        let commitWitness: DocumentCommitWitness;
        try {
          commitWitness = commitWholeLayerPixelOpTransaction({
            backupId,
            finalId,
            layerId: layer.id,
            expectedDocumentId: currentDocument.id,
            expectedRevision: currentDocument.revision + 1,
            original: null,
            expected: { width: targetPixels.width, height: targetPixels.height, data: output },
            copyLayer: (sourceId, targetId) => (
              preparedUpload && sourceId === layer.id && targetId === finalId
                ? compositor.verifyLayerMatchesBackupBitExact(layer.id, finalId)
                : copyLayerChecked(sourceId, targetId)
            ),
            upload: () => compositor.uploadPixelsToLayer(layer.id, targetPixels.width, targetPixels.height, output),
            readback: () => compositor.readLayerPixelsSrgb(layer),
            uploadAndVerify: () => preparedUpload
              ? compositor.installPreparedWholeLayerPixelsChecked(layer.id, finalId, targetPixels.width, targetPixels.height)
              : compositor.uploadAndVerifyPixelsToLayerChecked(layer.id, targetPixels.width, targetPixels.height, output),
            verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),
            restoreLayer: restoreLayerChecked,
            disposeBackup: resourceBridge.disposeBackup,
            commit: () => {
              const witness = commitCompletedResourceCommand(
                label,
                () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
                () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
                [finalId, backupId],
                fullLayerHistoryBytes(targetPixels.width, targetPixels.height),
                options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined,
              );
              if (witness) historyOwnsSnapshots = true;
              return witness;
            },
          });
        } catch (error) {
          if (error instanceof WholeLayerPixelOpIntegrityError) {
            historyOwnsSnapshots = true;
            throw error;
          }
          const reason = PIXEL_EDIT_FAILURE_COPY.failed;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }

        const publishedState = useEditorStore.getState();
        const published = publishedState.document;
        const publishedCommand = commandPublishedForDocument(published);
        const publication = {
          witness: commitWitness,
          published,
          publishedCommand,
          topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
        };
        if (!wholeLayerPixelOpPublicationIsExact(publication)) {
          const reason = PIXEL_EDIT_FAILURE_COPY.unconfirmed;
          showToast(reason, 'error');
          return canvasActionNoOp(reason, revisionBefore);
        }
        try { options?.onCheckedDocumentSuccessor?.(publication.published); } catch { /* publication is already proven */ }

        dirtyRef.current = true;
        showDocumentEditSuccess(showToast, `Matched color to ${referenceLayer.name}`, commitWitness);
        return canvasActionAppliedAtRevision(label, revisionBefore, commitWitness.revision);
      } finally {
        if (preparedUpload && !historyOwnsSnapshots) {
          try { resourceBridge.disposeBackup(finalId); } catch { /* best-effort cleanup */ }
          try { resourceBridge.disposeBackup(backupId); } catch { /* best-effort cleanup */ }
        }
      }
    } finally {
      options?.signal?.removeEventListener('abort', abortReadback);
      busyEntry.settled = true;
      deferHeavyWorkRef.current.delete(busyEntry);
      const remaining = Array.from(deferHeavyWorkRef.current);
      setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
      setCancellableBusyWork((current) => current?.owner === busyEntry ? null : current);
    }
  }, [cloneRef, commitCompletedResourceCommand, deferHeavyWork, healStrokeRef, liquifyRef, setCancellableBusyWork, showToast, sourceDocumentEditIsActive, strokeRef]);

  const pasteImageFromClipboard = useCallback(async () => {
    try {
      const intent = imageImportIntent(useEditorStore.getState());
      const file = await readImageFileFromClipboard();

      if (!file) {
        showToast(CLIPBOARD_COPY.noImage, 'info');
        return;
      }

      await openImageInDocumentTab(file, intent, { recordRecent: false, pasted: true });
    } catch (error) {
      showToast(clipboardPasteErrorMessage(error, typeof navigator.clipboard?.read === 'function'), 'error');
    }
  }, [openImageInDocumentTab, showToast]);

  /**
   * The one manual whole-document geometry transaction. Planning and admission
   * are deliberately before the lazy codec and strict isolation; once checked
   * resource work starts every failure restores the exact captured predecessor.
   */
  const executeManualDocumentGeometry = useCallback((
    operationInput: DocumentGeometryOperation,
    afterTransform?: (after: EditorDocument) => EditorDocument,
    fitViewportOnAspectChange = false,
    // A caller that names the History step (an Ask Keep) says the outcome itself, so no success toast is shown.
    historyLabel?: string,
    companion?: GeometryCompanion,
  ): Promise<DocumentCommitWitness | undefined> => {
    const operation = Object.freeze({ ...operationInput }) as DocumentGeometryOperation;
    const fitViewportOnSizeChange = operation.kind === 'scale-image' || operation.kind === 'crop';
    return (async (): Promise<DocumentCommitWitness | undefined> => {
      const initial = useEditorStore.getState();
      const beforeDocument = initial.document;
      const runtime = compositorRef.current;
      const bridge = initial.resourceBridge;
      if (!beforeDocument || !runtime || !bridge || !renderPrecision || sourceDocumentEditIsActive()) {
        showToast(geometryEditNotReadyMessage, 'error');
        return;
      }
      let documentGeometryModule: typeof import('@/lib/document/documentGeometry');
      let resourceModule: typeof import('@/engine/documentGeometryResources');
      let bundleModule: typeof import('@/engine/agentDocumentGeometryResources');
      let work: ReturnType<typeof import('@/engine/documentGeometryResources').planDocumentGeometryResources>;
      let accounting;
      let planned: Extract<ReturnType<typeof import('@/lib/document/documentGeometry').planDocumentGeometry>, { readonly kind: 'planned' }>;
      try {
        // These helpers are cold-path only. Module loading happens before the
        // strict mutation lease; this gesture remains tied to its original
        // document and refuses if that source changes while loading.
        [documentGeometryModule, resourceModule, bundleModule] = await Promise.all([
          import('@/lib/document/documentGeometry'),
          import('@/engine/documentGeometryResources'),
          import('@/engine/agentDocumentGeometryResources'),
        ]);
        // Before the resize: a recovered mask fits the layer's present size only.
        const settled = await settleMissingMasks({ document: beforeDocument, tabId: activeDocumentTabIdRef.current, masks: runtime,
          isCurrent: () => useEditorStore.getState().document === beforeDocument && compositorRef.current === runtime });
        const loaded = useEditorStore.getState();
        if (loaded.document !== beforeDocument || loaded.history !== initial.history || loaded.resourceBridge !== bridge
          || compositorRef.current !== runtime || runtime.isContextLost() || sourceDocumentEditIsActive()) {
          showToast(geometryEditDocumentChangedMessage, 'error');
          return;
        }
        reportLostMasks(settled, 'noticed', showToast);
        const planResult = planGeometryOfSettled(documentGeometryModule.planDocumentGeometry, settled, beforeDocument, operation);
        if (planResult.kind === 'unreadable-mask') {
          showToast(planResult.message, 'error');
          return;
        }
        if (planResult.kind === 'no-op') return;
        if (planResult.kind === 'refused') {
          showToast(geometryEditUnrepresentableMessage, 'error');
          return;
        }
        planned = planResult;
        work = resourceModule.planDocumentGeometryResources(planned);
        // Large photos stream exact native Undo tiles to local storage instead of retaining full float32 bundles.
        if (Math.max(beforeDocument.width * beforeDocument.height, planned.outputSize.w * planned.outputSize.h) > 1_000_000
          || [...work.beforePlan, ...work.afterPlan].reduce((pixels, entry) => pixels + entry.width * entry.height * (Number(entry.source) + Number(entry.mask)), 0) > 1_000_000) {
          if (planned.outputSize.w > runtime.caps.maxTextureSize || planned.outputSize.h > runtime.caps.maxTextureSize
            || work.afterPlan.some(entry => entry.width > runtime.caps.maxTextureSize || entry.height > runtime.caps.maxTextureSize)) {
            showToast(geometryEditCanvasLimitMessage(runtime.caps.maxTextureSize), 'error');
            return;
          }
          const { executeBoundedGeometry } = await import('./boundedGeometryTransaction');
          return await executeBoundedGeometry({ runtime, precision: renderPrecision, plan: planned, afterTransform, companion, fitViewportOnAspectChange, historyLabel,
            currentRuntime: () => compositorRef.current,
            isEditing: sourceDocumentEditIsActive,
            pauseRendering: paused => {
              renderHaltedRef.current = paused || runtime.isContextLost() || !!useEditorStore.getState().automationIsolationQuarantine;
              if (!paused) dirtyRef.current = true;
            },
            busy: (label, cancel) => {
              setGeometryBusyWork(label ? { label, cancel } : null);
            }, toast: showToast });
        }
        accounting = resourceModule.estimateDocumentGeometryResourceByteAccounting(work, renderPrecision, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      } catch {
        showToast(geometryEditResourceLimitMessage, 'error');
        return;
      }
      if (planned.outputSize.w > runtime.caps.maxTextureSize || planned.outputSize.h > runtime.caps.maxTextureSize) {
        showToast(geometryEditCanvasLimitMessage(runtime.caps.maxTextureSize), 'error');
        return;
      }
      if (work.afterPlan.some((entry) => entry.width > runtime.caps.maxTextureSize || entry.height > runtime.caps.maxTextureSize)) {
        showToast(geometryEditLayerLimitMessage(runtime.caps.maxTextureSize), 'error');
        return;
      }
      const plannedSelectionBytes = planned.selectionPlan?.outputBytes ?? selectionRetainedBytes(beforeDocument.selection);
      const durableAdmission = admitPredictedDocumentByteGrowth({
        beforeDocument,
        predictedAfterRetainedBytes: planned.predictedRetainedBytes,
        historyBytes: initial.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: accounting.retainedCpuBytes + selectionRetainedBytes(beforeDocument.selection) + plannedSelectionBytes,
      });
      const transientAdmission = admitPredictedDocumentByteGrowth({
        beforeDocument,
        // Canvas performs a complete post-swap recapture for its publication
        // witness. The adapter accounts only its largest staged-component
        // readback, so reserve a complete retained bundle as well.
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(beforeDocument) + accounting.incrementalPeakBytes
          + accounting.retainedCpuBytes + plannedSelectionBytes,
        historyBytes: initial.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: 0,
      });
      const admission = !durableAdmission.admitted ? durableAdmission : transientAdmission;
      if (!admission.admitted) {
        showToast(admission.refusal.message, 'error');
        return;
      }
      try {
        await runtime.prepareAgentDocumentGeometryResources();
      } catch {
        showToast(geometryEditRendererUnavailableMessage, 'error');
        return;
      }
      const prepared = withGeometryCompanion(useEditorStore.getState(), companion);
      if (prepared.document !== beforeDocument || prepared.history !== initial.history || prepared.resourceBridge !== bridge
        || compositorRef.current !== runtime || runtime.isContextLost() || sourceDocumentEditIsActive()) {
        showToast(geometryEditDocumentChangedMessage, 'error');
        return;
      }
      let token: DocumentIsolationToken;
      try { token = prepared.acquireDocumentIsolation(beforeDocument.id, { mode: 'strict' }); }
      catch { showToast(geometryEditBusyMessage, 'error'); return; }
      let beforeBundle: AgentDocumentGeometryResourceBundle | null = null;
      let afterBundle: AgentDocumentGeometryResourceBundle | null = null;
      let released = false;
      let resourcesMutated = false;
      let publicationStarted = false;
      const current = () => {
        const state = useEditorStore.getState();
        return state.document === beforeDocument && state.history === initial.history && state.resourceBridge === bridge
          && compositorRef.current === runtime && !runtime.isContextLost();
      };
      const captureEquals = (targetRuntime: Compositor, plan: typeof work.beforePlan, expected: AgentDocumentGeometryResourceBundle): boolean => {
        let captured: AgentDocumentGeometryResourceBundle | null = null;
        try {
          captured = targetRuntime.captureAgentDocumentGeometryResources(plan, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
          return bundleModule.agentDocumentGeometryResourceBundlesEqual(plan, expected, captured, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        } finally { if (captured) bundleModule.disposeAgentDocumentGeometryResourceBundle(captured); }
      };
      const release = (postcondition: () => boolean) => {
        prepared.releaseDocumentIsolation(token, postcondition);
        released = true;
      };
      const quarantine = () => {
        try { useEditorStore.getState().quarantineDocumentIsolation(token, 'restore-integrity-failed'); } catch { /* terminal state is already retained */ }
      };
      const rollback = (): boolean => {
        try {
          if (!resourcesMutated) return current();
          if (!beforeBundle) return false;
          runtime.restoreAgentDocumentGeometryResourcesChecked(work.beforePlan, beforeBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
          return captureEquals(runtime, work.beforePlan, beforeBundle) && current();
        } catch { return false; }
      };
      try {
        if (!current()) throw new Error('Geometry transaction lost currentness.');
        const rawAfter = documentGeometryModule.materializeDocumentGeometryPlan(planned, beforeDocument);
        const afterDocument = rawAfter && afterTransform ? afterTransform(rawAfter) : rawAfter;
        if (!afterDocument) throw new Error('Geometry plan is stale.');
        if (work.beforePlan.length === 0) {
          // Resource-free geometry still needs the completed-resource command
          // replay route: its History-owned replay deliberately does not reuse
          // this released strict isolation token.
          const witness = prepared.commitCompletedDocumentResourceCommand(
            historyLabel ?? geometryEditHistoryLabel(operation),
            beforeDocument,
            afterDocument,
            () => {},
            () => {},
            undefined,
            0,
            { isolationToken: token, fitViewportOnAspectChange, fitViewportOnSizeChange },
          );
          const published = useEditorStore.getState().document;
          publicationStarted = witness !== null || published !== beforeDocument || useEditorStore.getState().history !== initial.history;
          if (!witness || !published || published.revision !== beforeDocument.revision + 1) throw new Error('Geometry publication could not be verified.');
          release(() => useEditorStore.getState().document === published);
          if (historyLabel === undefined) showDocumentEditSuccess(showToast, geometryEditSuccessMessage(operation), witness);
          return witness;
        }
        beforeBundle = runtime.captureAgentDocumentGeometryResources(work.beforePlan, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        afterBundle = resourceModule.transformDocumentGeometryResourceBundle(work, beforeBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        resourcesMutated = true;
        runtime.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, afterBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        if (!captureEquals(runtime, work.afterPlan, afterBundle) || !current()) throw new Error('Geometry restore could not be verified.');
        const retainedBefore = beforeBundle;
        const retainedAfter = afterBundle;
        let retired = false;
        const retire = () => {
          if (retired) return;
          retired = true;
          bundleModule.disposeAgentDocumentGeometryResourceBundle(retainedBefore);
          bundleModule.disposeAgentDocumentGeometryResourceBundle(retainedAfter);
        };
        // History has already matched the document to this step; a Redo republishes it as a new object, so only the pixels are compared here.
        const restore = (predecessorPlan: typeof work.beforePlan, predecessorBundle: AgentDocumentGeometryResourceBundle,
          targetPlan: typeof work.beforePlan, targetBundle: AgentDocumentGeometryResourceBundle) => {
          const replayRuntime = compositorRef.current;
          const replayBridge = useEditorStore.getState().resourceBridge;
          if (!replayRuntime || !replayBridge || replayRuntime.isContextLost()
            || !captureEquals(replayRuntime, predecessorPlan, predecessorBundle)) {
            throw new Error('Geometry history predecessor is unavailable.');
          }
          replayRuntime.restoreAgentDocumentGeometryResourcesChecked(targetPlan, targetBundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
          if (compositorRef.current !== replayRuntime || useEditorStore.getState().resourceBridge !== replayBridge || replayRuntime.isContextLost()
            || !captureEquals(replayRuntime, targetPlan, targetBundle)) {
            throw new Error('Geometry history restore could not be verified.');
          }
          replayVerification = Object.freeze({ runtime: replayRuntime, bridge: replayBridge, plan: targetPlan, bundle: targetBundle });
        };
        let replayVerification: Readonly<{ runtime: Compositor; bridge: LayerResourceBridge; plan: typeof work.beforePlan; bundle: AgentDocumentGeometryResourceBundle }> | null = null;
        const compensate = (plan: typeof work.beforePlan, bundle: AgentDocumentGeometryResourceBundle) => {
          const recoveryRuntime = compositorRef.current;
          const recoveryBridge = useEditorStore.getState().resourceBridge;
          if (!recoveryRuntime || !recoveryBridge || recoveryRuntime.isContextLost()) throw new Error('Geometry history compensation runtime is unavailable.');
          recoveryRuntime.restoreAgentDocumentGeometryResourcesChecked(plan, bundle, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
          if (compositorRef.current !== recoveryRuntime || useEditorStore.getState().resourceBridge !== recoveryBridge
            || !captureEquals(recoveryRuntime, plan, bundle)) throw new Error('Geometry history compensation could not be verified.');
        };
        const verifyReplay = () => {
          const witness = replayVerification;
          if (!witness || compositorRef.current !== witness.runtime || useEditorStore.getState().resourceBridge !== witness.bridge
            || witness.runtime.isContextLost() || !captureEquals(witness.runtime, witness.plan, witness.bundle)) {
            throw new Error('Published geometry history resources could not be verified.');
          }
        };
        const witness = prepared.commitCompletedDocumentResourceCommand(
          historyLabel ?? geometryEditHistoryLabel(operation),
          beforeDocument,
          afterDocument,
          () => restore(work.beforePlan, retainedBefore, work.afterPlan, retainedAfter),
          () => restore(work.afterPlan, retainedAfter, work.beforePlan, retainedBefore),
          undefined,
          accounting.retainedCpuBytes,
          {
            isolationToken: token,
            fitViewportOnAspectChange,
            fitViewportOnSizeChange,
            disposeRetainedSnapshots: retire,
            resourceReplayRecovery: {
              compensateRedo: () => compensate(work.beforePlan, retainedBefore),
              compensateUndo: () => compensate(work.afterPlan, retainedAfter),
              verifyPublishedRedo: verifyReplay,
              verifyPublishedUndo: verifyReplay,
            },
          },
        );
        const committedAfter = useEditorStore.getState().document;
        publicationStarted = witness !== null || committedAfter !== beforeDocument || useEditorStore.getState().history !== initial.history;
        if (!witness || !committedAfter || committedAfter.revision !== beforeDocument.revision + 1) throw new Error('Geometry publication could not be verified.');
        const liveRuntime = compositorRef.current;
        const liveBridge = useEditorStore.getState().resourceBridge;
        if (!liveRuntime || !liveBridge || liveRuntime.isContextLost()) throw new Error('Published geometry renderer is unavailable.');
        if (liveRuntime !== runtime) liveRuntime.restoreAgentDocumentGeometryResourcesChecked(work.afterPlan, retainedAfter, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        release(() => useEditorStore.getState().document === committedAfter && compositorRef.current === liveRuntime
          && useEditorStore.getState().resourceBridge === liveBridge && !liveRuntime.isContextLost()
          && captureEquals(liveRuntime, work.afterPlan, retainedAfter));
        if (historyLabel === undefined) showDocumentEditSuccess(showToast, geometryEditSuccessMessage(operation), witness);
        return witness;
      } catch {
        const state = useEditorStore.getState();
        if (publicationStarted || state.document !== beforeDocument || state.history !== initial.history) {
          quarantine();
          showToast(geometryEditRecoveryRequiredMessage(operation), 'error', undefined, undefined, {
            subject: { kind: 'document', documentId: beforeDocument.id }, ending: { kind: 'dismissed' },
          });
          return;
        }
        const restored = rollback();
        if (beforeBundle) bundleModule.disposeAgentDocumentGeometryResourceBundle(beforeBundle);
        if (afterBundle) bundleModule.disposeAgentDocumentGeometryResourceBundle(afterBundle);
        if (!restored) {
          quarantine();
          showToast(geometryEditRecoveryRequiredMessage(operation), 'error', undefined, undefined, {
            subject: { kind: 'document', documentId: beforeDocument.id }, ending: { kind: 'dismissed' },
          });
          return;
        }
        try { if (!released) release(current); } catch { quarantine(); }
        showToast(geometryEditFailedMessage(operation), 'error');
        return;
      }
    })();
  }, [activeDocumentTabIdRef, renderPrecision, showToast, sourceDocumentEditIsActive]);
  manualDocumentGeometryRef.current = (operation) => executeManualDocumentGeometry(
    operation, undefined, operation.kind.startsWith('rotate-') || operation.kind.startsWith('flip-'),
  );

  const resizeCanvasAction = useCallback(
    ({ width, height, anchor }: SizeRequest, options?: CanvasMutationOptions) => {
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      options?.mutationAuthority?.assertActive();
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      if (options?.mutationAuthority) {
        resizeCanvasInStore(safeWidth, safeHeight, anchor, { isolationToken: options.mutationAuthority.isolationToken });
        return;
      }
      executeManualDocumentGeometry({ kind: 'resize-canvas', width: safeWidth, height: safeHeight, anchor: anchor ?? 'top-left' });
    },
    [executeManualDocumentGeometry, resizeCanvasInStore],
  );

  const resizeCanvasWithFill = useCallback(({ width, height, anchor, color }: CanvasFillRequest) => {
    const companion = canvasFillCompanion(color);
    void executeManualDocumentGeometry({ kind: 'resize-canvas', width, height, anchor }, companion.attach, false, undefined, companion)
      .then(witness => { if (!witness) companion.discard(); });
  }, [executeManualDocumentGeometry]);

  const trimCanvas = useCallback((rect: TrimRect) => {
    void executeManualDocumentGeometry({ kind: 'crop', ...rect }, undefined, false, TRIM_COPY.title)
      .then(witness => { if (witness) showDocumentEditSuccess(showToast, TRIM_COPY.applied, witness); });
  }, [executeManualDocumentGeometry, showToast]);

  const scaleImage = useCallback(
    ({ width, height }: SizeRequest) => {
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      executeManualDocumentGeometry({ kind: 'scale-image', width: safeWidth, height: safeHeight });
    },
    [executeManualDocumentGeometry],
  );

  const contentAwareScale = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const initial = useEditorStore.getState();
      const currentDocument = initial.document;
      const resourceBridge = initial.resourceBridge;
      const documentReplacementEpoch = initial.documentReplacementEpoch;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!compositor || !currentDocument) {
        return;
      }

      if (safeWidth === currentDocument.width && safeHeight === currentDocument.height) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(geometryEditCanvasLimitMessage(compositor.caps.maxTextureSize), 'error');
        return;
      }

      // The carved result replaces every layer with one raster at the target
      // size; that pure after-model is built — and byte admission decided —
      // before any readback, carve work, or upload happens.
      const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight });
      const after = {
        ...replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id),
        width: safeWidth,
        height: safeHeight,
        guides: scaleGuides(
          currentDocument.guides,
          { width: currentDocument.width, height: currentDocument.height },
          { width: safeWidth, height: safeHeight },
        ),
      };
      // History retains the final byte buffer for redo in addition to the new
      // document-owned texture. Reserve it before the first readback or GPU allocation.
      const finalOutputBytes = safeWidth * safeHeight * 4;
      const admission = admitPredictedDocumentByteGrowth({
        beforeDocument: currentDocument,
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after),
        historyBytes: initial.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: finalOutputBytes,
      });

      if (!admission.admitted) {
        showToast(admission.refusal.message, 'error');
        return;
      }

      if (contentAwareScaleOperationRef.current || wholeLayerWorkerHostRef.current?.busy || deferHeavyWorkRef.current.size > 0) {
        showToast(contentAwareScaleAlreadyRunningMessage, 'info');
        return;
      }

      // Mint ownership before the two-frame defer: Cancel must be able to win
      // before readback, and no second operation may pass the overlap fence.
      const controller = new AbortController();
      contentAwareScaleOperationRef.current = controller;
      const busyEntry = {
        firstFrame: null as number | null,
        label: contentAwareScaleBusyLabel,
        reject: () => { controller.abort(); },
        resolve: () => { /* settled by the operation's own control flow */ },
        secondFrame: null as number | null,
        settled: false,
        timer: null as number | null,
      };
      deferHeavyWorkRef.current.add(busyEntry);
      setBusyLabel(contentAwareScaleBusyLabel);
      setCancellableBusyWork({
        cancel: () => cancelContentAwareScale(controller),
        label: contentAwareScaleBusyLabel,
        owner: controller,
      });

      const workSnapshot = { compositor, document: currentDocument, documentReplacementEpoch, resourceBridge };
      const workIsCurrent = (): boolean => {
        const live = useEditorStore.getState();
        return contentAwareScaleWorkIsCurrent(workSnapshot, {
          compositor: compositorRef.current,
          document: live.document,
          documentReplacementEpoch: live.documentReplacementEpoch,
          resourceBridge: live.resourceBridge,
          compositorHealthy: !compositor.isContextLost(),
          rasterEditActive: sourceDocumentEditIsActive(),
        });
      };

      void (async () => {
        let publishedWitness: DocumentCommitWitness | null = null;
        try {
          let source: CarveImage | null = null;
          let sourceResourceWitness: ReturnType<typeof compositor.captureDocumentResourceWitness> = null;
          await deferHeavyWork(contentAwareScaleBusyLabel, () => {
            useEditorStore.getState().assertDocumentMutationAuthority();
            if (controller.signal.aborted || !workIsCurrent()) return;
            compositor.invalidate();
            const composite = readPixelOnlyDocumentOutput(
              'editor-composite-readback',
              currentDocument,
              (target) => compositor.readCompositePixelsSrgb(target),
            );
            // Own an independent source buffer before the cooperative iterator yields.
            source = { width: composite.width, height: composite.height, data: new Uint8ClampedArray(composite.data.buffer.slice(0)) };
            sourceResourceWitness = compositor.captureDocumentResourceWitness(currentDocument);
          });

          if (controller.signal.aborted) {
            showToast(contentAwareScaleCancelledMessage, 'info');
            return;
          }
          if (!source || !sourceResourceWitness || !workIsCurrent()) {
            showToast(contentAwareScaleDocumentChangedMessage, 'info');
            return;
          }

          const { contentAwareScaleWorkSteps, drainCooperatively } = await import('./pixelOps/contentAwareScaleCooperative');
          const finalImage = await drainCooperatively(
            contentAwareScaleWorkSteps(source, safeWidth, safeHeight),
            controller.signal,
            () => workIsCurrent() && compositor.documentResourceWitnessMatches(sourceResourceWitness!),
          );
          if (!finalImage) {
            showToast(controller.signal.aborted ? contentAwareScaleCancelledMessage : contentAwareScaleStaleMessage, 'info');
            return;
          }

          // No await below this final fence: resource drift, a replacement epoch
          // (including A→B→A), or a subscriber cannot publish stale pixels.
          useEditorStore.getState().assertDocumentMutationAuthority();
          if (controller.signal.aborted || !workIsCurrent() || !compositor.documentResourceWitnessMatches(sourceResourceWitness)) {
            showToast(controller.signal.aborted ? contentAwareScaleCancelledMessage : contentAwareScaleStaleMessage, 'info');
            return;
          }
          const pixels = new Uint8Array(finalImage.data.buffer, finalImage.data.byteOffset, finalImage.data.byteLength);
          compositor.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels);
          const witness = commitCompletedDocumentResourceCommand(
            contentAwareScaleBusyLabel,
            currentDocument,
            after,
            () => compositorRef.current?.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels),
            () => compositorRef.current?.invalidate(),
            undefined,
            pixels.byteLength,
            { fitViewportOnSizeChange: true },
          );
          if (!witness) {
            compositor.disposeLayerResource(layer.id);
            showToast(contentAwareScalePublicationFailedMessage, 'error');
            return;
          }
          publishedWitness = witness;
          const published = useEditorStore.getState();
          const topUndoCommand = published.history.undoStack[published.history.undoStack.length - 1];
          const publishedCommand = commandPublishedForDocument(published.document);
          const witnessedCommand = commandPublishedForWitness(witness);
          if (!contentAwareScaleCommitMatches(witness, after, published.document, publishedCommand, witnessedCommand, topUndoCommand)) {
            const liveDocumentOwnsLayer = published.document?.layers.some((entry) => entry.id === layer.id) === true;
            const historyOwnsLayer = witnessedCommand !== null && (
              published.history.undoStack.includes(witnessedCommand)
              || published.history.redoStack.includes(witnessedCommand)
            );
            if (!(liveDocumentOwnsLayer || historyOwnsLayer)) {
              compositor.disposeLayerResource(layer.id);
            }
            showToast(contentAwareScalePublicationFailedMessage, 'error');
            return;
          }
          try {
            showDocumentEditSuccess(showToast, contentAwareScaleSuccessMessage(safeWidth, safeHeight), witness);
          } catch {
            // Publication already owns the resource; a toast subscriber cannot undo it.
          }
        } catch {
          // A store subscriber can throw after History has already adopted the
          // command. That resource is no longer provisional; reclaiming it
          // here would corrupt the published redo path.
          const state = useEditorStore.getState();
          const liveDocumentOwnsLayer = state.document?.layers.some((entry) => entry.id === layer.id) === true;
          const witnessedCommand = commandPublishedForWitness(publishedWitness);
          const historyOwnsLayer = witnessedCommand !== null && (
            state.history.undoStack.includes(witnessedCommand)
            || state.history.redoStack.includes(witnessedCommand)
          );
          if (!(liveDocumentOwnsLayer || historyOwnsLayer)) {
            try { compositor.disposeLayerResource(layer.id); } catch { /* Exact absence is not required before publication. */ }
          }
          showToast(contentAwareScalePublicationFailedMessage, 'error');
        } finally {
          if (contentAwareScaleOperationRef.current === controller) {
            contentAwareScaleOperationRef.current = null;
            busyEntry.settled = true;
            deferHeavyWorkRef.current.delete(busyEntry);
            const remaining = Array.from(deferHeavyWorkRef.current);
            setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
            setCancellableBusyWork((current) => current?.owner === controller ? null : current);
          }
        }
      })();
    },
    [cancelContentAwareScale, commitCompletedDocumentResourceCommand, deferHeavyWork, setCancellableBusyWork, showToast, sourceDocumentEditIsActive],
  );

  const captureImagePalette: NonNullable<AgentCanvasGatewayCommands['captureImagePalette']> = useCallback(async ({ isCurrent }) => {
    const compositor = compositorRef.current;
    const { document: source, documentReplacementEpoch: epoch } = useEditorStore.getState();
    const tabId = useDocumentTabsStore.getState().activeTabId;
    if (!compositor || !source || deferHeavyWorkRef.current.size > 0) return null;
    const current = () => {
      try {
        const state = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
        return isCurrent() && compositorRef.current === compositor && !compositor.isContextLost()
          && state.document === source && state.documentReplacementEpoch === epoch
          && tabs.activeTabId === tabId && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
          && !tabTransitionRef.current && !state.hubOpen && !state.quickMaskActive
          && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
          && !state.studioPublicationTransitionQuarantine && !guideWorkflowEditIsActive()
          && !window.document.hidden && window.document.hasFocus();
      } catch { return false; }
    };
    if (!current()) return null;
    const { medianCut } = await import('@/lib/medianCut');
    if (!current()) return null;
    let colors: readonly string[] | null = null;
    await deferHeavyWork(IMAGE_PALETTE_COPY.busy, () => {
      if (!current()) return;
      const captured = readImagePalette(compositor, source, medianCut);
      if (current()) colors = Object.freeze(captured);
    });
    return colors !== null && current() ? Object.freeze({
      colors, documentId: source.id, documentName: source.name.slice(0, 256), revision: source.revision,
    }) : null;
  }, [deferHeavyWork, guideWorkflowEditIsActive, tabTransitionRef]);

  const extractImagePalette = useCallback(async (): Promise<CanvasActionOutcome> => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const revisionBefore = currentDocument?.revision ?? null;

    if (!compositor || !currentDocument) {
      const reason = 'Open an image to extract a palette.';
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore, 'workspace');
    }

    const { medianCut } = await import('@/lib/medianCut');
    let noOpReason: string | null = null;

    await deferHeavyWork(IMAGE_PALETTE_COPY.busy, () => {
      if (useEditorStore.getState().document !== currentDocument || sourceDocumentEditIsActive()) {
        noOpReason = featureLoadDocumentChanged;
        return;
      }
      const hexes = readImagePalette(compositor, currentDocument, medianCut);

      if (hexes.length === 0) {
        noOpReason = 'This image has no opaque pixels to sample.';
        showToast(noOpReason, 'info');
        return;
      }

      useEditorStore.getState().addSavedColors(hexes);
      showToast(extractedSwatchesToast(hexes.length), 'success');
    });

    return noOpReason
      ? canvasActionNoOp(noOpReason, revisionBefore, 'workspace')
      : canvasActionApplied('Extract palette', revisionBefore, 'workspace');
  }, [deferHeavyWork, showToast, sourceDocumentEditIsActive]);

  const sampleMergedPixels = useCallback((maxEdge?: number) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    return compositor && currentDocument
      ? readPixelOnlyDocumentOutput(
        'editor-composite-readback',
        currentDocument,
        (target) => maxEdge !== undefined
          ? compositor.captureCompositeSample(target, maxEdge)
          : selectionSourceCacheRef.current.readCompositeSync(compositor, target).pixels,
      )
      : null;
  }, []);

  const sampleActiveLayerPixels = useCallback((maxEdge = 640) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const layer = activeRasterLayer(currentDocument);
    if (!compositor || !layer || bakedFilterSourceRefusal(layer)) {
      return null;
    }
    return compositor.readLayerSampleSrgb(layer, maxEdge);
  }, []);

  const readActiveLayerPixels = useCallback(async (rect: { x: number; y: number; w: number; h: number } | null) => {
    const compositor = compositorRef.current;
    const layer = activeRasterLayer(useEditorStore.getState().document);
    if (!compositor || !layer || bakedFilterSourceRefusal(layer)) return null;
    return rect ? compositor.readLayerRegionPixelsSrgbAsync(layer, rect) : compositor.readLayerPixelsSrgbAsync(layer);
  }, []);

  const resolveWandWorkerHost = useCallback(async (): Promise<WandSelectWorkerHost | null> => {
    const existing = wandWorkerHostRef.current;
    if (existing) {
      return existing;
    }
    try {
      const { createWandSelectWorkerHost } = await import('@/tools/select/wandSelectWorkerFactory');
      const host = createWandSelectWorkerHost();
      if (wandWorkerClosedRef.current) {
        host.dispose();
        return null;
      }
      wandWorkerHostRef.current ??= host;
      if (wandWorkerHostRef.current !== host) {
        host.dispose();
      }
      return wandWorkerHostRef.current;
    } catch {
      return null;
    }
  }, []);

  const beginWandBusyOverlay = useCallback((onCancel: () => void, label = wandSelectionBusyLabel): (() => void) => {
    const entry = {
      firstFrame: null as number | null,
      label,
      reject: onCancel,
      resolve: () => { /* settled by caller */ },
      secondFrame: null as number | null,
      settled: false,
      timer: null as number | null,
    };
    deferHeavyWorkRef.current.add(entry);
    setBusyLabel(label);
    setCancellableBusyWork({
      cancel: onCancel,
      label,
      owner: entry,
    });
    return () => {
      if (entry.settled) {
        return;
      }
      entry.settled = true;
      deferHeavyWorkRef.current.delete(entry);
      const remaining = Array.from(deferHeavyWorkRef.current);
      setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
      setCancellableBusyWork((current) => current?.owner === entry ? null : current);
    };
  }, [setCancellableBusyWork]);

  const computeColorRangeSelectionAsync = useCallback(async (
    settings: ColorRangeSettings,
    signal: AbortSignal,
  ): Promise<Selection | null> => {
    const compositor = compositorRef.current;
    const expectedDocument = useEditorStore.getState().document;
    if (!compositor || !expectedDocument || signal.aborted) {
      return null;
    }

    const source = await readPixelOnlyDocumentOutput(
      'editor-composite-readback',
      expectedDocument,
      (target) => selectionSourceCacheRef.current.readCompositeAsync(compositor, target, signal),
    );
    if (!source || signal.aborted || useEditorStore.getState().document !== expectedDocument) {
      return null;
    }

    const host = await resolveWandWorkerHost();
    if (signal.aborted || useEditorStore.getState().document !== expectedDocument) {
      return null;
    }

    if (host) {
      const identity = host.nextIdentity(expectedDocument.id, expectedDocument.revision);
      const outcome = await host.run({
        identity,
        sourceKey: source.sourceKey,
        sourcePixels: source.pixels,
        expectedWidth: expectedDocument.width,
        expectedHeight: expectedDocument.height,
        operation: {
          kind: 'color-range',
          reference: colorRangeReference(settings.color),
          antialias: settings.antialias,
          criterion: settings.criterion,
          threshold: clampColorRangeThreshold(settings.threshold),
          featherRadius: clampColorRangeFeather(settings.feather),
          buildBlockSummary: true,
        },
      }, signal);
      if (outcome.kind === 'ok') {
        return useEditorStore.getState().document === expectedDocument ? outcome.selection : null;
      }
      if (outcome.kind === 'cancelled') {
        return null;
      }
    }

    const { colorRangeSelectionFromPixels } = await import('@/ui/dialogs/colorRangeSelection');
    if (signal.aborted || useEditorStore.getState().document !== expectedDocument) return null;
    const fallback = colorRangeSelectionFromPixels(source.pixels, settings);
    attachSelectionBlockSummary(
      fallback,
      buildSelectionBlockSummary(fallback.width, fallback.height, fallback.data, fallback.bounds),
    );
    return useEditorStore.getState().document === expectedDocument && !signal.aborted ? fallback : null;
  }, [resolveWandWorkerHost]);

  const subjectSelection = useSubjectSelectionCommand(compositorRef, guideWorkflowEditIsActive, message => showToast(message, 'info'), () => { dirtyRef.current = true; },
    () => !!latestRef.current.document && !tabTransitionRef.current && !dirtyRef.current && !renderHaltedRef.current && !guideWorkflowEditIsActive()
      && deferHeavyWorkRef.current.size === 0 && !wholeLayerWorkerHostRef.current?.busy && contentAwareScaleOperationRef.current === null
      && !globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
      && canvasInteractionState.panRef.current === null && pinchRef.current === null
      && Date.now() - lastViewportActivityAtRef.current >= 600 && !useEditorStore.getState().hubOpen,
    beginWandBusyOverlay, setSubjectSelectionPreview);
  const { select: selectSubject } = subjectSelection;
  const [backdropReview, setBackdropReview] = useState<{
    source: EditorDocument; bridge: LayerResourceBridge; layerId: string; selection: Selection | null; existingMask: boolean;
  } | null>(null);
  const closeBackdropReview = useCallback(() => {
    backdropPreviewRef.current = null;
    setBackdropReview(null);
    setSubjectSelectionPreview(null);
    dirtyRef.current = true;
  }, []);
  useEffect(() => {
    if (backdropReview && (document !== backdropReview.source || useEditorStore.getState().resourceBridge !== backdropReview.bridge)) closeBackdropReview();
  }, [backdropReview, canvasGeneration, closeBackdropReview, document]);
  const reviewBackdrop = useCallback((source: EditorDocument, selection: Selection | null) => {
    const state = useEditorStore.getState();
    const layer = activeRasterLayer(source);
    if (state.document !== source || !state.resourceBridge || !layer || layer.clipToBelow
      || (layer.hasMask ? !layer.maskEnabled : !selection?.bounds)) return false;
    backdropPreviewRef.current = {
      source,
      spec: { layerId: layer.id, subjectSelection: selection, color: '#ffffff' },
    };
    setBackdropReview({ source, bridge: state.resourceBridge, layerId: layer.id, selection, existingMask: layer.hasMask });
    setSubjectSelectionPreview(null);
    dirtyRef.current = true;
    return true;
  }, []);
  const previewBackdropColor = useCallback((color: string | null) => {
    if (!backdropReview) return;
    backdropPreviewRef.current = {
      source: backdropReview.source,
      spec: { layerId: backdropReview.layerId, subjectSelection: backdropReview.selection, color },
    };
    dirtyRef.current = true;
  }, [backdropReview]);
  const openBackgroundReplacement = useCallback(() => {
    const { document } = useEditorStore.getState();
    const layer = activeRasterLayer(document);
    if (!document || !layer || layer.clipToBelow || (layer.hasMask && !layer.maskEnabled)
      || guideWorkflowEditIsActive() || hasPendingRasterCommit()) return;
    const pending = fullResolutionBlockReason(document.id);
    if (pending) { showToast(pending, 'info'); return; }
    if (layer.hasMask || document.selection?.bounds) {
      if (!reviewBackdrop(document, layer.hasMask ? null : document.selection)) showToast(BACKGROUND_REPLACEMENT_COPY.unavailable, 'info');
      return;
    }
    void selectSubject('subject', 'replace', true, {
      accept: reviewBackdrop, label: BACKGROUND_REPLACEMENT_COPY.continue,
    });
  }, [guideWorkflowEditIsActive, reviewBackdrop, selectSubject, showToast]);
  const keepBackdrop = useCallback((color: string | null) => {
    if (!backdropReview || guideWorkflowEditIsActive()) return false;
    try {
      return useEditorStore.getState().replaceLayerBackground(backdropReview.source, backdropReview.bridge, backdropReview.selection, color);
    } catch { return false; }
  }, [backdropReview, guideWorkflowEditIsActive]);

  const addContactShadow = useCallback(async () => {
    const { document: source, resourceBridge } = useEditorStore.getState();
    const target = activeRasterLayer(source);
    const renderer = compositorRef.current;
    if (!source || !target || target.clipToBelow || !target.visible || !renderer || !resourceBridge) return;
    const current = () => {
      const live = useEditorStore.getState();
      const tabs = useDocumentTabsStore.getState();
      return live.document === source && live.resourceBridge === resourceBridge && compositorRef.current === renderer
        && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
        && !guideWorkflowEditIsActive() && !hasPendingRasterCommit();
    };
    if (!current()) return;
    try {
      await awaitPendingFullResolutionUpgrade(source.id);
      const { measureContactShadow } = await import('@/lib/layer/contactShadow');
      if (!current()) return;
      const footprint = renderer.captureLayerEffectInputSample(source, target, 384);
      const masked = target.hasMask && target.maskEnabled;
      const mask = masked ? renderer.captureEffectiveMaskSample(target, 384) : null;
      const shadow = footprint && (!masked || mask) ? measureContactShadow(target, footprint, mask, source) : null;
      if (!shadow) {
        showToast(CONTACT_SHADOW_COPY.needsCutout, 'info');
        return;
      }
      if (current() && !useEditorStore.getState().addContactShadow(source, target, shadow)) {
        showToast(CONTACT_SHADOW_COPY.unavailable, 'error');
      }
    } catch { showToast(CONTACT_SHADOW_COPY.unavailable, 'error'); }
  }, [guideWorkflowEditIsActive, showToast]);

  const openLocalSegmentationSelection = useCallback(async (initialKind: 'subject' | 'background' | 'sky-estimate' = 'subject', mode?: import('@/model/Selection').SelectionCombineMode, reviewDetachedParts = true) => {
    if (initialKind !== 'sky-estimate') return selectSubject(initialKind, mode, reviewDetachedParts);
    const currentDocument = useEditorStore.getState().document;
    if (!compositorRef.current || !currentDocument) return;
    if (currentDocument.width * currentDocument.height > 16 * 1024 * 1024) {
      showToast('This document is too large for the local selection model. Use manual selection tools instead.', 'info');
      return;
    }
    setLocalSegmentationSelection(initialKind);
  }, [selectSubject, showToast]);

  const openSamSelection = useCallback(() => {
    if (!__AGENTIC_PROVIDERS__) return;
    const currentDocument = useEditorStore.getState().document;
    if (!compositorRef.current || !currentDocument) {
      showToast(samSelectionEntryCopy.noDocument, 'info');
      return;
    }
    if (currentDocument.width * currentDocument.height > 4_194_304 || currentDocument.width > 8192 || currentDocument.height > 8192) {
      showToast(samSelectionEntryCopy.tooLarge, 'info');
      return;
    }
    setSamSelectionOpen(true);
  }, [showToast]);

  const captureLocalSegmentationSource = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    if (!compositor || !currentDocument) return null;
    try {
      const pixels = readPixelOnlyDocumentOutput(
        'editor-composite-readback',
        currentDocument,
        (target) => compositor.readCompositePixelsSrgb(target),
      );
      if (pixels.width !== currentDocument.width || pixels.height !== currentDocument.height) return null;
      return Object.freeze({
        document: currentDocument,
        documentId: currentDocument.id,
        revision: currentDocument.revision,
        generation: canvasGenerationRef.current,
        width: pixels.width,
        height: pixels.height,
        rgba: new Uint8Array(pixels.data),
      });
    } catch {
      return null;
    }
  }, []);

  /* ── CR7 Cut 2: Circle It ring assist ──────────────────────────────────────
   *
   * One contiguous region, on purpose: CR7's whole contribution to this file is
   * two additive seams (cr7 § 8, negative ownership), and this is the second.
   * It arms the Lasso's ring mode, mounts the first-use candidate host, and
   * publishes exactly one thing — an ordinary live selection — and only from
   * the host's labelled press.
   */
  const creativeRegionPendingRef = useRef<{ document: EditorDocument; resolve: (points: readonly PointShape[] | null) => void } | null>(null);
  const requestCreativeRegion = useCallback((signal: AbortSignal): Promise<readonly PointShape[] | null> => {
    const document = useEditorStore.getState().document;
    if (!document || signal.aborted || circleItPendingRef.current) return Promise.resolve(null);
    creativeRegionPendingRef.current?.resolve(null);
    const editor = useEditorStore.getState();
    const previousTool = editor.activeTool;
    const previousLassoMode = editor.toolOptions.lassoMode;
    editor.setActiveTool('lasso');
    editor.updateToolOptions({ lassoMode: 'freehand' });
    return new Promise((resolve) => {
      const pending = { document, resolve: (points: readonly PointShape[] | null) => {
        signal.removeEventListener('abort', abort);
        const live = useEditorStore.getState();
        if (live.activeTool === 'lasso' && live.toolOptions.lassoMode === 'freehand') {
          live.updateToolOptions({ lassoMode: previousLassoMode }); live.setActiveTool(previousTool);
        }
        resolve(points);
      } };
      const abort = () => { if (creativeRegionPendingRef.current === pending) { creativeRegionPendingRef.current = null; setCircleItArmed(false); pending.resolve(null); } };
      creativeRegionPendingRef.current = pending;
      signal.addEventListener('abort', abort, { once: true });
      setCircleItArmed(true);
    });
  }, []);
  const circleItPendingRef = useRef<{
    readonly correlationId: string;
    readonly candidate: 'subject' | 'background' | 'skin' | 'sky-estimate';
    readonly resolve: (result: LocalSelectionCandidatePreviewResultV1) => void;
  } | null>(null);

  const clearCircleItRegion = useCallback(() => {
    setCircleItRegion(null);
  }, []);

  const disarmCircleIt = useCallback(() => {
    setCircleItArmed(false);
    setCircleItRegion(null);
    const pending = circleItPendingRef.current;
    circleItPendingRef.current = null;
    pending?.resolve({
      correlationId: pending.correlationId, status: 'cancelled',
      documentId: null, revision: null, generation: null, inspection: null,
    });
  }, []);

  /*
    CR6c / north-star § 11.39 — the ring's second door: the Lasso's own
    `Circle Region` tool option.

    The toggle is a mode, so the arming is a derivation rather than a second
    piece of state: the ring is armed while a caller has asked for one OR while
    the person has the Lasso set to `Circle Region`. There is exactly one armed
    flag, one staging branch, and one acceptance.
  */
  const circleItToolMode = toolOptions.lassoMode === 'ring-assist';
  const circleItToolRingRef = useRef(0);
  const circleItRing = useMemo(() => ({
    armed: circleItArmed || circleItToolMode,
    onRingStaged: (points: readonly PointShape[]) => {
      const creative = creativeRegionPendingRef.current;
      if (creative) {
        creativeRegionPendingRef.current = null;
        setCircleItArmed(false);
        creative.resolve(useEditorStore.getState().document === creative.document ? points : null);
        return;
      }
      const pending = circleItPendingRef.current;
      const currentDocument = useEditorStore.getState().document;
      // A ring drawn from the tool option has no awaiting caller — nobody
      // asked for a noun, the person chose a mode — so the request is optional
      // here where it used to be required. What is NOT optional is the
      // document: a ring over nothing stages nothing.
      if (!currentDocument) return;
      circleItPendingRef.current = null;
      setCircleItArmed(false);
      circleItToolRingRef.current += 1;
      setCircleItRegion(Object.freeze({
        document: currentDocument,
        // `subject` is the candidate the review OPENS on, and the review's own
        // radio group is what chooses among the four. It is a starting point,
        // never an answer: `Keep Ring Selection` needs no model at all.
        candidate: pending?.candidate ?? 'subject',
        correlationId: pending?.correlationId
          ?? `circle-region-tool-${String(circleItToolRingRef.current)}`,
        points,
        coverage: null,
        width: currentDocument.width,
        height: currentDocument.height,
        // An exact content key, not a hash: every coordinate the person drew.
        ringKey: points.map((point) => `${point.x},${point.y}`).join(';'),
      }));
      pending?.resolve({
        correlationId: pending.correlationId, status: 'shown',
        documentId: currentDocument.id, revision: currentDocument.revision,
        generation: canvasGenerationRef.current, inspection: null,
      });
    },
    onRingCleared: clearCircleItRegion,
    onRingCancelled: () => {
      const pending = creativeRegionPendingRef.current;
      creativeRegionPendingRef.current = null;
      if (pending) { setCircleItArmed(false); pending.resolve(null); }
    },
  }), [circleItArmed, circleItToolMode, clearCircleItRegion]);

  /**
   * One bounded readback, summarised into the two scopes CR7 reasons about.
   *
   * The production consumer of `agentSelectionInspectionPair.ts`, resolved by
   * dynamic import for the reason the comment at the head of this file gives
   * for its two neighbours: `src/ui/canvas/agent/` is agent-run traffic and
   * must stay out of the precached entry. An unavailable module reads as an
   * absent seam and the caller gets `null` — which its own preflight refuses.
   *
   * The complement arm is why the pair exists: "is there a subject here" is not
   * answerable from the selected side alone, and a noun offered over a document
   * nobody could read would be a promise about pixels nobody looked at.
   */
  const readCircleItInspectionPair = useCallback(async (): Promise<AgentSelectionInspectionPairV1 | null> => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    if (!compositor || !currentDocument) return null;
    try {
      const sampleModule = await resolveAgentInspectionSampleModule();
      if (!sampleModule) return null;
      const maxEdge = sampleModule.agentImageInspectionMaxEdge(currentDocument.width, currentDocument.height);
      if (maxEdge === null) return null;
      const pairModule = await import('./agent/agentSelectionInspectionPair').catch(() => null);
      if (!pairModule) return null;
      const live = useEditorStore.getState().document;
      if (live !== currentDocument) return null;
      const pixels = readPixelOnlyDocumentOutput(
        'agent-observation-preview',
        currentDocument,
        (target) => compositor.captureCompositeSample(target, maxEdge),
      );
      // The region under review, at the document grid. With no live selection
      // this is an empty plane, and the pair honestly reports "nothing selected
      // yet, and here is everything outside it".
      const approvedAlpha8 = new Uint8Array(currentDocument.width * currentDocument.height);
      const selection = currentDocument.selection;
      if (selection && selection.width === currentDocument.width && selection.height === currentDocument.height) {
        for (let index = 0; index < approvedAlpha8.length; index += 1) {
          approvedAlpha8[index] = Math.round(Math.min(1, Math.max(0, selection.data[index] ?? 0)) * 255);
        }
      }
      return pairModule.computeAgentSelectionInspectionPairV1({
        pixels,
        documentWidth: currentDocument.width,
        documentHeight: currentDocument.height,
        selectionWidth: currentDocument.width,
        selectionHeight: currentDocument.height,
        approvedAlpha8,
      });
    } catch {
      return null;
    }
  }, [resolveAgentInspectionSampleModule]);

  const requestLocalSelectionCandidatePreview = useCallback(
    (request: LocalSelectionCandidatePreviewRequestV1): Promise<LocalSelectionCandidatePreviewResultV1> => {
      const currentDocument = useEditorStore.getState().document;
      const unavailable: LocalSelectionCandidatePreviewResultV1 = {
        correlationId: request.correlationId, status: 'unavailable',
        documentId: null, revision: null, generation: null, inspection: null,
      };
      if (!compositorRef.current || !currentDocument) return Promise.resolve(unavailable);
      if (currentDocument.width * currentDocument.height > 16 * 1024 * 1024) return Promise.resolve(unavailable);
      if (request.signal.aborted) {
        return Promise.resolve({ ...unavailable, status: 'cancelled' });
      }
      // A superseded request never leaves its caller hanging.
      const superseded = circleItPendingRef.current;
      circleItPendingRef.current = null;
      superseded?.resolve({
        correlationId: superseded.correlationId, status: 'cancelled',
        documentId: null, revision: null, generation: null, inspection: null,
      });

      const bound = {
        correlationId: request.correlationId,
        documentId: currentDocument.id,
        revision: currentDocument.revision,
        generation: canvasGenerationRef.current,
        inspection: null,
      };

      if (request.region === 'inspect') {
        // Reads and reports. Mounts nothing, arms nothing, changes nothing.
        return readCircleItInspectionPair().then((inspection) => (
          request.signal.aborted
            ? { ...bound, status: 'cancelled' as const }
            : { ...bound, status: 'inspected' as const, inspection }
        ));
      }

      if (request.region === 'current-selection') {
        const selection = currentDocument.selection;
        if (!selection || selection.bounds === null) {
          setCircleItArmed(false);
          setCircleItRegion(null);
          return Promise.resolve({ ...bound, status: 'awaiting-region' as const });
        }
        setCircleItArmed(false);
        setCircleItRegion(Object.freeze({
          document: currentDocument,
          candidate: request.candidate,
          correlationId: request.correlationId,
          points: null,
          coverage: selection.data,
          width: selection.width,
          height: selection.height,
          ringKey: selection.id,
        }));
        request.signal.addEventListener('abort', disarmCircleIt, { once: true });
        return Promise.resolve({ ...bound, status: 'shown' as const });
      }

      setCircleItRegion(null);
      setCircleItArmed(true);
      request.signal.addEventListener('abort', disarmCircleIt, { once: true });
      return new Promise<LocalSelectionCandidatePreviewResultV1>((resolve) => {
        circleItPendingRef.current = { correlationId: request.correlationId, candidate: request.candidate, resolve };
        resolve({ ...bound, status: 'awaiting-region' as const });
      });
    },
    [disarmCircleIt, readCircleItInspectionPair],
  );

  /**
   * The one publish. It repeats the shipped local-selection publish contract:
   * refuse if the live document is not the one the region was reviewed over,
   * refuse while a tab transition is in flight, and otherwise combine with the
   * live selection under the options bar's mode as one named History entry.
   */
  const publishCircleItSelection = useCallback((selection: Selection, label: string): boolean => {
    const state = useEditorStore.getState();
    const live = state.document;
    if (!live || live !== circleItRegion?.document || live.width !== selection.width || live.height !== selection.height) {
      showToast('The document changed. Draw or review a fresh region.', 'info');
      return false;
    }
    const mode = state.toolOptions.selectionMode;
    try {
      state.assertDocumentTransitionIdle();
      state.applySelection(selection, mode, label);
    } catch {
      showToast(selectionApplyFailureMessage(useEditorStore.getState().document === live), 'error');
      return false;
    }
    setCircleItRegion(null);
    setCircleItArmed(false);
    const outcome = mode === 'add' ? 'added to the selection'
      : mode === 'subtract' ? 'subtracted from the selection'
        : mode === 'intersect' ? 'intersected with the selection'
          : 'applied as an editable selection';
    showDocumentEditSuccess(showToast, `${label} ${outcome}.`, state);
    return true;
  }, [circleItRegion, showToast]);
  /* ── end CR7 Cut 2 ─────────────────────────────────────────────────────── */

  const documentCloseReview = useOpenDocumentCloseLauncher({
    closeDocumentTab, editIsActive: guideWorkflowEditIsActive, nativeCloseDialogOpen,
  });
  const photographicMergeWorkIsAvailable = useCallback(
    (phase: 'review' | 'execution'): boolean =>
      !guideWorkflowEditIsActive()
      && !renderHaltedRef.current
      && !tabTransitionRef.current
      && !wholeLayerWorkerHostRef.current?.busy
      && contentAwareScaleOperationRef.current === null
      && deferHeavyWorkRef.current.size === (phase === 'execution' ? 1 : 0),
    [guideWorkflowEditIsActive, tabTransitionRef],
  );

  const previewSelectionOverlay = useCallback((selection: Selection | null, alone = false) => {
    setOverlayPreviewSelection(selection);
    setOverlayPreviewAlone(alone);
    dirtyRef.current = true;
  }, []);

  const {
    cropToSelection,
    flattenImage,
    mergeDown,
    captureLayerPhotographicMerge,
    runReviewedMultiLayerMerge,
    runMultiLayerMerge,
    stampVisible,
  } = useLayerMergeActions({
    commitCompletedDocumentResourceCommand,
    commitCropRef,
    compositorRef,
    deferHeavyWork,
    reviewedWorkIsAvailable: photographicMergeWorkIsAvailable,
    showToast,
  });

  // Route a `.gimpshoproj` portable project into the Library as a fresh Local
  // project — NEVER a document tab and NEVER the compositor. Parsing +
  // materialization live in the dynamic `projectArchive` chunk (design brief: the
  // archive codec is dynamic-import-only). The archive-bomb + manifest guards in
  // `openProjectArchive` throw on junk/oversized files, and `importProjectArchive`
  // registers no project until its metadata persists, so a failure surfaces as a
  // single error toast with no half-imported project. The archive is read one
  // entry at a time from the File, never whole. A clean import jumps the hub to
  // the imported project's detail view; running out of storage stops it with
  // everything written so far kept.
  const importProjectArchiveFile = useCallback(async (file: File): Promise<void> => {
    setArchiveImportProgress({ name: file.name, contents: [], done: 0, total: 0 });
    try {
      const [
        { openProjectArchive, importProjectArchive },
        { ingestFilesToProject, ingestSaveFailureSentence },
        { syncArchiveToSnapshot },
        { saveProjectDocumentSnapshotAtIdV1, discardFreshProjectDocumentSnapshotV1 },
        { saveRestoredProjectDetails },
        { backupContentsLines },
      ] =
        await Promise.all([
          import('@/lib/project/projectArchive'),
          import('@/lib/library/bulkIngest'),
          import('@/lib/library/syncArchive'),
          loadProjectDocuments(),
          import('@/ui/projects/projectBackupDetails'),
          import('@/ui/projects/projectBackupCopy'),
        ]);

      const opened = await openProjectArchive(file);
      const contents = backupContentsLines(opened.manifest);

      const result = await importProjectArchive(opened, {
        existingProjectNames: useLibraryStore.getState().projects.map((project) => project.name),
        createProject: async (input) => {
          const project = await useLibraryStore.getState().createProject(input.name);
          if (input.notes !== undefined) {
            await useLibraryStore.getState().setProjectNotes(project.id, input.notes);
          }
          if (input.colorTag !== undefined) {
            await useLibraryStore.getState().setProjectColor(project.id, input.colorTag);
          }
          return project;
        },
        saveDetails: saveRestoredProjectDetails,
        // Hiding the dialog clears the state, and progress never brings it back.
        onProgress: (done, total) => setArchiveImportProgress(shown => shown && { name: opened.manifest.project.name, contents, done, total }),
        addDocumentToProject: (projectId, ref) => useLibraryStore.getState().addDocumentToProject(projectId, ref),
        archiveToSnapshot: (archiveBytes) => syncArchiveToSnapshot(archiveBytes),
        // A fresh identity makes the snapshot reclaimable if its ref cannot be added.
        saveSnapshot: (snapshotInput) => saveProjectDocumentSnapshotAtIdV1(snapshotInput, createId('library-doc')),
        // The receipt object itself is the claim on the fresh snapshot, so it is passed through unchanged.
        discardSnapshot: async (saved) => {
          await discardFreshProjectDocumentSnapshotV1(saved as Parameters<typeof discardFreshProjectDocumentSnapshotV1>[0]);
        },
        storageFullSentence: ingestSaveFailureSentence,
        ingestFiles: (sources, projectId) =>
          ingestFilesToProject(sources, projectId, {
            addDocumentToProject: (targetId, ref) => useLibraryStore.getState().addDocumentToProject(targetId, ref),
          }),
      });

      openProjectHub({ section: 'projects', projectId: result.projectId });

      const importedName =
        useLibraryStore.getState().projects.find((project) => project.id === result.projectId)?.name
        ?? opened.manifest.project.name;
      setArchiveImportResult({
        added: result.added,
        projectId: result.projectId,
        projectName: importedName,
        details: result.details,
        skipped: result.skipped,
        stopped: result.storageFull !== undefined,
        sourceFile: file,
      });
      if (result.storageFull) {
        showToast(`${result.storageFull} Added ${result.added.toString()} of ${result.total.toString()} to “${importedName}”.`, 'error', {
          label: OPEN_PROJECTS_FOR_STORAGE,
          run: openProjectsForStorage,
        });
      }
    } catch {
      showToast(EDITOR_ERROR.importArchive, 'error');
    } finally {
      setArchiveImportProgress(null);
    }
  }, [showToast]);

  const deleteEmptyImportedProject = useCallback(async () => {
    if (!archiveImportResult) {
      return;
    }
    try {
      await useLibraryStore.getState().deleteProject(archiveImportResult.projectId);
      setConfirmDeleteEmptyImport(false);
      setArchiveImportResult(null);
      openProjectHub({ section: 'projects' });
      showToast('Empty imported project deleted.', 'info');
    } catch {
      showToast(EDITOR_ERROR.deleteImport, 'error');
    }
  }, [archiveImportResult, showToast]);

  const retryEmptyArchiveImport = useCallback(async () => {
    if (!archiveImportResult?.sourceFile) {
      return;
    }
    const { projectId, sourceFile } = archiveImportResult;
    setConfirmDeleteEmptyImport(false);
    setArchiveImportResult(null);
    try {
      await useLibraryStore.getState().deleteProject(projectId);
    } catch {
      /* best-effort cleanup before retry */
    }
    await importProjectArchiveFile(sourceFile);
  }, [archiveImportResult, importProjectArchiveFile]);

  const {
    captureLibrarySnapshot,
    handleCanvasDrop,
    openDocumentInTab,
    openFileByMode,
    openFileList,
    openFilePicker,
    openFolderPicker,
    openLibrarySnapshotInTab,
    openPickedFiles,
    openRecentEntry,
    // CR9 § 3A — one additive action: the exact-editable transient lease.
    withTransientLibrarySnapshotDocument,
  } = useDocumentIO({
    activeDocumentTabIdRef,
    assertSnapshotResourcePixels,
    compositorRef,
    documentTabsRef,
    fileInputRef,
    filePickerModeRef,
    importProjectArchiveFile,
    isOpenable: isOpenableFile,
    isOpenableName: isOpenableFileName,
    isPhotoshop: isPhotoshopFileCandidate,
    isProjectArchive: isProjectArchiveFileCandidate,
    librarySnapshotIdentityMatches,
    openImage: openImageInDocumentTab,
    openOpenRaster: openOpenRasterInDocumentTab,
    openPhotoshop: openPhotoshopInDocumentTab,
    openProject: openProjectInDocumentTab,
    documentFileHandlesRef,
    pendingHandlesRef,
    latestRecentCaptureTokensRef,
    activeRecentCaptureTokensRef,
    recentCapturePredecessorsRef,
    recentCaptureStatesRef,
    remapImportedProjectIds,
    runAsNewDocumentTab,
    withTransientDocumentLease,
    setLoadedDocument,
    showToast,
    snapshotRgbaToMask,
  });
  const projectSavePorts = useMemo(() => ({ captureLibrarySnapshot, snapshotComposite, showToast,
    saveProject: projectSaveFeedback.save, readProjectSaveDestination }),
  [captureLibrarySnapshot, snapshotComposite, showToast, projectSaveFeedback.save, readProjectSaveDestination]);
  const projectSaveReady = useCallback(() => !sourceDocumentEditIsActive() && !tabOperationBusyRef.current && deferHeavyWorkRef.current.size === 0,
    [sourceDocumentEditIsActive, tabOperationBusyRef]);
  saveLinkedProjectRef.current = (doc, link) => saveLinkedProjectDocument(doc, link, projectSavePorts, projectSaveReady);
  const requestDocumentSave = useCallback(() => saveCurrentDocument(projectSavePorts, projectSaveReady), [projectSavePorts, projectSaveReady]);
  saveCurrentDocumentRef.current = requestDocumentSave;
  const revertDocumentToSaved = useCallback(async () => {
    try {
      const { revertToSaved } = await import('./hooks/revertToSaved');
      await revertToSaved({ compositorRef, deferHeavyWork, editorReady: projectSaveReady,
        editIsActive: () => sourceDocumentEditIsActive() || tabOperationBusyRef.current, showToast });
    } catch { showToast(REVERT_COPY.failed, 'error'); }
  }, [compositorRef, deferHeavyWork, projectSaveReady, showToast, sourceDocumentEditIsActive, tabOperationBusyRef]);
  const handleWindowDrop = useCallback((event: DragEvent) => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    const handles = Array.from(event.dataTransfer?.items ?? [])
      .filter(item => item.kind === 'file')
      .map(item => getHandleFromDataTransferItem(item));
    void handleCanvasDrop(files, handles);
  }, [handleCanvasDrop]);
  const fileDrag = useWindowFileDrop(handleWindowDrop);
  useLaunchedFiles(openFileByMode, openFileList, showToast);
  const documentTabSummaries = documentTabs.map(toDocumentTabSummary);

  const readCreativeStudioEnvironment = useCallback(() => {
    try {
      const editor = useEditorStore.getState();
      const tabs = useDocumentTabsStore.getState();
      const activeTabId = tabs.activeTabId;
      const activeTab = activeTabId ? tabs.tabs.find((candidate) => candidate.id === activeTabId) ?? null : null;
      const compositor = compositorRef.current;
      editor.assertDocumentTransitionIdle();
      if (!editor.document || !editor.history || !editor.resourceBridge || !compositor || !activeTabId || !activeTab?.session
        || tabs.busy || tabs.transitioning || tabs.automationLease !== null || tabs.automationIsolation !== null
        || editor.automationDocumentIsolationActive || editor.automationIsolationQuarantine !== null
        || editor.studioPublicationTransitionQuarantine !== null || renderHaltedRef.current || compositor.isContextLost()
        || sourceDocumentEditIsActive()
        || activeTab.session.document !== editor.document || activeTab.session.history !== editor.history) return null;
      return Object.freeze({
        document: editor.document,
        history: editor.history,
        resourceBridge: editor.resourceBridge,
        compositor,
        activeTabId,
        documentReplacementEpoch: editor.documentReplacementEpoch,
        canvasGeneration: canvasGenerationRef.current,
      });
    } catch { return null; }
  }, [sourceDocumentEditIsActive]);

  const createCreativePartnerSession: NonNullable<AgentCanvasGatewayCommands['createCreativePartnerSession']> = useCallback(async (options) => {
    const [module, overlay] = await Promise.all([import('./agent/partner/creativePartnerCanvasHost'),
      import('@/ui/automation/agentRun/creative/partner/regions/RegionMaskOverlay')]);
    const token = {}; creativePartnerSessionTokenRef.current = token;
    setCreativePartnerRegionOverlay(() => overlay.RegionMaskOverlay);
    const session = module.createCreativePartnerCanvasSessionV1({
      deferPreparation: options?.deferPreparation,
      readEnvironment: () => {
        const live = readCreativeStudioEnvironment();
        return live ? { document: live.document, history: live.history, bridge: live.resourceBridge,
          renderer: live.compositor, documentEpoch: live.documentReplacementEpoch, contextGeneration: live.canvasGeneration } : null;
      },
      previewTransientDocument, previewTransientResources, awaitDisplayedTransientFrame,
      commitDocumentGeometry: executeManualDocumentGeometry,
      liveFrame: () => presentedTransientFrameRef.current,
      subscribeRuntimeInvalidation: listener => {
        const canvas = canvasRef.current;
        canvas?.addEventListener('webglcontextlost', listener);
        return () => canvas?.removeEventListener('webglcontextlost', listener);
      },
      requestRegion: requestCreativeRegion,
      previewRegion: selection => { if (creativePartnerSessionTokenRef.current === token) previewSelectionOverlay(selection); },
      reviewRegion: controller => { if (creativePartnerSessionTokenRef.current === token) setCreativePartnerRegionReview(controller); },
      markDirty: () => { dirtyRef.current = true; },
    });
    return { ...session, dispose() {
      session.dispose();
      if (creativePartnerSessionTokenRef.current !== token) return;
      creativePartnerSessionTokenRef.current = null;
      setCreativePartnerRegionReview(null);
    } };
  }, [readCreativeStudioEnvironment, previewTransientDocument, previewTransientResources, awaitDisplayedTransientFrame, executeManualDocumentGeometry, requestCreativeRegion, previewSelectionOverlay]);

  const navigateCreativePartnerRegion = useCallback((gesture: RegionNavigationGestureV1) => {
    if (gesture.phase === 'end') {
      pinchRef.current = null; touchPointersRef.current.clear(); touchGesturePointerIdsRef.current.clear(); return;
    }
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    for (const pointer of gesture.pointers) {
      touchPointersRef.current.set(pointer.pointerId, { x: pointer.clientX - bounds.left, y: pointer.clientY - bounds.top });
      touchGesturePointerIdsRef.current.add(pointer.pointerId);
    }
    if (gesture.phase === 'start') {
      const firstId = gesture.pointers[0]?.pointerId; const secondId = gesture.pointers[1]?.pointerId;
      if (firstId === undefined || secondId === undefined) return;
      const first = touchPointersRef.current.get(firstId)!; const second = touchPointersRef.current.get(secondId)!;
      const live = useEditorStore.getState().viewport;
      pinchRef.current = { pointerIds: [firstId, secondId], startZoom: live.zoom,
        startDistance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
        anchor: { x: ((first.x + second.x) * 0.5 - live.panX) / live.zoom,
          y: ((first.y + second.y) * 0.5 - live.panY) / live.zoom } };
      return;
    }
    const pinch = pinchRef.current;
    if (!pinch) return;
    const first = gesture.pointers.find(pointer => pointer.pointerId === pinch.pointerIds[0]);
    const second = gesture.pointers.find(pointer => pointer.pointerId === pinch.pointerIds[1]);
    if (first && second) setViewport(viewportForPinch(pinch,
      { x: first.clientX - bounds.left, y: first.clientY - bounds.top },
      { x: second.clientX - bounds.left, y: second.clientY - bounds.top }));
  }, [pinchRef, setViewport, touchGesturePointerIdsRef, touchPointersRef]);

  const createCreativeStudioReview: AgentCanvasGatewayCommands['createCreativeStudioReview'] = useCallback(async (input) => {
    try {
      const studio = await loadCreativeStudioCanvasArtifacts();
      return await studio.createCreativeStudioCanvasArtifactReviewV1({ readEnvironment: readCreativeStudioEnvironment }, input);
    } catch { return Object.freeze({ code: 'source-unavailable' as const }); }
  }, [readCreativeStudioEnvironment]);
  const markCreativeStudioPreviewPresented: AgentCanvasGatewayCommands['markCreativeStudioPreviewPresented'] = useCallback(async (handle, candidateDigest, observation) => {
    try { return (await loadCreativeStudioCanvasArtifacts()).markCreativeStudioCanvasPreviewPresentedV1(handle, candidateDigest, observation); } catch { return false; }
  }, []);
  const markCreativeStudioEvidencePresented: AgentCanvasGatewayCommands['markCreativeStudioEvidencePresented'] = useCallback(async (handle, candidateDigest, evidenceDigest) => {
    try { return (await loadCreativeStudioCanvasArtifacts()).markCreativeStudioCanvasEvidencePresentedV1(handle, candidateDigest, evidenceDigest); } catch { return false; }
  }, []);
  const approveCreativeStudioReview: AgentCanvasGatewayCommands['approveCreativeStudioReview'] = useCallback(async (handle, candidateDigest, rationale) => {
    try { return await (await loadCreativeStudioCanvasArtifacts()).approveCreativeStudioCanvasReviewV1(handle, candidateDigest, rationale); } catch { return Object.freeze({ code: 'invalid-review' as const }); }
  }, []);
  const publishCreativeStudioSelection: AgentCanvasGatewayCommands['publishCreativeStudioSelection'] = useCallback(async (intent, options) => {
    try {
      return await (await loadCreativeStudioCanvasArtifacts()).publishCreativeStudioCanvasSelectionV1({
        intent,
        dependencies: { readEnvironment: readCreativeStudioEnvironment },
        documentFileHandles: documentFileHandlesRef.current,
        documentFileHandleDocuments: documentFileHandleDocumentsRef.current,
        signal: options?.signal,
      });
    } catch {
      return Object.freeze(Object.assign(Object.create(null), { code: 'publication-failed' as const, intentRetained: false as const }));
    }
  }, [readCreativeStudioEnvironment]);
  const releaseCreativeStudioReview: AgentCanvasGatewayCommands['releaseCreativeStudioReview'] = useCallback(async (handle) => {
    try { return (await loadCreativeStudioCanvasArtifacts()).releaseCreativeStudioCanvasReviewV1(handle); } catch { return false; }
  }, []);

  const cropPreviewEntry = useCropPreviewEntry({
    document,
    state: canvasInteractionState,
    containerRef,
    canvasRef,
    compositorRef,
    completionRef: cropPreviewCompletionRef,
    otherWorkIsActive: () => sourceDocumentDraftIsActive()
      || renderHaltedRef.current || deferHeavyWorkRef.current.size > 0
      || !!wholeLayerWorkerHostRef.current?.busy || contentAwareScaleOperationRef.current !== null
      || layerBlendPreviewRef.current !== null || lookPresetPreviewRef.current !== null
      || transientDocumentPreviewRef.current !== null || effectSoloPreviewRef.current !== null
      || historyScrubPreviewRef.current !== null,
    showToast,
  });

  useAgentCanvasGateway({
    activeDocumentTabId,
    documentTabs,
    documentTabsBusy,
    creativeStudioRendererGeneration: canvasGeneration,
    renderPrecision,
    register: setCanvasActions,
    publishView: publishCanvasActionsView,
    commands: {
      ensureRendererReady,
      isCanvasEditActive: guideWorkflowEditIsActive,
      reviewOpenDocumentClose: documentCloseReview.reviewOpenDocumentClose,
      createCreativePartnerSession,
      createCreativeStudioReview,
      markCreativeStudioPreviewPresented,
      markCreativeStudioEvidencePresented,
      approveCreativeStudioReview,
      publishCreativeStudioSelection,
      releaseCreativeStudioReview,
      prepareAskSetPaging,
      previewAskSetLook: async (document, look, mode) => {
        const renderer = compositorRef.current;
        if (!renderer) throw new Error('Renderer unavailable');
        const { previewAskSetLook } = await import('./agent/partner/askSetPreview');
        const { hydrateDocumentResources, pageInactiveDocument, acquireDocumentResourceVisit } = await import('./hooks/documentTabPaging');
        const release = await acquireDocumentResourceVisit(renderer);
        if (tabTransitionRef.current || useEditorStore.getState().automationDocumentIsolationActive) {
          release();
          throw new Error('The photo preview waits for the document change.');
        }
        let result;
        try {
          await hydrateDocumentResources(renderer, document);
          result = previewAskSetLook(renderer, document, look, mode);
        } finally {
          try { await pageInactiveDocument(renderer, document); }
          finally { try { await refreshPagedTabBytes(); } finally { release(); } }
        }
        if (!('before' in result)) throw new Error('Preview unavailable');
        return result;
      },
      captureAskSetReference: async document => {
        const renderer = compositorRef.current;
        if (!renderer) throw new Error('Renderer unavailable');
        const { previewAskSetLook } = await import('./agent/partner/askSetPreview');
        const result = previewAskSetLook(renderer, document);
        if ('before' in result) throw new Error('Statistics unavailable');
        return result;
      },
      sampleAskSetDocument: async (document, maxEdge = 768) => {
        const renderer = compositorRef.current;
        if (!renderer) throw new Error('Renderer unavailable');
        const { sampleAskSetDocumentPixels } = await import('./agent/partner/askSetFullSizeKeep');
        const { hydrateDocumentResources, pageInactiveDocument, acquireDocumentResourceVisit } = await import('./hooks/documentTabPaging');
        const release = await acquireDocumentResourceVisit(renderer);
        try {
          await hydrateDocumentResources(renderer, document);
          return sampleAskSetDocumentPixels(renderer, document, maxEdge);
        } finally {
          try { await pageInactiveDocument(renderer, document); }
          finally { try { await refreshPagedTabBytes(); } finally { release(); } }
        }
      },
      projectMethodRenderer: () => {
        const renderer = compositorRef.current;
        return renderer ? {
          uploadAndVerifyPixelsToLayerChecked: (...args) => renderer.uploadAndVerifyPixelsToLayerChecked(...args),
          disposeLayerResource: id => renderer.disposeLayerResource(id),
          invalidate: () => renderer.invalidate(),
          uploadMaskDataTopDown: (id, width, height, data) => renderer.uploadMaskDataTopDown(id, width, height, data),
          readCompositePixelsSrgb: document => renderer.readCompositePixelsSrgb(document),
          readEarlierCompositePixelsSrgb: document => renderer.readEarlierCompositePixelsSrgb(document),
          maxTextureSize: renderer.caps.maxTextureSize,
        } : null;
      },
      applyAskSetFullSize: async request => {
        const renderer = compositorRef.current;
        if (!renderer) throw new Error('Renderer unavailable');
        const { applyAskSetFullSizeToActiveDocument } = await import('./agent/partner/askSetFullSizeKeep');
        return applyAskSetFullSizeToActiveDocument(renderer, request);
      },
      inspectAskSetFullSize: async (document, request, maxEdge) => {
        const renderer = compositorRef.current;
        if (!renderer) throw new Error('Renderer unavailable');
        const { renderAskSetInspectionPair } = await import('./agent/partner/askSetFullSizeKeep');
        const { hydrateDocumentResources, pageInactiveDocument, acquireDocumentResourceVisit } = await import('./hooks/documentTabPaging');
        const release = await acquireDocumentResourceVisit(renderer);
        try {
          await hydrateDocumentResources(renderer, document);
          return await renderAskSetInspectionPair(renderer, document, request, maxEdge);
        } finally {
          try { await pageInactiveDocument(renderer, document); }
          finally { try { await refreshPagedTabBytes(); } finally { release(); } }
        }
      },
      switchDocumentTab,
      closeDocumentTab,
      reviewRecoveryCheckpoints: recoveryReview.review,
      startCropPreview: cropPreviewEntry.start,
      editActiveTextOnCanvas,
      hasInlineTextDraft,
      updateInlineTextStyle: inlineTextBox.changeLayout,
      focusInlineText,
      openSelectionRefinement: selectionRefinement.open,
      openFilePicker,
      openNewDocumentSetup,
      placeFilePicker,
      replaceContentsFilePicker,
      editSmartObjectContents: () => void editSmartObjectContents(),
      commitSmartObjectContents,
      openImageFile: openImageInDocumentTab,
      withTransientImageDocument,
      withRevertedDocumentState,
      openFileByMode,
      openGeneralImageCollectionLearningSource,
      openGeneralImageCollectionIndividualSource,
      openGeneralImageCollectionRevisionSource,
      openFileList,
      openFolderPicker,
      openDocumentInTab,
      duplicateDocumentTab,
      captureLibrarySnapshot,
      openLibrarySnapshotInTab,
      withTransientLibrarySnapshotDocument,
      openProjectFile: openProjectInDocumentTab,
      openOpenRasterFile: openOpenRasterInDocumentTab,
      openPhotoshopFile: openPhotoshopInDocumentTab,
      createNewDocument: createNewDocumentInTab,
      createSample: createSampleInTab,
      saveProject: projectSaveFeedback.save,
      canSaveCurrentDocumentInHub,
      saveCurrentDocument: requestDocumentSave,
      revertToSaved: revertDocumentToSaved,
      leaveEditorForProjectHub,
      readProjectSaveDestination,
      readProjectSaveAttempt: projectSaveFeedback.readAttempt,
      exportOpenRaster,
      exportFlattenedOpenRaster,
      exportPhotoshop,
      exportComposite,
      exportCompositeWithMetadata,
      deepColorExportAvailable,
      readExportPreviewPixels,
      prepareReviewedExport,
      downloadPreparedExport,
      discardPreparedExport,
      placeDocumentCompositeCopy,
      generalImage,
      snapshotComposite,
      captureHistoryThumbnail,
      previewHistorySnapshot,
      inspectImage,
      capturePrivateCheckpointBaseline,
      diffPrivateCheckpoint,
      releasePrivateCheckpointBaseline,
      quickExportPng,
      copyCompositeToClipboard,
      cutPixelsToClipboard,
      pasteImageFromClipboard,
      resizeCanvas: resizeCanvasAction,
      resizeCanvasWithFill,
      trimCanvas,
      scaleImage,
      contentAwareScale,
      contentAwareFill,
      contentAwareFillReviewedMask,
      opaqueCoverReviewedMask,
      regionalGaussianBlurReviewedMask,
      regionalGaussianBlurApprovedMask,
      smoothFill,
      redEyeRemoval,
      ...wholeLayerFilterActions,
      isolateSubject: async (options, executionAuthority) => {
        const { isolateRecipeSubject } = await import('./pixelOps/recipeSubjectCutout');
        return isolateRecipeSubject(() => compositorRef.current, options, executionAuthority);
      },
      matchColorToBelow,
      openMatchColorReference,
      extractImagePalette,
      captureImagePalette,
      previewLayerBlendMode,
      previewLookPreset,
      previewEffectSolo,
      previewTransientDocument,
      previewTransientResources,
      awaitDisplayedTransientFrame,
      inspectDisplayedTransientFrame,
      sampleMergedPixels,
      sampleActiveLayerPixels,
      readActiveLayerPixels,
      computeColorRangeSelectionAsync,
      openLocalSegmentationSelection,
      openBackgroundReplacement,
      addContactShadow,
      openSamSelection,
      requestLocalSelectionCandidatePreview,
      previewSelectionOverlay,
      cropToSelection,
      stampVisible,
      flattenImage,
      mergeDown,
      runMultiLayerMerge,
      captureLayerPhotographicMerge,
      runReviewedMultiLayerMerge,
      showToast,
      fitToWindow,
      actualSize,
      beginAnnotationPlacement,
      beginPixelProvenanceInspection,
    },
  });

  const straightPaintGesture = useStraightPaintGesture({
    enabled: drawsStraightLines(activeTool)
      && !hubOpen && !annotationPlacementActive && !pixelProvenancePlacementActive && !creativePartnerRegionReview
      && !historyScrubPreview && !transientDocumentPreviewState && !lookPresetPreviewState
      && !effectSoloPreviewState,
    containerRef,
    spacePressedRef: canvasInteractionState.spacePressedRef,
    tabOperationBusyRef,
  });
  const zoomRegionGesture = useZoomRegionGesture({
    enabled: activeTool === 'zoom' && !hubOpen && !annotationPlacementActive
      && !pixelProvenancePlacementActive && !creativePartnerRegionReview,
    containerRef,
    tabOperationBusyRef,
  });
  // The canvas interaction opens images only for Cmd/Ctrl+V; a pasted image has no file to reopen.
  const openPastedImageInDocumentTab = useCallback(
    (file: File, mode?: FilePickerMode) => openImageInDocumentTab(file, mode, { recordRecent: false }),
    [openImageInDocumentTab],
  );
  const canvasInteractionHandlers = useCanvasInteraction({
    askSpotPointActive,
    markAskSpot: point => {
      const renderer = compositorRef.current;
      return markAskSpot(point, renderer ? {
        renderer, preview: previewTransientDocument,
        awaitDisplayed: (owner, lease) => awaitDisplayedTransientFrame(owner, lease).then(Boolean),
      } : null);
    },
    straightPaintGesture: straightPaintGesture.gesture,
    zoomRegionGesture: zoomRegionGesture.gesture,
    activeEditTarget,
    activeRasterLayer,
    activeTool,
    addGuide,
    applySelection,
    backgroundColor,
    beginInlineTextEdit,
    beginInlineTextPlacement: inlineTextBox.beginPlacement,
    beginWandBusyOverlay,
    circleItRing,
    commitCompletedResourceCommand,
    commitDocumentChange,
    executeManualDocumentGeometry,
    commitInlineTextEdit,
    compositorRef,
    containerRef,
    cropPreviewCompletionRef,
    deleteGuide,
    dirtyRef,
    document,
    foregroundColor,
    inlineTextEdit,
    moveGuide,
    openImageInDocumentTab: openPastedImageInDocumentTab,
    presentPaintFrameNow,
    previewDocument,
    previewSelectionOverlay,
    recordPickedColor,
    resolveWandWorkerHost,
    schedulePaintFrameFlush,
    selectionSourceCacheRef,
    setBackgroundColor,
    setCursor,
    setForegroundColor,
    setViewport,
    showGuides,
    showRulers,
    showToast,
    showZoomReadout,
    snapToGuides,
    state: canvasInteractionState,
    tabOperationBusyRef,
    toolOptions,
    viewport,
    zoomAtPoint,
  });
  const {
    cancelPaintGesture,
    clearHealEdgeReadout,
    clearPointerCursor,
    commitCrop,
    cursorClass,
    endPointer,
    gradientControls,
    gradientLine,
    healEdgeReadoutRef,
    onCanvasClick,
    onCanvasContextMenu,
    onCanvasDoubleClick,
    onPointerDown,
    onPointerMove,
    pickerLoupeRef,
    pressBlock,
    pressBlockReadoutRef,
    updateCropPreviewRect,
  } = canvasInteractionHandlers;
  const canvasPointerBoundary = useCanvasPointerBoundary();
  const handleCanvasPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!canvasPointerBoundary.ownsPointerEvent(event)) return;
    // A lost, restoring or failed display shows no photo. A press on that
    // blank surface must not move, paint or pick what the person cannot see.
    if (canvasPressIsBlockedByDisplay(engineError !== null, contextRestorePendingRef.current)) {
      event.preventDefault();
      return;
    }
    // Under a Keep's presentation hold the photo on screen is a frozen draft frame, not the document a press would edit.
    if (canvasPresentationHeld()) {
      event.preventDefault();
      return;
    }
    if (document && shouldEvaluatePixelProvenance(pixelProvenancePlacementActive, 'down', event.button)) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - bounds.left - viewport.panX) / viewport.zoom;
      const y = (event.clientY - bounds.top - viewport.panY) / viewport.zoom;
      event.preventDefault();
      event.stopPropagation();
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= document.width || y >= document.height) {
        return;
      }
      setPixelProvenancePlacementActive(false);
      inspectPixelProvenanceAt(document, x, y);
      return;
    }

    if (annotationPlacementActive && document && event.button === 0) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - bounds.left - viewport.panX) / viewport.zoom;
      const y = (event.clientY - bounds.top - viewport.panY) / viewport.zoom;

      if (x >= 0 && x <= document.width && y >= 0 && y <= document.height) {
        const annotationId = addAnnotation(x, y);

        if (annotationId) {
          event.preventDefault();
          event.stopPropagation();
          setAnnotationPlacementActive(false);
          setOpenAnnotationId(annotationId);
          return;
        }
      }
    }

    onPointerDown(event);
    if (
      dirtyRef.current
      && (canvasInteractionState.strokeRef.current !== null || canvasInteractionState.cloneRef.current !== null)
    ) {
      renderNowRef.current?.(performance.now());
    }
  }, [addAnnotation, annotationPlacementActive, canvasInteractionState.cloneRef, canvasInteractionState.strokeRef, canvasPointerBoundary, document, engineError, inspectPixelProvenanceAt, onPointerDown, pixelProvenancePlacementActive, viewport]);
  const rulersShown = Boolean(document) && showRulers;
  const horizontalRulerTicks = useRulerTicks(rulersShown, document?.width ?? 0, canvasSize.width, viewport.panX, viewport.zoom);
  const verticalRulerTicks = useRulerTicks(rulersShown, document?.height ?? 0, canvasSize.height, viewport.panY, viewport.zoom);
  const selectionBounds = document?.selection?.bounds ?? null;
  const selectionIsEmpty = Boolean(document?.selection) && selectionBounds === null;
  const selectionHudClass = `absolute ${showRulers ? 'left-10' : 'left-3'} z-20 flex flex-wrap items-center gap-1 rounded-floating border border-border floating-material p-1 shadow-xl shadow-black/20
    ${CANVAS_BOTTOM_STACKED_INSET_CLASS} ${showRulers ? 'max-w-[calc(100%-9.25rem-28px)]' : SELECTION_HUD_JOBS_CLEARANCE_CLASS}
    ${experienceMode === 'essentials'
      ? `[:not(:has(>[data-ask-draft-bar]))>&]:top-14 [:not(:has(>[data-ask-draft-bar]))>&]:bottom-auto ${showRulers ? '[:not(:has(>[data-ask-draft-bar]))>&]:max-w-[calc(100%-52px)]' : '[:not(:has(>[data-ask-draft-bar]))>&]:max-w-[calc(100%-24px)]'}`
      : ''}`;
  const selectedGuide = document?.guides.find((guide) => guide.id === selectedGuideId) ?? null;
  /*
    A guide's live region carries the MOVE, never the identity.

    Focusing the strip is what selects the guide, so a region keyed off the
    selection repeated the button's own name the instant it was read — and that
    name is twenty-five words of instruction manual, so holding Arrow to nudge
    replayed the manual once per keypress with the one fact that changed
    arriving last. The name and the description already say what a guide is and
    which keys move it; this says only where it went.

    Rounded positions are compared because the sentence prints a rounded pixel:
    two sub-pixel commits that render the same number must not re-announce.
  */
  const announcedGuideRef = useRef<{ id: string; position: number } | null>(null);
  const [guideMoveAnnouncement, setGuideMoveAnnouncement] = useState('');
  useEffect(() => {
    if (!selectedGuide) {
      announcedGuideRef.current = null;
      setGuideMoveAnnouncement('');
      return;
    }

    const position = Math.round(selectedGuide.position);
    const announced = announcedGuideRef.current;

    if (!announced || announced.id !== selectedGuide.id) {
      // Arrival, not movement: the button's name is being read right now.
      announcedGuideRef.current = { id: selectedGuide.id, position };
      setGuideMoveAnnouncement('');
      return;
    }

    if (announced.position !== position) {
      announcedGuideRef.current = { id: selectedGuide.id, position };
      setGuideMoveAnnouncement(guidePositionAnnouncement(selectedGuide));
    }
  }, [selectedGuide]);
  const hasDocument = Boolean(document);
  const comparisonSummary = effectComparisonSummary(document);
  const comparisonActive = compareEffectsEnabled || compareEffectsPeek;
  const comparisonMode = compareEffectsPeek ? 'peek' : compareEffectsEnabled ? 'split' : 'off';
  const lookPresetPreviewVisible = lookPresetPreviewState !== null && !compareEffectsPeek;
  const lookPresetPreviewNodeLabel = lookPresetPreviewState
    ? lookPresetPreviewState.nodeCount.toString() + (lookPresetPreviewState.nodeCount === 1 ? ' effect' : ' effects')
    : '';
  const effectSoloPreviewVisible = effectSoloPreviewState !== null
    && !compareEffectsPeek
    && canvasSize.width >= 220;
  const effectSoloPreviewHudCopy = effectSoloPreviewState
    ? 'Soloing ' + effectSoloPreviewState.nodeLabel
      + (effectSoloPreviewState.targetWasEnabled ? '' : ' · temporarily enabled')
      + (compareEffectsEnabled ? ' · After side' : '')
      + ' · 1 of ' + countNoun(effectSoloPreviewState.totalNodeCount, 'effect')
    : '';
  const comparisonGeometry = comparisonActive
    ? effectComparisonVisibleGeometry(document, viewport, canvasSize, compareEffectsPeek ? 1 : compareEffectsSplit,
        showRulers ? { left: RULER_LEFT_WIDTH, top: RULER_TOP_HEIGHT } : undefined)
    : null;
  useCanvasFitInsets(containerRef);

  const comparisonValueText = effectComparisonSliderValueText(compareEffectsSplit);
  const recentPreview = recentFiles.slice(0, 12);
  const emptyNewMeta = emptyCanvasActionMeta('new');
  const emptyOpenMeta = emptyCanvasActionMeta('open');
  const emptyPasteMeta = emptyCanvasActionMeta('paste');
  const emptySampleMeta = emptyCanvasActionMeta('sample');
  const sampleTourItems = emptyCanvasSampleTourItems();
  const dropOverlayMeta = emptyCanvasDropOverlayMeta(hasDocument && !hubOpen, fileDrag);
  const inlineTextLayer = inlineTextEdit
    ? inlineTextEdit.newLayer ?? document?.layers.find((layer) => layer.id === inlineTextEdit.layerId && layer.text) ?? null
    : null;
  const inlineTextOrigin = inlineTextLayer && inlineTextEdit
    ? sourceToDocumentPoint(inlineTextLayer, inlineTextLayer.text?.boxWidth
      ? { x: inlineTextLayer.text.x, y: inlineTextLayer.text.y }
      : { x: inlineTextEdit.bounds.x, y: inlineTextEdit.bounds.y })
    : null;
  const inlineTextScreenOrigin = inlineTextOrigin
    ? {
        x: viewport.panX + inlineTextOrigin.x * viewport.zoom,
        y: viewport.panY + inlineTextOrigin.y * viewport.zoom,
      }
    : null;
  const inlineTextLiveBounds = useMemo(() => inlineTextEdit
    ? inlineTextDraftBounds(inlineTextEdit.currentText, inlineTextEdit.bounds, inlineTextLayer?.text)
    : null, [inlineTextEdit, inlineTextLayer?.text]);
  const inlineTextScreenBounds = inlineTextLayer?.text && inlineTextLiveBounds
    ? (() => {
        const { x, y, w, h } = inlineTextLiveBounds;
        const points = [
          { x, y }, { x: x + w, y }, { x, y: y + h }, { x: x + w, y: y + h },
        ].map((point) => sourceToDocumentPoint(inlineTextLayer, point));
        const screenPoints = points.map((point) => ({
          x: viewport.panX + point.x * viewport.zoom,
          y: viewport.panY + point.y * viewport.zoom,
        }));
        return {
          bottom: Math.max(...screenPoints.map((point) => point.y)),
          left: Math.min(...screenPoints.map((point) => point.x)),
          right: Math.max(...screenPoints.map((point) => point.x)),
          top: Math.min(...screenPoints.map((point) => point.y)),
        };
      })()
    : null;
  const enginePanel = engineError ? engineErrorPresentation(engineError.kind) : null;
  const penCursorState = interaction?.type !== 'pen' ? null
    : interaction.drag ? 'bending'
      : penCloseCue(interaction.anchors, interaction.cursor, viewport.zoom) ? 'closing' : null;
  const previousInteractionRef = useRef(interaction);
  useEffect(() => {
    const prev = previousInteractionRef.current;
    previousInteractionRef.current = interaction;
    const overlayOnly = (item: typeof interaction) => (
      item === null || item.type === 'marquee' || item.type === 'lasso' || item.type === 'magneticLasso'
    );
    if (!overlayOnly(prev) || !overlayOnly(interaction)) {
      dirtyRef.current = true;
    }
  }, [interaction]);
  const cropPreview = interaction?.type === 'crop' && document && !hubOpen
    ? (() => {
        // The strip is seated with the Crop tool, so a first box can show its
        // live size while it is drawn. During a redraw the fields keep the box
        // being replaced until the new rectangle has area.
        const redrawBase = interaction.drag?.kind === 'draw' && rectHasArea(interaction.drag.baseRect) ? interaction.drag.baseRect : null;
        const rect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false);
        if (rectHasArea(rect)) return { ...interaction, rect };
        return redrawBase ? { ...interaction, rect: redrawBase } : null;
      })()
    : null;
  const inlineTextActionsPosition = inlineTextScreenBounds
    ? (() => {
        const actionWidth = inlineTextActionsSize.width;
        const actionHeight = inlineTextActionsSize.height;
        const editorTop = inlineTextScreenBounds.top;
        const editorBottom = inlineTextScreenBounds.bottom;
        const fitsBelow = editorBottom + 8 + actionHeight <= canvasSize.height - 6;
        return {
          x: clampNumber(inlineTextScreenBounds.left, 6, Math.max(6, canvasSize.width - actionWidth - 6)),
          y: clampNumber(fitsBelow ? editorBottom + 8 : editorTop - actionHeight - 8, 6, Math.max(6, canvasSize.height - actionHeight - 6)),
        };
      })()
    : null;
  const PixelProvenanceInspector = pixelProvenanceInspector;
  const PerfHud = perfHud;
  const notificationCenterMounted = shouldMountNotificationCenter(toasts, notificationHistory);
  // The strip is an in-flow row above the canvas, and a view that still follows
  // its box re-fits when that box changes. Seating the row with the Crop tool,
  // not with the first box, keeps the canvas still under a crop drag.
  const cropStripSeated = cropPreview !== null || (activeTool === 'crop' && document !== null && !hubOpen);
  return <>
    {cropStripSeated && document ? (
      <Suspense fallback={null}><CropActionStrip
        canvasFocusRef={containerRef}
        documentSize={document}
        idle={!cropPreview}
        angle={cropPreview?.angle}
        constrain={cropPreview ? cropPreview.constrain !== false : useCropSession.getState().constrain}
        drawing={cropPreview?.drawHorizon}
        onAngleChange={(angle) => {
          if (!cropPreviewEntry.current()) return;
          setInteraction(current => current?.type === 'crop' ? { ...current, angle } : current);
          dirtyRef.current = true;
        }}
        onConstrainChange={(constrain) => {
          useCropSession.setState({ constrain });
          if (cropPreviewEntry.current()) setInteraction(current => current?.type === 'crop' ? { ...current, constrain } : current);
        }}
        onTurning={(turning) => {
          setInteraction(current => current?.type === 'crop' && (current.turning ?? false) !== turning ? { ...current, turning } : current);
        }}
        onDrawHorizon={() => {
          if (cropPreviewEntry.current()) setInteraction(current => current?.type === 'crop' ? { ...current, drawHorizon: !current.drawHorizon } : current);
          containerRef.current?.focus({ preventScroll: true });
        }}
        onAuto={async () => {
          const source = useEditorStore.getState().document;
          const original = interactionRef.current;
          if (!source || original?.type !== 'crop' || !cropPreviewEntry.current()) return null;
          const { proposeStraighten } = await import('@/tools/autoStraighten');
          if (useEditorStore.getState().document !== source || interactionRef.current !== original || !cropPreviewEntry.current()) return null;
          const proposal = proposeStraightenForDocument(source, shown => {
            const sample = compositorRef.current?.captureCompositeSample(shown, 384);
            dirtyRef.current = true;
            return sample ? proposeStraighten(sample) : null;
          });
          if (proposal) setInteraction(current => current === original ? { ...original, angle: proposal.angle } : current);
          return proposal !== null;
        }}
        onApply={(rect) => {
          if (!cropPreviewEntry.current()) return false;
          if (interactionRef.current?.type !== 'crop') return false;
          commitCrop(rect, { angle: interactionRef.current.angle, constrain: interactionRef.current.constrain });
          return interactionRef.current === null;
        }}
        onCancel={() => {
          if (interactionRef.current?.type !== 'crop') return false;
          interactionRef.current = null;
          setInteraction(null);
          return true;
        }}
        onRectChange={(rect, edge) => {
          if (cropPreviewEntry.current()) updateCropPreviewRect(rect, edge);
        }}
        rect={cropPreview?.rect ?? { x: 0, y: 0, w: document.width, h: document.height }}
        completionRef={cropPreviewCompletionRef}
      /></Suspense>
    ) : null}
    <EditorNotice>
      {showPerfHud && perfHudUnavailable ? (
        <div className={EDITOR_NOTICE_CLASS + ' border-warn-border bg-warn-surface'} role="status">
          <span className={EDITOR_NOTICE_MESSAGE_CLASS}>Performance diagnostics could not load. Check your connection and try again.</span>
          <button className={QUIET_ACTION_CLASS} onClick={() => { setPerfHudUnavailable(false); setPerfHudAttempt((attempt) => attempt + 1); }} type="button">Try Again</button>
        </div>
      ) : null}
      {transientDocumentPreviewState ? (
        <div
          aria-hidden="true"
          className={EDITOR_NOTICE_CLASS + ' border-ask bg-ask-muted'}
          data-transient-document-preview-chip="true"
        >
          <AskMark size={14} tone="ask" />
          <span className="min-w-0 truncate">{transientDocumentPreviewState.visualLabel}</span>
        </div>
      ) : null}
      {lookPresetPreviewVisible && lookPresetPreviewState ? (
        <div
          aria-hidden="true"
          className={EDITOR_NOTICE_CLASS + ' border-accent-muted bg-panel'}
          data-look-preview-hud="true"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
          <span className="min-w-0 truncate">
            Previewing {lookPresetPreviewState.presetLabel} · {lookPresetPreviewNodeLabel}
          </span>
        </div>
      ) : null}
      {effectSoloPreviewVisible && effectSoloPreviewState ? (
        <div
          aria-hidden="true"
          className={EDITOR_NOTICE_CLASS + ' border-accent-muted bg-panel'}
          data-effect-solo-hud="true"
        >
          <Eye className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
          <span className="min-w-0 truncate">{effectSoloPreviewHudCopy}</span>
        </div>
      ) : null}
      {maskViewOpen ? <Suspense fallback={null}><MaskViewNotice document={document} /></Suspense> : null}
      {pixelProvenanceResult ? (
        pixelProvenanceInspectorUnavailable ? (
          <div className={EDITOR_NOTICE_CLASS + ' border-warn-border bg-warn-surface'} role="status">
            <span className={EDITOR_NOTICE_MESSAGE_CLASS}>Pixel provenance could not load. Your document is still open. Check your connection, then open it again.</span>
            <button className={QUIET_ACTION_CLASS} onClick={() => setPixelProvenanceResult(null)} type="button">Dismiss</button>
          </div>
        ) : PixelProvenanceInspector ? (
          <PixelProvenanceInspector
            onOpenChange={(open) => {
              if (!open) setPixelProvenanceResult(null);
            }}
            result={pixelProvenanceResult}
          />
        ) : (
          <div className={EDITOR_NOTICE_CLASS + ' wait-quiet border-border bg-panel-raised'} role="status">
            Loading pixel provenance inspector…
          </div>
        )
      ) : null}
      {/* On the Hub, its own whole-window overlay says what a drop does. */}
      {fileDrag && !hubOpen ? (
        <div
          aria-label={dropOverlayMeta.ariaLabel}
          className={EDITOR_NOTICE_CLASS + ' border-dashed border-accent bg-panel font-medium'}
          role="status"
        >
          {dropOverlayMeta.label}
        </div>
      ) : null}
      {busyLabel ? (
        <div className={EDITOR_NOTICE_CLASS + ' wait-quiet border-border bg-panel font-medium'}>
          <span aria-hidden="true" className="inline-flex shrink-0"><BusyMark size={14} /></span>
          <span className={EDITOR_NOTICE_MESSAGE_CLASS}>{busyWorkAnnouncement(busyLabel)}</span>
          <WaitLine long={WAITING_COPY.longWork} />
          {/* Only work that cooperates with Cancel exposes the control. */}
          {cancellableBusyWork && cancellableBusyWork.label === busyLabel ? (
            <button
              aria-keyshortcuts="Escape"
              aria-label={cancellableBusyWork.label === contentAwareScaleBusyLabel ? contentAwareScaleCancelLabel : cancelBusyWorkLabel(cancellableBusyWork.label)}
              className="btn btn-quiet focus-ring mo-press pointer-events-auto h-8 rounded shrink-0 bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
              onClick={cancellableBusyWork.cancel}
              type="button"
            >
              {contentAwareScaleCancelButtonText}
            </button>
          ) : null}
        </div>
      ) : null}
      {/*
        The canvas's busy channel, mounted whether or not the editor is working.
        A live region created together with its text is announced by nothing, so
        this one is present and empty at rest and the arrival of a label is the
        content change a screen reader reads. `aria-busy` on the workspace is
        the machine-readable half of the same fact.
      */}
      <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {busyLabel ? busyWorkAnnouncement(busyLabel) : ''}
      </span>
      {/*
        One panel, two meanings. A lost or restoring context is a wait the
        browser is expected to end on its own, so it takes the busy overlay's
        spinner and a status region; only a real verdict keeps the danger frame
        and `role="alert"`. Reload is offered in every state — it is the only
        way out of a wait that never ends — but it headlines only a verdict.
      */}
      {engineError && enginePanel ? (
        <div
          role={enginePanel.tone === 'wait' ? 'status' : 'alert'}
          aria-live={enginePanel.tone === 'wait' ? 'polite' : undefined}
          className={EDITOR_NOTICE_CLASS + ' bg-panel ' + (enginePanel.tone === 'wait' ? 'border-border' : 'border-danger')}
        >
          {enginePanel.tone === 'wait' ? (
            <span aria-hidden="true" className="inline-flex shrink-0"><BusyMark size={14} /></span>
          ) : null}
          <p className={EDITOR_NOTICE_MESSAGE_CLASS + ' focus-ring whitespace-pre-line'} tabIndex={0}>{engineError.body}</p>
          <button
            className={enginePanel.reload === 'primary'
              ? 'btn btn-solid focus-ring mo-press pointer-events-auto inline-flex min-h-8 shrink-0 items-center justify-center rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11'
              : QUIET_ACTION_CLASS}
            onClick={() => window.location.reload()}
            type="button"
          >
            Reload
          </button>
        </div>
      ) : null}
      <CanvasZoomReadout controllerRef={zoomReadoutControllerRef} />
    </EditorNotice>
    <input
      accept={OPEN_FILE_INPUT_ACCEPT}
      className="hidden"
      multiple
      onChange={(event) => {
        const mode = filePickerModeRef.current;
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';

        void openPickedFiles(files, mode);
      }}
      ref={fileInputRef}
      type="file"
    />
    <section
      aria-busy={busyLabel !== null}
      aria-describedby="canvas-guide-instructions canvas-zoom-region-instructions canvas-straight-paint-instructions"
      aria-label="Canvas workspace"
      className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-canvas ${hubOpen ? 'invisible' : ''} ${annotationPlacementActive || pixelProvenancePlacementActive ? 'cursor-crosshair' : cursorClass}`}
      data-effect-comparison-active={comparisonActive ? 'true' : 'false'}
      data-effect-comparison-mode={comparisonMode}
      data-effect-comparison-split={compareEffectsSplit.toFixed(2)}
      data-look-preview-active={lookPresetPreviewState ? 'true' : 'false'}
      data-look-preview-preset={lookPresetPreviewState?.presetId}
      data-transient-document-preview-active={transientDocumentPreviewState ? 'true' : undefined}
      data-effect-solo-active={effectSoloPreviewState ? 'true' : 'false'}
      data-effect-solo-layer={effectSoloPreviewState?.layerId}
      data-effect-solo-node={effectSoloPreviewState?.nodeId}
      data-history-scrub-active={historyScrubPreview ? 'true' : 'false'}
      data-wand-preview-active={wandPreviewSelection?.bounds ? 'true' : 'false'}
      data-wand-preview-bounds={wandPreviewSelection?.bounds
        ? [wandPreviewSelection.bounds.x, wandPreviewSelection.bounds.y, wandPreviewSelection.bounds.w, wandPreviewSelection.bounds.h].join(',')
        : undefined}
      id="canvas-workspace"
      style={{ cursor: annotationPlacementActive || pixelProvenancePlacementActive
        ? canvasCursor('cursor-crosshair', { tool: null })
        : canvasCursor(cursorClass, { tool: activeTool, pen: penCursorState }) }}
      tabIndex={-1}
      onClick={(event) => { if (isCanvasToolTarget(event)) onCanvasClick(event); }}
      onContextMenu={(event) => { if (isCanvasToolTarget(event)) onCanvasContextMenu(event); }}
      onDoubleClick={(event) => { if (isCanvasToolTarget(event)) onCanvasDoubleClick(event); }}
      onDrop={(event) => {
        event.preventDefault();
        handleWindowDrop(event.nativeEvent);
      }}
      onPointerCancel={(event) => { if (canvasPointerBoundary.ownsPointerEvent(event)) endPointer(event); }}
      onLostPointerCapture={(event) => {
        if (!canvasPointerBoundary.ownsPointerEvent(event)) return;
        zoomRegionGesture.gesture.cancel(event.pointerId);
        if (event.target === event.currentTarget) cancelPaintGesture(event.pointerId);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          if (event.relatedTarget === null) straightPaintGesture.gesture.retire();
          else straightPaintGesture.gesture.leave();
        }
      }}
      onKeyUp={(event) => {
        if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          straightPaintGesture.gesture.shift(event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey);
        }
      }}
      onPointerDownCapture={canvasPointerBoundary.onPointerDownCapture}
      onPointerDown={handleCanvasPointerDown}
      onPointerLeave={clearPointerCursor}
      onPointerMove={(event) => {
        if (canvasPointerBoundary.ownsPointerEvent(event)) onPointerMove(event);
        else {
          clearHealEdgeReadout();
          if (pressBlockReadoutRef.current) pressBlockReadoutRef.current.hidden = true;
          if (pickerLoupeRef.current) pickerLoupeRef.current.hidden = true;
        }
      }}
      onPointerUp={(event) => { if (canvasPointerBoundary.ownsPointerEvent(event)) endPointer(event); }}
      ref={containerRef}
    >
      {CreativePartnerRegionOverlay && creativePartnerRegionReview ? <div className="pointer-events-none absolute inset-0 z-[14]" data-creative-partner-region-overlay="true"><CreativePartnerRegionOverlay
        alpha8={null} width={creativePartnerRegionReview.getView().width} height={creativePartnerRegionReview.getView().height}
        controller={creativePartnerRegionReview} viewport={viewport} onNavigationGesture={navigateCreativePartnerRegion} /></div> : null}
      <p className="sr-only" id="canvas-guide-instructions">
        {CANVAS_GUIDE_INSTRUCTIONS}
      </p>
      <div aria-live="polite" className="sr-only">
        {guideMoveAnnouncement}
      </div>
      <div aria-live="polite" className="sr-only">
        {comparisonActive
          ? compareEffectsPeek
            ? adjustmentBefore ? ADJUSTMENT_BEFORE_COPY.selectedStatus(adjustmentBefore.label)
              : 'Showing Before. Release Backslash to return to After. ' + comparisonSummary.scope
            : 'Before and After comparison active. ' + comparisonSummary.scope
          : ''}
      </div>
      {/*
        The transient-canvas-preview channel. It is the same persistent region
        the Look preview has always used, generalized: only one speculative
        source can hold the canvas at a time, so only one of these sentences
        can be true, and the count of always-mounted announcement channels
        stays at exactly five. The sequence counter distinguishes two identical
        transitions without a synchronous clear-then-set React could batch away.
      */}
      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {lookPresetPreviewVisible && lookPresetPreviewState
          ? 'Previewing ' + lookPresetPreviewState.presetLabel + '. '
            + lookPresetPreviewNodeLabel + '. Enter or Space applies. Esc restores.'
          : transientDocumentPreviewAnnouncement}
      </div>
      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {effectSoloAnnouncement}
      </div>
      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {historyScrubPreview ? 'Previewing history step: ' + historyScrubPreview.label + '. Release or move focus away to restore the current canvas.' : ''}
      </div>
      <canvas
        className="absolute inset-0 h-full w-full"
        data-canvas-tool-surface="true"
        data-effect-comparison-active={comparisonActive ? 'true' : 'false'}
        data-effect-solo-active={effectSoloPreviewState ? 'true' : 'false'}
        key={`webgl-canvas-${canvasGeneration.toString()}`}
        ref={canvasRef}
      />
      {!hubOpen && document && hubOpenTransitionFrame ? (
        <img
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[1] select-none"
          data-hub-open-preview="true"
          draggable={false}
          src={hubOpenTransitionFrame.src}
          style={{
            left: hubOpenTransitionFrame.viewport?.panX ?? viewport.panX,
            top: hubOpenTransitionFrame.viewport?.panY ?? viewport.panY,
            width: (hubOpenTransitionFrame.width || document.width) * (hubOpenTransitionFrame.viewport?.zoom ?? viewport.zoom),
            height: (hubOpenTransitionFrame.height || document.height) * (hubOpenTransitionFrame.viewport?.zoom ?? viewport.zoom),
          }}
        />
      ) : null}
      {historyScrubPreview ? (
        <img
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[4] h-full w-full object-contain bg-canvas opacity-100 transition-opacity duration-150 ease-pro motion-reduce:transition-none"
          data-history-scrub-preview="true"
          src={historyScrubPreview.dataUrl}
        />
      ) : null}
      <canvas className="pointer-events-none absolute inset-0 z-[5] h-full w-full" data-testid="canvas-overlay" ref={overlayRef} />
      <ZoomRegionOverlay preview={zoomRegionGesture.preview} viewport={viewport}
        instructionsVisible={!hubOpen && activeTool === 'zoom'} />
      <StraightPaintPreview preview={straightPaintGesture.preview} viewport={viewport}
        instructionsVisible={!hubOpen && drawsStraightLines(activeTool)} />
      {document && gradientLine && !hubOpen ? (
        <Suspense fallback={null}><GradientLineOverlayLazy
          backgroundColor={backgroundColor}
          controls={gradientControls}
          foregroundColor={foregroundColor}
          line={gradientLine}
          onBackgroundColor={activeEditTarget?.kind === 'mask' ? undefined : (color) => setBackgroundColor(color, false)}
          onForegroundColor={activeEditTarget?.kind === 'mask' ? undefined : (color) => setForegroundColor(color, false)}
          onStops={(gradientStops) => useEditorStore.getState().updateToolOptions({ gradientStops })}
          options={toolOptions}
          viewport={viewport}
        /></Suspense>
      ) : null}
      {document && showAnnotations ? (
        <Suspense fallback={null}><AnnotationOverlayLazy
          annotations={document.annotations}
          canvasSize={canvasSize}
          onClose={() => setOpenAnnotationId(null)}
          onDelete={(annotationId) => {
            deleteAnnotation(annotationId);
            setOpenAnnotationId((current) => current === annotationId ? null : current);
          }}
          onMove={moveAnnotation}
          onOpen={setOpenAnnotationId}
          onTextChange={updateAnnotationText}
          openAnnotationId={openAnnotationId}
          viewport={viewport}
          // Its own onClose only folds the open note, which would leave a broken overlay in place.
          onLoadClose={() => useEditorStore.getState().toggleAnnotations()}
        /></Suspense>
      ) : null}
      {inlineTextLayer?.text && inlineTextEdit && inlineTextScreenOrigin ? (
        <div
          className="absolute z-[26]"
          data-inline-text-editor="true"
          onPointerDown={(event) => event.stopPropagation()}
          style={{
            left: 0,
            top: 0,
          }}
        >
          <InlineTextInput
            ariaLabel={inlineTextEdit.newLayer ? textPlacementCopy.placeOnCanvas : textPlacementCopy.editLayerOnCanvas(inlineTextLayer.name)}
            initialSelection={inlineTextEdit.initialSelection}
            inputRef={inlineTextAreaRef}
            key={inlineTextEdit.layerId + ':' + inlineTextEditVersion}
            onCancel={cancelInlineTextEdit}
            onCommit={commitInlineTextEdit}
            onCompositionLifecycle={handleInlineTextComposition}
            onHistoryIntent={inlineTextBox.stepHistory}
            onInputMutation={applyInlineTextMutation}
            onInputRejected={rejectInlineTextInput}
            onToggleStyle={inlineTextBox.toggleStyle}
            origin={inlineTextScreenOrigin}
            restoreSelection={inlineTextEdit.restoreSelection}
            value={inlineTextEdit.draft}
          >
            <Suspense fallback={null}>
              <InlineTextEditorPlaneLazy
                onLoadClose={cancelInlineTextEdit}
                containerRef={containerRef}
                controlsHost={inlineTextBoxControlsRef}
                fallbackHeight={inlineTextEdit.bounds.h}
                layer={inlineTextLayer}
                onLayoutChange={inlineTextBox.changeLayout}
                openedAt={inlineTextEdit.openedAt}
                text={inlineTextEdit.currentText}
                value={inlineTextEdit.draft}
                viewport={viewport}
              />
            </Suspense>
          </InlineTextInput>
          <div aria-label={inlineTextStripCopy.label} className="flex w-max items-center gap-3 whitespace-nowrap rounded-floating bg-panel p-1.5 pl-3 shadow-xl shadow-black/30 ring-1 ring-inset ring-border" role="group" ref={inlineTextActionsRef} style={{ left: inlineTextActionsPosition?.x, position: 'absolute', top: inlineTextActionsPosition?.y }}>
            <span className="text-[11px] text-muted">{inlineTextEditorKeyHint}</span>
            {/* The box controls sit before Cancel, so Apply is always the last thing in the strip. */}
            <span className="flex items-center gap-1.5">
              <span className="contents" ref={inlineTextBoxControlsRef} />
              <button
                className={QUIET_ACTION_CLASS}
                onClick={cancelInlineTextEdit}
                type="button"
              >
                {inlineTextStripCopy.cancel}
              </button>
              <button
                className="btn btn-solid focus-ring mo-press inline-flex min-h-8 items-center justify-center rounded border border-action-border bg-action px-2.5 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11"
                onClick={commitInlineTextEdit}
                type="button"
              >
                {inlineTextStripCopy.apply}
              </button>
            </span>
          </div>
        </div>
      ) : null}
      {/*
        Mounted unconditionally rather than behind `layerPicker`: the menu's
        close lifecycle — Radix's own dismissal, then the focus handoff back to
        the canvas — has to run on the render where `picker` becomes null, which
        an unmount would skip.
      */}
      <LayerPickerMenu
        getCommands={commandRegistry.getCommands}
        layers={document?.layers ?? EMPTY_LAYER_PICKER_LAYERS}
        onClose={layerPickerHandlers.onClose}
        onRunCommand={layerPickerHandlers.onRunCommand}
        onSelectLayer={layerPickerHandlers.onSelectLayer}
        openerRef={containerRef}
        picker={document && !hubOpen ? layerPicker : null}
      />
      {transientDocumentPreviewState && document ? (() => {
        const previewDoc = transientDocumentPreviewRef.current?.previewDocument ?? document;
        const dimsChanged = previewDoc.width !== document.width || previewDoc.height !== document.height;
        const outlineZoom = dimsChanged
          ? Math.min(viewport.zoom, Math.max(0.05, (canvasSize.width - 48) / Math.max(1, previewDoc.width)), Math.max(0.05, (canvasSize.height - 48) / Math.max(1, previewDoc.height)))
          : viewport.zoom;
        const outlineLeft = dimsChanged ? viewport.panX + (document.width * viewport.zoom - previewDoc.width * outlineZoom) / 2 : viewport.panX;
        const outlineTop = dimsChanged ? viewport.panY + (document.height * viewport.zoom - previewDoc.height * outlineZoom) / 2 : viewport.panY;
        return <div aria-hidden="true" data-ask-draft-outline="true"
          className="pointer-events-none absolute z-[9] hidden border border-graph-neutral [:has(>[data-ask-draft-bar])>&]:block"
          style={{ left: outlineLeft, top: outlineTop, width: previewDoc.width * outlineZoom, height: previewDoc.height * outlineZoom }} />;
      })() : null}
      {document && showGuides ? document.guides.map((guide) => {
        const position = guideDraft?.guideId === guide.id ? guideDraft.position : guide.position;
        const documentLeft = viewport.panX;
        const documentTop = viewport.panY;
        const documentRight = documentLeft + document.width * viewport.zoom;
        const documentBottom = documentTop + document.height * viewport.zoom;
        const crossStart = guide.orientation === 'vertical'
          ? Math.max(0, documentTop)
          : Math.max(0, documentLeft);
        const crossEnd = guide.orientation === 'vertical'
          ? Math.min(canvasSize.height, documentBottom)
          : Math.min(canvasSize.width, documentRight);

        if (crossEnd <= crossStart) {
          return null;
        }

        const screenPosition = (guide.orientation === 'vertical' ? viewport.panX : viewport.panY) + position * viewport.zoom;
        const vertical = guide.orientation === 'vertical';

        return (
          <button
            aria-describedby="canvas-guide-instructions"
            aria-keyshortcuts={vertical ? 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Delete' : 'ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown Delete'}
            aria-label={guideAccessibleLabel({ ...guide, position })}
            // `focus-ring`, not `outline-none`: the strip is transparent and sized
            // to the snap threshold, and once focused it owns Arrow, Shift+Arrow,
            // Delete and Escape from any tool. Suppressing the outline left the
            // only keyboard target on the canvas with nothing to show for focus.
            // A layer dragged across a guide keeps the move cursor: the strips step aside while the canvas is pressed.
            className={vertical
              ? 'focus-ring absolute z-[8] cursor-ew-resize border-0 bg-transparent p-0 [:active>&:not(:active)]:!pointer-events-none'
              : 'focus-ring absolute z-[8] cursor-ns-resize border-0 bg-transparent p-0 [:active>&:not(:active)]:!pointer-events-none'}
            data-canvas-guide-id={guide.id}
            key={guide.id}
            onBlur={() => setSelectedGuideId((current) => (current === guide.id ? null : current))}
            onFocus={() => setSelectedGuideId(guide.id)}
            style={vertical
              ? { cursor: canvasCursor('cursor-ew-resize', { tool: null }), height: crossEnd - crossStart, left: screenPosition - DEFAULT_GUIDE_SNAP_THRESHOLD_PX, pointerEvents: activeTool === 'move' ? 'auto' : 'none', top: crossStart, width: DEFAULT_GUIDE_SNAP_THRESHOLD_PX * 2 }
              : { cursor: canvasCursor('cursor-ns-resize', { tool: null }), height: DEFAULT_GUIDE_SNAP_THRESHOLD_PX * 2, left: crossStart, pointerEvents: activeTool === 'move' ? 'auto' : 'none', top: screenPosition - DEFAULT_GUIDE_SNAP_THRESHOLD_PX, width: crossEnd - crossStart }}
            title={guideTooltip({ ...guide, position })}
            type="button"
          />
        );
      }) : null}
      {compareEffectsPeek && comparisonGeometry ? (
        <BeforePill
          className="z-[12] max-w-[calc(100%-24px)] truncate"
          detail={adjustmentBefore ? ADJUSTMENT_BEFORE_COPY.selectedDetail(adjustmentBefore.label) : undefined}
          style={{ left: comparisonGeometry.visibleDocumentRect.left + 8, top: comparisonGeometry.visibleDocumentRect.top + 8 }}
        />
      ) : null}
      {compareEffectsEnabled && !compareEffectsPeek && comparisonGeometry ? (
        <>
          {comparisonGeometry.beforeRect.width >= 72 ? (
            <BeforePill
              className="z-[12]"
              style={{
                left: comparisonGeometry.beforeRect.left + 8,
                top: comparisonGeometry.visibleDocumentRect.top + 8,
              }}
            />
          ) : null}
          {comparisonGeometry.afterRect.width >= 72 ? (
            <BeforePill
              className="z-[12]"
              side="after"
              style={{
                right: canvasSize.width - comparisonGeometry.afterRect.right + 8,
                top: comparisonGeometry.visibleDocumentRect.top + 8,
              }}
            />
          ) : null}
          <div
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Home End Escape"
              aria-label={comparisonGeometry.divider.visible
                ? 'Before and After divider'
                : 'Before and After divider, outside the visible document'}
              aria-orientation="horizontal"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={Math.round(compareEffectsSplit * 100)}
              aria-valuetext={comparisonValueText}
              className="group absolute z-[13] w-9 -translate-x-1/2 touch-none cursor-ew-resize outline-none"
              data-effect-comparison-divider={comparisonGeometry.divider.visible ? 'ready' : 'offscreen'}
              onDoubleClick={(event) => {
                event.stopPropagation();
                setCompareEffectsSplit(0.5);
              }}
              onKeyDown={(event) => {
                if (event.code === 'Backslash' && !event.shiftKey && !event.repeat) {
                  restoreComparisonDividerFocusRef.current = true;
                }

                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  setCompareEffectsPeek(false);
                  setCompareEffectsEnabled(false);
                  return;
                }

                const nextSplit = effectComparisonSplitFromKey(compareEffectsSplit, event.key, event.shiftKey);

                if (nextSplit !== null) {
                  event.preventDefault();
                  event.stopPropagation();
                  setCompareEffectsSplit(nextSplit);
                }
              }}
              onPointerCancel={(event) => {
                event.stopPropagation();
                if (comparisonDividerPointerIdRef.current === event.pointerId) {
                  comparisonDividerPointerIdRef.current = null;
                }
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                const activePointerId = comparisonDividerPointerIdRef.current;
                // A remounted divider cannot receive the old capture event, so stale ownership expires here.
                if (activePointerId !== null && !event.currentTarget.hasPointerCapture(activePointerId)) {
                  comparisonDividerPointerIdRef.current = null;
                }
                if (event.button !== 0 || !event.isPrimary || comparisonDividerPointerIdRef.current !== null) {
                  if (comparisonDividerPointerIdRef.current !== event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  return;
                }
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                comparisonDividerPointerIdRef.current = event.pointerId;
                updateEffectComparisonSplitFromClientX(event.clientX);
              }}
              onPointerMove={(event) => {
                event.stopPropagation();
                if (comparisonDividerPointerIdRef.current === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
                  updateEffectComparisonSplitFromClientX(event.clientX);
                }
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                if (comparisonDividerPointerIdRef.current === event.pointerId) {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    updateEffectComparisonSplitFromClientX(event.clientX);
                  }
                  comparisonDividerPointerIdRef.current = null;
                }
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onLostPointerCapture={(event) => {
                event.stopPropagation();
                if (comparisonDividerPointerIdRef.current === event.pointerId) {
                  comparisonDividerPointerIdRef.current = null;
                }
              }}
              role="slider"
              ref={comparisonDividerRef}
              style={{
                height: comparisonGeometry.divider.height,
                left: comparisonGeometry.divider.visible
                  ? comparisonGeometry.divider.x
                  : comparisonGeometry.beforeRect.right,
                top: comparisonGeometry.divider.top,
              }}
              tabIndex={0}
              title={comparisonGeometry.divider.visible
                ? 'Drag to compare. Arrow keys move 1%; Shift moves 10%; double-click resets.'
                : 'The divider is outside the visible document. Use Arrow keys or drag this edge handle to bring it back.'}
            >
              {comparisonGeometry.divider.visible ? (
                <>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 bg-black/60" />
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white" />
                </>
              ) : null}
              <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 flex h-8 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded border border-strong bg-panel text-primary shadow-lg shadow-black/40 transition-[border-color,box-shadow] duration-150 ease-pro group-focus-visible:ring-2 group-focus-visible:ring-accent-hover group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-app">
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            </div>
        </>
      ) : null}
      {showPerfHud && !perfHudUnavailable ? (
        PerfHud ? <PerfHud /> : <div aria-live="polite" className="sr-only">Loading performance diagnostics…</div>
      ) : null}
      {document && showRulers ? (
        <RulerOverlay
          canvasHeight={canvasSize.height}
          canvasWidth={canvasSize.width}
          dpr={canvasSize.dpr}
          horizontalTicks={horizontalRulerTicks}
          verticalTicks={verticalRulerTicks}
        />
      ) : null}
      {archiveImportProgress ? <Suspense fallback={null}><ProjectRestoreProgressDialogLazy progress={archiveImportProgress} onHide={() => setArchiveImportProgress(null)} /></Suspense> : null}
      {archiveImportResult && archiveImportResult.added > 0 ? (
        <Suspense fallback={<DialogWait name="the import result" shape={{ widthClass: 'w-[min(32rem,calc(100vw-2rem))]', title: null }} onClose={() => setArchiveImportResult(null)} />}><ProjectRestoreResultDialogLazy
          onClose={() => setArchiveImportResult(null)}
          result={{ ...archiveImportResult, stopped: archiveImportResult.stopped === true }}
        /></Suspense>
      ) : null}
      {archiveImportResult && archiveImportResult.added === 0 ? (
        <Dialog
          description="No documents could be added. The empty Local project was preserved so you can inspect its metadata or recover the source files."
          descriptionClassName="rounded bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary"
          onOpenChange={(open) => {
            if (!open) {
              setArchiveImportResult(null);
            }
          }}
          open
          role="alertdialog"
          title="Import Added No Documents"
        >
          <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded bg-control-fill p-2" aria-label="Skipped documents">
            {archiveImportResult.skipped.map((item, index) => (
              <li className="rounded bg-panel px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
                <p className="truncate font-medium text-primary">{item.title}</p>
                <p className="mt-0.5 text-secondary">{item.reason}</p>
              </li>
            ))}
          </ul>
          <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setArchiveImportResult(null)} type="button">
              Open Empty Project
            </button>
            <button className={`focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`} onClick={() => setConfirmDeleteEmptyImport(true)} type="button">
              Delete Empty Project
            </button>
            {archiveImportResult.sourceFile ? (
              <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => void retryEmptyArchiveImport()} type="button">
                Retry Import
              </button>
            ) : null}
          </div>
        </Dialog>
      ) : null}
      {archiveImportResult ? (
        <ConfirmDialog
          body={`Delete empty project “${archiveImportResult.projectName}”? This cannot be undone.`}
          confirmLabel="Delete Empty Project"
          onConfirm={() => void deleteEmptyImportedProject()}
          onOpenChange={setConfirmDeleteEmptyImport}
          open={confirmDeleteEmptyImport}
          title="Delete Empty Project"
        />
      ) : null}
      {recoveryReview.open ? <Suspense fallback={null}><RecoveryReviewDialog open phase={recoveryReview.phase} rows={recoveryReview.rows}
        restoreBatch={recoveryReview.restoreBatch} onStopRestore={recoveryReview.stopRestore}
        inventory={recoveryReview.inventory} onRefresh={recoveryReview.refresh}
        notice={recoveryReview.notice} onClose={recoveryReview.close} onRestore={recoveryReview.restore}
        onSelectionChange={recoveryReview.select} onRestoreSelected={recoveryReview.restoreSelected}
        deletion={recoveryReview.deletion} onReviewDeletion={recoveryReview.reviewDeletion}
        onLeaveDeletion={recoveryReview.leaveDeletion} onConfirmDeletion={recoveryReview.confirmDeletion}
        onReviewAllDeletion={recoveryReview.reviewAllDeletion} /></Suspense> : null}
      {geometryBusyWork ? <Suspense fallback={null}><GeometryProgressDialog work={geometryBusyWork} /></Suspense> : null}
      {/*
        Corner ownership (keep new widgets a deliberate choice). The bottom-right
        is a FOUR-seat stack — the view bar above, this bell, the Jobs launcher,
        the contextual suggestion strip — and every seat is the one below it plus
        a control and its air, so a widget added without a seat lands on another
        one. That arithmetic was prose in four files and was wrong once; it is
        now `overlay/canvasCornerSeats.ts`, with a test that each seat clears the
        control below it in both pointer tiers. Add a widget here only with a
        seat from that module. The bottom-LEFT is a separate stack (the selection
        HUD above).
      */}
      {notificationCenterMounted ? <NotificationCenterHost
        active={toasts}
        activeDocumentId={document?.id ?? null}
        history={notificationHistory}
        historyVisible={!hubOpen}
        onClearHistory={clearNotificationHistory}
        onDismiss={dismissNotification}
      /> : null}
      {/*
        CR8 Cut B — the editor coach.

        It mounts only while the session retains an explicitly selected keyless
        run source (§2.1 constraint 1: never inferred from a missing key, an
        absent companion, a transport failure, or a default), so a provider seat
        renders byte-identically to before this lane. The surface renders
        nothing at all until the controller has a measured sentence.
      */}
      {editorCoachEligible ? <Suspense fallback={null}><EditorGuardSurfaceLazy
        observation={editorGuardObservation}
        ports={editorGuardPorts}
      /></Suspense> : null}
      <div
        className="pointer-events-none absolute z-page w-32 rounded border border-border bg-panel px-2 py-1 text-center text-[12px] leading-4 text-primary shadow-lg"
        data-heal-edge-readout
        hidden
        ref={healEdgeReadoutRef}
      />
      {/* Placed beside the pointer by `placePressBlockReadout`; the key replays the fade per reason. */}
      <div
        className="pointer-events-none absolute left-0 top-0 z-page animate-fade-in whitespace-nowrap will-change-transform rounded border border-border bg-panel px-2 py-1 text-[11px] text-primary shadow-lg"
        data-press-block={pressBlock?.kind}
        hidden
        key={pressBlock?.kind ?? 'none'}
        ref={pressBlockReadoutRef}
      >
        {pressBlock?.reason}
      </div>
      {/* The Color Picker's loupe: magnified pixels inside a ring, the colour a click picks above
          the one it replaces. `useCanvasInteraction` fills and places it outside React. A fixed box
          on its own compositor layer: a new colour relayouts only the loupe, and following the
          pointer composites instead of repainting the canvas area. */}
      <div
        aria-hidden="true"
        className="numeric pointer-events-none absolute left-0 top-0 z-page [&:not([hidden])]:flex h-[156px] w-[124px] flex-col items-center gap-1.5 whitespace-nowrap rounded-floating border border-hairline bg-panel p-2 text-[11px] leading-[14px] text-primary shadow-floating will-change-transform [contain:strict]"
        data-picker-loupe=""
        hidden
        ref={pickerLoupeRef}
      >
        <div className="relative h-[106px] w-[106px] shrink-0 overflow-hidden rounded-full">
          <span className="absolute inset-x-0 top-0 h-1/2" data-picker-loupe-swatch="" />
          <span className="absolute inset-x-0 bottom-0 h-1/2" data-picker-loupe-before="" />
          <canvas
            className="absolute left-[9px] top-[9px] h-[88px] w-[88px] rounded-full bg-panel"
            data-picker-loupe-grid=""
            height={PICKER_LOUPE_CANVAS_SIZE}
            width={PICKER_LOUPE_CANVAS_SIZE}
          />
          {/* A white or black half of the ring would melt into the plate without an edge of its own. */}
          <span className="absolute inset-0 rounded-full border border-strong" />
        </div>
        <div className="flex flex-col items-center">
          <span className="font-medium" data-picker-loupe-hex="" />
          <span className="text-secondary" data-picker-loupe-rgb="" />
        </div>
      </div>
      {document && transformingSelection ? (
        <Suspense fallback={null}><TransformSelection barClassName={selectionHudClass} spacePressedRef={canvasInteractionState.spacePressedRef} /></Suspense>
      ) : null}
      {document && (selectionBounds || selectionIsEmpty) && !transformingSelection ? (
        <div
          className={selectionHudClass}
          data-selection-hud={selectionIsEmpty ? 'empty' : 'active'}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className={`flex min-h-7 ${selectionBounds ? '' : 'min-w-[min(12rem,100%)]'} flex-auto items-center gap-2 rounded bg-input px-2 text-[12px]`}>
            <span className="shrink-0 text-muted">Selection</span>
            <span className="numeric min-w-0 break-words text-secondary" role={selectionIsEmpty ? 'status' : undefined}>
              {selectionBounds
                ? selectionHudSummary(selectionBounds, document.selection?.feather ?? 0, quickMaskActive || selectionHasOutline(document.selection))
                : selectionHudEmptySummary()}
            </span>
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1">
            {selectionBounds ? (
              <Tooltip content={selectionHudActionTooltip('fit')} side="top">
                <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('fit')} onClick={fitSelectionFromHud} size="sm">
                  <Scan aria-hidden="true" className="h-3.5 w-3.5" />
                </IconButton>
              </Tooltip>
            ) : null}
            <Tooltip content={selectionHudActionTooltip('deselect', SHORTCUTS.selectNone)} side="top">
              <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('deselect')} onClick={selectNone} size="sm">
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            </Tooltip>
            <Tooltip content={selectionHudActionTooltip('invert', SHORTCUTS.selectInvert)} side="top">
              <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('invert')} onClick={invertSelection} size="sm">
                <Blend aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            </Tooltip>
            {selectionBounds ? (
              <button
                className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
                onClick={() => void copyCompositeToClipboard(undefined, 'selection')}
                type="button"
              >
                <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                {selectionHudActionLabel('copy')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {selectionRefinement.view ? <Suspense fallback={null}><SelectionRefinementMount workflow={selectionRefinement} /></Suspense> : null}
      {subjectSelection.review ? (
        <Suspense fallback={null}>
          <SubjectPartsReview {...subjectSelection.review} choose={subjectSelection.choose} keep={subjectSelection.keepReview} cancel={subjectSelection.closeReview} />
        </Suspense>
      ) : null}
      <CanvasViewBar guideEditIsActive={guideWorkflowEditIsActive} />
      <Suspense fallback={null}><InstantEffectPill /></Suspense>
      {circleItRegion ? (
        <CircleItReviewMount
          announce={setTransientDocumentPreviewAnnouncement}
          captureSource={captureLocalSegmentationSource}
          featherRadius={toolOptions.featherRadius}
          onAccept={publishCircleItSelection}
          onCancel={disarmCircleIt}
          onDrawAgain={circleItRegion.points === null ? undefined : () => { setCircleItRegion(null); setCircleItArmed(true); }}
          region={circleItRegion}
        />
      ) : null}
      {localSegmentationSelection ? (
        <LocalSegmentationFirstUse
          captureSource={captureLocalSegmentationSource}
          initialKind={localSegmentationSelection}
          onClose={() => { localSegmentationCaptureSequenceRef.current += 1; setLocalSegmentationSelection(null); }}
          onPreparationFailure={() => showToast('This photo could not be read for the selection. Try again, or use the manual selection tools.', 'error')}
          publishAcceptedSelection={(expected: import('@/lib/automation/spatial/localSegmentation').LocalSegmentationSourceBinding, coverage, label, next) => {
              const state = useEditorStore.getState();
              const live = state.document;
              if (live !== expected.document || live?.id !== expected.documentId || live.revision !== expected.revision || canvasGeneration !== expected.generation) {
                showToast('The photo changed. Find the selection again.', 'info');
                return false;
              }
              try {
                // Save and tab-switch flows own this exclusive transition gate.
                // Preflight before attempting the editor mutation so the dialog
                // stays open and its reviewed candidate can be used once the
                // transition settles.
                state.assertDocumentTransitionIdle();
                state.setSelectionDirect(
                  createSelectionFromMask(expected.width, expected.height, coverage),
                  label,
                );
              } catch (error) {
                if (error instanceof Error && error.message === 'A document tab is still loading; wait before changing the editor document.') {
                  showToast('A document tab is still loading. Wait before using this reviewed selection.', 'info');
                } else {
                  showToast(selectionApplyFailureMessage(useEditorStore.getState().document === live), 'error');
                }
                return false;
              }
              showDocumentEditSuccess(showToast, `${label} applied as an editable selection.`, state);
              if (next === 'remove-background') {
                const prepared = prepareRemoveBackgroundReview(useEditorStore.getState().document, canvasGeneration, useEditorStore.getState().resourceBridge);
                if (prepared.status === 'ready') {
                  setRemoveBackgroundReview(prepared.binding);
                } else {
                  showToast(prepared.reason, 'info');
                }
              }
              return true;
            }}
        />
      ) : null}
      {__AGENTIC_PROVIDERS__ && samSelectionOpen ? (
        <SamSelectionFirstUse
          captureSource={captureLocalSegmentationSource}
          sourceVersion={`${document?.id}:${document?.revision}:${canvasGeneration}`}
          onClose={() => setSamSelectionOpen(false)}
          onPreparationFailure={() => showToast(samSelectionEntryCopy.sourceUnavailable, 'error')}
          publishAcceptedSelection={(expected, coverage, label) => {
            const state = useEditorStore.getState();
            const live = state.document;
            if (live !== expected.document || live?.id !== expected.documentId || live.revision !== expected.revision || canvasGeneration !== expected.generation) {
              showToast(samSelectionEntryCopy.changed, 'info'); return false;
            }
            try { state.assertDocumentTransitionIdle(); state.setSelectionDirect(createSelectionFromMask(expected.width, expected.height, coverage), label); }
            catch { showToast(selectionApplyFailureMessage(useEditorStore.getState().document === live), 'error'); return false; }
            showDocumentEditSuccess(showToast, samSelectionEntryCopy.applied, state); return true;
          }}
        />
      ) : null}
      <Dialog
        description="This adds a reversible layer mask from the reviewed subject selection. The original pixels stay editable, and Undo restores the layer exactly."
        onOpenChange={(open) => { if (!open) setRemoveBackgroundReview(null); }}
        open={removeBackgroundReview !== null}
        title="Remove Background"
      >
        <p className="text-[12px] leading-5 text-secondary">Keep the reviewed Subject visible on the active pixel layer and hide everything outside it with a new layer mask?</p>
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setRemoveBackgroundReview(null)} type="button">Cancel</button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            onClick={() => {
              const binding = removeBackgroundReview;
              const state = useEditorStore.getState();
              if (!binding || !removeBackgroundReviewIsCurrent(binding, state.document, canvasGeneration, state.resourceBridge)) {
                setRemoveBackgroundReview(null);
                showToast('The photo, layer or selection changed. Select the subject again, then remove the background.', 'info');
                return;
              }
              try {
                // A save or tab transition owns the document mutation gate.
                // Keep this reviewed confirmation available while it settles.
                state.assertDocumentTransitionIdle();
                state.addLayerMask('selection');
              } catch (error) {
                if (error instanceof Error && error.message === 'A document tab is still loading; wait before changing the editor document.') {
                  showToast('A document tab is still loading. Wait before turning this reviewed selection into a mask.', 'info');
                  return;
                }
                showToast('The layer mask could not be added. Check Layers, then try again.', 'error');
                return;
              }
              const published = useEditorStore.getState().document;
              if (published?.layers.some((layer) => layer.id === binding.layer.id && layer.hasMask)) {
                setRemoveBackgroundReview(null);
                showDocumentEditSuccess(showToast, 'Added a reversible background-removal mask from the reviewed Subject selection.', state);
              } else {
                setRemoveBackgroundReview(null);
                showToast('The layer mask could not be added. Check Layers, then try again.', 'error');
              }
            }}
            type="button"
          >
            Add Layer Mask
          </button>
        </div>
      </Dialog>
      <CloseDocumentDialog request={closeDocumentRequest} />
      <OversizedFileSeat />
      {backdropReview && (
        <Suspense fallback={null}>
          <BackgroundReplacementDialog existingMask={backdropReview.existingMask} keep={keepBackdrop} close={closeBackdropReview} onPreviewChange={previewBackdropColor} onLoadClose={closeBackdropReview} />
        </Suspense>
      )}
      {matchColorReview && (
        <Suspense fallback={null}>
          <MatchColorDialog review={matchColorReview} sample={sampleMatchColor} preview={previewTransientDocument} keep={keepMatchColor} close={closeMatchColorReview} turnOffCompare={turnOffCompareForMatchColor} onLoadClose={closeMatchColorReview} />
        </Suspense>
      )}
      <OpenDocumentCloseReviewHost launcher={documentCloseReview} />
      <Dialog
        open={confirmDiscard !== null}
        onOpenChange={(open) => {
          if (!open && confirmDiscard) {
            confirmDiscard.resolve(false);
            setConfirmDiscard(null);
          }
        }}
        title="Discard Unsaved Changes?"
      >
        <div className="space-y-4">
          <p className="text-[12px] leading-5 text-secondary">
            The current document has unsaved changes. Opening or creating another document will discard them.
          </p>
          <div className={DIALOG_FOOTER_CLASS}>
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => {
                confirmDiscard?.resolve(false);
                setConfirmDiscard(null);
              }}
              type="button"
            >
              Cancel
            </button>
            <button
              className={`btn btn-solid btn-danger focus-ring-danger mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`}
              onClick={() => {
                confirmDiscard?.resolve(true);
                setConfirmDiscard(null);
              }}
              type="button"
            >
              Discard
            </button>
          </div>
        </div>
      </Dialog>
      {fileDrag && !hubOpen ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 z-20 rounded-lg border-2 border-dashed border-accent motion-safe:animate-fade-in"
          data-canvas-drop-outline="true"
        />
      ) : null}
    </section>
    {hubOpen ? (
      <LazySurfaceBoundary catches="defects" name="Projects" presentation="page"><ProjectHub
        activeTabId={activeDocumentTabId}
        continueTabs={documentTabSummaries}
        documentTabsBusy={documentTabsBusy}
        hasLiveDocument={document !== null}
        newMeta={emptyNewMeta}
        onActivateTab={async (tabId) => {
          if (tabOperationBusyRef.current || !documentTabsRef.current.some((tab) => tab.id === tabId)) return false;
          await switchDocumentTab(tabId);
          return activeDocumentTabIdRef.current === tabId && documentTabsRef.current.some((tab) => tab.id === tabId);
        }}
        onCreateNewDocument={(request) => void createNewDocumentInTab(request)}
        onCreateSample={() => void createSampleInTab()}
        onImportFolder={() => void openFolderPicker()}
        onOpenFilePicker={openFilePicker}
        onOpenNewDocumentSetup={openNewDocumentSetup}
        onOpenRecent={(entry) => void openRecentEntry(entry)}
        onReviewRecovery={recoveryReview.review}
        recoveryReviewOpen={recoveryReview.open}
        recoveryNotice={recoveryReview.startupNotice}
        onOpenSampleTour={(item) => void openSampleTour(item)}
        onPasteImage={() => void pasteImageFromClipboard()}
        openMeta={emptyOpenMeta}
        pasteMeta={emptyPasteMeta}
        projectsSlot={<Suspense fallback={<ProjectsLoading />}><ProjectsSection /></Suspense>}
        quickCanvasRequest={QUICK_CANVAS_REQUEST}
        recentAssets={recentAssets}
        recentPreview={recentPreview}
        sampleMeta={emptySampleMeta}
        sampleTourItems={sampleTourItems}
      /></LazySurfaceBoundary>
    ) : null}
    {/* Cull shares the Hub's stage and reads its target from the store. */}
    {hubOpen && cullRequest ? (
      <Suspense fallback={<CullWait onClose={() => useLibraryStore.getState().closeCull()} />}>
        <CullMode onLoadClose={() => useLibraryStore.getState().closeCull()} />
      </Suspense>
    ) : null}
  </>;
}
