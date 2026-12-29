import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { revealSavedFileAction } from '@/ui/canvas/hooks/projectSaveCopy';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlertCircle, ChevronDown, Download, X } from 'lucide-react';
import { clsx } from 'clsx';

import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { OPEN_PROJECTS_FOR_STORAGE, StorageFullError } from '@/lib/platform/storageFullCopy';
import { ExportSourceChangedError } from '@/lib/export/exportSource';
import { EXPORT_DELIVERY_COPY, exportDeliveryReason, isWebpRefusal } from '@/lib/export/exportDeliveryOutcome';
import { exportPresetDelivery, parseExportDeliveryPreset, sameExportPresetDelivery } from '@/lib/export/exportDeliveryPreset';
import { decodeBlobToImageData, encodePixelsToBlob, isAvifExportSupported, isBrowserDisplayableExportFormat, type EncodeOptions, type ExportFormat } from '@/lib/export/exportFormats';
import {
  exportMetadataHasValues,
  formatCarriesExportMetadata,
  type ExportMetadata,
} from '@/lib/export/metadata';
import { EXPORT_SCALE_LIMITS, exportSizeLimits, largestExportSquare } from '@/lib/export/exportSizeLimits';
import { exportEncodedSize, exportEncodeOptions } from '@/lib/export/exportEncodeOptions';
import { exportedNames, freeExportName } from '@/lib/export/exportedNames';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ExportBackground } from '@/lib/export/summary';
import {
  clampExportScale,
  createExportWorkspacePreset,
  exportEstimateEligibility,
  exportTargetDimensions,
  exportTargetValidationError,
  type ExportPreviewBackdrop,
  type ExportSizeTarget,
  MAX_EXPORT_QUEUE_ITEMS,
} from '@/lib/export/exportSizePresets';
import { EXPORT_BATCH_STOP_REQUESTED_STATUS, exportBatchEncodingLabel, exportBatchFailureMessage, isExportRefusalReason, exportBatchOutcomeMessage, exportFooterActionMeta, type ExportBatchControls } from '@/ui/dialogs/exportBatchCopy';
import {
  EXPORT_DEEP_COLOR_TOOLTIP,
  EXPORT_DEEP_COLOR_UNAVAILABLE_TOOLTIP,
} from '@/ui/dialogs/exportDeepColorCopy';
import { EXPORT_AVIF_PENDING_COPY, EXPORT_FORMAT_TOOLTIP, EXPORT_PREVIEW_FILE_SIZE_LABEL, EXPORT_PREVIEW_LOADING_LABEL, EXPORT_PREVIEW_ENCODED_LABEL, exportPreviewAssetLabel } from './exportPreviewCopy';
import { EXPORT_SCOPE_COPY } from './exportScopeCopy';
import { availableExportScope } from './exportScopeFallback';
import { ExportMetadataSection } from './ExportMetadataSection';
import { IconButton, Select, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { useDraftSubmitGuard } from '@/ui/primitives/useDraftSubmitGuard';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_GRIP_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_OVERLAY_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { Spot } from '@/ui/primitives/Spot';
import { DIALOG_SECTION_LABEL_CLASS, DialogIconTile } from '@/ui/primitives/dialogParts';
import { useDialogPlace } from '@/ui/primitives/dialogPlace';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import { useCanvasActions, type CompositeSnapshot, type ExportScope } from '@/ui/canvas/CanvasActionsContext';

import { ExportOptionsDisclosure } from './ExportOptionsDisclosure';
import { ExportPreviewToolbar } from './ExportPreviewToolbar';
import { ExportPreviewViewport } from './ExportPreviewViewport';
import { ExportQuickPresetChips } from './ExportQuickPresetChips';
import { INITIAL_EXPORT_PREVIEW_STATE, type ExportPreviewState } from './exportPreviewState';
import { createExportPreviewView } from './exportPreviewView';
import { EXPORT_BYTE_LIMIT_COPY } from './exportByteLimitCopy';
import { PREVIEW_PLATE_CLASS, PreviewBusy, QUIET_LINK_CLASS, QUIET_NOTE_CLASS, TransparentAreasNote, exportSizeText, useSeeThroughLook, type MeasuredSize } from './exportPreviewStatus';
import { useExportChoiceSizes } from './useExportChoiceSizes';
import { SAMPLE_DETAIL_ZOOM, exportSampleRegion, useExportPreviewDetail } from './useExportPreviewDetail';
import { useExportLiveSize, useExportOriginal, type ExportEncodeInput } from './useExportPreviewEncodes';
import { ExportQueuePanel } from './ExportQueuePanel';
import { ExportPresetPanel } from './ExportPresetPanel';
import { ExportRunManifest } from './ExportRunManifest';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { ExportAiMark, useExportAiMark } from './ExportAiMark';
import { TiffExportLossNotice } from './TiffExportLossNotice';
import { ExportByteLimitPanel } from './ExportByteLimitPanel';
import { ExportFormatSetPanel } from './ExportFormatSetPanel';
import {
  buildExportFormatSetPlan, exportDeliveryFormats, exportFileSettings, exportFormatUsesQuality, freezeExportFileDescriptor,
  supportsExportFormatSet, type ExportCompanionFormat, type ExportFileChoices, type ExportFormatSetChoice,
} from './exportFormatSetModel';
import { EXPORT_FORMAT_SET_COPY, exportDeliveryFormatLabel } from './exportFormatSetCopy';
import { exportByteLimitDraftFor, INITIAL_EXPORT_BYTE_LIMIT_DRAFT, parseExportByteLimit } from './exportByteLimitModel';
import { useExportSizeFit } from './useExportSizeFit';
import {
  addSmallerExportSize, editExportQueue, exportNeedsDecision, namedExportSizes, exportRemainingIndices, fitExportQueue, projectExportQueue, recordExportDelivery, reviseExportRemaining, seedExportQueue,
  type ExportQueueAction, type ExportRunRecord, type ExportSubmission, type ScopedExportWorkspacePreset,
} from './exportWorkspaceModel';
import { EXPORT_WORKSPACE_COPY, exportActionLabel, exportFooterSummary, exportLargestSize, exportPrimaryActionLabel, exportRecoveryAnnouncement, exportSizesMerged, exportSmallerSize } from './exportWorkspaceCopy';
import { planExportRemainingRevision } from './exportRemainingRevisionModel';
import { EXPORT_REMAINING_REVISION_COPY } from './exportRemainingRevisionCopy';
import { useExportPresetInventory } from './useExportPresetInventory';
import {
  EXPORT_PRESET_INVENTORY_COPY, exportPresetApplied, exportPresetEntryLabel,
  exportPresetModifiedLabel, exportPresetPreviousLabel,
} from './exportPresetInventoryCopy';
import { useExportSourceReview, type ExportDialogVisit } from './useExportSourceReview';
import { EXPORT_SOURCE_REVIEW_COPY, exportReviewedSourceLabel } from './exportSourceReviewCopy';
import { ExportEncodingComparisonOwner, type ComparedEncoding, type ComparedFile, type ExportComparisonOwner } from './exportEncodingComparisonOwner';
import { EXPORT_ENCODING_COMPARISON_OWNER_COPY as EXPORT_COMPARISON_COPY } from './exportEncodingComparisonOwnerCopy';
import { ExportWidthSetOwner, sameExportWidthSetContext, type ExportWidthSetApply, type ExportWidthSetContext } from './ExportWidthSetOwner';
import { EXPORT_WIDTH_SET_OWNER_COPY } from './exportWidthSetOwnerCopy';
import { useExportDeliveryReceipt } from './useExportDeliveryReceipt';
import { ExportDeliveryReceiptOwner } from './ExportDeliveryReceiptOwner';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY } from './exportDeliveryReceiptOwnerCopy';
import { EXPORT_COMPLETION_COPY, exportCompletedSuccessfully, exportCompletionSummary } from './exportCompletionCopy';
import { EXPORT_MORE_OPTIONS_LABEL, exportHiddenSettings, useExportMoreOptions } from './exportMoreOptions';
import { encodeExportChoice, EXPORT_PREVIEW_DETAIL_THRESHOLD, exportChoiceOptions, exportPresetOptions, quickPresetWorkspaceScale, type HeldPixels, type HeldSample } from './exportChoiceFile';
import { ExportAllSizes } from './ExportAllSizes';
import { exportRunSettings, lastExportForPhoto, openingExportPreset, rememberExportRun, repeatedExportFiles, repeatedExportSizes } from './lastExportFiles';
import { AddSizeButton, ExportSizeTabs } from './ExportSizeTabs';
import { ExportWebpRefusal } from './ExportWebpRefusal';
import { useWhiteEdge } from './useWhiteEdge';
import { carriesPaperSize, ExportPaperRow, paperSizeText, useCropToPaper } from './ExportPaperRow';
import { everyLayerHidden } from './quickExportCopy';
import { useEditorStore } from '@/state/editorStore';
import {
  clearRequestedExportPreset, loadLastExportMetadata, loadQuickExportPresets, requestedExportPreset,
  paperScale, PRINT_PPI, printedPpi, quickExportSizeForTarget, quickExportSizeMatches, saveQuickExportPreset, type ExportPaper, type ExportPrint, type QuickExportPreset,
} from '@/lib/export/quickPresets';
import { EXPORT_FLOW_COPY, exportFillNote } from './exportFlowCopy';
import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';
import type { ExportFlowSettings, ExportMetadataPolicy } from '@/lib/export/exportFlowSettings';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Scope and Preset Helpers             — Scope admission (exportScopeFallback.ts) and local preset hydration keep persisted export choices valid.
//   2. Dialog Contracts and Defaults         — Props, preview and batch records, and immutable defaults define the dialog boundary.
//   3. Dialog State and Derived Export Model — One component closure derives targets, metadata, presets, and footer eligibility together.
//   4. Preview Lifecycle                     — Snapshot capture, encoded measurement, object URLs, and fallback provenance stay in one cancellation path.
//   5. Queue, Scope, and Preset Controls     — Queue edits, scope resolution, presets, and metadata update the shared export configuration.
//   6. Export Batch Recovery                  — Submission, file-boundary Stop, and resumable checkpoints report download requests.
//   7. Dialog Surface                         — Preview, configuration, accessibility, progress, and footer controls render from the same state;
//                                               Essentials' simple form is a smaller arrangement of that state, never a second export path.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Scope and Preset Helpers ─────────────────────────────────────────────

/** The format cards, in the order they show: the four web formats. Print and archive formats sit in the Select under them. */
const EXPORT_FORMAT_CARD_ORDER = ['png', 'jpeg', 'webp', 'avif'] as const satisfies readonly ExportFormat[];
const EXPORT_OTHER_FORMATS = ['tiff', 'bmp', 'pdf'] as const satisfies readonly ExportFormat[];
/** The Select's placeholder row: choosing it changes nothing. */
const EXPORT_OTHER_FORMAT_PROMPT = 'choose';

/** dialog-language.md: filled fields, no border, 13 px text. */
const EXPORT_FIELD_CLASS =
  TEXT_FIELD_CLASS.dialog;

// ── 2. Dialog Contracts and Defaults ────────────────────────────────────────

export interface ExportDialogProps {
  exportBackground: ExportBackground;
  exportFileName: string;
  exportFormat: ExportFormat;
  exportQuality: number;
  onBackgroundChange: (background: ExportBackground) => void;
  onFileNameChange: (fileName: string) => void;
  onFormatChange: (format: ExportFormat) => void;
  onOpenChange: (open: boolean) => void;
  onQualityChange: (quality: number) => void;
  /**
   * Writes the queue. `controls` is how a run that takes longer than a moment
   * reports where it is and how it is stopped: the host calls `onProgress`
   * around each file and cancels the current worker before its download.
   */
  onSubmit: (
    submission: ExportSubmission,
    controls: ExportBatchControls,
  ) => Promise<void>;
  open: boolean;
  visit: ExportDialogVisit;
}

const EXPORT_PREVIEW_MAX_EDGE = 960;
/** A large 16-bit TIFF is pictured small; Actual pixels shows this centre region of it, read at document scale. */
const DEEP_REGION_WIDTH = 640;
const DEEP_REGION_HEIGHT = 400;
const DEEP_REGION_LABEL = 'Region at actual pixels';
const DEEP_ACTUAL_PIXELS_SCOPE_REASON = 'A 16-bit TIFF this large shows actual pixels only when exporting the whole image.';
const DEEP_ACTUAL_PIXELS_FAILED_REASON = 'A full-size region of this 16-bit TIFF could not be read for the preview.';
/** How long a changed setting (a Quality drag) must hold before the preview encodes it. */
const EXPORT_PREVIEW_SETTLE_MS = 120;
const EXPORT_PRESET_NONE = '__none__';
const EXPORT_PRESET_MODIFIED = '__modified__';
/** 16-bit output never passes the 8-bit resampler, so its queue is one native-size target. */
const DEEP_SIZE_TARGETS: ExportSizeTarget[] = [{ scale: 1, suffix: '' }];
const EMPTY_EXPORT_METADATA: ExportMetadata = Object.freeze({});
// ── 3. Dialog State and Derived Export Model ─────────────────────────────────

export function ExportDialog({
  exportBackground,
  exportFileName,
  exportFormat,
  exportQuality,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onSubmit,
  open,
  visit,
}: ExportDialogProps) {
  const actions = useCanvasActions();
  const readExportPreviewPixels = actions?.readExportPreviewPixels;
  const snapshotComposite = actions?.snapshotComposite;
  // Essentials opens the simple form until More export options is chosen (remembered); Pro always gets the full form.
  const essentials = useEditorStore((state) => state.experienceMode) === 'essentials';
  const [moreOptions, toggleMoreOptions] = useExportMoreOptions();
  const simple = essentials && !moreOptions;
  const paperCrop = useCropToPaper(visit, actions?.startCropPreview, () => onOpenChange(false));
  const [queue, setQueue] = useState(() => seedExportQueue());
  const [formatSet, setFormatSet] = useState<ExportFormatSetChoice>(() => ({ primary: exportFormat, companions: [] }));
  const deliveryFormats = exportDeliveryFormats(exportFormat, formatSet);
  const sizeTargets = useMemo(() => queue.items.map(({ scale, suffix }) => ({ scale, suffix })), [queue.items]);
  const [previewView] = useState(createExportPreviewView);
  // The view is past the overview: the file's own pixels are shown, whole or where the person looks.
  const [previewAt100, setPreviewAt100] = useState(false);
  const lastSizeRef = useRef<{ group: string; size: MeasuredSize } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [regionOriginalWanted, setRegionOriginalWanted] = useState(false);

  const [quickPresets, setQuickPresets] = useState(loadQuickExportPresets);
  const [quickPresetId, setQuickPresetId] = useState('');
  const [presetSaveNotice, setPresetSaveNotice] = useState('');
  // A typed name is the person's own until it has been exported; after that it makes room like any other.
  const [nameTyped, setNameTyped] = useState(false);
  // Held through a run: its own files must not rename what is on screen.
  const [namesTaken, setNamesTaken] = useState(exportedNames);
  const [chosenSquare, setSquareSize] = useState<number | undefined>();
  const [print, setPrint] = useState<ExportPrint | null>(null);
  const [squareNotice, setSquareNotice] = useState<HeldClampNotice | null>(null);
  const [limitNotice, setLimitNotice] = useState<(HeldClampNotice & { askedScale?: number }) | null>(null);
  const sizeGuard = useDraftSubmitGuard();
  const [samplePreview, setSamplePreview] = useState<string | null>(null);
  const [deepRegion, setDeepRegion] = useState<string | null>(null);
  const deepRegionCacheRef = useRef<{ key: string; dataUrl: string } | null>(null);
  const pixelsCacheRef = useRef<HeldPixels | null>(null);
  // The export-size pixels resampled from pixelsCacheRef: Quality and format changes encode these again.
  const resampledCacheRef = useRef<HeldPixels | null>(null);
  // Source and scope of the last settled preview: a change after it waits for the setting to settle.
  const settledPreviewSourceRef = useRef<string | null>(null);
  const sampleCacheRef = useRef<HeldSample | null>(null);
  // PNG is estimated from other tiles than the lossy formats; the set the preview is not using waits here.
  const otherSampleRef = useRef<HeldSample | null>(null);
  const [regionEstimate, setRegionEstimate] = useState<{ group: string; bytes: number } | null>(null);
  const [previewBackdrop, setPreviewBackdrop] = useState<ExportPreviewBackdrop>('transparent');
  // Bit depth belongs to the successful last export; fresh presets start at 8-bit.
  const [bitDepth, setBitDepth] = useState<8 | 16>(8);
  const [byteLimitDraft, setByteLimitDraft] = useState(INITIAL_EXPORT_BYTE_LIMIT_DRAFT);
  const byteLimit = parseExportByteLimit(byteLimitDraft);
  const [preview, setPreview] = useState<ExportPreviewState>(INITIAL_EXPORT_PREVIEW_STATE);
  // The picture on screen stays there while the next one is measured.
  const shownPreviewUrlRef = useRef<string | null>(null);
  shownPreviewUrlRef.current = preview.dataUrl;
  const [presetName, setPresetName] = useState('');
  const [exporting, setExporting] = useState(false);
  // Download requests completed and how many were queued. Null while idle, so the
  // footer's single-file wording is decided by the run, not by a queue the user
  // may have edited since — and so a stopped batch keeps counting the files it
  // actually started with. Stop request feedback shares this record while the
  // current file finishes; it does not advance the completed count.
  const [exportProgress, setExportProgress] = useState<{ completed: number; total: number; activeIndex: number | null; singleFileName: string | null; stopRequested: boolean } | null>(null);
  const [runRecord, setRunRecord] = useState<ExportRunRecord | null>(null);
  const { receipt: deliveryReceipt, publish: publishDeliveryReceipt, clear: clearDeliveryReceipt } = useExportDeliveryReceipt(runRecord);
  const [previewRetryGeneration, setPreviewRetryGeneration] = useState(0);
  const [metadataPolicy, setMetadataPolicy] = useState<ExportMetadataPolicy>('strip-location');
  const [metadataDraft, setMetadataDraft] = useState<{ replacementEpoch: number; values: ExportMetadata } | null>(null);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [completionDetailsOpen, setCompletionDetailsOpen] = useState(false);
  const [primaryTooltipOpen, setPrimaryTooltipOpen] = useState(false);
  const [metadataStatusMessage, setMetadataStatusMessage] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportErrorStorageFull, setExportErrorStorageFull] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScope>('document');
  const [scopeFallbackNotice, setScopeFallbackNotice] = useState<string | null>(null);
  const [avifSupported, setAvifSupported] = useState<boolean | null>(null);
  const avifSupportPending = exportFormat === 'avif' && avifSupported === null;
  const avifExportBlocked = exportFormat === 'avif' && avifSupported !== true;
  const [initializedVisit, setInitializedVisit] = useState<ExportDialogVisit | null>(null);
  const openingSettingsPending = initializedVisit !== visit;
  const previewRequestRef = useRef(0);
  const regionCacheRef = useRef<{ key: string; snapshot: CompositeSnapshot } | null>(null);
  const snapshotInFlightRef = useRef<{ key: string; promise: Promise<CompositeSnapshot | null> } | null>(null);
  const snapshotCacheRef = useRef<{ key: string; snapshot: CompositeSnapshot } | null>(null);
  const scaleInputRef = useRef<HTMLInputElement>(null);
  const fileNameInputRef = useRef<HTMLInputElement>(null);
  const primaryActionRef = useRef<HTMLButtonElement>(null);
  // Use Current Photo unmounts itself once the source is current; a keyboard press hands focus to Export.
  const refreshFocusRef = useRef<HTMLButtonElement | null>(null);
  const terminalFocusRef = useRef<{
    target: HTMLButtonElement; origin: Element; surface: Element; visit: ExportDialogVisit;
    controller: AbortController; retired: boolean; dispose: () => void;
  } | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const sampleObjectUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(false);
  const comparisonOwnerRef = useRef<ExportComparisonOwner>(null);
  const widthSetCommitRef = useRef<ExportWidthSetContext | null>(null);
  const presetFormatApplyRef = useRef<{ visit: ExportDialogVisit; primary: ExportFormat } | null>(null);
  const formatDraftsRef = useRef<Partial<Record<ExportFormat, ExportFlowSettings & { repeatLongEdge?: number }>>>({});
  const retirePreview = useCallback(() => {
    comparisonOwnerRef.current?.retire();
    previewRequestRef.current += 1;
    snapshotCacheRef.current = null;
    if (sampleObjectUrlRef.current) URL.revokeObjectURL(sampleObjectUrlRef.current);
    sampleObjectUrlRef.current = null;
    setSamplePreview(null);
    setDeepRegion(null);
    deepRegionCacheRef.current = null;
    otherSampleRef.current = null;
    const url = previewObjectUrlRef.current;
    previewObjectUrlRef.current = null;
    if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    lastSizeRef.current = null;
    // The retired photo's estimate must not stand for the refreshed one while it loads.
    setRegionEstimate(null);
    settledPreviewSourceRef.current = null;
    setPreview(INITIAL_EXPORT_PREVIEW_STATE);
  }, []);
  const sourceReview = useExportSourceReview(open, visit, retirePreview);
  const { review, isCurrent: sourceIsCurrent } = sourceReview;
  const shownDocument = review?.expectation.document.deref();
  const { seeThrough, takeCorrection } = useSeeThroughLook(shownDocument ?? null);
  const openedReviewRef = useRef<typeof review>(null);
  const sourceCurrent = sourceIsCurrent(review);
  const source = review?.summary;
  const documentId = source?.documentId ?? null;
  const documentRevision = source?.documentRevision ?? null;
  const documentName = source?.documentName ?? null;
  const documentWidth = sourceCurrent ? source?.documentWidth ?? null : null;
  const documentHeight = sourceCurrent ? source?.documentHeight ?? null : null;
  const documentDpi = source?.documentDpi ?? null;
  const activeLayerName = source?.activeLayerName ?? null;
  const activeLayerExportable = source?.activeLayerExportable ?? false;
  const hasSelection = source?.hasSelection ?? false;
  const selectionUnavailableReason = hasSelection ? null : EXPORT_SCOPE_COPY.selectionUnavailableReason;
  const layerUnavailableReason = activeLayerExportable ? null : EXPORT_SCOPE_COPY.layerUnavailableReason(activeLayerName);
  // Not drawn until the opening preset is in place: the first frame a person sees is the finished one.
  const settingUp = openingSettingsPending && (sourceReview.capturedVisit !== visit || (review !== null && !sourceReview.stale));
  const displayedPreview = avifExportBlocked || !sourceCurrent
    || (preview.sourceGeneration !== null && preview.sourceGeneration !== review?.generation)
    ? INITIAL_EXPORT_PREVIEW_STATE : preview;
  const actualPixelsBlob = previewAt100 ? displayedPreview.actualPixelsBlob : null;
  const [actualPixelsAsset, setActualPixelsAsset] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!actualPixelsBlob) {
      setActualPixelsAsset(null);
      return;
    }
    const url = URL.createObjectURL(actualPixelsBlob);
    setActualPixelsAsset({ blob: actualPixelsBlob, url });
    return () => URL.revokeObjectURL(url);
  }, [actualPixelsBlob]);
  const sourceReason = sourceCurrent ? null : review ? EXPORT_SOURCE_REVIEW_COPY.changed : EXPORT_SOURCE_REVIEW_COPY.unavailable;
  // Closing ends the visit, and with it the source, while the dialog still shows: that is no news about the photo.
  const isClosing = !open || !visit.active;
  const sourceNotice = isClosing ? null : sourceReason;
  const deepColorAvailable = actions?.deepColorExportAvailable() ?? false;
  // 16-bit is TIFF-only (ADR 0017); on other formats the stored choice is inert.
  const deepColor = exportFormat === 'tiff' && bitDepth === 16;
  const effectiveSizeTargets = deepColor ? DEEP_SIZE_TARGETS : sizeTargets;
  const activeQueueItem = queue.items.find((item) => item.id === queue.activeId) ?? queue.items[0]!;
  const squareSize = chosenSquare !== undefined && queue.items.length > 1 ? activeQueueItem.repeatLongEdge ?? chosenSquare : chosenSquare;
  const activeTarget = deepColor ? DEEP_SIZE_TARGETS[0]! : activeQueueItem;
  const opaqueMatteRequired = exportFormat === 'jpeg' || exportFormat === 'bmp';
  const backgroundForFormat: ExportBackground = opaqueMatteRequired && exportBackground === 'transparent' ? 'white' : exportBackground;
  const losslessWebp = exportFormat === 'webp' && exportQuality === 1;
  const lossyWebp = exportFormat === 'webp' && !losslessWebp;
  // Bars beside a photo that is not square are white by themselves.
  const pictureEdgeWhite = useWhiteEdge(open ? preview.dataUrl : null);
  const offerExactWhite = deliveryFormats.length === 1 && backgroundForFormat === 'white' && (pictureEdgeWhite === true || (pictureEdgeWhite !== null && squareSize !== undefined && documentWidth !== documentHeight))
    && (exportFormat === 'jpeg' || lossyWebp);
  const offerLosslessWebp = deliveryFormats.length === 1 && lossyWebp && !offerExactWhite;
  const metadataSupported = formatCarriesExportMetadata(exportFormat);
  const deliveryMetadataSupported = deliveryFormats.some(formatCarriesExportMetadata);
  const deliveryQualitySupported = deliveryFormats.some((format) => exportFormatUsesQuality(format, exportBackground));
  const companionTransparency = deliveryFormats.length > 1 && deliveryFormats.some((format) => format === 'png' || format === 'webp');
  // A format with no alpha (and no transparent companion) cannot keep transparency.
  const matteHidden = opaqueMatteRequired && !companionTransparency;
  const exportMetadata = sourceCurrent && metadataDraft && metadataDraft.replacementEpoch === review.expectation.replacementEpoch
    ? metadataDraft.values : EMPTY_EXPORT_METADATA;
  const hasMetadata = metadataPolicy !== 'strip-all' && exportMetadataHasValues(exportMetadata);
  const metadataFieldCount = (['author', 'copyright', 'description'] as const).filter((field) => (
    Boolean(exportMetadata[field]?.trim())
  )).length;
  const metadataForFormat = metadataSupported && hasMetadata ? exportMetadata : undefined;
  const rememberFormatDraft = () => {
    formatDraftsRef.current[exportFormat] = {
      quality: exportQuality, scale: activeTarget.scale, background: exportBackground, metadataPolicy,
      repeatLongEdge: deepColor ? undefined : activeQueueItem.repeatLongEdge,
    };
  };
  const applyQuickPreset = (preset: QuickExportPreset) => {
    if (exportAbortRef.current || !sourceIsCurrent(review)) return;
    setSquareNotice(null);
    setLimitNotice(null);
    const { scope, notice } = availableExportScope(preset.scope ?? 'document', hasSelection, activeLayerExportable);
    const scopedScale = scope === 'document' ? undefined : preset.scopedScale;
    const { documentWidth: width, documentHeight: height } = review.summary;
    const scale = scopedScale === undefined ? quickPresetWorkspaceScale(preset, width, height) : clampExportScale(scopedScale);
    const files = repeatedExportFiles(preset, (value) => quickPresetWorkspaceScale(value, width, height));
    setFormatSet({ primary: preset.format, companions: files.map((file) => file.format)
      .filter((format, index, all): format is ExportCompanionFormat => supportsExportFormatSet(format) && format !== preset.format && all.indexOf(format) === index) });
    // A change of format forgets the copies, unless a preset made it.
    if (preset.format !== exportFormat) presetFormatApplyRef.current = { primary: preset.format, visit };
    onFormatChange(preset.format);
    onQualityChange(preset.wantedQuality ?? preset.quality);
    // A JPEG was written on white; its PNG copy keeps the transparent ground that was chosen.
    onBackgroundChange(files.some((file) => file.background === 'transparent') ? 'transparent' : preset.background);
    setMetadataPolicy(preset.metadataPolicy);
    setSquareSize(preset.size.kind === 'square' ? preset.size.pixels : undefined);
    setPrint(preset.ppi === undefined ? null : { ppi: preset.ppi, paper: preset.paper });
    // A name typed during this visit stays; the opening one starts afresh.
    if (preset.sourceName === documentName && preset.fileName && (!nameTyped || openingSettingsPending)) onFileNameChange(preset.fileName);
    const repeatLongEdge = scope === 'document' && preset.size.kind === 'long-edge' ? preset.size.pixels : undefined;
    const sizes = repeatedExportSizes(files);
    setQueue(seedExportQueue(files.length > 1 ? sizes.map((file) => ({ scale: file.scale, suffix: sizes.length > 1 ? file.suffix : '',
      repeatLongEdge: scope === 'document' && (file.size.kind === 'long-edge' || file.size.kind === 'square') ? file.size.pixels : undefined }))
      : [{ scale, suffix: '', repeatLongEdge }]));
    setExportScope(scope);
    setScopeFallbackNotice(notice);
    if (preset.id === 'last-used') {
      const { replacementEpoch } = review.expectation;
      const values = loadLastExportMetadata({ documentId: review.summary.documentId, replacementEpoch });
      if (values) setMetadataDraft({ replacementEpoch, values });
    }
    setBitDepth(preset.bitDepth ?? 8);
    setQuickPresetId(preset.id);
    setPresetSaveNotice('');

    const { maxBytes } = preset;
    setByteLimitDraft(exportByteLimitDraftFor(maxBytes));
    sizeFit.follow();
  };
  // The quality a format starts at here: its own from earlier, else the current one. An exact file is at 100%, which says
  // nothing about how a JPEG or WebP should be compressed, so after one they start where their preset does.
  const startQuality = (format: ExportFormat): number => {
    const own = format === exportFormat ? exportQuality : formatDraftsRef.current[format]?.quality;
    if (own !== undefined) return own;
    const exact = exportQuality === 1 && (exportFormat === 'webp' || !exportFormatUsesQuality(exportFormat, exportBackground));
    return exact ? quickPresets.find((preset) => preset.id === format)?.quality ?? 0.92 : exportQuality;
  };
  const chooseFormat = (format: ExportFormat) => {
    rememberFormatDraft();
    onFormatChange(format);
    const draft = formatDraftsRef.current[format];
    if (!draft) {
      const quality = startQuality(format);
      if (quality !== exportQuality && exportFormatUsesQuality(format, exportBackground)) onQualityChange(quality);
      return;
    }
    onQualityChange(draft.quality);
    onBackgroundChange(draft.background);
    // A square keeps its size in every format.
    if (squareSize === undefined) setQueue((current) => current.items.length === 1
      ? editExportQueue(current, { type: 'scale', scale: draft.scale, repeatLongEdge: draft.repeatLongEdge })
      : current);
    setMetadataPolicy(draft.metadataPolicy);
  };
  const switchToPng = (background: ExportBackground) => (event: MouseEvent<HTMLButtonElement>) => {
    const section = event.currentTarget.closest('section');
    rememberFormatDraft();
    onFormatChange('png');
    onBackgroundChange(background);
    // The button unmounts with this click; hand focus to the control that shows the result.
    requestAnimationFrame(() => section?.querySelector<HTMLElement>('[data-export-format-cards] [role="radio"][aria-checked="true"]')?.focus());
  };

  /** Compare Formats decides the format and its quality only; the size and the rest stay as set. */
  const chooseCompared = ({ format, quality }: ComparedEncoding) => {
    if (exportAbortRef.current || !sourceIsCurrent(review)) return;
    if (format !== exportFormat) {
      rememberFormatDraft();
      onFormatChange(format);
    }
    if (exportFormatUsesQuality(format, exportBackground)) chooseQuality(quality);
  };
  /** Quality set by hand stays, also over the largest file size: that is said, not changed back. */
  const chooseQuality = (quality: number) => {
    sizeFit.release();
    onQualityChange(quality);
  };

  const aiMark = useExportAiMark(shownDocument, exportScope);
  const to8Bits = shownDocument?.bitDepth === 16 && !deepColor;
  const fileChoices: ExportFileChoices = {
    aiMade: aiMark.inFile, background: exportBackground, bitDepth: deepColor ? 16 : 8, metadataPolicy, scope: exportScope, quality: exportQuality,
    squareSize: deepColor ? undefined : squareSize, metadata: metadataPolicy === 'strip-all' ? EMPTY_EXPORT_METADATA : exportMetadata,
  };
  const previewFile = exportFileSettings(fileChoices, activeTarget, exportFormat);
  // Keyed by content: the preview encodes again when any option of the saved file changes, and only then.
  const previewOptionsKey = JSON.stringify(exportEncodeOptions(
    { ...previewFile, quality: previewFile.quality ?? exportQuality }, documentDpi ?? undefined));
  const previewOptions = useMemo(() => JSON.parse(previewOptionsKey) as EncodeOptions, [previewOptionsKey]);
  // Everything but the format and its quality. The chosen background, not the one the format forces: JPEG fills
  // transparency with white, and Compare Formats shows it beside a PNG that keeps it.
  const comparisonBinding = JSON.stringify([
    squareSize, metadataPolicy, review?.generation ?? null, activeTarget.scale, exportScope, exportBackground,
    exportMetadata.author ?? '', exportMetadata.copyright ?? '', exportMetadata.description ?? '', fileChoices.aiMade ?? '',
  ]);
  const comparisonEncodingKey = JSON.stringify([comparisonBinding, exportFormat, backgroundForFormat, exportQuality, deepColor, previewOptionsKey]);
  const metadataFormatLabel = exportDeliveryFormatLabel(exportFormat);
  const metadataSupportSummary = deliveryFormats.length > 1 ? EXPORT_FORMAT_SET_COPY.metadata : metadataFieldCount > 0
    ? metadataFieldCount.toString()
      + (metadataFieldCount === 1 ? ' field ' : ' fields ')
      + (metadataSupported ? 'set · Included in ' : 'retained · Not included in ')
      + metadataFormatLabel
    : metadataSupported
      ? 'Available for ' + metadataFormatLabel
      : 'Not included in ' + metadataFormatLabel;
  const previewOwnsScopedDimensions = displayedPreview.scope === exportScope
    && displayedPreview.sourceGeneration === review?.generation && sourceCurrent;
  const scopedSourceWidth = exportScope === 'document'
    ? documentWidth
    : previewOwnsScopedDimensions
      ? displayedPreview.sourceWidth
      : null;
  const scopedSourceHeight = exportScope === 'document'
    ? documentHeight
    : previewOwnsScopedDimensions
      ? displayedPreview.sourceHeight
      : null;
  const sizeLimits = exportSizeLimits(scopedSourceWidth, scopedSourceHeight, deliveryFormats);
  const largestSquare = largestExportSquare(deliveryFormats);
  const sourceLongEdge = Math.max(scopedSourceWidth ?? 0, scopedSourceHeight ?? 0);
  const switchSquare = (square: boolean) => {
    if (deepColor || !scopedSourceWidth || !scopedSourceHeight) return;
    setSquareNotice(null);
    setLimitNotice(null);
    if (square && queue.items.length > 1) {
      setSquareSize(activeQueueItem.repeatLongEdge ?? sourceLongEdge);
      setQueue((current) => ({ ...current, items: current.items.map((item) => ({ ...item, repeatLongEdge: item.repeatLongEdge ?? Math.round(sourceLongEdge * item.scale) })) }));
    } else if (square) chooseSquare(Math.min(largestSquare, Math.max(1, Math.round(Math.max(scopedSourceWidth, scopedSourceHeight) * activeTarget.scale))));
    else {
      setSquareSize(undefined);
      setQueue((current) => editExportQueue(current, { type: 'scale', scale: activeTarget.scale,
        repeatLongEdge: exportScope === 'document' && activeTarget.scale !== 1 ? squareSize : undefined }));
    }
  };
  const chooseSquare = (edge: number) => {
    setSquareSize(edge);
    if (queue.items.length > 1) setQueue((current) => editExportQueue(current, { type: 'scale', scale: clampExportScale(edge / sourceLongEdge), repeatLongEdge: edge }));
    else setQueue(seedExportQueue([{ scale: clampExportScale(edge / Math.max(scopedSourceWidth ?? edge, scopedSourceHeight ?? edge)), suffix: '' }]));
  };
  // A saved preset, another format or another area can leave a size that cannot be saved. Settle it here, before
  // anything shows or exports it, and say so; the stored preset stays as it is.
  if (squareSize !== undefined && squareSize > largestSquare) {
    setSquareNotice(heldClampNotice(EXPORT_FLOW_COPY.square, squareSize, largestSquare, 'px'));
    chooseSquare(largestSquare);
  } else if (sizeLimits) {
    const fitted = fitExportQueue(queue, sizeLimits);
    if (fitted !== queue) {
      const longEdge = Math.max(scopedSourceWidth!, scopedSourceHeight!);
      const past = queue.items.find((item) => item.scale > sizeLimits.maxScale);
      const kept = Math.round(longEdge * sizeLimits.maxScale);
      const asked = past ? Math.round(longEdge * past.scale) : kept;
      const merged = queue.items.length - fitted.items.length;
      if (asked !== kept || merged > 0) {
        const notice = { ...heldClampNotice(EXPORT_FLOW_COPY.longEdge, Math.max(asked, kept + 1), kept, 'px'), askedScale: past?.scale };
        // Every other format would hold the size: say that it is WebP.
        if (deliveryFormats.includes('webp') && past
          && past.scale <= exportSizeLimits(scopedSourceWidth, scopedSourceHeight, [])!.maxScale) notice.text = EXPORT_FLOW_COPY.webpLongEdge(kept);
        setLimitNotice(merged > 0 ? { ...notice, text: notice.text + ' ' + exportSizesMerged(merged + 1) } : notice);
      }
      setQueue(fitted);
    }
  }
  const limitNote = squareSize !== undefined || deepColor ? null
    : queue.items.map((item) => heldClampText(limitNotice, {
      [EXPORT_FLOW_COPY.longEdge]: Math.round(Math.max(scopedSourceWidth ?? 0, scopedSourceHeight ?? 0) * item.scale),
    })).find((text) => text !== null) ?? null;
  const formatSetFor = (fileName: string) => buildExportFormatSetPlan({
    ...fileChoices, print: carriesPaperSize(exportFormat) ? print : null, fileName, askedFileName: exportFileName,
    formats: deliveryFormats, width: scopedSourceWidth, height: scopedSourceHeight, maxBytes: byteLimit.maxBytes,
    sizes: deepColor ? DEEP_SIZE_TARGETS.map((target) => ({ ...target, included: true })) : namedExportSizes(queue.items, sourceLongEdge, squareSize !== undefined),
  });
  // What the name field shows and the files take: `exportFileName`, moved aside when that name was already exported.
  const fileName = nameTyped || scopedSourceWidth === null || scopedSourceHeight === null ? exportFileName
    : freeExportName(exportFileName, (name) => formatSetFor(name).selected, namesTaken);
  const widthSetDimensionsSettled = exportScope === 'document' || displayedPreview.status === 'ready' && previewOwnsScopedDimensions;
  const widthSetMaxScale = (sizeLimits ?? EXPORT_SCALE_LIMITS).maxScale;
  const widthSetContext = useMemo<ExportWidthSetContext>(() => ({
    visit, review, queue, scope: exportScope, width: scopedSourceWidth, height: scopedSourceHeight,
    fileName, format: exportFormat, maxScale: widthSetMaxScale,
    unavailableReason: !sourceCurrent ? EXPORT_WIDTH_SET_OWNER_COPY.source
      : exporting ? EXPORT_WIDTH_SET_OWNER_COPY.pending
        : deepColor ? EXPORT_WIDTH_SET_OWNER_COPY.deep
          : !widthSetDimensionsSettled || !scopedSourceWidth || !scopedSourceHeight ? EXPORT_WIDTH_SET_OWNER_COPY.dimensions : null,
    isLive: () => open && visit.active && mountedRef.current && sourceIsCurrent(review)
      && !exportAbortRef.current && !exporting && !deepColor && widthSetDimensionsSettled
      && scopedSourceWidth !== null && scopedSourceHeight !== null,
  }), [visit, review, queue, exportScope, scopedSourceWidth, scopedSourceHeight, fileName, exportFormat, widthSetMaxScale,
    sourceCurrent, exporting, deepColor, widthSetDimensionsSettled, open, sourceIsCurrent]);
  useLayoutEffect(() => {
    widthSetCommitRef.current = widthSetContext;
    return () => {
      if (widthSetCommitRef.current === widthSetContext) widthSetCommitRef.current = null;
    };
  }, [widthSetContext]);
  const applyWidthSet: ExportWidthSetApply = (expected, targets, verify) => {
    const committed = widthSetCommitRef.current;
    if (!committed || !committed.isLive() || !sameExportWidthSetContext(expected, committed)
      || !verify(committed, targets)) return null;
    setSquareSize(undefined);
    setQuickPresetId('');
    const replacement = seedExportQueue(targets.map(({ scale, suffix }) => ({ scale, suffix })), committed.queue.nextId);
    setQueue((current) => {
      const latest = widthSetCommitRef.current;
      return current === expected.queue && latest !== null && latest.isLive()
        && sameExportWidthSetContext(expected, latest) && verify(latest, targets) ? replacement : current;
    });
    return replacement;
  };
  const activeDimensions = exportTargetDimensions(scopedSourceWidth, scopedSourceHeight, activeTarget.scale);
  const estimateEligibility = exportEstimateEligibility(scopedSourceWidth, scopedSourceHeight, activeTarget.scale, previewOptions.squareSize);
  // The preview snapshot is 8-bit; measuring a 16-bit encode from it would lie.
  const deepMeasurementNote = deepColor
    ? 'The file size is not shown for 16-bit TIFF because the preview works in 8-bit color.'
    : null;
  const formatPlan = formatSetFor(fileName);
  const downloadTargets = formatPlan.targets;
  const selectedDownloadTargets = formatPlan.selected;
  const selectedTargetCount = formatPlan.selectedCount;
  const selectedQuickPreset = quickPresets.find((preset) => preset.id === quickPresetId);
  // A size the format cannot hold is still the size that was asked for, so its preset stays chosen.
  const limitAskedScale = queue.items.length !== 1 ? undefined : limitNote !== null ? limitNotice?.askedScale
    : print?.paper && scopedSourceWidth && scopedSourceHeight && activeTarget.scale === clampExportScale(paperScale(scopedSourceWidth, scopedSourceHeight, print.paper)) ? 1 : undefined;
  const quickPresetDiffers = (preset: QuickExportPreset) => {
    const files = preset.files ? repeatedExportFiles(preset, (value) => quickPresetWorkspaceScale(value, documentWidth ?? 1, documentHeight ?? 1)) : [preset];
    return metadataPolicy !== preset.metadataPolicy || print?.ppi !== preset.ppi || (preset.paper !== undefined && print?.paper !== preset.paper) || exportScope !== (preset.scope ?? 'document')
      || selectedDownloadTargets.length !== files.length
      || files.some((file, index) => {
        const target = selectedDownloadTargets[index]!;
        return target.format !== file.format || target.background !== file.background
          // Lowered to fit a largest file: each photo has its own figure under the same wish.
          || (target.quality !== undefined && target.quality !== file.quality
            && !(preset.wantedQuality !== undefined && target.quality <= preset.wantedQuality && byteLimit.maxBytes === preset.maxBytes))
          || !(quickExportSizeMatches(file.size, target)
            || (limitAskedScale !== undefined && quickExportSizeMatches(file.size, { ...target, scale: limitAskedScale })));
      });
  };
  // Settings that drift from the chosen preset but equal another one exactly name that preset, not "Modified
  // settings" (a fresh dialog in the 2026-12-13 real-app pass showed Modified over PNG at full size).
  const driftedFromQuickPreset = selectedQuickPreset !== undefined && quickPresetDiffers(selectedQuickPreset);
  const matchingQuickPreset = driftedFromQuickPreset ? quickPresets.find((preset) => !quickPresetDiffers(preset)) : undefined;
  const shownQuickPreset = matchingQuickPreset ?? selectedQuickPreset;
  const quickPresetIsModified = driftedFromQuickPreset && matchingQuickPreset === undefined;
  const lastPreset = lastExportForPhoto(documentId, seeThrough === true);
  // Saved as chosen; the file it wrote had the fill its format needs.
  if (lastPreset?.background === 'transparent' && (lastPreset.format === 'jpeg' || lastPreset.format === 'bmp')) lastPreset.background = 'white';
  const activeQuickPresetId = quickPresetId === 'last-used' && lastPreset && !quickPresetDiffers(lastPreset) ? 'last-used'
    : quickPresetIsModified ? null
      : (quickPresetId === 'last-used' ? quickPresets.find((preset) => !quickPresetDiffers(preset)) : shownQuickPreset)?.id ?? null;
  // Double-click on Quality puts back the chosen preset's quality (82% for Web).
  // With no preset chosen it is the 92% the editor starts from (MenuBar).
  const defaultQuality = (quickPresetId === 'last-used' ? lastPreset : selectedQuickPreset)?.quality ?? 0.92;
  const targetValidationError = effectiveSizeTargets
    .map((target) => exportTargetValidationError(scopedSourceWidth, scopedSourceHeight, target.scale, previewOptions.squareSize))
    .find((error): error is string => error !== null) ?? null;
  const duplicateScale = effectiveSizeTargets.some((target, index) => (
    effectiveSizeTargets.findIndex((candidate) => Math.abs(candidate.scale - target.scale) < 0.0001) !== index
  ));
  const awaitingScopedDimensions = documentId !== null
    && documentWidth !== null && Number.isFinite(documentWidth) && documentWidth > 0
    && documentHeight !== null && Number.isFinite(documentHeight) && documentHeight > 0
    && ((exportScope === 'selection' && hasSelection) || (exportScope === 'active-layer' && activeLayerExportable))
    && (scopedSourceWidth === null || scopedSourceHeight === null);
  const duplicateConfigurationError = (duplicateScale ? EXPORT_WORKSPACE_COPY.duplicateScale : null)
    ?? formatPlan.error;
  const queueError = targetValidationError ?? duplicateConfigurationError;
  const scopedDimensionsReason = sourceReason ?? (awaitingScopedDimensions
    ? displayedPreview.error ?? (avifSupportPending ? EXPORT_AVIF_PENDING_COPY.measurementNote : EXPORT_WORKSPACE_COPY.dimensionsPending)
    : null);
  const displayedQueueError = awaitingScopedDimensions || !sourceCurrent ? duplicateConfigurationError : queueError;
  const retainedRows = projectExportQueue(namedExportSizes(queue.items, sourceLongEdge, squareSize !== undefined), fileName, exportFormat, scopedSourceWidth, scopedSourceHeight);
  const effectiveQueueRows = deepColor
    ? projectExportQueue([{ id: 0, scale: 1, suffix: '', included: true }], fileName, exportFormat, scopedSourceWidth, scopedSourceHeight)
    : retainedRows;
  const displayedRetainedRows = awaitingScopedDimensions || !sourceCurrent
    ? retainedRows.map((row) => row.error === targetValidationError ? { ...row, error: null } : row)
    : retainedRows;
  const settledQueueRows = awaitingScopedDimensions || !sourceCurrent
    ? effectiveQueueRows.map((row) => row.error === targetValidationError ? { ...row, error: null } : row)
    : effectiveQueueRows;
  // A square's rows say the size of the square, as every other place does.
  const queueRows = squareSize === undefined || deepColor ? settledQueueRows
    : settledQueueRows.map((row) => { const side = queue.items.length > 1 ? row.repeatLongEdge ?? squareSize : squareSize; return { ...row, width: side, height: side }; });
  const presetQueueError = retainedRows.find((row) => row.error)?.error ?? null;
  const displayedPresetQueueError = displayedRetainedRows.find((row) => row.error)?.error ?? null;
  const deliveryDraft = {
    version: 1 as const, companions: deliveryFormats.filter((format): format is 'png' | 'jpeg' | 'webp' =>
      format !== exportFormat && supportsExportFormatSet(format)),
    included: queue.items.map((item) => item.included), authoredBackground: exportBackground,
    maxBytes: byteLimit.maxBytes ?? null,
  };
  const presetDelivery = parseExportDeliveryPreset(deliveryDraft, exportFormat, sizeTargets.length);
  const presetDeliveryError = byteLimit.error ?? (avifExportBlocked ? EXPORT_AVIF_PENDING_COPY.actionReason
    : !presetDelivery ? EXPORT_WORKSPACE_COPY.invalidDeliveryPreset : null);
  const basePresetCandidate = createExportWorkspacePreset(presetName, {
    background: exportBackground, format: exportFormat, previewBackdrop, quality: exportQuality, sizes: sizeTargets,
    ...(presetDelivery ? { delivery: presetDelivery } : {}),
  });
  const presetCandidate: ScopedExportWorkspacePreset | null = basePresetCandidate && !presetDeliveryError
    ? { ...basePresetCandidate, scope: exportScope } : null;
  const presetDraftFingerprint = JSON.stringify({
    name: presetName, background: exportBackground, format: exportFormat, previewBackdrop,
    quality: exportQuality, scope: exportScope, sizes: sizeTargets, delivery: deliveryDraft,
    deliveryError: presetDeliveryError,
  });
  const presetInventory = useExportPresetInventory(open, visit, presetDraftFingerprint,
    presetDeliveryError ?? (presetQueueError ? displayedPresetQueueError ? EXPORT_WORKSPACE_COPY.invalidPreset
      : scopedDimensionsReason ?? EXPORT_WORKSPACE_COPY.invalidPreset : null));
  const presetOptions = [
    { value: EXPORT_PRESET_NONE, label: presetInventory.entries.length > 0 ? EXPORT_PRESET_INVENTORY_COPY.choose
      : presetInventory.inventory.kind === 'readable' ? EXPORT_PRESET_INVENTORY_COPY.empty : EXPORT_PRESET_INVENTORY_COPY.unknown },
    ...presetInventory.entries.map((entry) => ({ value: entry.id, label: exportPresetEntryLabel(entry.preset.name, entry.origin) })),
  ];
  const selectedPreset = presetInventory.selected?.preset ?? null;
  const selectedPresetIsModified = selectedPreset !== null && (
    selectedPreset.format !== exportFormat
    || presetDeliveryError !== null
    || !sameExportPresetDelivery(exportPresetDelivery(selectedPreset), deliveryDraft)
    || selectedPreset.quality !== exportQuality
    || selectedPreset.previewBackdrop !== previewBackdrop
    || selectedPreset.scope !== exportScope
    || selectedPreset.sizes.length !== sizeTargets.length
    || selectedPreset.sizes.some((target, index) => {
      const current = sizeTargets[index];
      return !current || current.scale !== target.scale || current.suffix !== target.suffix;
    })
  );
  const presetPickerOptions = selectedPreset && (selectedPresetIsModified || !presetInventory.selectedAvailable)
    ? [...presetOptions, { value: EXPORT_PRESET_MODIFIED, label: selectedPresetIsModified
      ? exportPresetModifiedLabel(selectedPreset.name) : exportPresetPreviousLabel(selectedPreset.name) }]
    : presetOptions;
  const presetPickerValue = selectedPreset && (selectedPresetIsModified || !presetInventory.selectedAvailable)
    ? EXPORT_PRESET_MODIFIED : presetInventory.selected?.id ?? EXPORT_PRESET_NONE;
  // The settings a measured size may still stand for while Quality alone moves.
  const sizeGroup = JSON.stringify([comparisonBinding, exportFormat, deepColor]);
  const displayedRegionEstimate = sourceCurrent && regionEstimate?.group === sizeGroup ? regionEstimate.bytes : null;
  // The size of these settings only: one measured for the last ones would stand here, and on Export, until the preview starts again.
  const settledSize: MeasuredSize | null = displayedPreview.status !== 'ready' || displayedPreview.measuredEncodingKey !== comparisonEncodingKey ? null
    : displayedPreview.byteSize !== null ? { bytes: displayedPreview.byteSize, estimated: false }
      : displayedRegionEstimate !== null ? { bytes: displayedRegionEstimate, estimated: true } : null;
  if (settledSize) lastSizeRef.current = { group: sizeGroup, size: settledSize };
  // The pixels the settled preview was encoded from; a live measure and the original start from them.
  const readEncodeInput = async (): Promise<ExportEncodeInput | null> => {
    if (!review || !sourceIsCurrent(review)) return null;
    const source = [review.generation, exportScope].join(':');
    if (settledPreviewSourceRef.current !== source) return null;
    if (samplePreview !== null) {
      const sample = sampleCacheRef.current;
      return sample?.key.startsWith(source + ':') ? { input: sample.sample, options: previewOptions } : null;
    }
    const pixels = pixelsCacheRef.current?.key === source ? pixelsCacheRef.current.pixels : null;
    if (!pixels) return null;
    const { exportResamplePlan } = await import('@/lib/export/exportResample');
    const plan = exportResamplePlan(pixels.width, pixels.height, previewOptions);
    if (plan.resize === null && plan.fit === null) return { input: pixels, options: previewOptions };
    const resampled = resampledCacheRef.current;
    return resampled?.key === source + ':' + plan.key ? { input: resampled.pixels, options: plan.options } : null;
  };
  const encodeIsCurrent = () => mountedRef.current && sourceIsCurrent(review);
  const usesQuality = !deepColor && exportFormatUsesQuality(exportFormat, exportBackground);
  const liveSize = useExportLiveSize({ enabled: open && usesQuality, quality: exportQuality, group: sizeGroup, read: readEncodeInput, isCurrent: encodeIsCurrent });
  // Another choice's file, from the pixels the preview keeps: what it would cost, and what Compare Formats shows.
  const encodeChoice = async (options: EncodeOptions, signal: AbortSignal, asked: boolean, whole = false): Promise<ComparedFile | null> => {
    const document = review?.expectation.document.deref();
    if (!review || !document || !readExportPreviewPixels || !sourceIsCurrent(review)) return null;
    return encodeExportChoice({
      document, revision: documentRevision ?? document.revision, scope: exportScope, source: [review.generation, exportScope].join(':'),
      isCurrent: () => sourceIsCurrent(review), read: readExportPreviewPixels,
      held: { sample: sampleCacheRef, otherSample: otherSampleRef, pixels: pixelsCacheRef, resampled: resampledCacheRef },
    }, options, signal, asked, whole);
  };
  const canEncodeChoices = sourceCurrent && !deepColor && Boolean(readExportPreviewPixels) && estimateEligibility.eligible && typeof Worker !== 'undefined';
  const choiceOptions = (format: ExportFormat, choices: ExportFileChoices, scale = activeTarget.scale) => exportChoiceOptions(format, choices, scale, documentDpi ?? undefined);
  const presetFileOptions = (preset: QuickExportPreset) => exportPresetOptions(preset, { aiMade: aiMark.inPreset, width: documentWidth, height: documentHeight }, exportMetadata, documentDpi ?? undefined);
  const fitScale = squareSize === undefined ? Math.max(0, ...queue.items.filter((item) => item.included).map((item) => item.scale)) || activeTarget.scale : activeTarget.scale;
  const fitOptions = (percent: number) => choiceOptions(exportFormat, { ...fileChoices, quality: percent / 100,
    squareSize: fileChoices.squareSize === undefined ? undefined : Math.max(fileChoices.squareSize, ...queue.items.map((item) => item.repeatLongEdge ?? 0)) }, fitScale);
  const sizeFit = useExportSizeFit({
    limit: canEncodeChoices && usesQuality && !exporting ? byteLimit.maxBytes ?? null : null,
    group: JSON.stringify([sizeGroup, fitScale]), percent: Math.round(exportQuality * 100),
    measure: async (percent, signal) => (await encodeChoice(fitOptions(percent), signal, true))?.size ?? null,
    measureWhole: async (percent, signal) => (await encodeChoice(fitOptions(percent), signal, true, true))?.size.bytes ?? null,
    onFit: (percent) => onQualityChange(percent / 100),
  });
  const wantedQuality = sizeFit.wanted === null ? undefined : sizeFit.wanted / 100;
  const choiceSize = useExportChoiceSizes({
    source: [review?.generation ?? null, exportScope].join(':'),
    idle: open && canEncodeChoices && !exporting && runRecord === null && displayedPreview.status === 'ready' && !displayedPreview.overviewPending,
    current: settledSize && { options: choiceOptions(exportFormat, fileChoices), size: settledSize },
    choices: [
      ...EXPORT_FORMAT_CARD_ORDER.filter((format) => format !== 'avif' || avifSupported === true).map((format) => {
        const draft = format === exportFormat ? undefined : formatDraftsRef.current[format];
        const metadata = draft?.metadataPolicy === 'strip-all' ? EMPTY_EXPORT_METADATA : exportMetadata;
        return { id: format, options: choiceOptions(format, { ...fileChoices, quality: startQuality(format),
          ...(draft ? { background: draft.background, metadataPolicy: draft.metadataPolicy, metadata } : {}),
        }, draft && queue.items.length === 1 && squareSize === undefined ? draft.scale : activeTarget.scale) };
      }),
      // The presets write the whole photo; measured only while that is what the preview has read. Last used has no one size
      // when it was several files, or when its quality is found anew for each photo.
      ...(exportScope === 'document' ? [...quickPresets, ...(lastPreset && !lastPreset.files && lastPreset.wantedQuality === undefined ? [{ ...lastPreset, id: 'last-used' }] : [])] : [])
        .map((preset) => ({ id: 'preset:' + preset.id, options: presetFileOptions(preset) })),
    ],
    measure: async (options, signal) => (await encodeChoice(options, signal, false))?.size ?? null,
  });
  // The other formats of the set: the quality is found for the chosen one alone.
  const byteLimitOthers = deliveryFormats.length > 1 ? { chosen: exportDeliveryFormatLabel(exportFormat), over: deliveryFormats.filter((format) => {
    const other = format === exportFormat || (format !== 'png' && startQuality(format) !== exportQuality) ? null : choiceSize(format);
    return byteLimit.maxBytes !== undefined && other !== null && !other.stale && other.size.bytes > byteLimit.maxBytes;
  }).map((format) => exportDeliveryFormatLabel(format)) } : null;
  // This very file may have been measured before, as one of the choices.
  const measuredChoice = choiceSize(exportFormat);
  const updatingSize = displayedPreview.status !== 'loading' ? null : (measuredChoice?.stale === false ? measuredChoice.size : null) ?? liveSize
    ?? (displayedPreview.byteSize === null && displayedRegionEstimate !== null ? { bytes: displayedRegionEstimate, estimated: true } : null);
  const sizeKnown = settledSize !== null || sizeFit.fit?.size.estimated === false || updatingSize !== null;
  // The whole file was encoded to make it fit: that figure, not the estimate from its parts.
  const fittedSize = sizeFit.fit && fitScale === activeTarget.scale && !sizeFit.fit.size.estimated ? sizeFit.fit.size : null;
  const shownSize = fittedSize ?? settledSize ?? updatingSize ?? (displayedPreview.status === 'loading' && lastSizeRef.current?.group === sizeGroup ? lastSizeRef.current.size : null);
  const showNativeRegion = previewAt100 && samplePreview !== null && sourceCurrent;
  // Mirrors the preview's capture: above 2048 px a 16-bit TIFF is pictured at 960 px, so only deepRegion is actual pixels.
  const deepPictureBounded = deepColor && Math.max(documentWidth ?? 0, documentHeight ?? 0) > EXPORT_PREVIEW_DETAIL_THRESHOLD;
  const showDeepRegion = previewAt100 && deepPictureBounded && deepRegion !== null && sourceCurrent;
  const actualPixelsUnavailable = !deepPictureBounded ? null : exportScope !== 'document' ? DEEP_ACTUAL_PIXELS_SCOPE_REASON
    : displayedPreview.status === 'ready' && deepRegion === null ? DEEP_ACTUAL_PIXELS_FAILED_REASON : null;
  useEffect(() => {
    if (actualPixelsUnavailable) previewView.fit(false);
  }, [actualPixelsUnavailable, previewView]);
  const regionOnly = samplePreview !== null || deepPictureBounded;
  const regionShownRef = useRef(false);
  useEffect(() => {
    const follow = () => {
      const { mode, zoom } = previewView.get();
      const detail = mode === 'free' && (!regionOnly || zoom >= (deepPictureBounded ? 1 : SAMPLE_DETAIL_ZOOM));
      // A large 16-bit TIFF shows its one region at actual pixels: zooming to 100% swaps to it, zooming out leaves it.
      const entered = detail && deepPictureBounded && !regionShownRef.current;
      const left = !detail && regionShownRef.current;
      regionShownRef.current = detail && deepPictureBounded;
      setPreviewAt100(detail);
      if (entered) previewView.set({ mode: 'free', zoom: Math.max(1, zoom), x: 0.5, y: 0.5, glide: false });
      else if (left) previewView.fit(false);
    };
    follow();
    return previewView.subscribe(follow);
  }, [deepPictureBounded, previewView, regionOnly]);
  const originalAvailable = sourceCurrent && usesQuality && !losslessWebp && typeof Worker !== 'undefined' && isBrowserDisplayableExportFormat(exportFormat)
    && (samplePreview !== null || displayedPreview.status !== 'ready' || displayedPreview.source === 'encoded');
  const original = useExportOriginal({
    available: originalAvailable && samplePreview === null, read: readEncodeInput, isCurrent: encodeIsCurrent,
    key: JSON.stringify([review?.generation ?? null, exportScope, backgroundForFormat, activeTarget.scale, squareSize ?? null]),
  });
  const splitting = comparing && originalAvailable;
  const { patch, busy: patchBusy } = useExportPreviewDetail({
    active: showNativeRegion, view: previewView, photo: { width: documentWidth ?? 0, height: documentHeight ?? 0 },
    source: [review?.generation, exportScope].join(':'), options: previewOptions, optionsKey: previewOptionsKey,
    wantsOriginal: originalAvailable && (splitting || original.held || regionOriginalWanted),
    middle: { src: samplePreview, read: sampleCacheRef },
    read: async (rect, signal) => {
      const document = review?.expectation.document.deref();
      return document && readExportPreviewPixels && sourceIsCurrent(review)
        ? readExportPreviewPixels({ document, revision: documentRevision ?? document.revision, signal, scope: 'document', rect }) : null;
    },
  });
  const prepareOriginal = () => {
    if (samplePreview === null) original.prepare();
    else setRegionOriginalWanted(true);
  };
  // The divider needs the original beside every new photo, size or background, once the preview has read its pixels.
  useEffect(() => {
    if (splitting && displayedPreview.status === 'ready') prepareOriginal();
  });
  const previewStatusText = isClosing ? '' : sourceReason ?? (avifSupportPending
    ? EXPORT_AVIF_PENDING_COPY.previewLabel
    : displayedPreview.status === 'loading'
      ? 'Updating live export preview and encoded size.'
      : displayedPreview.status === 'error'
        ? displayedPreview.error ?? 'Export preview unavailable.'
        : displayedPreview.status === 'ready'
          ? ''
          : 'Live export preview is idle.');
  const previewAssetLabel = !sourceCurrent ? '' : showNativeRegion ? EXPORT_FLOW_COPY.samplePreview : showDeepRegion ? DEEP_REGION_LABEL : avifSupportPending
    ? EXPORT_AVIF_PENDING_COPY.previewLabel
    : avifExportBlocked
      ? ''
      : samplePreview ? EXPORT_FLOW_COPY.wholeSourcePreview
        : exportPreviewAssetLabel(displayedPreview.source, displayedPreview.fallbackReason,
          displayedPreview.overviewPending ? 'loading' : displayedPreview.status);
  const exportConfigurationFingerprint = JSON.stringify({
    squareSize, metadataPolicy,
    background: backgroundForFormat,
    bitDepth: deepColor ? 16 : 8,
    documentId,
    documentRevision,
    sourceGeneration: review?.generation ?? null,
    format: exportFormat,
    maxBytes: byteLimit.maxBytes ?? null,
    metadata: metadataForFormat ?? null,
    quality: exportQuality,
    scope: exportScope,
    targets: downloadTargets,
    deliveryFormats,
    included: deepColor ? [true] : queue.items.map((item) => item.included),
  });
  const partialBatch = runRecord && runRecord.outcome !== 'running' ? runRecord : null;
  const partialSourceInvalid = partialBatch !== null && (!sourceCurrent || partialBatch.sourceGeneration !== review?.generation);
  const partialBatchInvalid = partialBatch !== null && (partialSourceInvalid || partialBatch.fingerprint !== exportConfigurationFingerprint);
  const remainingRevision = partialSourceInvalid || byteLimit.error || queueError || formatPlan.error ? null : planExportRemainingRevision(
    partialBatch, exportConfigurationFingerprint, selectedDownloadTargets, exportQuality, byteLimit.maxBytes,
  );
  const recoveryReason = exporting ? EXPORT_WORKSPACE_COPY.exportPending : partialSourceInvalid ? EXPORT_SOURCE_REVIEW_COPY.remaining
    : partialBatchInvalid && !remainingRevision ? EXPORT_WORKSPACE_COPY.changedHint : null;
  const remainingReason = recoveryReason ?? (remainingRevision?.blockedByUncertainty ? EXPORT_REMAINING_REVISION_COPY.uncertain
    : partialBatch && exportNeedsDecision(partialBatch) ? EXPORT_WORKSPACE_COPY.chooseRecovery
    : partialBatch && exportRemainingIndices(partialBatch).length === 0 ? EXPORT_WORKSPACE_COPY.nothingRemaining : null);

  const replacePreviewObjectUrl = (blob: Blob | null): string | null => {
    const previous = previewObjectUrlRef.current;
    const next = blob && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
    previewObjectUrlRef.current = next;
    if (previous && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previous);
    }
    return next;
  };

  // ── 4. Preview Lifecycle ────────────────────────────────────────────────────

  useEffect(() => {
    let canceled = false;

    void isAvifExportSupported().then((supported) => {
      if (!canceled) {
        setAvifSupported(supported);
      }
    });

    return () => {
      canceled = true;
    };
  }, []);

  useEffect(() => {
    if (avifSupported === false && exportFormat === 'avif') {
      onFormatChange('png');
    }
  }, [avifSupported, exportFormat, onFormatChange]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    setExporting(false);
    setExportProgress(null);
    setRunRecord(null);
    setByteLimitDraft(INITIAL_EXPORT_BYTE_LIMIT_DRAFT);
    return () => {
      mountedRef.current = false;
      terminalFocusRef.current?.dispose();
      terminalFocusRef.current = null;
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, [open, visit]);

  useLayoutEffect(() => {
    const applied = presetFormatApplyRef.current;
    presetFormatApplyRef.current = null;
    if (open && visit.active && applied?.visit === visit && applied.primary === exportFormat) return;
    setFormatSet({ primary: exportFormat, companions: [] });
  }, [exportFormat, open, visit]);

  useLayoutEffect(() => {
    if (!open || !visit.active) {
      setInitializedVisit(null);
      return;
    }
    if (!sourceIsCurrent(review) || seeThrough === undefined) return;
    // Opened before the photo was looked through, and still as it opened: it opens on the right settings after all.
    if (!openingSettingsPending && !(openedReviewRef.current === review && takeCorrection() && !exportAbortRef.current)) return;
    openedReviewRef.current = review;

    // Only an explicit preset save or a requested download can carry output settings across visits.
    formatDraftsRef.current = {};
    setNameTyped(false);
    setNamesTaken(exportedNames());
    setQueue(seedExportQueue());
    setSquareSize(undefined);
    setPrint(null);
    setExportScope('document');
    setScopeFallbackNotice(null);
    setMetadataPolicy('strip-location');
    setMetadataDraft(null);
    setMetadataStatusMessage('');
    setBitDepth(8);
    setQuickPresetId('');
    setPresetName('');
    setPresetSaveNotice('');
    setPreviewBackdrop('transparent');
    setExportError(null);
    setExportErrorStorageFull(false);
    previewView.fit(false);
    // Open ready: the last-used settings, else the photo at its own size — never an empty "Choose a preset".
    const requested = requestedExportPreset(review.summary.documentId);
    const asked = typeof requested === 'string' ? quickPresets.find((preset) => preset.id === requested) : requested;
    const opening = openingExportPreset(review.summary.documentId, seeThrough, quickPresets);
    if (asked) {
      applyQuickPreset(asked);
      // Back from cropping to the paper: the author and description typed before it are still here.
      if (asked === requested) setMetadataDraft(metadataDraft);
    // The default opening must not change the document's matte: PNG/WebP chosen later export what main did.
    } else if (opening) applyQuickPreset(opening.id === 'last-used' ? opening : { ...opening, background: exportBackground });
    setInitializedVisit(visit);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Seed opening settings once per visit after the source is current; a later refresh preserves the person's edits.
  }, [open, openingSettingsPending, review, seeThrough, sourceIsCurrent, takeCorrection, visit]);

  useEffect(() => {
    if (!open) {
      clearRequestedExportPreset();
      previewRequestRef.current += 1;
      snapshotCacheRef.current = null;
      snapshotInFlightRef.current = null;
      if (sampleObjectUrlRef.current) URL.revokeObjectURL(sampleObjectUrlRef.current);
      sampleObjectUrlRef.current = null;
      setSamplePreview(null);
      setDeepRegion(null);
      deepRegionCacheRef.current = null;
      regionCacheRef.current = null;
      pixelsCacheRef.current = null;
      resampledCacheRef.current = null;
      settledPreviewSourceRef.current = null;
      sampleCacheRef.current = null;
      otherSampleRef.current = null;
      setRegionEstimate(null);
      replacePreviewObjectUrl(null);
      setPreview(INITIAL_EXPORT_PREVIEW_STATE);
      setExporting(false);
      setExportProgress(null);
      setRunRecord(null);
      exportAbortRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open || !sourceCurrent) {
      return;
    }

    const resolution = availableExportScope(exportScope, hasSelection, activeLayerExportable);
    if (resolution.scope !== exportScope) {
      setScopeFallbackNotice(resolution.notice);
      setExportScope(resolution.scope);
    }
  }, [activeLayerExportable, exportScope, hasSelection, open, sourceCurrent]);

  useEffect(() => {
    if (!open || typeof Worker === 'undefined') return;
    let active = true;
    // Closing leaves the idle worker: it stops by itself after EXPORT_SAMPLE_WORKER_IDLE_MS, and Export opened again before then starts on it.
    void import('@/lib/export/encoderWorker').then(({ warmExportSampleEncoder }) => { if (active) warmExportSampleEncoder(); });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!open || openingSettingsPending || !sourceCurrent || !review) {
      return;
    }

    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    // The picture, sample and size on screen stay until their replacement is ready; these clear them then.
    const clearSamplePreview = () => {
      if (sampleObjectUrlRef.current) URL.revokeObjectURL(sampleObjectUrlRef.current);
      sampleObjectUrlRef.current = null;
      setSamplePreview(null);
      setDeepRegion(null);
    };
    const clearShownPreview = () => {
      replacePreviewObjectUrl(null);
      clearSamplePreview();
      setRegionEstimate(null);
      settledPreviewSourceRef.current = null;
    };
    if (avifExportBlocked) {
      clearShownPreview();
      setPreview(INITIAL_EXPORT_PREVIEW_STATE);
      return;
    }
    const previewSource = [review.generation, exportScope].join(':');
    let canceled = false;
    // Kept when the encode then fails: a WebP too large to write is settled by fitting the size, which needs these.
    let readSize: Pick<ExportPreviewState, 'scope' | 'sourceGeneration' | 'sourceWidth' | 'sourceHeight'> | null = null;
    const previewController = new AbortController();
    const maxSourceEdge = Math.max(documentWidth ?? 0, documentHeight ?? 0);
    // Sample tiles stand in only when the written file itself is large: a 1600 px export of a 6000 px
    // photo is encoded at its real size, so its bytes are exact.
    const targetEncodedSize = exportEncodedSize(documentWidth ?? 0, documentHeight ?? 0, previewOptions);
    const sampledDocument = exportScope === 'document' && maxSourceEdge > EXPORT_PREVIEW_DETAIL_THRESHOLD
      && Math.max(targetEncodedSize.width, targetEncodedSize.height) > EXPORT_PREVIEW_DETAIL_THRESHOLD;
    // Canvas pixels measure the file exactly, in any 8-bit format; only browser-displayable ones also show it.
    const readsPixels = Boolean(readExportPreviewPixels) && !deepColor && estimateEligibility.eligible && typeof Worker !== 'undefined';
    const canEncodePixels = readsPixels && isBrowserDisplayableExportFormat(exportFormat);
    // A large output the pixel path does not measure gets a centre-region estimate first.
    const regionMeasured = sampledDocument && !canEncodePixels && !deepColor && estimateEligibility.eligible && typeof Worker !== 'undefined';
    // A large TIFF or PDF output keeps that estimate and is never encoded whole for a preview; a displayable
    // format without canvas pixels is still measured from the full snapshot, as before.
    const regionEstimated = regionMeasured && !isBrowserDisplayableExportFormat(exportFormat);
    // Where the bytes come from elsewhere the snapshot is only the picture, so it never reads the full-size photo again.
    // 16-bit TIFF bytes are never measured from the 8-bit snapshot, so it is only the picture too, sized as for 8-bit TIFF.
    const captureMaxEdge = !estimateEligibility.eligible || (sampledDocument && (canEncodePixels || regionEstimated))
      || (deepColor && maxSourceEdge > EXPORT_PREVIEW_DETAIL_THRESHOLD)
      ? EXPORT_PREVIEW_MAX_EDGE
      : readsPixels || deepColor ? Math.min(Math.max(64, maxSourceEdge), EXPORT_PREVIEW_DETAIL_THRESHOLD)
        : Math.max(64, maxSourceEdge);
    // That small picture is no view of actual pixels, so a large 16-bit TIFF also reads a centre region at document scale.
    const deepRegionWanted = deepColor && exportScope === 'document' && maxSourceEdge > EXPORT_PREVIEW_DETAIL_THRESHOLD;
    // Full-size pixels are read once per source and scope, whatever the format or size.
    const pixelsKey = previewSource;
    const snapshotKey = [review.generation, exportScope, backgroundForFormat, captureMaxEdge].join(':');

    // The last picture and size stay on screen, marked as updating; what other panels trust is cleared now.
    setPreview((current) => ({
      ...current,
      measuredEncodingKey: null,
      error: null,
      measurementNote: deepMeasurementNote ?? estimateEligibility.reason,
      status: 'loading',
    }));

    // A change after a settled preview (a Quality drag) waits for the setting to settle; the first one runs at once.
    const settleDelay = settledPreviewSourceRef.current === previewSource ? EXPORT_PREVIEW_SETTLE_MS : 0;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (!sourceIsCurrent(review)) return;
        if (!snapshotComposite) {
          if (!canceled && requestId === previewRequestRef.current && sourceIsCurrent(review)) {
            clearShownPreview();
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              error: EXPORT_DELIVERY_COPY.unavailable,
              measurementNote: 'The file size shows here once the preview is ready.',
              status: 'error',
            });
          }
          return;
        }

        try {
          const captureSnapshot = async (): Promise<CompositeSnapshot | null> => {
            if (snapshotCacheRef.current?.key === snapshotKey) return snapshotCacheRef.current.snapshot;
            if (!sourceIsCurrent(review)) return null;
            const expectedDocument = review.expectation.document.deref();
            if (!expectedDocument) return null;
            const capture = snapshotInFlightRef.current?.key === snapshotKey ? snapshotInFlightRef.current.promise : snapshotComposite({
              background: backgroundForFormat,
              documentId: documentId ?? undefined,
              expectedDocument,
              expectedRevision: documentRevision ?? undefined,
              maxEdge: captureMaxEdge,
              scope: exportScope,
            });
            snapshotInFlightRef.current = { key: snapshotKey, promise: capture };
            let snapshot: CompositeSnapshot | null;
            try { snapshot = await capture; }
            finally { if (snapshotInFlightRef.current?.promise === capture) snapshotInFlightRef.current = null; }
            if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return null;
            if (snapshot) snapshotCacheRef.current = { key: snapshotKey, snapshot };
            return snapshot;
          };

          let snapshot: CompositeSnapshot | null = null;
          let directEncoded: Blob | null = null;
          let needsThumbnail = false;
          let overview = 'pending' as 'pending' | 'shown' | 'failed';
          const sampledPixelPreview = canEncodePixels || (readsPixels && exportFormat === 'pdf');
          if (readsPixels && (sampledPixelPreview || !sampledDocument)) {
            const expectedDocument = review.expectation.document.deref();
            const read = readExportPreviewPixels;
            if (!expectedDocument || !read) return;
            const request = { document: expectedDocument, revision: documentRevision ?? expectedDocument.revision, signal: previewController.signal, scope: exportScope };
            const paintStandIn = (standIn: CompositeSnapshot | null) => {
              if (!canceled && standIn && requestId === previewRequestRef.current && sourceIsCurrent(review)) setPreview((current) => current.status === 'loading' && current.dataUrl === null ? { ...current, dataUrl: standIn.dataUrl } : current);
            };
            // Reading and encoding a large photo takes a while; a small picture of it stands in the frame at once.
            if (settledPreviewSourceRef.current === null && !sampledDocument && maxSourceEdge > EXPORT_PREVIEW_DETAIL_THRESHOLD) {
              void snapshotComposite({ background: backgroundForFormat, documentId: documentId ?? undefined, expectedDocument, expectedRevision: documentRevision ?? undefined, maxEdge: EXPORT_PREVIEW_MAX_EDGE, scope: exportScope }).then(paintStandIn, () => undefined);
            }
            const wholeImagePromise = sampledPixelPreview && sampledDocument ? captureSnapshot() : null;
            if (wholeImagePromise && settledPreviewSourceRef.current === null) void wholeImagePromise.then(paintStandIn, () => undefined);
            const { encodePreviewInWorker } = await import('@/lib/export/encoderWorker');
            if (sampledPixelPreview && sampledDocument) {
              const sampleKey = pixelsKey + (exportFormat === 'png' ? ':png' : exportFormat === 'pdf' ? ':pdf' : ':lossy');
              if (otherSampleRef.current?.key === sampleKey) [sampleCacheRef.current, otherSampleRef.current] = [otherSampleRef.current, sampleCacheRef.current];
              let sample = sampleCacheRef.current?.key === sampleKey ? sampleCacheRef.current.sample : null;
              if (!sample) {
                const { exportSampleRects } = await import('@/lib/export/previewEstimate');
                const cachedAtlas = !canEncodePixels ? [sampleCacheRef.current, otherSampleRef.current].find((entry) => entry?.key === pixelsKey + ':png')?.sample.atlas : undefined;
                const [visible, atlas] = await Promise.all([
                  canEncodePixels ? read({ ...request, rect: exportSampleRegion(expectedDocument.width, expectedDocument.height) }) : Promise.resolve(undefined),
                  cachedAtlas ? Promise.resolve(cachedAtlas) : read({ ...request, rects: exportSampleRects(expectedDocument.width, expectedDocument.height, exportFormat) }),
                ]);
                if (canceled || !sourceIsCurrent(review)) return;
                if ((canEncodePixels && !visible) || !atlas) throw new Error('The compositor did not return an export preview.');
                sample = { ...(visible ? { visible } : {}), atlas, width: expectedDocument.width, height: expectedDocument.height };
                sampleCacheRef.current = { key: sampleKey, sample };
              }
              const [result, wholeImage] = await Promise.all([encodePreviewInWorker(sample, previewOptions, previewController.signal), wholeImagePromise!]);
              if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return;
              if (!wholeImage) throw new Error('The compositor did not return an export preview.');
              replacePreviewObjectUrl(null);
              clearSamplePreview();
              setRegionEstimate(result.estimate !== undefined ? { group: sizeGroup, bytes: result.estimate } : null);
              if (canEncodePixels) { sampleObjectUrlRef.current = URL.createObjectURL(result.blob); setSamplePreview(sampleObjectUrlRef.current); }
              settledPreviewSourceRef.current = previewSource;
              setPreview({ ...INITIAL_EXPORT_PREVIEW_STATE, status: 'ready', dataUrl: wholeImage.dataUrl, fallbackReason: canEncodePixels ? null : 'unsupported',
                // The estimate was measured for these settings; byteSize stays null because it is not the file.
                measuredEncodingKey: comparisonEncodingKey,
                documentId, documentRevision, sourceGeneration: review.generation, scope: exportScope,
                sourceWidth: sample.width, sourceHeight: sample.height,
                measurementNote: EXPORT_FLOW_COPY.regionEstimate });
              return;
            }
            const pixels = pixelsCacheRef.current?.key === pixelsKey ? pixelsCacheRef.current.pixels : await read(request);
            if (canceled || !sourceIsCurrent(review)) return;
            if (!pixels) throw new Error('The compositor did not return an export preview.');
            pixelsCacheRef.current = { key: pixelsKey, pixels };
            readSize = { scope: exportScope, sourceGeneration: review.generation, sourceWidth: pixels.width, sourceHeight: pixels.height };
            const encodedSize = exportEncodedSize(pixels.width, pixels.height, previewOptions);
            needsThumbnail = canEncodePixels && Math.max(encodedSize.width, encodedSize.height) > EXPORT_PREVIEW_DETAIL_THRESHOLD;
            // Resampled once per size: Quality and format changes encode the kept export-size pixels to the same bytes.
            const { exportResamplePlan } = await import('@/lib/export/exportResample');
            const plan = exportResamplePlan(pixels.width, pixels.height, previewOptions);
            const resamples = plan.resize !== null || plan.fit !== null;
            const resampledKey = pixelsKey + ':' + plan.key;
            const resampled = resamples && resampledCacheRef.current?.key === resampledKey ? resampledCacheRef.current.pixels : null;
            const overviewIsCurrent = () => !canceled && requestId === previewRequestRef.current && sourceIsCurrent(review);
            const [result, picture] = await Promise.all([
              encodePreviewInWorker(resampled ?? pixels, resampled ? plan.options : previewOptions, previewController.signal, needsThumbnail ? thumbnail => {
                if (!overviewIsCurrent()) return;
                overview = 'shown';
                const url = replacePreviewObjectUrl(thumbnail);
                setPreview(current => ({ ...current, dataUrl: url, overviewPending: false }));
              } : undefined, { keepResampled: resamples && !resampled, sourceLongEdge: Math.max(pixels.width, pixels.height),
                // No overview: no picture, as when none was ever made, never the earlier settings' picture.
                onOverviewFailed: () => {
                  if (!overviewIsCurrent()) return;
                  overview = 'failed';
                  replacePreviewObjectUrl(null);
                  setPreview(current => ({ ...current, dataUrl: null, overviewPending: false }));
                } }),
              // A format the browser cannot show is pictured by a snapshot of at most 2048 px.
              canEncodePixels ? null : captureSnapshot(),
            ]);
            if (canceled || !sourceIsCurrent(review)) return;
            if (result.resampled) resampledCacheRef.current = { key: resampledKey, pixels: result.resampled };
            directEncoded = result.blob;
            if (!canEncodePixels && !picture) throw new Error('The compositor did not return an export preview.');
            snapshot = picture ?? { blob: result.blob, dataUrl: '', width: pixels.width, height: pixels.height,
              sourceWidth: pixels.width, sourceHeight: pixels.height };
          }

          let nextRegionEstimate = null as number | null;
          if (regionMeasured) {
            const expectedDocument = review.expectation.document.deref();
            if (!expectedDocument) return;
            const regionWidth = Math.min(256, expectedDocument.width);
            const regionHeight = Math.min(256, expectedDocument.height);
            const region = regionCacheRef.current?.key === snapshotKey ? regionCacheRef.current.snapshot : await snapshotComposite({
              expectedDocument, expectedRevision: documentRevision ?? undefined,
              background: backgroundForFormat, scope: 'document', maxEdge: 256, maxBytes: 2_000_000,
              rect: { x: Math.floor((expectedDocument.width - regionWidth) / 2), y: Math.floor((expectedDocument.height - regionHeight) / 2), width: regionWidth, height: regionHeight },
            });
            if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return;
            if (region) {
              regionCacheRef.current = { key: snapshotKey, snapshot: region };
              const [{ encodePreviewInWorker }, image] = await Promise.all([
                import('@/lib/export/encoderWorker'), decodeBlobToImageData(region.blob),
              ]);
              const pixels = { width: image.width, height: image.height, data: new Uint8Array(image.data) };
              const encodedRegion = await encodePreviewInWorker({ visible: pixels, atlas: pixels,
                width: expectedDocument.width, height: expectedDocument.height }, previewOptions, previewController.signal);
              if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return;
              nextRegionEstimate = encodedRegion.estimate ?? null;
              // Shown while the whole file is still being measured, as before.
              setRegionEstimate(nextRegionEstimate !== null ? { group: sizeGroup, bytes: nextRegionEstimate } : null);
            }
          }
          snapshot ??= await captureSnapshot();

          if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return;

          let deepRegionUrl = null as string | null;
          const regionDocument = deepRegionWanted ? review.expectation.document.deref() : undefined;
          if (regionDocument) {
            const width = Math.min(DEEP_REGION_WIDTH, regionDocument.width);
            const height = Math.min(DEEP_REGION_HEIGHT, regionDocument.height);
            const regionKey = [review.generation, backgroundForFormat].join(':');
            if (deepRegionCacheRef.current?.key === regionKey) deepRegionUrl = deepRegionCacheRef.current.dataUrl;
            else {
              const region = await snapshotComposite({
                background: backgroundForFormat, documentId: documentId ?? undefined, expectedDocument: regionDocument,
                expectedRevision: documentRevision ?? undefined, maxBytes: 4_000_000, maxEdge: Math.max(width, height), scope: 'document',
                rect: { x: Math.floor((regionDocument.width - width) / 2), y: Math.floor((regionDocument.height - height) / 2), width, height },
              }).catch(() => null);
              if (canceled || requestId !== previewRequestRef.current || !sourceIsCurrent(review)) return;
              // Only a region read 1:1 is shown as actual pixels; a scaled-down one is no better than the picture.
              if (region?.dataUrl && region.width === width && region.height === height) {
                deepRegionUrl = region.dataUrl;
                deepRegionCacheRef.current = { key: regionKey, dataUrl: region.dataUrl };
              }
            }
          }

          if (!snapshot) {
            throw new Error('The compositor did not return an export preview.');
          }

          let byteSize: number | null = null;
          let measurementNote = deepMeasurementNote ?? estimateEligibility.reason;
          let encodedPreviewBlob: Blob | null = null;
          let measurementError: string | null = null;

          if (estimateEligibility.eligible && deepMeasurementNote === null) {
            try {
              if (directEncoded) {
                byteSize = directEncoded.size;
                encodedPreviewBlob = directEncoded;
              } else if (regionEstimated) {
                // The picture is smaller than the file, so encoding it would measure the wrong file: the region estimate stands.
                if (nextRegionEstimate === null) throw new Error('The region estimate is unavailable.');
              } else {
                const encoded = typeof Worker !== 'undefined'
                  ? await (await import('@/lib/export/encoderWorker')).encodeBlobInWorker(snapshot.blob, previewOptions, previewController.signal)
                  : await (async () => {
                    const image = await decodeBlobToImageData(snapshot.blob);
                    return encodePixelsToBlob({ width: image.width, height: image.height, data: new Uint8Array(image.data) }, previewOptions);
                  })();
                byteSize = encoded.size;
                encodedPreviewBlob = encoded;
              }
            } catch (error) {
              measurementError = isWebpRefusal(error) ? error.message : EXPORT_WORKSPACE_COPY.measurementFailed;
              measurementNote = measurementError;
            }
          }

          if (!canceled && requestId === previewRequestRef.current && sourceIsCurrent(review)) {
            const encodedPreview = encodedPreviewBlob !== null
              && isBrowserDisplayableExportFormat(exportFormat)
              && typeof URL.createObjectURL === 'function';
            if (!encodedPreview) replacePreviewObjectUrl(null);
            const fallbackReason = encodedPreview
              ? null
              : !estimateEligibility.eligible || deepMeasurementNote !== null
                ? 'too-large'
                : !isBrowserDisplayableExportFormat(exportFormat)
                  ? 'unsupported'
                  : 'error';
            setPreview({
              byteSize,
              measuredEncodingKey: comparisonEncodingKey,
              // A large file's overview arrives after its size: the last picture stays until then.
              dataUrl: !encodedPreview ? snapshot.dataUrl
                // Until it does, that earlier picture is marked as updating (overviewPending), never shown as current.
                : needsThumbnail ? overview === 'pending' ? shownPreviewUrlRef.current : overview === 'shown' ? previewObjectUrlRef.current : null
                  : replacePreviewObjectUrl(encodedPreviewBlob),
              overviewPending: encodedPreview && needsThumbnail && overview === 'pending',
              actualPixelsBlob: needsThumbnail && encodedPreview ? encodedPreviewBlob : null,
              documentId,
              documentRevision,
              sourceGeneration: review.generation,
              error: measurementError,
              fallbackReason,
              measurementNote,
              scope: exportScope,
              source: encodedPreview ? 'encoded' : 'source',
              sourceHeight: snapshot.sourceHeight,
              sourceWidth: snapshot.sourceWidth,
              status: 'ready',
            });
            clearSamplePreview();
            setDeepRegion(deepRegionUrl);
            setRegionEstimate(nextRegionEstimate !== null ? { group: sizeGroup, bytes: nextRegionEstimate } : null);
            settledPreviewSourceRef.current = previewSource;
          }
        } catch (error) {
          if (!canceled && requestId === previewRequestRef.current && sourceIsCurrent(review)) {
            clearShownPreview();
            const reason = isWebpRefusal(error) ? error.message : EXPORT_WORKSPACE_COPY.previewFailed;
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              ...readSize,
              error: reason,
              measurementNote: reason,
              status: 'error',
            });
          }
        }
      })();
    }, settleDelay);

    return () => {
      canceled = true;
      previewController.abort();
      window.clearTimeout(timer);
    };
  }, [
    readExportPreviewPixels,
    snapshotComposite,
    previewOptions, sizeGroup,
    avifExportBlocked,
    backgroundForFormat,
    comparisonEncodingKey,
    deepMeasurementNote,
    deepColor,
    documentHeight,
    documentId,
    documentRevision,
    documentWidth,
    estimateEligibility.eligible,
    estimateEligibility.reason,
    exportFormat,
    exportScope,
    open,
    openingSettingsPending,
    previewRetryGeneration,
    review,
    sourceCurrent,
    sourceIsCurrent,
  ]);

  useEffect(() => () => {
    if (sampleObjectUrlRef.current) URL.revokeObjectURL(sampleObjectUrlRef.current);
    const url = previewObjectUrlRef.current;
    previewObjectUrlRef.current = null;
    if (url && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, []);

  // ── 5. Queue, Scope, and Preset Controls ────────────────────────────────────

  const saveQuickPreset = () => {
    if (!shownQuickPreset || exportAbortRef.current || !sourceIsCurrent(review)
      || activeDimensions.width === null || activeDimensions.height === null) return;
    const updated: QuickExportPreset = {
      ...shownQuickPreset, ppi: print?.ppi, paper: print?.paper, format: exportFormat, quality: wantedQuality ?? exportQuality, background: backgroundForFormat, metadataPolicy,
      size: quickExportSizeForTarget({
        scale: limitAskedScale ?? activeTarget.scale,
        squareSize: deepColor ? undefined : squareSize,
        repeatLongEdge: !deepColor && exportScope === 'document' ? activeQueueItem.repeatLongEdge : undefined,
      }),
    };
    const saved = saveQuickExportPreset(updated);
    if (saved) setQuickPresets(loadQuickExportPresets());
    setPresetSaveNotice(saved ? EXPORT_FLOW_COPY.presetSaved : EXPORT_FLOW_COPY.presetFailed);
  };

  const cropForPaper = (paper: ExportPaper) => {
    const now = exportRunSettings({ files: [], quality: exportQuality, scope: exportScope, targets: selectedDownloadTargets }, documentName ?? undefined,
      { askedScale: limitAskedScale, wantedQuality, print });
    if (now && sourceIsCurrent(review) && !exportAbortRef.current) void paperCrop.start(paper, { ...now, id: quickPresetId || now.id });
  };

  const changeExportScope = (scope: ExportScope) => {
    const resolution = availableExportScope(scope, hasSelection, activeLayerExportable);
    setScopeFallbackNotice(resolution.notice);

    if (resolution.scope === exportScope) {
      return;
    }

    setExportScope(resolution.scope);
    setExportError(null);
    setExportErrorStorageFull(false);
    // The other scope's size is not this one's.
    lastSizeRef.current = null;
    setRegionEstimate(null);
    setPreview((current) => ({
      ...current,
      byteSize: null,
      scope: null,
      sourceHeight: null,
      sourceWidth: null,
    }));
  };

  const retryPreview = () => {
    if (!sourceIsCurrent(review)) return;
    previewRequestRef.current += 1;
    snapshotCacheRef.current = null;
    setPreviewRetryGeneration((current) => current + 1);
  };
  const applyPreset = (id: string) => {
    if (id === EXPORT_PRESET_MODIFIED || !open || !visit.active || !mountedRef.current || exporting || exportAbortRef.current) return;
    const preset = presetInventory.choose(id, (candidate) =>
      parseExportDeliveryPreset(exportPresetDelivery(candidate), candidate.format, candidate.sizes.length) !== null
      && (candidate.format !== 'avif' || avifSupported === true));
    if (!preset) {
      if (id !== EXPORT_PRESET_NONE) presetInventory.announce(EXPORT_WORKSPACE_COPY.unavailableDeliveryPreset);
      return;
    }

    setSquareSize(undefined);
    setQuickPresetId('');
    setPrint(null);
    const delivery = exportPresetDelivery(preset);
    if (preset.format !== exportFormat) rememberFormatDraft();
    presetFormatApplyRef.current = preset.format !== exportFormat ? { visit, primary: preset.format } : null;
    setFormatSet({ primary: preset.format, companions: delivery.companions });
    onFormatChange(preset.format);
    onBackgroundChange(delivery.authoredBackground);
    onQualityChange(preset.quality);
    setPreviewBackdrop(preset.previewBackdrop);
    setLimitNotice(null);
    setQueue((current) => seedExportQueue(preset.sizes, current.nextId, delivery.included));
    setByteLimitDraft(exportByteLimitDraftFor(delivery.maxBytes ?? undefined));
    sizeFit.follow();
    setBitDepth(8);
    const scopeResolution = availableExportScope(preset.scope, hasSelection, activeLayerExportable);
    setExportScope(scopeResolution.scope);
    setScopeFallbackNotice(scopeResolution.notice);
    setPresetName(preset.name);
    presetInventory.announce(exportPresetApplied(preset.name, Boolean(scopeResolution.notice), id.startsWith('session:')));
  };
  const updateExportMetadata = (field: keyof ExportMetadata, value: string) => {
    if (!sourceIsCurrent(review)) return;
    setMetadataStatusMessage('');
    setMetadataDraft({ replacementEpoch: review.expectation.replacementEpoch, values: { ...exportMetadata, [field]: value } });
  };
  const clearExportMetadata = () => {
    if (!hasMetadata) {
      return;
    }
    setMetadataDraft(null);
    setMetadataStatusMessage('Metadata cleared.');
  };
  // ── 6. Export Batch Recovery ─────────────────────────────────────────────────

  const submit = async (mode: 'fresh' | 'remaining' | 'revised' | 'restart' = 'fresh') => {
    if (!open || openingSettingsPending || !visit.active || !mountedRef.current || exportAbortRef.current || !sourceIsCurrent(review)
      || byteLimit.error || queueError || selectedDownloadTargets.length === 0
      || formatPlan.error
      || downloadTargets.length !== formatPlan.queuedCount || exporting || avifExportBlocked) {
      return;
    }
    if (mode === 'fresh' && partialBatch) return;
    if (mode === 'remaining' && (!partialBatch || partialBatchInvalid || remainingReason)) return;
    const revisedPlan = mode === 'revised' && partialBatch && !partialSourceInvalid
      ? planExportRemainingRevision(partialBatch, exportConfigurationFingerprint, selectedDownloadTargets, exportQuality, byteLimit.maxBytes) : null;
    const revisedRun = revisedPlan && partialBatch ? reviseExportRemaining(partialBatch, revisedPlan) : null;
    if (mode === 'revised' && (!revisedRun || remainingReason)) return;

    const resuming = mode === 'remaining' && partialBatch !== null && !partialBatchInvalid;
    let admitted: ExportRunRecord = revisedRun ? { ...revisedRun, outcome: 'running', announcement: '' }
      : resuming ? { ...partialBatch, outcome: 'running', announcement: '' } : {
      background: backgroundForFormat,
      bitDepth: deepColor ? 16 : 8,
      completed: 0,
      documentId,
      documentRevision,
      fingerprint: exportConfigurationFingerprint,
      format: exportFormat,
      ...(byteLimit.maxBytes !== undefined ? { maxBytes: byteLimit.maxBytes } : {}),
      metadata: deliveryMetadataSupported && hasMetadata ? { ...exportMetadata } : undefined,
      outcome: 'running',
      files: selectedDownloadTargets.map((target) => ({ status: 'not-requested', fileName: target.fileName, decision: null, hadUnconfirmedRequest: false })),
      activeIndex: null,
      announcement: '',
      quality: exportQuality,
      scope: exportScope,
      targets: selectedDownloadTargets.map(freezeExportFileDescriptor),
      total: selectedDownloadTargets.length,
      queuedCount: formatPlan.queuedCount,
      source: review.summary,
      sourceGeneration: review.generation,
    };
    const runIndices = exportRemainingIndices(admitted);
    const completedBeforeRun = admitted.completed;
    const total = admitted.total;
    const singleFileName = total === 1 ? (admitted.targets[0]?.fileName ?? null) : null;

    if (runIndices.length === 0) return;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    const ownsRun = () => mountedRef.current && visit.active && exportAbortRef.current === controller;
    if (!sourceIsCurrent(review)) {
      exportAbortRef.current = null;
      return;
    }
    const primary = primaryActionRef.current;
    const surface = primary?.closest('[role="dialog"]');
    // Enter in a field exports too; the finished screen has no fields, so Done takes the keyboard from either.
    const origin = document.activeElement;
    if (primary && surface && origin && primary.form?.contains(origin)
      && document.hasFocus() && document.visibilityState === 'visible') {
      const intent = { target: primary, origin, surface, visit, controller, retired: false, dispose: () => {} };
      const retire = () => { intent.retired = true; };
      const focusChanged = (event: FocusEvent) => {
        // Radix may focus the same surface after native disabled-button blur.
        if (event.target !== primary && !(event.target === surface && primary.disabled)) retire();
      };
      document.addEventListener('focusin', focusChanged, true);
      document.addEventListener('pointerdown', retire, true);
      document.addEventListener('keydown', retire, true);
      document.addEventListener('visibilitychange', retire);
      window.addEventListener('blur', retire);
      intent.dispose = () => {
        document.removeEventListener('focusin', focusChanged, true);
        document.removeEventListener('pointerdown', retire, true);
        document.removeEventListener('keydown', retire, true);
        document.removeEventListener('visibilitychange', retire);
        window.removeEventListener('blur', retire);
      };
      terminalFocusRef.current = intent;
    }
    setCompletionDetailsOpen(false);
    setExporting(true);
    setExportError(null);
    setExportErrorStorageFull(false);
    setExportProgress({ completed: completedBeforeRun, total, activeIndex: runIndices[0] ?? null, singleFileName, stopRequested: false });
    setRunRecord(admitted);

    try {
      // A file over the largest size, or too long for its format, does not keep back the ones after it.
      for (let batch: readonly number[] = runIndices; batch.length > 0;) {
        const sending = batch;
        await onSubmit({
          background: admitted.background,
          bitDepth: admitted.bitDepth,
          format: admitted.format,
          ...(admitted.maxBytes !== undefined ? { maxBytes: admitted.maxBytes } : {}),
          metadata: admitted.metadata ? { ...admitted.metadata } : undefined,
          quality: admitted.quality,
          scope: admitted.scope,
          sourceExpectation: review.expectation,
          targets: sending.map((index) => admitted.targets[index]!),
        }, {
          onProgress: (_completed, _total, currentIndex) => {
            if (!ownsRun()) {
              controller.abort();
              return;
            }
            admitted = { ...admitted, activeIndex: currentIndex === null ? admitted.activeIndex : sending[currentIndex] ?? null };
            setExportProgress({ completed: admitted.completed, total, activeIndex: admitted.activeIndex, singleFileName, stopRequested: controller.signal.aborted });
            setRunRecord(admitted);
          },
          onDelivery: (index, delivery) => {
            // Capture evidence before any React publication can reenter the host.
            const targetIndex = sending[index];
            if (targetIndex === undefined) return;
            admitted = recordExportDelivery(admitted, targetIndex, delivery);
            if (!ownsRun()) {
              controller.abort();
              return;
            }
            setExportProgress({ completed: admitted.completed, total, activeIndex: admitted.activeIndex, singleFileName, stopRequested: controller.signal.aborted });
            setRunRecord(admitted);
          },
          signal: controller.signal,
        });
        const stopped = sending.findIndex((index) => admitted.files[index]!.status !== 'download-requested');
        batch = stopped >= 0 && ownsRun() && !controller.signal.aborted && isExportRefusalReason(admitted.files[sending[stopped]!]!.reason)
          ? sending.slice(stopped + 1) : [];
      }
      rememberExportRun(admitted, review.summary.documentName, review.expectation.replacementEpoch, { askedScale: limitAskedScale, wantedQuality, print, seeThrough,
        repeated: activeQuickPresetId === 'last-used' ? lastPreset?.files : undefined });
      if (!ownsRun()) return;

      const storageFullFile = admitted.files.find(
        (file) => file.storageFull && file.decision !== 'omit' && file.status !== 'download-requested',
      );
      const sourceChanged = admitted.files.some((file) => file.sourceChanged);
      const outstanding = exportRemainingIndices(admitted).length > 0;
      const warning = admitted.files.some((file) => file.reason || file.hadUnconfirmedRequest || file.decision === 'omit');
      if (outstanding || warning) {
        // Stopping before any download was requested leaves nothing behind.
        if (controller.signal.aborted && !sourceChanged && admitted.completed === 0 && !admitted.files.some((file) => file.hadUnconfirmedRequest)) {
          setRunRecord(null); setExportError(null); setExportErrorStorageFull(false); return;
        }
        const reason = sourceChanged ? EXPORT_SOURCE_REVIEW_COPY.stopped
          : storageFullFile?.reason ? storageFullFile.reason
            : exportNeedsDecision(admitted) ? EXPORT_WORKSPACE_COPY.chooseRecovery
              : admitted.files.some((file) => file.status === 'download-requested' && file.reason) ? EXPORT_WORKSPACE_COPY.publicationHint
                : EXPORT_WORKSPACE_COPY.retainedHint;
        // A plain failure leads with what happened; a stop, a recovery choice or a source change keeps its own reason.
        const plainFailure = reason === EXPORT_WORKSPACE_COPY.retainedHint && !controller.signal.aborted;
        const refused = admitted.files.find((file) => file.status !== 'download-requested' && file.decision !== 'omit' && isExportRefusalReason(file.reason));
        const message = plainFailure
          ? exportBatchFailureMessage(
            Math.max(1, total - admitted.completed), total, admitted.completed, singleFileName ?? refused?.fileName ?? null,
            admitted.files.some((file) => file.reason === EXPORT_DELIVERY_COPY.stalled),
            refused?.reason)
          : exportBatchOutcomeMessage(admitted.completed, total, reason);
        setExportError(message);
        setExportErrorStorageFull(!sourceChanged && storageFullFile !== undefined);
        admitted = { ...admitted, activeIndex: null, outcome: sourceChanged ? 'source-changed'
          : controller.signal.aborted && outstanding ? 'stopped' : outstanding ? 'failed' : 'finished',
          announcement: message };
        setRunRecord(admitted);
        return;
      }
      admitted = { ...admitted, activeIndex: null, outcome: 'finished',
        announcement: exportBatchOutcomeMessage(admitted.completed, total) };
      setRunRecord(admitted);
    } catch (error) {
      if (!ownsRun()) return;
      const sourceChanged = error instanceof ExportSourceChangedError;
      const storageFull = !sourceChanged && error instanceof StorageFullError;
      // A throw outside the typed native adapter cannot establish browser delivery.
      const index = admitted.activeIndex;
      if (index !== null && admitted.files[index]?.status !== 'download-requested') {
        admitted = recordExportDelivery(admitted, index, {
          status: sourceChanged ? 'not-requested' : 'request-unconfirmed',
          fileName: admitted.targets[index]!.fileName,
          reason: exportDeliveryReason(error),
          ...(sourceChanged ? { sourceChanged: true as const } : {}),
          ...(storageFull ? { storageFull: true as const } : {}),
        });
      }
      const reason = sourceChanged ? EXPORT_SOURCE_REVIEW_COPY.stopped : exportDeliveryReason(error);
      setExportError(exportBatchOutcomeMessage(admitted.completed, total, reason));
      setExportErrorStorageFull(storageFull);
      admitted = { ...admitted, activeIndex: null, outcome: sourceChanged ? 'source-changed' : 'failed',
        announcement: exportBatchOutcomeMessage(admitted.completed, total, reason) };
      setRunRecord(admitted);
    } finally {
      if (ownsRun()) {
        // Historical projection is outside the native error classifier and cannot create retry evidence.
        try {
          publishDeliveryReceipt(admitted);
        } finally {
          exportAbortRef.current = null;
          setExporting(false);
          setExportProgress(null);
        }
      }
    }
  };
  const chooseRecovery = (index: number, decision: 'retry' | 'omit') => {
    if (!partialBatch || recoveryReason || exportAbortRef.current || !mountedRef.current || !sourceIsCurrent(review)) return;
    const file = partialBatch.files[index];
    if (!file?.hadUnconfirmedRequest || file.status === 'download-requested') return;
    setRunRecord((current) => current === partialBatch ? { ...current,
      files: current.files.map((entry, fileIndex) => fileIndex === index ? { ...entry, decision } : entry),
      announcement: exportRecoveryAnnouncement(file.fileName, decision),
    } : current);
    setExportError(null);
    setExportErrorStorageFull(false);
  };
  // Every export owns a worker that Stop can terminate before its download request.
  const canStopExportBatch = exporting;
  const exportFooterAction = exportFooterActionMeta(exporting, exportProgress?.stopRequested);
  const successfulCompletion = exportCompletedSuccessfully(partialBatch, exportError);
  // The desktop app can show the file it just saved; a browser offers no such action.
  const revealExport = successfulCompletion && partialBatch?.files.length === 1
    ? revealSavedFileAction(partialBatch.files[0]!.fileName) : undefined;
  // One file is over in a moment and the footer says so; its details would push every setting down and back.
  const oneFileRunning = exporting && runRecord?.total === 1;
  const settledComplete = partialBatch !== null && exportRemainingIndices(partialBatch).length === 0;
  useLayoutEffect(() => {
    if (exporting) return;
    const intent = terminalFocusRef.current;
    terminalFocusRef.current = null;
    if (!intent) return;
    intent.dispose();
    const { target, surface } = intent;
    // Restore only the native disabled seat's unclaimed focus, never a later gesture or view.
    if (settledComplete && !exportError && !intent.retired && !intent.controller.signal.aborted
      && open && visit.active && intent.visit === visit && mountedRef.current
      && document.hasFocus() && document.visibilityState === 'visible'
      && (document.activeElement === document.body || document.activeElement === surface
        || (document.activeElement === intent.origin && intent.origin.getClientRects().length === 0))
      && target === primaryActionRef.current && target.isConnected && !target.disabled
      && surface === target.closest('[role="dialog"]') && surface.getAttribute('data-state') === 'open'
      && !target.closest('[hidden], [inert], [aria-hidden="true"]')
      && target.getClientRects().length > 0) target.focus();
  }, [exportError, exporting, open, settledComplete, visit]);
  useLayoutEffect(() => {
    const origin = refreshFocusRef.current;
    if (!origin || !sourceCurrent) return;
    refreshFocusRef.current = null;
    const primary = primaryActionRef.current;
    const form = primary?.isConnected ? primary.form : null;
    const active = document.activeElement;
    if (!form || !open || !visit.active || !mountedRef.current
      || (active && active !== document.body && active !== origin && active !== form.closest('[role="dialog"]'))) return;
    // A natively disabled Export cannot hold focus; the first enabled control (the preset picker) takes it instead.
    const target = !primary!.disabled ? primary
      : form.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    target?.focus();
  }, [open, sourceCurrent, visit]);
  // Counts advance only on download requests; Stop leaves earlier requests intact.
  const exportBatchTotal = exportProgress?.total ?? selectedTargetCount;
  const exportBatchCompleted = exportProgress?.completed ?? 0;
  const exportEncodingLabel = exportBatchEncodingLabel(exportProgress?.activeIndex ?? exportBatchCompleted, exportBatchTotal);
  // The number belongs on the button only when the one file it saves is the one measured.
  const onlyTarget = selectedDownloadTargets.length === 1 ? selectedDownloadTargets[0] : undefined;
  const actionSize = onlyTarget && onlyTarget.format === exportFormat && onlyTarget.scale === activeTarget.scale
    && shownSize && (sizeKnown || lastSizeRef.current?.group === sizeGroup) ? exportSizeText(shownSize) : null;
  const smallerSize = exportSmallerSize(selectedDownloadTargets, scopedSourceWidth, scopedSourceHeight);
  const exportPrimaryLabel = exporting
    ? exportEncodingLabel
    : sizeFit.waiting ? EXPORT_BYTE_LIMIT_COPY.finding
    : partialBatch
      ? remainingRevision ? EXPORT_REMAINING_REVISION_COPY.action : EXPORT_WORKSPACE_COPY.remaining
      : exportPrimaryActionLabel(selectedTargetCount, selectedDownloadTargets[0]?.format ?? exportFormat, actionSize, smallerSize);
  const exportDisabledReason = exporting ? EXPORT_WORKSPACE_COPY.exportPending
    : sourceReason ?? byteLimit.error ?? (avifExportBlocked ? EXPORT_AVIF_PENDING_COPY.actionReason
      : displayedQueueError ?? scopedDimensionsReason ?? queueError
        ?? (effectiveSizeTargets.length === 0 ? EXPORT_WORKSPACE_COPY.queueEmpty
          : selectedTargetCount === 0 ? EXPORT_WORKSPACE_COPY.noneSelected : null));
  const primaryDisabledReason = exportDisabledReason ?? (partialBatch ? remainingReason : null);
  const exportBatchProgress = exporting
    ? {
        completed: exportBatchCompleted,
        total: exportBatchTotal,
      }
    : null;
  const configureNewDelivery = (origin: HTMLButtonElement) => {
    if (!open || !visit.active || !mountedRef.current || exportAbortRef.current || !partialBatch) return;
    const ownsFocus = document.hasFocus() && document.visibilityState === 'visible'
      && document.activeElement === origin && origin.isConnected;
    const surface = origin.closest('[role="dialog"]');
    // Committed now: the settings are not drawn on the finished screen, and a hidden field cannot take focus.
    flushSync(() => {
      setNameTyped(false);
      setNamesTaken(exportedNames());
      setRunRecord(null);
      setExportError(null);
      setExportErrorStorageFull(false);
      setExportProgress(null);
    });
    const target = fileNameInputRef.current;
    if (ownsFocus && target?.isConnected && !target.disabled
      && target.closest('[role="dialog"]') === surface
      && !target.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]')
      && target.getClientRects().length > 0) target.focus();
  };
  // A refused WebP goes on as PNG or JPEG. A run that sent nothing is over with it, so one press of Export saves the file.
  const leaveWebp = (format: ExportFormat) => {
    if (exportAbortRef.current) return;
    flushSync(() => {
      chooseFormat(format);
      if (partialBatch?.files.some((file) => file.status === 'download-requested' || file.hadUnconfirmedRequest)) return;
      setRunRecord(null);
      setExportError(null);
    });
    primaryActionRef.current?.focus();
  };
  // ── 7. Dialog Surface ────────────────────────────────────────────────────────

  useDialogFocusRestore(open);

  const closeTooltip = useQuietCloseTooltip(open);
  // Dragged by its header and back where it was left, as the dialogs built on the shared Dialog are.
  const place = useDialogPlace({ name: EXPORT_IMAGE_COPY.title, remember: true, seat: undefined });
  // A refusal is an answer. Each sentence is written once and then reaches the
  // user twice: as the tooltip while the control is live, and inside the
  // accessible name once `disabled` has killed every route into that tooltip.
  // A2 — what the simple form does not show but Export will still write, said in one line.
  const hiddenSettings = !moreOptions ? exportHiddenSettings({
    scope: hasSelection ? 'document' : exportScope, queue, formats: deliveryFormats, primary: exportFormat,
    // The full form shows the matte and the bit depth above the fold; a format without transparency always has a fill.
    background: simple && !opaqueMatteRequired ? exportBackground : 'transparent', deepColor: simple && deepColor,
    metadata: deliveryMetadataSupported && hasMetadata,
  }) : '';
  // The reason Export is refused, in the footer beside it unless the panel that owns it already says it.
  const footerReason = sizeGuard.notice ?? (exporting || partialBatch || primaryDisabledReason === sourceReason
    || primaryDisabledReason === displayedQueueError ? null : primaryDisabledReason);
  // A remembered scope that fell back is said in both forms; only the full form shows the scope choice.
  const formNotice = scopeFallbackNotice ?? (shownDocument && exportScope === 'document' && everyLayerHidden(shownDocument) ? EXPORT_FLOW_COPY.everyLayerHidden : null);
  const scopeNotice = formNotice ? (
    <div
      className="flex items-start gap-1.5 rounded bg-accent-surface px-2.5 py-2 text-[11px] leading-4 text-secondary"
      role="status"
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-hover" />
      <span>{formNotice}</span>
    </div>
  ) : null;
  const queuePanel = {
    deepColor, documentId, error: displayedQueueError, open, queue, rows: queueRows, scaleInputRef,
    limits: sizeLimits, limitNote,
    onEdit: (action: ExportQueueAction) => {
      if (deepColor) return;
      setLimitNotice(null);
      // Only a new size leaves the square; naming, ticking or picking its row keeps it.
      if (action.type === 'scale' || action.type === 'add') setSquareSize(undefined);
      setQueue((current) => editExportQueue(current,
        action.type === 'scale' && exportScope !== 'document' ? { type: 'scale', scale: action.scale } : action));
    },
    onSquare: switchSquare,
    square: squareSize === undefined || deepColor ? null : {
      size: squareSize, max: largestSquare, notice: heldClampText(squareNotice, { [EXPORT_FLOW_COPY.square]: squareSize }),
      onChange: (edge: number) => { setSquareNotice(null); chooseSquare(edge); },
      onClamp: (typed: number, committed: number) => setSquareNotice(heldClampNotice(EXPORT_FLOW_COPY.square, typed, committed, 'px')),
    },
    source: { width: scopedSourceWidth, height: scopedSourceHeight, unavailableReason: scopedDimensionsReason ?? displayedPreview.error
      ?? (documentId ? EXPORT_WORKSPACE_COPY.dimensionsPending : EXPORT_WORKSPACE_COPY.dimensionsNoDocument) },
  };
  const previewUrl = showDeepRegion ? deepRegion
    // Never the small picture under an Actual pixels label: nothing until the region arrives.
    : previewAt100 && deepPictureBounded ? null
    : actualPixelsBlob
    ? actualPixelsAsset?.blob === actualPixelsBlob ? actualPixelsAsset.url : null
    : displayedPreview.dataUrl;
  const previewUpdating = sourceCurrent && !avifSupportPending && previewUrl !== null
    && (displayedPreview.status === 'loading' || displayedPreview.overviewPending);
  const sizeSettled = displayedPreview.status === 'ready';
  // Only why there is no number; an estimate says so itself, with its sign and its tooltip.
  const sizeNote = avifSupportPending ? EXPORT_AVIF_PENDING_COPY.measurementNote
    : shownSize?.estimated ? null
      : sizeSettled && displayedPreview.byteSize !== null ? null
        : scopedDimensionsReason ?? (displayedPreview.status === 'loading' && estimateEligibility.eligible && deepMeasurementNote === null
          ? null : displayedPreview.measurementNote);
  const otherFormat = EXPORT_OTHER_FORMATS.find((format) => format === exportFormat);
  const formatChoices: DialogChoice<ExportFormat>[] = EXPORT_FORMAT_CARD_ORDER
    .filter((format) => format !== 'avif' || avifSupported === true || avifSupportPending)
    .map((format) => {
      const size = format !== exportFormat ? choiceSize(format) : sizeKnown || lastSizeRef.current?.group === sizeGroup
        ? shownSize && { size: shownSize, stale: !sizeKnown } : null;
      return { value: format, label: EXPORT_IMAGE_COPY.formatNames[format], hint: EXPORT_IMAGE_COPY.formatTraits[format],
        figure: size && exportSizeText(size.size), figureStale: size?.stale };
    });

  const pictureSize = showDeepRegion ? null
    : activeDimensions.width === null || activeDimensions.height === null ? null
      : !deepColor && squareSize !== undefined ? { width: squareSize, height: squareSize }
        : { width: activeDimensions.width, height: activeDimensions.height };
  // Source pixels stand in for the file when it is too large or cannot be displayed; a square file still shows its bars.
  const pictureFill = displayedPreview.source === 'source' && previewOptions.squareSize !== undefined && backgroundForFormat !== 'transparent'
    ? backgroundForFormat : undefined;
  const quietAssetLabel = previewAssetLabel === EXPORT_PREVIEW_ENCODED_LABEL || previewAssetLabel === EXPORT_FLOW_COPY.wholeSourcePreview || showNativeRegion
    || displayedPreview.status === 'loading' || displayedPreview.overviewPending;
  const previewImage = (
    <ExportPreviewViewport
      alt={showDeepRegion ? DEEP_REGION_LABEL : (documentName ?? 'Document') + ' ' + (showNativeRegion ? EXPORT_FLOW_COPY.wholeSourcePreview : previewAssetLabel).toLocaleLowerCase()}
      backdrop={previewBackdrop}
      fill={pictureFill}
      held={original.held}
      label={EXPORT_FLOW_COPY.previewFrame}
      original={original.url}
      patch={patch}
      patchAlt={EXPORT_FLOW_COPY.samplePreview}
      size={pictureSize}
      splitName={splitting ? `${exportDeliveryFormatLabel(exportFormat)} ${Math.round(exportQuality * 100).toString()}%` : null}
      src={previewUrl}
      updating={previewUpdating}
      view={previewView}
    >
      <PreviewBusy active={sourceCurrent && !original.held && (avifSupportPending || previewUpdating || patchBusy || displayedPreview.status === 'loading')}
        label={avifSupportPending ? EXPORT_AVIF_PENDING_COPY.previewLabel : EXPORT_PREVIEW_LOADING_LABEL} />
      {original.held ? <div className={clsx(PREVIEW_PLATE_CLASS, 'left-3 top-3')}>
        {(patch ? patch.original : original.url) ? null : <BusyMark size={12} />}{EXPORT_FLOW_COPY.original}
      </div> : null}
      <div className={quietAssetLabel ? 'sr-only' : clsx(PREVIEW_PLATE_CLASS, 'bottom-3 left-3')} data-export-preview-fallback={displayedPreview.fallbackReason ?? undefined}
        data-export-preview-source={avifExportBlocked ? undefined : showNativeRegion ? 'encoded' : displayedPreview.source} data-testid="export-preview-source">{previewAssetLabel}</div>
      {displayedPreview.status === 'error' ? (
        <div className="absolute inset-0 grid place-items-center p-4">
          <div className="max-w-[310px] rounded-floating bg-elevated px-4 py-3 text-center shadow-xl" role="alert">
            <AlertCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-danger" />
            <div className="text-[12px] font-medium text-primary">Preview unavailable</div>
            <div className="mt-1 text-[11px] leading-4 text-secondary">{displayedPreview.error}</div>
          </div>
        </div>
      ) : null}
    </ExportPreviewViewport>
  );
  // With a selection on the photo the choice stands in the open: nobody should export the whole photo by not finding it.
  const scopeChoice = (
    <ToggleGroup
      coarse="floor"
      items={[
        // The note under the group says what the chosen scope exports, so Whole image and Selection need no tooltip restating it.
        { value: 'document', label: 'Whole image' },
        {
          disabled: !hasSelection,
          disabledReason: selectionUnavailableReason ?? undefined,
          value: 'selection',
          label: 'Selection',
        },
        {
          disabled: !activeLayerExportable,
          disabledReason: layerUnavailableReason ?? undefined,
          value: 'active-layer',
          label: 'Layer',
          tooltip: activeLayerExportable && activeLayerName
            ? 'Export ' + activeLayerName + ' with its visible effects on transparency'
            : undefined,
        },
      ]}
      label="What to export"
      onValueChange={(value) => changeExportScope(value as ExportScope)}
      value={exportScope}
    />
  );
  const previewViewControls = (
    <ExportPreviewToolbar
      actualPixelsUnavailable={actualPixelsUnavailable}
      original={originalAvailable ? {
        disabledReason: regionOnly && !previewAt100 ? EXPORT_FLOW_COPY.originalNeedsActual : null,
        prepare: prepareOriginal,
        hold: (held) => {
          if (held) prepareOriginal();
          original.hold(held);
        },
        split: comparing,
        toggleSplit: () => {
          setComparing(!comparing);
          // Fitted, a file this large is only a small picture; its compression shows from 100%.
          if (!comparing && regionOnly && !previewAt100) previewView.actual();
        },
      } : null}
      view={previewView}
    >
      {simple ? null : <ToggleGroup
        coarse="floor"
        items={[
          // White and Black say what they show; only Grid needs its meaning.
          { value: 'transparent', label: 'Grid', tooltip: 'Checkerboard transparency preview' },
          { value: 'white', label: 'White' },
          { value: 'black', label: 'Black' },
        ]}
        label="Show preview on"
        onValueChange={(value) => setPreviewBackdrop(value as ExportPreviewBackdrop)}
        value={previewBackdrop}
      />}
    </ExportPreviewToolbar>
  );
  return (
    <DialogPrimitive.Root
      onOpenChange={(nextOpen) => {
        if (!exportAbortRef.current && visit.active) {
          onOpenChange(nextOpen);
        }
      }}
      open={open && !settingUp}
    >
      <DialogPrimitive.Portal>
        {/* The surface comes from the shared builder; only the two-line header and
            the status-carrying footer stay bespoke, because they are legitimately
            different from the 420px form shell. */}
        <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} ref={place.bindOverlay} />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={dialogSurfaceClass({
            className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
            // The finished state is one line and its details; the settings' two columns are gone.
            widthClass: successfulCompletion ? 'w-[min(520px,calc(100vw-24px))]' : 'w-[min(1120px,calc(100vw-24px))] md:h-[min(780px,calc(100vh-24px))]',
          })}
          data-export-form={simple ? 'simple' : 'full'}
          data-export-workspace="true"
          data-gimpshop-focus-layer="true"
          onKeyDown={pressDialogActionFromChoice}
          onKeyDownCapture={closeTooltip.wake}
          onPointerMove={closeTooltip.wake}
          onCloseAutoFocus={(event) => {
            // Radix's dead-trigger restore would otherwise race the frame
            // `useDialogFocusRestore` schedules. This surface builds its own Content, so it
            // must opt in explicitly; the restore itself is the shared one, not a copy.
            event.preventDefault();
            paperCrop.afterClose();
          }}
          onEscapeKeyDown={(event) => {
            // The size queue, metadata and scope are all configured in this one
            // surface, so an Escape meant to undo a mistyped width must not take
            // the rest of that work with it. The draft owns the first Escape;
            // the second, with the draft gone, closes as before.
            if (escapeBelongsToActiveDraft(event.target)) {
              event.preventDefault();
            // Compare Formats is a view inside Export: Escape goes back to the settings it was opened from.
            } else if (!successfulCompletion && comparisonOwnerRef.current?.close()) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            // Without this the focus scope takes the first tabbable candidate,
            // which is the header's own close button — so the first Enter after
            // opening the largest dialog in the app dismissed it.
            const target = scaleInputRef.current;
            if (target) {
              event.preventDefault();
              target.focus();
              target.select();
            }
          }}
          ref={place.bindSurface}
        >
          {/* The shared header insets 12 px; this body insets 16 px (px-4), the same as the footer, so the header starts where the body does.
              The right stays 12 px: the close button's own padding puts its glyph on the body's right edge. */}
          <div {...place.header} className={`${DIALOG_HEADER_RICH_CLASS} ${DIALOG_HEADER_GRIP_CLASS}`}>
            <div className="flex min-w-0 items-center gap-3">
              <DialogIconTile icon={Download} tone="tool" />
              <DialogPrimitive.Title className="shrink-0 text-[15px] font-semibold leading-5 text-primary">{EXPORT_IMAGE_COPY.title}</DialogPrimitive.Title>
              {source ? <p className="min-w-0 truncate text-[13px] leading-5 text-secondary">{exportReviewedSourceLabel(source, exportScope)}</p> : null}
            </div>
            <Tooltip content={EXPORT_IMAGE_COPY.close} {...closeTooltip.tooltip} side="bottom">
              <DialogPrimitive.Close asChild>
                <IconButton {...busyRefusal(exporting)} className={BUSY_REFUSED_CLASS} label={EXPORT_IMAGE_COPY.close} size="lg">
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </DialogPrimitive.Close>
            </Tooltip>
          </div>

          <form
            aria-busy={exporting}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              if (settledComplete || sizeFit.deferSubmit(event.currentTarget)) return;
              void submit(partialBatch ? remainingRevision ? 'revised' : 'remaining' : 'fresh');
            }}
          >
            {successfulCompletion || !sourceNotice ? null : <section aria-label={EXPORT_SOURCE_REVIEW_COPY.title} className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pb-1 pt-0">
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 text-[12px] leading-4">
                <p className="text-secondary" role="status">{sourceNotice}</p>
              </div>
              {sourceCurrent ? null : <button
                aria-disabled={exporting}
                className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`}
                onClick={(event) => {
                  if (!mountedRef.current || !visit.active || exportAbortRef.current) return;
                  if (document.activeElement === event.currentTarget) refreshFocusRef.current = event.currentTarget;
                  sourceReview.refresh();
                }}
                title={EXPORT_SOURCE_REVIEW_COPY.refreshHint}
                type="button"
              >{EXPORT_SOURCE_REVIEW_COPY.refresh}</button>}
            </section>}
            {successfulCompletion ? <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
              <Spot name="exported" size={64} />
              <p className="min-w-0 flex-1 break-words text-balance text-[12px] text-primary" role="status">{exportCompletionSummary(partialBatch!)}</p>
              <button aria-expanded={completionDetailsOpen} aria-controls="export-completion-details"
                className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                onClick={() => setCompletionDetailsOpen((current) => !current)} type="button">{EXPORT_COMPLETION_COPY.details}
                <ChevronDown aria-hidden="true" className={clsx('h-3.5 w-3.5 text-muted transition-transform duration-[var(--motion-fast)] ease-pro', completionDetailsOpen && 'rotate-180')} />
              </button>
            </div> : null}
            <div id="export-completion-details" style={successfulCompletion && !completionDetailsOpen ? { display: 'none' } : undefined}
              className={clsx('grid min-h-0 flex-1 gap-x-4 gap-y-6 overflow-y-auto px-4 pb-4', successfulCompletion ? 'pt-3' : 'pt-1 md:grid-cols-[minmax(0,1fr)_396px] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden md:pb-0 md:pr-0')}>
              <section
                aria-label="Live export preview"
                className="flex min-h-0 min-w-0 flex-col gap-2 md:pb-4"
                data-export-preview={displayedPreview.status}
                style={successfulCompletion ? { display: 'none' } : undefined}
              >
                <ExportEncodingComparisonOwner
                  backdrop={previewBackdrop} current={{ format: exportFormat, quality: exportQuality }}
                  encode={({ format, quality }, signal) => encodeChoice(choiceOptions(format, { ...fileChoices, quality }), signal, true)} exporting={exporting}
                  formats={formatChoices.map((choice) => choice.value)} key={`${open && visit.active}`}
                  onChoose={chooseCompared} ownerRef={comparisonOwnerRef} settings={comparisonBinding} startQuality={startQuality}
                  unavailable={formatChoices.every((choice) => choice.value !== exportFormat) ? EXPORT_COMPARISON_COPY.otherFormat
                    : canEncodeChoices ? null : EXPORT_COMPARISON_COPY.unavailable}
                  viewControls={previewViewControls} visit={visit}
                >{previewImage}</ExportEncodingComparisonOwner>

                {displayedPreview.error ? <div className="flex gap-2">
                  <button className={BUTTON_SECONDARY} onClick={retryPreview} type="button">{EXPORT_WORKSPACE_COPY.retryPreview}</button>
                  <ExportWebpRefusal format={exportFormat} onChoose={leaveWebp} reason={displayedPreview.error} />
                </div> : null}
                <span aria-live="polite" className="sr-only">{previewStatusText}</span>
              </section>

              <div className={clsx('relative min-w-0 space-y-5', !successfulCompletion && 'md:overflow-y-auto md:pb-4 md:pl-1 md:pr-4')} data-export-column="">
                {runRecord && !oneFileRunning ? <ExportRunManifest run={runRecord} stopRequested={exportProgress?.stopRequested ?? false}
                  recoveryDisabledReason={recoveryReason} revision={remainingRevision} onDecision={chooseRecovery} /> : null}
                {successfulCompletion ? <p className="text-[11px] leading-4 text-secondary">{EXPORT_COMPLETION_COPY.browserLimit}</p> : null}
                {/* A finished export is only reported: the settings stay mounted, so Export Again… brings them back unchanged. */}
                <div className="space-y-4" data-export-settings="true" style={successfulCompletion ? { display: 'none' } : undefined}>
                {exporting && !oneFileRunning ? <div className="rounded-floating bg-accent-surface p-3 text-[11px] text-secondary">
                  <h3 className="font-semibold text-primary">{EXPORT_WORKSPACE_COPY.settingsTitle}</h3>
                  <p className="mt-1 leading-4">{EXPORT_WORKSPACE_COPY.settingsHint}</p>
                </div> : null}
                {scopeNotice}

                <section aria-label={EXPORT_IMAGE_COPY.outputLabel} className="space-y-4" data-export-output="true">
                  <label className="flex items-center gap-2">
                    <span className="w-[4.5rem] shrink-0 text-[12px] text-secondary">{EXPORT_IMAGE_COPY.fileNameLabel}</span>
                    <input
                      ref={fileNameInputRef}
                      className={EXPORT_FIELD_CLASS}
                      onChange={(event) => {
                        setNameTyped(true);
                        onFileNameChange(event.currentTarget.value);
                      }}
                      value={fileName}
                    />
                  </label>
                  {hasSelection ? <div className="flex items-center gap-2">
                    <span className="w-[4.5rem] shrink-0 text-[12px] text-secondary">{EXPORT_SCOPE_COPY.shortLabel}</span>
                    {scopeChoice}
                  </div> : null}
                  <ExportQuickPresetChips
                    active={activeQuickPresetId} disabled={exporting || !sourceCurrent} last={lastPreset}
                    dimensions={(preset) => {
                      if (preset.files) return countNoun(preset.files.length, 'file');
                      const options = documentWidth && documentHeight ? presetFileOptions(preset) : null;
                      const size = options && exportEncodedSize(documentWidth!, documentHeight!, options);
                      if (size && preset.id === 'print') return paperSizeText(size.width, size.height, printedPpi(preset, size.width, size.height) ?? PRINT_PPI);
                      return size && dimensionText(size.width, size.height);
                    }}
                    fileSize={(id) => choiceSize('preset:' + id)}
                    onPick={(id) => {
                      const preset = id === 'last-used' ? lastExportForPhoto(documentId, seeThrough === true) : quickPresets.find((value) => value.id === id);
                      if (!preset) return;
                      // A preset is a fresh start: an earlier size must not come back with the next format.
                      formatDraftsRef.current = {};
                      applyQuickPreset({ ...preset, id });
                    }}
                    presets={quickPresets} status={presetSaveNotice}
                  >
                    {quickPresetIsModified ? <button type="button" className={QUIET_LINK_CLASS}
                      disabled={!sourceCurrent || activeDimensions.width === null || activeDimensions.height === null}
                      {...busyRefusal(exporting, saveQuickPreset)}>{EXPORT_FLOW_COPY.savePreset}</button> : null}
                  </ExportQuickPresetChips>
                  {/* Format cards, then the matte on its own full-width row (P1-8: three matte choices need the width). */}
                  <div className="grid gap-3">
                    <div className="relative min-w-0" data-export-format-cards={exportFormat} title={avifSupportPending ? EXPORT_AVIF_PENDING_COPY.formatNote : EXPORT_FORMAT_TOOLTIP}>
                      <DialogChoiceCards
                        choices={formatChoices}
                        label={EXPORT_IMAGE_COPY.formatLabel}
                        onChange={(value) => chooseFormat(value)}
                        value={exportFormat}
                      />
                      <div className="absolute -top-2.5 right-0">
                        <Select
                          label={EXPORT_IMAGE_COPY.otherFormat}
                          onChange={(next) => {
                            const picked = EXPORT_OTHER_FORMATS.find((format) => format === next);
                            if (picked) chooseFormat(picked);
                          }}
                          options={[
                            { value: EXPORT_OTHER_FORMAT_PROMPT, label: EXPORT_IMAGE_COPY.otherFormatPrompt },
                            ...EXPORT_OTHER_FORMATS.map((format) => ({ value: format, label: EXPORT_IMAGE_COPY.formatNames[format] })),
                          ]}
                          value={otherFormat ?? EXPORT_OTHER_FORMAT_PROMPT}
                        />
                      </div>
                      {avifSupportPending ? <p className="mt-1.5 text-[11px] leading-4 text-muted" role="status">{EXPORT_AVIF_PENDING_COPY.formatNote}</p> : null}
                    </div>
                    {simple ? null : <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className={DIALOG_SECTION_LABEL_CLASS}>{EXPORT_FLOW_COPY.background}</span>
                      <ToggleGroup
                        coarse="floor"
                        items={[
                          // Stays, refused, for a format that cannot keep it: the rows under it hold still when the format changes.
                          { value: 'transparent', label: EXPORT_FLOW_COPY.matteTransparent, tooltip: 'Keeps transparent areas',
                            disabled: matteHidden, disabledReason: matteHidden ? exportFillNote(exportFormat) : undefined },
                          { value: 'white', label: EXPORT_FLOW_COPY.matteWhite, ariaLabel: 'White background', tooltip: 'Fills transparent areas with white' },
                          { value: 'black', label: EXPORT_FLOW_COPY.matteBlack, ariaLabel: 'Black background', tooltip: 'Fills transparent areas with black' },
                        ]}
                        label="Export output matte"
                        onValueChange={(value) => onBackgroundChange(value as ExportBackground)}
                        value={companionTransparency ? exportBackground : backgroundForFormat}
                      />
                    </div>}
                  </div>
                  {/* One height for a quality, a bit depth or a sentence, so choosing a format moves nothing under it. */}
                  <div className="flex h-11 items-end gap-4">
                    {deliveryQualitySupported ? (
                      <div className="grid min-w-0 flex-1 gap-1.5" data-export-quality="true">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={DIALOG_SECTION_LABEL_CLASS}>{EXPORT_IMAGE_COPY.qualityLabel}</span>
                          <span className="numeric text-[13px] font-medium tabular-nums text-primary">
                            {losslessWebp ? EXPORT_CODEC_COPY.losslessQuality : `${Math.round(exportQuality * 100)}%`}
                          </span>
                        </div>
                        <Slider
                          defaultValue={Math.round(defaultQuality * 100)}
                          label="Export quality"
                          max={100}
                          min={1}
                          onChange={(value) => chooseQuality(value / 100)}
                          value={Math.round(exportQuality * 100)}
                          valueText={losslessWebp ? EXPORT_CODEC_COPY.losslessQuality : `${Math.round(exportQuality * 100).toString()}%`}
                        />
                      </div>
                    ) : exportFormat === 'tiff' && !simple ? (
                      <div className="min-w-0 flex-1">
                        <span className={clsx(DIALOG_SECTION_LABEL_CLASS, 'mb-1 block')}>Bit depth</span>
                        <ToggleGroup
                          coarse="floor"
                          items={[
                            { value: '8', label: '8-bit', tooltip: 'Standard 8 bits per channel' },
                            {
                              disabled: !deepColorAvailable,
                              value: '16',
                              label: '16-bit',
                              tooltip: deepColorAvailable
                                ? EXPORT_DEEP_COLOR_TOOLTIP
                                : EXPORT_DEEP_COLOR_UNAVAILABLE_TOOLTIP,
                            },
                          ]}
                          label="TIFF bit depth"
                          onValueChange={(value) => setBitDepth(value === '16' ? 16 : 8)}
                          value={bitDepth === 16 ? '16' : '8'}
                        />
                      </div>
                    ) : <p className="min-w-0 flex-1 self-center text-[12px] leading-4 text-secondary">{to8Bits ? exportFormat === 'tiff' ? null : EXPORT_FLOW_COPY.to8BitsHere : EXPORT_FLOW_COPY.lossless(effectiveSizeTargets.some((target) => target.scale !== 1))}</p>}
                    <div
                      className="w-[88px] shrink-0 text-right"
                      aria-busy={displayedPreview.status === 'loading' || undefined}
                      data-export-encoded-bytes={sizeSettled ? displayedPreview.byteSize ?? 'unavailable' : 'unavailable'}
                      data-export-estimated-bytes={sizeSettled && displayedPreview.byteSize === null ? displayedRegionEstimate ?? undefined : undefined}
                    >
                      <div className={DIALOG_SECTION_LABEL_CLASS}>{EXPORT_PREVIEW_FILE_SIZE_LABEL}</div>
                      {/* A size measured for other settings stays, dimmed, until this one is known. */}
                      <div title={shownSize?.estimated ? EXPORT_FLOW_COPY.regionEstimate : undefined} className={clsx('numeric mt-0.5 whitespace-nowrap text-[18px] font-semibold leading-6 tabular-nums text-primary',
                        shownSize && !sizeKnown && 'opacity-50')} data-export-size-updating={displayedPreview.status === 'loading' || undefined}>
                        {shownSize ? exportSizeText(shownSize) : '—'}
                      </div>
                    </div>
                  </div>
                  {shownSize?.estimated ? <p className="sr-only">{EXPORT_FLOW_COPY.regionEstimate}</p> : null}
                  {/* Two lines are kept for whichever note a format brings, under the line about AI where there is one. */}
                  <div className={aiMark.aiMade ? 'min-h-16' : 'min-h-8'}>
                  {aiMark.aiMade ? <ExportAiMark aiMade={aiMark.aiMade} disabled={exporting} format={exportFormat} /> : null}
                  {exportFormat === 'tiff' && shownDocument ? <TiffExportLossNotice document={shownDocument} onKeep16Bits={deepColorAvailable ? () => setBitDepth(16) : undefined} scope={exportScope} to8Bits={to8Bits} /> : null}
                  {sizeNote ? <p className="text-[11px] leading-4 text-muted">{sizeNote}</p> : null}
                  {deliveryFormats.length > 1 && deliveryQualitySupported && !simple ? <p className="text-[11px] leading-4 text-muted">{EXPORT_FORMAT_SET_COPY.quality}</p> : null}
                  <TransparentAreasNote shown={seeThrough === true && exportFormat === 'jpeg' && matteHidden && exportScope === 'document' && !sizeNote}
                    fill={backgroundForFormat === 'black' ? 'black' : 'white'} onUsePng={switchToPng('transparent')}>
                    {offerExactWhite && !sizeNote ? <div className={QUIET_NOTE_CLASS}>
                      <p className="min-w-0">{EXPORT_CODEC_COPY.lossyWhite}</p>
                      <button type="button" className={QUIET_LINK_CLASS} onClick={switchToPng('white')}>{EXPORT_CODEC_COPY.useWhitePng}</button>
                    </div> : null}
                  </TransparentAreasNote>
                  {offerLosslessWebp && !sizeNote ? <div className={QUIET_NOTE_CLASS}>
                    <p className="min-w-0">{EXPORT_CODEC_COPY.lossyTones}</p>
                    <button type="button" className={QUIET_LINK_CLASS}
                      onClick={(event) => {
                        const section = event.currentTarget.closest('section');
                        chooseQuality(1);
                        // The button unmounts with this click; hand focus to the quality slider, else the chosen format card.
                        requestAnimationFrame(() => (section?.querySelector<HTMLElement>('[role="slider"][aria-label="Export quality"]')
                          ?? section?.querySelector<HTMLElement>('[data-export-format-cards] [role="radio"][aria-checked="true"]'))?.focus());
                      }}>{EXPORT_CODEC_COPY.useLosslessWebp}</button>
                  </div> : null}
                  </div>
                </section>

                {/* The size group sits on the surface like its neighbours; the panel's own card chrome is for the queue in Batch. */}
                <div className="[&>section]:rounded-none [&>section]:border-0 [&>section]:bg-transparent [&>section]:p-0">
                  {queue.items.length > 1 && !deepColor ? <ExportSizeTabs activeId={queue.activeId} disabled={exporting} onEdit={queuePanel.onEdit} rows={queueRows} /> : null}
                  <ExportQueuePanel {...queuePanel} simple sizeAction={deepColor || queue.items.length >= MAX_EXPORT_QUEUE_ITEMS ? null
                    : <AddSizeButton count={queue.items.length} busy={exporting || sourceLongEdge === 0} onAdd={() => {
                      setLimitNotice(null);
                      setQueue((current) => addSmallerExportSize(squareSize !== undefined && current.items.length === 1
                        ? { ...current, items: current.items.map((item) => ({ ...item, repeatLongEdge: squareSize })) } : current, sourceLongEdge, squareSize !== undefined));
                    }} />} />
                </div>
                {print && carriesPaperSize(exportFormat) && activeDimensions.width && activeDimensions.height ? <ExportPaperRow print={print} disabled={exporting}
                  width={squareSize ?? activeDimensions.width} height={squareSize ?? activeDimensions.height}
                  onPaper={(paper) => {
                    setPrint({ ppi: PRINT_PPI, paper });
                    if (squareSize === undefined && !deepColor) queuePanel.onEdit({ type: 'scale', scale: paper ? paperScale(scopedSourceWidth!, scopedSourceHeight!, paper) : 1 });
                  }} onCrop={actions?.startCropPreview && exportScope === 'document' && squareSize === undefined && selectedDownloadTargets.length > 0 ? cropForPaper : undefined} /> : null}
                <ExportByteLimitPanel bytes={shownSize && sizeKnown ? shownSize.bytes : null} busy={sizeFit.busy} disabled={exporting}
                  others={byteLimitOthers}
                  draft={byteLimitDraft} error={byteLimit.error} fit={sizeFit.fit} maxBytes={byteLimit.maxBytes} onDraftChange={setByteLimitDraft}
                  onFit={sizeFit.follow} percent={usesQuality ? Math.round(exportQuality * 100) : null} />
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-hairline pt-2">
                  <button
                    aria-describedby={hiddenSettings ? 'export-hidden-settings' : undefined}
                    aria-expanded={moreOptions}
                    className="btn btn-ghost focus-ring mo-press inline-flex min-h-7 shrink-0 items-center gap-1 rounded px-1 text-[12px] font-medium text-secondary [@media(pointer:coarse)]:min-h-11 transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                    onClick={(event) => toggleMoreOptions(event.currentTarget)}
                    type="button"
                  >
                    <ChevronDown aria-hidden="true" className={clsx('h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-pro', !moreOptions && '-rotate-90')} />
                    {EXPORT_MORE_OPTIONS_LABEL}
                  </button>
                  {hiddenSettings ? <span className="min-w-0 text-[11px] leading-4 text-muted" id="export-hidden-settings">{hiddenSettings}</span> : null}
                </div>
                {!moreOptions ? null : <>
                <ExportMetadataSection
                  exportMetadata={exportMetadata} hasMetadata={hasMetadata}
                  clearExportMetadata={clearExportMetadata}
                  deliveryMetadataSupported={deliveryMetadataSupported}
                  metadataStatusMessage={metadataStatusMessage}
                  metadataSupportSummary={metadataSupportSummary}
                  sourceCurrent={sourceCurrent}
                  updateExportMetadata={updateExportMetadata}
                  metadataOpen={metadataOpen} setMetadataOpen={setMetadataOpen}
                  metadataPolicy={metadataPolicy} setMetadataPolicy={setMetadataPolicy}
                />
                <ExportOptionsDisclosure title={EXPORT_WORKSPACE_COPY.sourceOptions}>
                  {hasSelection ? null : <section className="space-y-2">
                  <div className={DIALOG_SECTION_LABEL_CLASS}>What to export</div>
                  {scopeChoice}
                  {selectionUnavailableReason || layerUnavailableReason ? (
                    <ul aria-label={EXPORT_SCOPE_COPY.unavailableLabel} className="space-y-1 border-l-2 border-hairline pl-2 text-[11px] leading-4 text-secondary">
                      {selectionUnavailableReason ? (
                        <li><span className="font-medium text-primary">{EXPORT_SCOPE_COPY.selectionLabel}:</span> {selectionUnavailableReason}</li>
                      ) : null}
                      {layerUnavailableReason ? (
                        <li><span className="font-medium text-primary">{EXPORT_SCOPE_COPY.layerLabel}:</span> {layerUnavailableReason}</li>
                      ) : null}
                    </ul>
                  ) : null}
                  <div className="rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-muted">
                    {exportScope === 'selection'
                      ? 'Only the selected area is exported. Its soft edges stay soft.'
                      : exportScope === 'active-layer'
                        ? 'Only the selected layer is exported, with nothing behind it.'
                        : 'The whole photo is exported, as you see it.'}
                  </div>
                </section>}
                  <p className="text-[11px] leading-4 text-muted" id="export-color-boundary">{EXPORT_WORKSPACE_COPY.colorBoundary}</p>
                </ExportOptionsDisclosure>
                <ExportOptionsDisclosure title={EXPORT_WORKSPACE_COPY.batchOptions}>
                <ExportWidthSetOwner context={widthSetContext} getCurrent={() => widthSetCommitRef.current} onApply={applyWidthSet}>
                  {(widthSetLauncher) => <ExportQueuePanel {...queuePanel} error={null} showDimensions={false} widthSetLauncher={widthSetLauncher} />}
                </ExportWidthSetOwner>

                {supportsExportFormatSet(exportFormat) ? <ExportFormatSetPanel
                  primary={exportFormat} formats={deliveryFormats} files={selectedDownloadTargets}
                  dimensionsAvailable={scopedSourceWidth !== null && scopedSourceHeight !== null}
                  scope={exportScope} error={formatPlan.error} disabled={exporting}
                  onChange={(format, included) => {
                    if (!open || !visit.active || !mountedRef.current || exporting || exportAbortRef.current) return;
                    setFormatSet((current) => {
                      const companions = current.primary === exportFormat ? current.companions : [];
                      return { primary: exportFormat, companions: included
                        ? [...companions.filter((entry) => entry !== format), format]
                        : companions.filter((entry) => entry !== format) };
                    });
                  }}
                /> : null}

                </ExportOptionsDisclosure>

                <ExportOptionsDisclosure title={EXPORT_WORKSPACE_COPY.presetOptions}>
                <ExportPresetPanel
                  actions={{ apply: applyPreset, delete: presetInventory.remove, name: setPresetName,
                    save: () => presetInventory.save(presetCandidate), replace: () => presetInventory.save(presetCandidate, true),
                    cancel: presetInventory.cancel, refresh: presetInventory.refresh }}
                  candidate={presetCandidate} selectedPreset={selectedPreset} deepColor={deepColor}
                  error={presetDeliveryError ?? displayedPresetQueueError} name={presetName}
                  picker={{ options: presetPickerOptions, value: presetPickerValue,
                    selectedName: presetInventory.selectedAvailable ? selectedPreset?.name ?? null : null,
                    empty: presetInventory.entries.length === 0 }}
                  inventory={presetInventory.inventory} replacement={presetInventory.replacement}
                  sessionSelected={presetInventory.selected?.origin === 'session'} conflict={presetInventory.conflict}
                  previousSelection={selectedPreset !== null && !presetInventory.selectedAvailable}
                  dimensionsUnavailableReason={scopedDimensionsReason} retainedRows={displayedRetainedRows} status={presetInventory.status}
                />
                </ExportOptionsDisclosure>
                </>}
                {deliveryReceipt ? <ExportOptionsDisclosure title={EXPORT_DELIVERY_RECEIPT_OWNER_COPY.title}>
                  <ExportDeliveryReceiptOwner receipt={deliveryReceipt} open={open} visit={visit}
                    busy={exporting} onClear={clearDeliveryReceipt} />
                </ExportOptionsDisclosure> : null}
                </div>
              </div>
            </div>

            <footer className={clsx('flex shrink-0 flex-col gap-3 border-t border-hairline bg-dialog-footer px-4 py-3 sm:flex-row sm:items-center', successfulCompletion ? 'sm:justify-end' : 'sm:justify-between')}>
              <div className={clsx('min-w-0 flex-1', successfulCompletion && 'hidden')}>
                {/* The summary line is what the bar measures, so the bar wraps it
                    rather than replacing it. `role="progressbar"` may own no
                    interactive child, which is why Stop and Export stay siblings
                    in the group beside this one. */}
                <div
                  aria-busy={exportBatchProgress ? true : undefined}
                  aria-valuemax={exportBatchProgress?.total}
                  aria-valuemin={exportBatchProgress ? 0 : undefined}
                  aria-valuenow={exportBatchProgress?.completed}
                  aria-valuetext={exportBatchProgress ? exportEncodingLabel : undefined}
                  className="min-w-0"
                  role={exportBatchProgress ? 'progressbar' : undefined}
                >
                  <div className="line-clamp-2 break-words text-[11px] text-secondary">
                    {runRecord
                      ? exportFooterSummary(true, runRecord.total, runRecord.queuedCount, exportProgress?.singleFileName ?? null)
                      : exportFooterSummary(true, selectedTargetCount, formatPlan.queuedCount, selectedDownloadTargets[0]?.fileName ?? null)}
                    {!runRecord && selectedTargetCount > 1 && smallerSize ? ` · ${exportLargestSize(smallerSize)}` : null}
                  </div>
                  {footerReason ? <p className="mt-1 text-[11px] leading-4 text-primary" role="status">{footerReason}</p> : null}
                  {exportBatchProgress ? <PhotoArches className="mt-1.5" done={exportBatchProgress.completed} total={exportBatchProgress.total} /> : null}
                </div>
                {/* E4-5 — a refusal reason is the one string in this footer the
                    user has to read in full; `truncate` cut it to a handful of
                    characters at the dialog's phone width. The file-name preview
                    above stays truncated — shortening a name is correct. */}
                {exportError ? (
                  <div className="mt-0.5 max-h-28 overflow-y-auto break-words rounded bg-danger-surface px-2.5 py-1 text-[11px] leading-4 text-primary" role="alert">
                    {exportError}
                    {displayedPreview.error ? null : <span className="mt-1.5 flex gap-2 empty:hidden"><ExportWebpRefusal format={exportFormat} onChoose={leaveWebp} reason={exportError} /></span>}
                    {exportErrorStorageFull ? (
                      <div className="mt-1.5">
                        <button
                          className="btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                          onClick={() => {
                            if (!exportAbortRef.current && visit.active) {
                              onOpenChange(false);
                              openProjectsForStorage();
                            }
                          }}
                          type="button"
                        >
                          {OPEN_PROJECTS_FOR_STORAGE}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {partialBatch && !settledComplete ? (
                  <div className="mt-1 text-[11px] leading-4 text-secondary" role="status">
                    {partialSourceInvalid ? EXPORT_SOURCE_REVIEW_COPY.remaining : remainingRevision
                      ? remainingReason ?? EXPORT_REMAINING_REVISION_COPY.hint : partialBatchInvalid
                      ? EXPORT_WORKSPACE_COPY.changedHint
                      : remainingReason ?? EXPORT_WORKSPACE_COPY.remainingHint}
                  </div>
                ) : null}
                {partialBatch && !settledComplete ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[12px]">
                    <Tooltip content={exportDisabledReason ?? EXPORT_WORKSPACE_COPY.restartHint} side="top">
                      <button
                        aria-label={exportActionLabel(EXPORT_WORKSPACE_COPY.restart, exportDisabledReason)}
                        className="focus-ring rounded text-primary underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-dim"
                        disabled={exportDisabledReason !== null}
                        {...sizeGuard.press}
                        onClick={(event) => { if (sizeGuard.admit(event)) void submit('restart'); }}
                        type="button"
                      >
                        {EXPORT_WORKSPACE_COPY.restart}
                      </button>
                    </Tooltip>
                    <button
                      className="focus-ring rounded text-primary underline underline-offset-2"
                      onClick={(event) => configureNewDelivery(event.currentTarget)} title={EXPORT_DELIVERY_RECEIPT_OWNER_COPY.configureHint} type="button">{EXPORT_DELIVERY_RECEIPT_OWNER_COPY.exportAgain}</button>
                  </div>
                ) : null}
                {partialBatch && partialBatch.files.some((file) => file.status === 'download-requested' || file.hadUnconfirmedRequest)
                  ? <div className="mt-1 space-y-1 text-[11px] leading-4 text-secondary">
                    <p>{EXPORT_DELIVERY_RECEIPT_OWNER_COPY.duplicateHint}</p>
                  </div> : null}
              </div>
              <div className="flex flex-wrap justify-end gap-2 sm:max-w-[70%] sm:shrink-0">
                {/* The run's spoken channel, mounted whether or not an export is
                    running. A live region created together with its text is
                    announced by nothing, so this one is present and empty at rest
                    and the arrival of a count is the change a screen reader reads.
                    Recovery choices use the same channel after the run settles.
                    `aria-busy` on the form is the machine-readable half.

                    The `data-export-progress` hook exists because this dialog
                    already renders a conditional `role="status"` for the scope
                    fallback, so a role query alone is ambiguous. */}
                <span aria-atomic="true" aria-live="polite" className="sr-only" data-export-progress role="status">
                  {exporting ? exportProgress?.stopRequested ? EXPORT_BATCH_STOP_REQUESTED_STATUS : exportEncodingLabel : exportError ? '' : runRecord?.announcement ?? ''}
                </span>
                {/* Stop terminates the current encoder; the header stays shut until
                    its receipt records which downloads have already been requested. */}
                {settledComplete ? null : <Tooltip content={partialBatch ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.doneHint : exportFooterAction.tooltip} side="top">
                  <button
                    aria-label={partialBatch ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done : exportFooterAction.ariaLabel}
                    className={DIALOG_CANCEL_BUTTON_CLASS}
                    disabled={exportFooterAction.disabled}
                    onClick={() => {
                      if (canStopExportBatch) {
                        const controller = exportAbortRef.current;
                        if (!controller || controller.signal.aborted) {
                          return;
                        }

                        controller.abort();
                        setExportProgress((current) => current ? { ...current, stopRequested: true } : current);

                        return;
                      }

                      if (!exportAbortRef.current && visit.active) onOpenChange(false);
                    }}
                    type="button"
                  >
                    {partialBatch ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done : exportFooterAction.label}
                  </button>
                </Tooltip>}
                {settledComplete || partialBatch || exporting || exportScope !== 'document' ? null : <ExportAllSizes
                  disabledReason={primaryDisabledReason} guard={sizeGuard} quality={exportQuality} targets={selectedDownloadTargets} onClose={() => onOpenChange(false)}
                  asSetHere={{ askedScale: limitAskedScale, wantedQuality, print, seeThrough }} source={() => (sourceIsCurrent(review) ? review : null)} />}
                {revealExport ? <button
                  className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover`}
                  onClick={revealExport.run} type="button">{revealExport.label}</button> : null}
                {successfulCompletion ? <button
                  className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover`}
                  onClick={(event) => configureNewDelivery(event.currentTarget)} title={EXPORT_DELIVERY_RECEIPT_OWNER_COPY.configureHint} type="button">{EXPORT_DELIVERY_RECEIPT_OWNER_COPY.exportAgain}</button> : null}
                <Tooltip open={!settledComplete && primaryTooltipOpen} onOpenChange={setPrimaryTooltipOpen} content={settledComplete ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.doneHint : primaryDisabledReason} side="top">
                  <button
                    ref={primaryActionRef}
                    aria-label={settledComplete ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done : exportActionLabel(exportPrimaryLabel, primaryDisabledReason)}
                    className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, 'inline-flex items-center justify-center gap-1.5 tabular-nums', !settledComplete && !partialBatch && 'sm:min-w-[17rem]')}
                    // Marks the button Enter in a size field submits through, as in the app's other dialogs;
                    // Done is not a submit, so Enter there never starts a second export.
                    data-dialog-form-submit={settledComplete ? undefined : ''}
                    disabled={!settledComplete && primaryDisabledReason !== null}
                    {...sizeGuard.press}
                    onClick={(event) => {
                      if (!settledComplete) {
                        if (!sizeGuard.admit(event)) event.preventDefault();
                        return;
                      }
                      event.preventDefault();
                      if (!exportAbortRef.current && visit.active) onOpenChange(false);
                    }}
                    type={settledComplete ? 'button' : 'submit'}
                  >
                    {exporting ? <BusyMark size={16} onFill progress={exportBatchProgress && exportBatchProgress.completed > 0 ? exportBatchProgress.completed / exportBatchProgress.total : null} /> : !settledComplete ? <Download aria-hidden="true" className="h-4 w-4" /> : null}
                    {settledComplete ? EXPORT_DELIVERY_RECEIPT_OWNER_COPY.done : exportPrimaryLabel}
                  </button>
                </Tooltip>
              </div>
            </footer>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
