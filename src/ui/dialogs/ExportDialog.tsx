import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlertCircle, ChevronDown, Download, LoaderCircle, Plus, Save, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';

import { errorMessage } from '@/lib/platform/errors';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import { decodeBlobToImageData, encodePixelsToBlob, isAvifExportSupported, isBrowserDisplayableExportFormat, type ExportFormat } from '@/lib/export/encode';
import {
  EXPORT_METADATA_CHARACTER_LIMITS,
  exportMetadataHasValues,
  formatCarriesExportMetadata,
  type ExportMetadata,
} from '@/lib/export/metadata';
import { exportFileNamePreview, exportSummary, type ExportBackground } from '@/lib/export/summary';
import {
  addExportSizeTarget,
  buildExportDownloadTargets,
  clampExportScale,
  createExportWorkspacePreset,
  EXPORT_WORKSPACE_PRESETS_STORAGE_KEY,
  exportEstimateEligibility,
  exportScaleFromHeight,
  exportScaleFromWidth,
  exportScaleLabel,
  exportTargetDimensions,
  exportTargetValidationError,
  formatExportBytes,
  loadExportWorkspacePresets,
  MAX_EXPORT_QUEUE_ITEMS,
  nextFreeExportScale,
  persistExportWorkspacePresets,
  removeExportSizeTarget,
  removeExportWorkspacePreset,
  suggestedExportSuffix,
  upsertExportWorkspacePreset,
  withExportSizeScale,
  type ExportDownloadTarget,
  type ExportPreviewBackdrop,
  type ExportSizeTarget,
  type ExportWorkspacePreset,
} from '@/lib/export/workspace';
import { EXPORT_BATCH_STOP_REQUESTED_STATUS, exportBatchEncodingLabel, exportBatchOutcomeMessage, exportFooterActionMeta, type ExportBatchControls } from '@/ui/dialogs/exportBatchCopy';
import {
  EXPORT_DEEP_COLOR_TOOLTIP,
  EXPORT_DEEP_COLOR_UNAVAILABLE_TOOLTIP,
} from '@/ui/dialogs/exportDeepColorCopy';
import { EXPORT_AVIF_PENDING_COPY, EXPORT_FORMAT_TOOLTIP, exportAvifPendingActionLabel, exportPreviewAssetLabel, type ExportPreviewFallbackReason } from './exportPreviewCopy';
import { EXPORT_SCOPE_COPY } from './exportScopeCopy';
import { DraftNumberInput, IconButton, Select, Slider, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { useCanvasActions, type CompositeSnapshot, type ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Scope and Preset Helpers             — Scope admission and local preset hydration keep persisted export choices valid.
//   2. Dialog Contracts and Defaults         — Props, preview and batch records, and immutable defaults define the dialog boundary.
//   3. Dialog State and Derived Export Model — One component closure derives targets, metadata, presets, and footer eligibility together.
//   4. Preview Lifecycle                     — Snapshot capture, encoded measurement, object URLs, and fallback provenance stay in one cancellation path.
//   5. Queue, Scope, and Preset Controls     — Queue edits, scope resolution, presets, and metadata update the shared export configuration.
//   6. Export Batch Recovery                  — Submission, file-boundary Stop, and resumable checkpoints report download requests.
//   7. Dialog Surface                         — Preview, configuration, accessibility, progress, and footer controls render from the same state.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Scope and Preset Helpers ─────────────────────────────────────────────

type ScopedExportWorkspacePreset = ExportWorkspacePreset & { scope: ExportScope };

function isExportScope(value: unknown): value is ExportScope {
  return value === 'document' || value === 'selection' || value === 'active-layer';
}

function loadScopedExportWorkspacePresets(): ScopedExportWorkspacePreset[] {
  const presets = loadExportWorkspacePresets();
  const scopesByName = new Map<string, ExportScope>();

  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY)
      : null;
    const value: unknown = raw ? JSON.parse(raw) : null;

    if (Array.isArray(value)) {
      for (const candidate of value) {
        if (!candidate || typeof candidate !== 'object') {
          continue;
        }

        const record = candidate as { name?: unknown; scope?: unknown };
        if (typeof record.name === 'string' && isExportScope(record.scope)) {
          scopesByName.set(record.name.trim().toLocaleLowerCase(), record.scope);
        }
      }
    }
  } catch {
    // The base preset loader already handles malformed or unavailable storage.
  }

  return presets.map((preset) => ({
    ...preset,
    scope: scopesByName.get(preset.name.toLocaleLowerCase()) ?? 'document',
  }));
}

function availableExportScope(
  requested: ExportScope,
  hasSelection: boolean,
  activeLayerExportable: boolean,
): { notice: string | null; scope: ExportScope } {
  if (requested === 'selection' && !hasSelection) {
    return {
      notice: 'Selection export was remembered, but this document has no active selection. Using Document instead.',
      scope: 'document',
    };
  }

  if (requested === 'active-layer' && !activeLayerExportable) {
    return {
      notice: 'Layer export was remembered, but no exportable layer is selected. Using Document instead.',
      scope: 'document',
    };
  }

  return { notice: null, scope: requested };
}

// ── 2. Dialog Contracts and Defaults ────────────────────────────────────────

interface ExportDialogProps {
  activeLayerExportable: boolean;
  activeLayerName: string | null;
  documentDpi: number | null;
  documentId: string | null;
  documentRevision: number | null;
  documentName: string | null;
  documentWidth: number | null;
  documentHeight: number | null;
  exportBackground: ExportBackground;
  exportFileName: string;
  exportFormat: ExportFormat;
  exportQuality: number;
  hasSelection: boolean;
  onBackgroundChange: (background: ExportBackground) => void;
  onFileNameChange: (fileName: string) => void;
  onFormatChange: (format: ExportFormat) => void;
  onOpenChange: (open: boolean) => void;
  onQualityChange: (quality: number) => void;
  /**
   * Writes the queue. `controls` is how a run that takes longer than a moment
   * reports where it is and how it is stopped: the host calls `onProgress`
   * around each file and checks `controls.signal` at the file boundary.
   */
  onSubmit: (
    targets: ExportDownloadTarget[],
    scope: ExportScope,
    metadata: ExportMetadata | undefined,
    bitDepth: 8 | 16,
    controls: ExportBatchControls,
  ) => Promise<void>;
  open: boolean;
}

interface ExportPreviewState {
  byteSize: number | null;
  dataUrl: string | null;
  error: string | null;
  /** Why source pixels are shown when the requested encoded asset is absent. */
  fallbackReason: ExportPreviewFallbackReason | null;
  height: number | null;
  measurementNote: string;
  scope: ExportScope | null;
  /** Whether the visible asset is the requested encoded file or source pixels. */
  source: 'encoded' | 'source';
  sourceHeight: number | null;
  sourceWidth: number | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  width: number | null;
}

interface PartialExportBatch {
  completed: number;
  fingerprint: string;
  targets: ExportDownloadTarget[];
  total: number;
}

const EXPORT_PREVIEW_MAX_EDGE = 960;
const EXPORT_PRESET_NONE = '__none__';
const EXPORT_PRESET_MODIFIED = '__modified__';
const EXPORT_QUICK_SCALES = [0.5, 1, 2, 3] as const;
/** 16-bit output never passes the 8-bit resampler, so its queue is one native-size target. */
const DEEP_SIZE_TARGETS: ExportSizeTarget[] = [{ scale: 1, suffix: '' }];
const EMPTY_EXPORT_METADATA: ExportMetadata = Object.freeze({});
const INITIAL_EXPORT_PREVIEW_STATE: ExportPreviewState = {
  byteSize: null,
  dataUrl: null,
  error: null,
  fallbackReason: null,
  height: null,
  measurementNote: 'Waiting for the compositor preview.',
  scope: null,
  source: 'source',
  sourceHeight: null,
  sourceWidth: null,
  status: 'idle',
  width: null,
};

// ── 3. Dialog State and Derived Export Model ─────────────────────────────────

export function ExportDialog({
  activeLayerExportable,
  activeLayerName,
  documentDpi,
  documentId,
  documentRevision,
  documentName,
  documentWidth,
  documentHeight,
  exportBackground,
  exportFileName,
  exportFormat,
  exportQuality,
  hasSelection,
  onBackgroundChange,
  onFileNameChange,
  onFormatChange,
  onOpenChange,
  onQualityChange,
  onSubmit,
  open,
}: ExportDialogProps) {
  const actions = useCanvasActions();
  const [sizeTargets, setSizeTargets] = useState<ExportSizeTarget[]>([{ scale: 1, suffix: '' }]);
  const [activeSizeIndex, setActiveSizeIndex] = useState(0);
  const [previewBackdrop, setPreviewBackdrop] = useState<ExportPreviewBackdrop>('transparent');
  // Dialog-local by design (IMP19 owner call B-2): resets to 8-bit on every
  // open and is deliberately absent from the stored preset schema.
  const [bitDepth, setBitDepth] = useState<8 | 16>(8);
  const [preview, setPreview] = useState<ExportPreviewState>(INITIAL_EXPORT_PREVIEW_STATE);
  const [presets, setPresets] = useState<ScopedExportWorkspacePreset[]>(loadScopedExportWorkspacePresets);
  const [selectedPresetName, setSelectedPresetName] = useState(EXPORT_PRESET_NONE);
  const [presetName, setPresetName] = useState('');
  const [presetStatus, setPresetStatus] = useState('');
  const [exporting, setExporting] = useState(false);
  // Download requests completed and how many were queued. Null while idle, so the
  // footer's single-file wording is decided by the run, not by a queue the user
  // may have edited since — and so a stopped batch keeps counting the files it
  // actually started with. Stop request feedback shares this record while the
  // current file finishes; it does not advance the completed count.
  const [exportProgress, setExportProgress] = useState<{ completed: number; total: number; singleFileName: string | null; stopRequested: boolean } | null>(null);
  const [partialBatch, setPartialBatch] = useState<PartialExportBatch | null>(null);
  const [exportMetadata, setExportMetadata] = useState<ExportMetadata>(EMPTY_EXPORT_METADATA);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [metadataStatusMessage, setMetadataStatusMessage] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportScope, setExportScope] = useState<ExportScope>('document');
  const [scopeFallbackNotice, setScopeFallbackNotice] = useState<string | null>(null);
  const selectionUnavailableReason = hasSelection ? null : EXPORT_SCOPE_COPY.selectionUnavailableReason;
  const layerUnavailableReason = activeLayerExportable ? null : EXPORT_SCOPE_COPY.layerUnavailableReason(activeLayerName);
  const [avifSupported, setAvifSupported] = useState<boolean | null>(null);
  const avifSupportPending = exportFormat === 'avif' && avifSupported === null;
  const avifExportBlocked = exportFormat === 'avif' && avifSupported !== true;
  const displayedPreview = avifExportBlocked ? INITIAL_EXPORT_PREVIEW_STATE : preview;
  const wasOpenRef = useRef(false);
  const metadataDocumentIdRef = useRef(documentId);
  const previewRequestRef = useRef(0);
  const snapshotCacheRef = useRef<{ key: string; snapshot: CompositeSnapshot } | null>(null);
  const scaleInputRef = useRef<HTMLInputElement>(null);
  // The count is read back synchronously the moment a run ends, before the
  // `exportProgress` state update has been applied, so the ref is the source of
  // truth for the partial-run request count, and the state is only what renders.
  const exportCompletedRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const deepColorAvailable = actions?.deepColorExportAvailable() ?? false;
  // 16-bit is TIFF-only (ADR 0017); on other formats the stored choice is inert.
  const deepColor = exportFormat === 'tiff' && bitDepth === 16;
  const effectiveSizeTargets = deepColor ? DEEP_SIZE_TARGETS : sizeTargets;
  const activeTarget = effectiveSizeTargets[activeSizeIndex] ?? effectiveSizeTargets[0] ?? { scale: 1, suffix: '' };
  const opaqueMatteRequired = exportFormat === 'jpeg' || exportFormat === 'bmp';
  const backgroundForFormat: ExportBackground = opaqueMatteRequired && exportBackground === 'transparent' ? 'white' : exportBackground;
  const metadataSupported = formatCarriesExportMetadata(exportFormat);
  const hasMetadata = exportMetadataHasValues(exportMetadata);
  const metadataFieldCount = (['author', 'copyright', 'description'] as const).filter((field) => (
    Boolean(exportMetadata[field]?.trim())
  )).length;
  const metadataForFormat = metadataSupported && hasMetadata ? exportMetadata : undefined;
  const metadataFormatLabel = exportFormat === 'jpeg' ? 'JPEG' : exportFormat === 'webp' ? 'WebP' : exportFormat.toUpperCase();
  const metadataSupportSummary = metadataFieldCount > 0
    ? metadataFieldCount.toString()
      + (metadataFieldCount === 1 ? ' field ' : ' fields ')
      + (metadataSupported ? 'set · Included in ' : 'retained · Not included in ')
      + metadataFormatLabel
    : metadataSupported
      ? 'Available for ' + metadataFormatLabel
      : 'Not included in ' + metadataFormatLabel;
  const scopedSourceWidth = exportScope === 'document'
    ? documentWidth
    : displayedPreview.scope === exportScope
      ? displayedPreview.sourceWidth
      : null;
  const scopedSourceHeight = exportScope === 'document'
    ? documentHeight
    : displayedPreview.scope === exportScope
      ? displayedPreview.sourceHeight
      : null;
  const activeDimensions = exportTargetDimensions(scopedSourceWidth, scopedSourceHeight, activeTarget.scale);
  const fileNamePreview = exportFileNamePreview(exportFileName, exportFormat);
  const summary = exportSummary({
    background: backgroundForFormat,
    format: exportFormat,
    quality: exportQuality,
    scale: activeTarget.scale,
    sourceHeight: scopedSourceHeight,
    sourceWidth: scopedSourceWidth,
  });
  const estimateEligibility = exportEstimateEligibility(scopedSourceWidth, scopedSourceHeight, activeTarget.scale);
  // The preview snapshot is 8-bit; measuring a 16-bit encode from it would lie.
  const deepMeasurementNote = deepColor
    ? 'Encoded size is not measured for 16-bit TIFF: the live preview snapshot is 8-bit.'
    : null;
  const downloadTargets = useMemo(() => (
    scopedSourceWidth && scopedSourceHeight
      ? buildExportDownloadTargets(exportFileName, exportFormat, effectiveSizeTargets, scopedSourceWidth, scopedSourceHeight)
      : []
  ), [exportFileName, exportFormat, scopedSourceHeight, scopedSourceWidth, effectiveSizeTargets]);
  const targetValidationError = effectiveSizeTargets
    .map((target) => exportTargetValidationError(scopedSourceWidth, scopedSourceHeight, target.scale))
    .find((error): error is string => error !== null) ?? null;
  const duplicateScale = effectiveSizeTargets.some((target, index) => (
    effectiveSizeTargets.findIndex((candidate) => Math.abs(candidate.scale - target.scale) < 0.0001) !== index
  ));
  const awaitingScopedAvifDimensions = avifSupportPending
    && documentId !== null
    && documentWidth !== null && Number.isFinite(documentWidth) && documentWidth > 0
    && documentHeight !== null && Number.isFinite(documentHeight) && documentHeight > 0
    && ((exportScope === 'selection' && hasSelection) || (exportScope === 'active-layer' && activeLayerExportable))
    && (scopedSourceWidth === null || scopedSourceHeight === null);
  const pendingValidationFileNames = awaitingScopedAvifDimensions && documentWidth !== null && documentHeight !== null
    ? buildExportDownloadTargets(exportFileName, exportFormat, effectiveSizeTargets, documentWidth, documentHeight)
      .map((target) => target.fileName.toLocaleLowerCase())
    : null;
  const duplicateFileName = pendingValidationFileNames !== null
    ? pendingValidationFileNames.some((fileName, index) => pendingValidationFileNames.indexOf(fileName) !== index)
    : downloadTargets.some((target, index) => (
      downloadTargets.findIndex((candidate) => candidate.fileName.toLocaleLowerCase() === target.fileName.toLocaleLowerCase()) !== index
    ));
  const duplicateConfigurationError = (duplicateScale ? 'Each queued export must use a different scale.' : null)
    ?? (duplicateFileName ? 'Each queued export must resolve to a unique file name.' : null);
  const queueError = targetValidationError ?? duplicateConfigurationError;
  const displayedQueueError = awaitingScopedAvifDimensions ? duplicateConfigurationError : queueError;
  const presetOptions = [
    { value: EXPORT_PRESET_NONE, label: presets.length > 0 ? 'Choose a saved preset' : 'No saved presets yet' },
    ...presets.map((preset) => ({ value: preset.name, label: preset.name })),
  ];
  const selectedPreset = presets.find((preset) => preset.name === selectedPresetName) ?? null;
  const selectedPresetIsModified = selectedPreset !== null && (
    selectedPreset.format !== exportFormat
    || selectedPreset.background !== backgroundForFormat
    || selectedPreset.quality !== exportQuality
    || selectedPreset.previewBackdrop !== previewBackdrop
    || selectedPreset.scope !== exportScope
    || selectedPreset.sizes.length !== sizeTargets.length
    || selectedPreset.sizes.some((target, index) => {
      const current = sizeTargets[index];
      return !current || current.scale !== target.scale || current.suffix !== target.suffix;
    })
  );
  const presetPickerOptions = selectedPresetIsModified
    ? [...presetOptions, { value: EXPORT_PRESET_MODIFIED, label: 'Modified — ' + selectedPresetName }]
    : presetOptions;
  const presetPickerValue = selectedPresetIsModified ? EXPORT_PRESET_MODIFIED : selectedPresetName;
  const previewStatusText = avifSupportPending
    ? EXPORT_AVIF_PENDING_COPY.previewLabel
    : displayedPreview.status === 'loading'
      ? 'Updating live export preview and encoded size.'
      : displayedPreview.status === 'error'
        ? displayedPreview.error ?? 'Export preview unavailable.'
        : displayedPreview.status === 'ready'
          ? 'Live export preview ready.'
          : 'Live export preview is idle.';
  const previewAssetLabel = avifSupportPending
    ? EXPORT_AVIF_PENDING_COPY.previewLabel
    : avifExportBlocked
      ? ''
      : exportPreviewAssetLabel(displayedPreview.source, displayedPreview.fallbackReason);
  const exportConfigurationFingerprint = JSON.stringify({
    background: backgroundForFormat,
    bitDepth: deepColor ? 16 : 8,
    documentId,
    documentRevision,
    format: exportFormat,
    metadata: metadataForFormat ?? null,
    quality: exportQuality,
    scope: exportScope,
    targets: downloadTargets,
  });
  const partialBatchInvalid = partialBatch !== null && partialBatch.fingerprint !== exportConfigurationFingerprint;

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

  useEffect(() => {
    if (metadataDocumentIdRef.current !== documentId) {
      metadataDocumentIdRef.current = documentId;
      setExportMetadata(EMPTY_EXPORT_METADATA);
      setMetadataOpen(false);
      setMetadataStatusMessage('');
    }
  }, [documentId]);

  useEffect(() => {
    const opening = open && !wasOpenRef.current;
    wasOpenRef.current = open;

    if (opening) {
      const resolution = availableExportScope(exportScope, hasSelection, activeLayerExportable);
      setPresetStatus('');
      setExportError(null);
      setBitDepth(8);
      setScopeFallbackNotice(resolution.notice);
      if (resolution.scope !== exportScope) {
        setExportScope(resolution.scope);
      }
    }

    if (!open) {
      previewRequestRef.current += 1;
      snapshotCacheRef.current = null;
      replacePreviewObjectUrl(null);
      setPreview(INITIAL_EXPORT_PREVIEW_STATE);
      setExporting(false);
      setExportProgress(null);
      setPartialBatch(null);
      exportAbortRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Defaults seed only on the closed-to-open edge; the following effect handles live scope availability without resetting other form state.
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const resolution = availableExportScope(exportScope, hasSelection, activeLayerExportable);
    if (resolution.scope !== exportScope) {
      setScopeFallbackNotice(resolution.notice);
      setExportScope(resolution.scope);
    }
  }, [activeLayerExportable, exportScope, hasSelection, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    replacePreviewObjectUrl(null);
    if (avifExportBlocked) {
      setPreview({ ...INITIAL_EXPORT_PREVIEW_STATE, scope: exportScope });
      return;
    }
    let canceled = false;
    const maxSourceEdge = Math.max(documentWidth ?? 0, documentHeight ?? 0);
    const captureMaxEdge = estimateEligibility.eligible
      ? Math.max(64, maxSourceEdge)
      : EXPORT_PREVIEW_MAX_EDGE;
    const snapshotKey = [documentId ?? 'none', documentRevision ?? 'none', exportScope, backgroundForFormat, captureMaxEdge].join(':');

    setPreview((current) => ({
      ...current,
      byteSize: null,
      dataUrl: null,
      error: null,
      fallbackReason: null,
      measurementNote: deepMeasurementNote ?? estimateEligibility.reason,
      scope: exportScope,
      status: 'loading',
    }));

    const timer = window.setTimeout(() => {
      void (async () => {
        if (!actions) {
          if (!canceled && requestId === previewRequestRef.current) {
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              error: 'The compositor preview hook is still starting. Try again in a moment.',
              measurementNote: 'Encoded size is unavailable until the compositor is ready.',
              scope: exportScope,
              status: 'error',
            });
          }
          return;
        }

        try {
          let snapshot = snapshotCacheRef.current?.key === snapshotKey
            ? snapshotCacheRef.current.snapshot
            : null;

          if (!snapshot) {
            snapshot = await actions.snapshotComposite({
              background: backgroundForFormat,
              maxEdge: captureMaxEdge,
              scope: exportScope,
            });

            if (snapshot) {
              snapshotCacheRef.current = { key: snapshotKey, snapshot };
            }
          }

          if (!snapshot) {
            throw new Error('The compositor did not return an export preview.');
          }

          let byteSize: number | null = null;
          let measurementNote = deepMeasurementNote ?? estimateEligibility.reason;
          let encodedPreviewBlob: Blob | null = null;

          if (estimateEligibility.eligible && deepMeasurementNote === null) {
            try {
              if (exportFormat === 'png' && !metadataForFormat && Math.abs(activeTarget.scale - 1) < 0.0001) {
                byteSize = snapshot.blob.size;
                encodedPreviewBlob = snapshot.blob;
              } else {
                const imageData = await decodeBlobToImageData(snapshot.blob);
                const encoded = await encodePixelsToBlob({
                  data: new Uint8Array(imageData.data),
                  height: imageData.height,
                  width: imageData.width,
                }, {
                  format: exportFormat,
                  flattenAlpha: backgroundForFormat !== 'transparent',
                  matte: backgroundForFormat === 'black' ? [0, 0, 0] : [255, 255, 255],
                  ...(metadataForFormat ? { metadata: metadataForFormat } : {}),
                  quality: exportQuality,
                  // Density changes the encoded size (PDF page box, TIFF tags,
                  // the embedded profile), so the estimate must use the same
                  // value the real export will write.
                  resolution: documentDpi ?? undefined,
                  scale: activeTarget.scale,
                });
                byteSize = encoded.size;
                encodedPreviewBlob = encoded;
              }
            } catch (error) {
              measurementNote = error instanceof Error
                ? 'Preview ready, but encoded size could not be measured: ' + error.message
                : 'Preview ready, but encoded size could not be measured.';
            }
          }

          if (!canceled && requestId === previewRequestRef.current) {
            const encodedPreview = encodedPreviewBlob !== null
              && isBrowserDisplayableExportFormat(exportFormat)
              && typeof URL.createObjectURL === 'function';
            const fallbackReason = encodedPreview
              ? null
              : !estimateEligibility.eligible || deepMeasurementNote !== null
                ? 'too-large'
                : !isBrowserDisplayableExportFormat(exportFormat)
                  ? 'unsupported'
                  : 'error';
            setPreview({
              byteSize,
              dataUrl: encodedPreview ? replacePreviewObjectUrl(encodedPreviewBlob) : snapshot.dataUrl,
              error: null,
              fallbackReason,
              height: snapshot.height,
              measurementNote,
              scope: exportScope,
              source: encodedPreview ? 'encoded' : 'source',
              sourceHeight: snapshot.sourceHeight,
              sourceWidth: snapshot.sourceWidth,
              status: 'ready',
              width: snapshot.width,
            });
          }
        } catch (error) {
          if (!canceled && requestId === previewRequestRef.current) {
            setPreview({
              ...INITIAL_EXPORT_PREVIEW_STATE,
              error: errorMessage(error, 'Export preview failed.'),
              measurementNote: 'Encoded size is unavailable because preview capture failed.',
              scope: exportScope,
              status: 'error',
            });
          }
        }
      })();
    }, 220);

    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [
    actions,
    activeTarget.scale,
    avifExportBlocked,
    backgroundForFormat,
    deepMeasurementNote,
    documentDpi,
    documentHeight,
    documentId,
    documentRevision,
    documentWidth,
    estimateEligibility.eligible,
    estimateEligibility.reason,
    exportFormat,
    exportQuality,
    exportScope,
    metadataForFormat,
    open,
  ]);

  useEffect(() => () => {
    const url = previewObjectUrlRef.current;
    previewObjectUrlRef.current = null;
    if (url && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, []);

  // ── 5. Queue, Scope, and Preset Controls ────────────────────────────────────

  const changeExportScope = (scope: ExportScope) => {
    const resolution = availableExportScope(scope, hasSelection, activeLayerExportable);
    setScopeFallbackNotice(resolution.notice);

    if (resolution.scope === exportScope) {
      return;
    }

    setExportScope(resolution.scope);
    setExportError(null);
    setPreview((current) => ({
      ...current,
      byteSize: null,
      scope: null,
      sourceHeight: null,
      sourceWidth: null,
    }));
  };

  const updateActiveScale = (scale: number) => {
    const safeScale = clampExportScale(scale);
    setSizeTargets((current) => current.map((target, index) => (
      index === activeSizeIndex ? withExportSizeScale(target, safeScale, current.length > 1) : target
    )));
  };
  const selectSizeTarget = (index: number) => {
    if (index >= 0 && index < sizeTargets.length) {
      setActiveSizeIndex(index);
    }
  };
  const addSizeTarget = (scale: number) => {
    const next = addExportSizeTarget(sizeTargets, scale);
    setSizeTargets(next);
    setActiveSizeIndex(Math.max(0, next.findIndex((target) => Math.abs(target.scale - scale) < 0.0001)));
  };
  const deleteSizeTarget = (index: number) => {
    const next = removeExportSizeTarget(sizeTargets, index);
    setSizeTargets(next);
    setActiveSizeIndex((current) => Math.min(current > index ? current - 1 : current, next.length - 1));
  };
  const applyPreset = (name: string) => {
    if (name === EXPORT_PRESET_MODIFIED) {
      return;
    }
    setSelectedPresetName(name);

    if (name === EXPORT_PRESET_NONE) {
      return;
    }

    const preset = presets.find((candidate) => candidate.name === name);

    if (!preset) {
      return;
    }

    onFormatChange(preset.format);
    onBackgroundChange(preset.background);
    onQualityChange(preset.quality);
    setPreviewBackdrop(preset.previewBackdrop);
    setSizeTargets(preset.sizes.map((target) => ({ ...target })));
    setActiveSizeIndex(0);
    const scopeResolution = availableExportScope(preset.scope, hasSelection, activeLayerExportable);
    setExportScope(scopeResolution.scope);
    setScopeFallbackNotice(scopeResolution.notice);
    setPresetName(preset.name);
    setPresetStatus(
      'Applied ' + preset.name + '.' + (scopeResolution.notice ? ' Export scope fell back to Document.' : ''),
    );
  };
  const savePreset = () => {
    if (queueError) {
      setPresetStatus('Fix the size queue before saving this preset.');
      return;
    }

    const basePreset = createExportWorkspacePreset(presetName, {
      background: backgroundForFormat,
      format: exportFormat,
      previewBackdrop,
      quality: exportQuality,
      sizes: sizeTargets,
    });

    if (!basePreset) {
      setPresetStatus('Enter a preset name before saving.');
      return;
    }

    const preset: ScopedExportWorkspacePreset = { ...basePreset, scope: exportScope };
    const next = upsertExportWorkspacePreset(presets, preset) as ScopedExportWorkspacePreset[];
    setPresets(next);
    const persisted = persistExportWorkspacePresets(next);
    setSelectedPresetName(preset.name);
    setPresetName(preset.name);
    setPresetStatus(persisted
      ? 'Saved ' + preset.name + ' locally.'
      : 'Saved ' + preset.name + ' for this session, but browser storage is unavailable.');
  };
  const deletePreset = () => {
    if (selectedPresetName === EXPORT_PRESET_NONE) {
      return;
    }

    const next = removeExportWorkspacePreset(presets, selectedPresetName) as ScopedExportWorkspacePreset[];
    setPresets(next);
    const persisted = persistExportWorkspacePresets(next);
    setPresetStatus(persisted
      ? 'Deleted ' + selectedPresetName + '.'
      : 'Removed ' + selectedPresetName + ' for this session; browser storage could not be updated.');
    setSelectedPresetName(EXPORT_PRESET_NONE);
  };
  const updateExportMetadata = (field: keyof ExportMetadata, value: string) => {
    setMetadataStatusMessage('');
    setExportMetadata((current) => ({ ...current, [field]: value }));
  };
  const clearExportMetadata = () => {
    if (!hasMetadata) {
      return;
    }
    setExportMetadata(EMPTY_EXPORT_METADATA);
    setMetadataStatusMessage('Metadata cleared.');
  };
  // ── 6. Export Batch Recovery ─────────────────────────────────────────────────

  const submit = async (mode: 'fresh' | 'remaining' | 'restart' = 'fresh') => {
    if (queueError || downloadTargets.length === 0 || exporting || avifExportBlocked) {
      return;
    }

    const resuming = mode === 'remaining' && partialBatch !== null && !partialBatchInvalid;
    const runTargets = resuming ? partialBatch.targets.slice(partialBatch.completed) : downloadTargets;
    const completedBeforeRun = resuming ? partialBatch.completed : 0;
    const total = resuming ? partialBatch.total : runTargets.length;
    const singleFileName = total === 1 ? (runTargets[0]?.fileName ?? null) : null;
    const fingerprint = resuming ? partialBatch.fingerprint : exportConfigurationFingerprint;

    if (runTargets.length === 0) {
      return;
    }

    const controller = new AbortController();

    exportAbortRef.current = controller;
    exportCompletedRef.current = completedBeforeRun;
    setExporting(true);
    setExportError(null);
    setExportProgress({ completed: completedBeforeRun, total, singleFileName, stopRequested: false });
    setPartialBatch(null);

    try {
      await onSubmit(runTargets, exportScope, metadataForFormat, deepColor ? 16 : 8, {
        onProgress: (completed, count) => {
          const allCompleted = completedBeforeRun + completed;
          exportCompletedRef.current = allCompleted;
          setExportProgress({ completed: allCompleted, total: completedBeforeRun + count, singleFileName, stopRequested: controller.signal.aborted });
        },
        signal: controller.signal,
      });

      // Stop takes effect at a file boundary. If it arrives as the final file
      // settles, there is no remaining checkpoint to present.
      if (controller.signal.aborted && exportCompletedRef.current < total) {
        setExportError(exportBatchOutcomeMessage(exportCompletedRef.current, total));
        setPartialBatch({
          completed: exportCompletedRef.current,
          fingerprint,
          targets: resuming ? partialBatch.targets : runTargets,
          total,
        });

        return;
      }

      onOpenChange(false);
    } catch (error) {
      const reason = errorMessage(error, 'Export could not start.');

      // A single-file refusal says only why. A queue that failed part-way says
      // how many downloads it requested before the failure.
      setExportError(total > 1 && exportCompletedRef.current > 0
        ? exportBatchOutcomeMessage(exportCompletedRef.current, total, reason)
        : reason);
      if (total > 1 && exportCompletedRef.current > 0 && exportCompletedRef.current < total) {
        setPartialBatch({
          completed: exportCompletedRef.current,
          fingerprint,
          targets: resuming ? partialBatch.targets : runTargets,
          total,
        });
      }
    } finally {
      exportAbortRef.current = null;
      setExporting(false);
      setExportProgress(null);
    }
  };
  // Only a queue can be stopped: a single file is one uninterruptible encode, so
  // offering Stop there would name a boundary that does not exist.
  const canStopExportBatch = exporting && (exportProgress?.total ?? 0) > 1;
  const exportFooterAction = exportFooterActionMeta(exporting, canStopExportBatch, exportProgress?.stopRequested);
  /*
   * `exportEncodingLabel` names the file in flight on the primary button and
   * progressbar. The footer's mounted polite region shares it until Stop is
   * requested, then explains the current-file wait without advancing the count.
   * `exportBatchProgress` is the determinate, visible half — a single file has no
   * honest progress to draw because one encode is one uninterruptible step, so
   * it keeps the spinner alone.
   */
  const exportBatchTotal = exportProgress?.total ?? downloadTargets.length;
  const exportBatchCompleted = exportProgress?.completed ?? 0;
  const exportEncodingLabel = exportBatchEncodingLabel(exportBatchCompleted, exportBatchTotal);
  const exportPrimaryLabel = exporting
    ? exportEncodingLabel
    : partialBatch && !partialBatchInvalid
      ? 'Export Remaining'
      : downloadTargets.length > 1
        ? 'Export ' + countNoun(downloadTargets.length, 'file')
        : 'Export file';
  const exportBatchProgress = exporting && exportBatchTotal > 1
    ? {
        completed: exportBatchCompleted,
        percent: Math.round((exportBatchCompleted / exportBatchTotal) * 100),
        total: exportBatchTotal,
      }
    : null;
  // ── 7. Dialog Surface ────────────────────────────────────────────────────────

  useDialogFocusRestore(open);
  // A refusal is an answer. Each sentence is written once and then reaches the
  // user twice: as the tooltip while the control is live, and inside the
  // accessible name once `disabled` has killed every route into that tooltip.
  const addSizeRefusal = deepColor
    ? '16-bit TIFF locks the size queue'
    : sizeTargets.length >= MAX_EXPORT_QUEUE_ITEMS
      ? 'The export queue is full'
      : null;
  const removeSizeRefusal = deepColor
    ? '16-bit TIFF locks the size queue'
    : sizeTargets.length === 1
      ? 'Keep at least one export size'
      : null;
  const backdropStyle = previewBackdrop === 'transparent'
    ? {
        backgroundColor: '#f7f7f8',
        backgroundImage: 'repeating-conic-gradient(#d5d5d8 0% 25%, #f7f7f8 0% 50%)',
        backgroundPosition: '0 0',
        backgroundSize: '20px 20px',
      }
    : { backgroundColor: previewBackdrop === 'black' ? '#050505' : '#ffffff' };
  return (
    <DialogPrimitive.Root
      onOpenChange={(nextOpen) => {
        if (!exporting) {
          onOpenChange(nextOpen);
        }
      }}
      open={open}
    >
      <DialogPrimitive.Portal>
        {/* The surface comes from the shared builder; only the two-line header and
            the status-carrying footer stay bespoke, because they are legitimately
            different from the 420px form shell. */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          aria-describedby="export-workspace-description"
          className={dialogSurfaceClass({
            className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
            widthClass: 'w-[min(860px,calc(100vw-24px))]',
          })}
          data-export-workspace="true"
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            // Radix's dead-trigger restore would otherwise race the frame
            // `useDialogFocusRestore` schedules. This surface builds its own Content, so it
            // must opt in explicitly; the restore itself is the shared one, not a copy.
            event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            // The size queue, metadata and scope are all configured in this one
            // surface, so an Escape meant to undo a mistyped width must not take
            // the rest of that work with it. The draft owns the first Escape;
            // the second, with the draft gone, closes as before.
            if (escapeBelongsToActiveDraft(event.target)) {
              event.preventDefault();
            }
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
        >
          <div className={DIALOG_HEADER_CLASS}>
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>Export for Web</DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-[11px] text-secondary" id="export-workspace-description">
                Preview, measure, and queue responsive document exports without changing the canvas.
              </DialogPrimitive.Description>
            </div>
            <Tooltip content="Close Export for Web" side="bottom">
              <DialogPrimitive.Close asChild>
                <IconButton disabled={exporting} label="Close Export for Web" size="lg">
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
              void submit(partialBatch && !partialBatchInvalid ? 'remaining' : 'fresh');
            }}
          >
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_330px]">
              <section
                aria-label="Live export preview"
                className="flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded border border-border bg-input [@media(min-width:768px)_and_(min-height:640px)]:sticky [@media(min-width:768px)_and_(min-height:640px)]:top-0 [@media(min-width:768px)_and_(min-height:640px)]:self-start"
                data-export-preview={displayedPreview.status}
              >
                <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-panel-raised px-3">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold text-primary">{documentName ?? 'Document'} preview</div>
                    <div className="truncate text-[10px] text-secondary">
                      {exportScope === 'selection' ? 'Selection' : exportScope === 'active-layer' ? activeLayerName ?? 'Active layer' : 'Document composite'} · {summary.encodingText}
                    </div>
                  </div>
                  <span className="numeric shrink-0 rounded border border-border bg-input px-2 py-1 text-[10px] text-secondary">
                    {summary.sizeText}
                  </span>
                </header>

                <div className="relative grid min-h-[280px] flex-1 place-items-center overflow-hidden p-5" style={backdropStyle}>
                  {displayedPreview.dataUrl ? (
                    <img
                      alt={(documentName ?? 'Document') + ' ' + previewAssetLabel.toLocaleLowerCase()}
                      className="max-h-[360px] max-w-full rounded-sm object-contain shadow-xl shadow-black/25"
                      draggable={false}
                      src={displayedPreview.dataUrl}
                    />
                  ) : null}
                  {avifSupportPending || displayedPreview.status === 'loading' ? (
                    <div className="absolute inset-0 grid place-items-center bg-black/30 backdrop-blur-[1px]">
                      <div className="flex items-center gap-2 rounded border border-border bg-panel px-3 py-2 text-[11px] text-secondary shadow-xl">
                        <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin text-accent" />
                        {avifSupportPending ? EXPORT_AVIF_PENDING_COPY.previewLabel : 'Rendering preview…'}
                      </div>
                    </div>
                  ) : null}
                  {displayedPreview.status === 'error' ? (
                    <div className="mx-auto max-w-[310px] rounded border border-danger bg-panel px-4 py-3 text-center shadow-xl" role="alert">
                      <AlertCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-danger" />
                      <div className="text-[12px] font-medium text-primary">Preview unavailable</div>
                      <div className="mt-1 text-[11px] leading-4 text-secondary">{displayedPreview.error}</div>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-3 border-t border-border bg-panel px-3 py-3">
                  <div className="text-[10px] text-secondary" data-export-preview-fallback={displayedPreview.fallbackReason ?? undefined} data-export-preview-source={avifExportBlocked ? undefined : displayedPreview.source} data-testid="export-preview-source">{previewAssetLabel}</div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">Preview backdrop</span>
                    <ToggleGroup
                      coarse="floor"
                      items={[
                        { value: 'transparent', label: 'Grid', tooltip: 'Checkerboard transparency preview' },
                        { value: 'white', label: 'White', tooltip: 'Inspect edges on white' },
                        { value: 'black', label: 'Black', tooltip: 'Inspect edges on black' },
                      ]}
                      label="Preview backdrop"
                      onValueChange={(value) => setPreviewBackdrop(value as ExportPreviewBackdrop)}
                      value={previewBackdrop}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div
                      className="rounded border border-border bg-input px-3 py-2"
                      data-export-encoded-bytes={displayedPreview.byteSize ?? 'unavailable'}
                    >
                      <div className="text-[10px] uppercase tracking-normal text-muted">Encoded size</div>
                      <div className="numeric mt-1 text-[15px] font-semibold text-primary">
                        {displayedPreview.byteSize === null ? '—' : formatExportBytes(displayedPreview.byteSize)}
                      </div>
                      <div className="mt-1 text-[10px] leading-4 text-muted">{avifSupportPending ? EXPORT_AVIF_PENDING_COPY.measurementNote : displayedPreview.measurementNote}</div>
                    </div>
                    <div className="rounded border border-border bg-input px-3 py-2">
                      <div className="text-[10px] uppercase tracking-normal text-muted">Source capture</div>
                      <div className="numeric mt-1 text-[15px] font-semibold text-primary">
                        {displayedPreview.width && displayedPreview.height ? dimensionText(displayedPreview.width, displayedPreview.height, '') : '—'}
                      </div>
                      <div className="mt-1 text-[10px] leading-4 text-muted">{summary.alphaText}</div>
                    </div>
                  </div>
                  <span aria-live="polite" className="sr-only">{previewStatusText}</span>
                </div>
              </section>

              <div className="min-w-0 space-y-3">
                {/* G2 — the right column reads top-to-bottom as the decision the
                    operator is making: what region is being exported, in what
                    format, at what sizes, with what metadata, and only then the
                    preset picker that on a fresh install offers nothing. Export
                    scope also feeds the Width and Height fields below it, so it
                    used to sit two sections downstream of its own result. Whole
                    sections move; nothing inside them is retyped. */}
                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-normal text-muted">Export scope</div>
                  {scopeFallbackNotice ? (
                    <div
                      className="flex items-start gap-1.5 rounded border border-accent-muted bg-accent-surface px-2 py-1.5 text-[10px] leading-4 text-secondary"
                      role="status"
                    >
                      <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-hover" />
                      <span>{scopeFallbackNotice}</span>
                    </div>
                  ) : null}
                  <ToggleGroup
                    coarse="floor"
                    items={[
                      { value: 'document', label: 'Document', tooltip: 'Export the current visible document composite' },
                      {
                        disabled: !hasSelection,
                        disabledReason: selectionUnavailableReason ?? undefined,
                        value: 'selection',
                        label: 'Selection',
                        tooltip: hasSelection ? 'Export the visible composite clipped and cropped to the active selection' : undefined,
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
                    label="Export scope"
                    onValueChange={(value) => changeExportScope(value as ExportScope)}
                    value={exportScope}
                  />
                  {selectionUnavailableReason || layerUnavailableReason ? (
                    <ul aria-label={EXPORT_SCOPE_COPY.unavailableLabel} className="space-y-1 border-l border-border pl-2 text-[10px] leading-4 text-secondary">
                      {selectionUnavailableReason ? (
                        <li><span className="font-medium text-primary">{EXPORT_SCOPE_COPY.selectionLabel}:</span> {selectionUnavailableReason}</li>
                      ) : null}
                      {layerUnavailableReason ? (
                        <li><span className="font-medium text-primary">{EXPORT_SCOPE_COPY.layerLabel}:</span> {layerUnavailableReason}</li>
                      ) : null}
                    </ul>
                  ) : null}
                  <div className="rounded border border-border bg-panel px-2 py-1.5 text-[10px] leading-4 text-muted">
                    {exportScope === 'selection'
                      ? 'Output is cropped to the selection bounds; feathered selection coverage becomes alpha.'
                      : exportScope === 'active-layer'
                        ? 'Output is cropped to the selected layer bounds on transparency.'
                        : 'Output uses the full visible document composite.'}
                  </div>
                </section>

                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-normal text-muted">Output</div>
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-muted">File name</span>
                    <input
                      aria-describedby="export-file-name-preview"
                      className="focus-ring h-8 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                      onChange={(event) => onFileNameChange(event.currentTarget.value)}
                      value={exportFileName}
                    />
                  </label>
                  <div className="numeric truncate text-[10px] text-muted" id="export-file-name-preview">{fileNamePreview.note}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <span className="mb-1 block truncate text-[10px] text-muted">{avifSupportPending ? EXPORT_AVIF_PENDING_COPY.previewLabel : 'Format'}</span>
                      <Select
                        label="Export format"
                        onChange={(value) => onFormatChange(
                          value === 'jpeg' || value === 'webp' || value === 'tiff' || value === 'bmp' || value === 'pdf' || (value === 'avif' && (avifSupported === true || avifSupportPending))
                            ? value
                            : 'png',
                        )}
                        options={[
                          { value: 'png', label: 'PNG' },
                          { value: 'jpeg', label: 'JPEG' },
                          { value: 'webp', label: 'WebP' },
                          ...(avifSupported === true || avifSupportPending ? [{ value: 'avif', label: 'AVIF' }] : []),
                          { value: 'tiff', label: 'TIFF' },
                          { value: 'bmp', label: 'BMP' },
                          { value: 'pdf', label: 'PDF' },
                        ]}
                        tooltip={avifSupportPending ? EXPORT_AVIF_PENDING_COPY.formatNote : EXPORT_FORMAT_TOOLTIP}
                        value={exportFormat}
                      />
                    </div>
                    <div>
                      <span className="mb-1 block text-[10px] text-muted">Output matte</span>
                      <ToggleGroup
                        coarse="floor"
                        items={[
                          {
                            disabled: opaqueMatteRequired,
                            label: 'Alpha',
                            tooltip: opaqueMatteRequired ? exportFormat.toUpperCase() + ' requires an opaque matte' : 'Keep transparency',
                            value: 'transparent',
                          },
                          { value: 'white', label: 'W', ariaLabel: 'White output matte', tooltip: 'Flatten alpha onto white' },
                          { value: 'black', label: 'B', ariaLabel: 'Black output matte', tooltip: 'Flatten alpha onto black' },
                        ]}
                        label="Export output matte"
                        onValueChange={(value) => onBackgroundChange(value as ExportBackground)}
                        value={backgroundForFormat}
                      />
                    </div>
                  </div>
                  {/*
                    The output colour boundary, stated where the format is chosen.

                    Every format here writes RGB. Someone delivering to a press has no way to tell
                    that from a format list that includes TIFF and PDF — both of which they would
                    normally expect to carry CMYK — and the app offers a filter literally named
                    "CMYK Halftone", which is a look and leaves the layer RGB. One line here is
                    cheaper than a returned print job. See the "Deliver For Print" section of
                    docs/CAPABILITY_MATRIX.md.
                  */}
                  <p className="pt-1 text-[10px] leading-4 text-muted" id="export-color-boundary">
                    Every format exports RGB, tagged or treated as sRGB. There is no CMYK separation
                    and no output-profile conversion.
                  </p>
                  {exportFormat === 'tiff' ? (
                    <div className="pt-1">
                      <span className="mb-1 block text-[10px] text-muted">Bit depth</span>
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
                  ) : null}
                  {exportFormat !== 'png' && exportFormat !== 'tiff' && exportFormat !== 'bmp'
                    && !(exportFormat === 'pdf' && backgroundForFormat === 'transparent') ? (
                    <div className="grid grid-cols-[54px_1fr_36px] items-center gap-2 pt-1">
                      <span className="text-[10px] text-muted">Quality</span>
                      <Slider
                        label="Export quality"
                        max={100}
                        min={1}
                        onChange={(value) => onQualityChange(value / 100)}
                        value={Math.round(exportQuality * 100)}
                      />
                      <span className="numeric text-right text-[10px] text-secondary">{Math.round(exportQuality * 100)}%</span>
                    </div>
                  ) : null}
                </section>

                <section className="space-y-2 rounded border border-border bg-input p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">Responsive size queue</span>
                    <div className="flex items-center gap-2">
                      <span className="numeric text-[10px] text-secondary">{sizeTargets.length}/{MAX_EXPORT_QUEUE_ITEMS}</span>
                      {/* E4-3 — the counter promises eight slots, but the four
                          quick-scale buttons each disable themselves once their
                          scale is queued, so a 320/640/960/1280/1920 ladder dead
                          ended at four with every add affordance greyed out. */}
                      <Tooltip content={addSizeRefusal ?? 'Queue another export size'} side="left">
                        <button
                          aria-label={addSizeRefusal ? 'Add size. ' + addSizeRefusal : undefined}
                          className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-panel px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-9"
                          disabled={deepColor || sizeTargets.length >= MAX_EXPORT_QUEUE_ITEMS}
                          onClick={() => addSizeTarget(nextFreeExportScale(sizeTargets))}
                          type="button"
                        >
                          <Plus aria-hidden="true" className="h-3 w-3" />
                          Add size
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                  {/* G1 — three columns inside the 330 px right track left each
                      dimension field ~99 px, so a four-digit document width
                      rendered as "160(" and the user could not read the size
                      being exported. Scale % keeps its own full-width row (it is
                      also the dialog's initial-focus field); Width and Height
                      share a two-column row beneath it. */}
                  <div className="space-y-1">
                    <DraftNumberInput
                      disabled={deepColor}
                      disabledTooltip="16-bit TIFF exports at the native document size"
                      inputRef={scaleInputRef}
                      label="Scale %"
                      max={800}
                      min={1}
                      onCommit={(value) => updateActiveScale(value / 100)}
                      step={1}
                      value={Math.round(activeTarget.scale * 10_000) / 100}
                    />
                    <div className="grid grid-cols-2 gap-1">
                      <DraftNumberInput
                        disabled={deepColor}
                        disabledTooltip="16-bit TIFF exports at the native document size"
                        label="Width"
                        max={MAX_IMAGE_DATA_DIMENSION}
                        min={1}
                        onCommit={(value) => updateActiveScale(exportScaleFromWidth(scopedSourceWidth, value))}
                        step={1}
                        value={activeDimensions.width ?? 1}
                      />
                      <DraftNumberInput
                        disabled={deepColor}
                        disabledTooltip="16-bit TIFF exports at the native document size"
                        label="Height"
                        max={MAX_IMAGE_DATA_DIMENSION}
                        min={1}
                        onCommit={(value) => updateActiveScale(exportScaleFromHeight(scopedSourceHeight, value))}
                        step={1}
                        value={activeDimensions.height ?? 1}
                      />
                    </div>
                  </div>
                  <div className="text-[10px] leading-4 text-muted">
                    {deepColor
                      ? '16-bit TIFF locks the queue to one native-size file — the resampling path is 8-bit only.'
                      : 'Width and height stay linked to the selected export scope.'}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {EXPORT_QUICK_SCALES.map((scale) => {
                      const exists = sizeTargets.some((target) => Math.abs(target.scale - scale) < 0.0001);

                      return (
                        <button
                          className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-panel px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-9"
                          disabled={deepColor || exists || sizeTargets.length >= MAX_EXPORT_QUEUE_ITEMS}
                          key={scale}
                          onClick={() => addSizeTarget(scale)}
                          type="button"
                        >
                          <Plus aria-hidden="true" className="h-3 w-3" />
                          {exportScaleLabel(scale)}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    aria-label="Queued export sizes"
                    className="max-h-48 space-y-1 overflow-y-auto pr-1"
                    data-export-size-count={sizeTargets.length}
                    role="list"
                  >
                    {downloadTargets.map((target, index) => (
                      <div
                        className={clsx(
                          'grid grid-cols-[minmax(0,1fr)_82px_28px] items-center gap-1 rounded border px-1.5 py-1 transition-colors duration-150 ease-pro',
                          index === activeSizeIndex ? 'border-accent-muted bg-active' : 'border-border bg-panel',
                        )}
                        key={index}
                        role="listitem"
                      >
                        <button
                          aria-label={'Edit export size ' + (index + 1).toString() + ', ' + target.width.toString() + ' by ' + target.height.toString()}
                          aria-pressed={index === activeSizeIndex}
                          className="focus-ring min-w-0 rounded px-1 py-0.5 text-left"
                          onClick={() => selectSizeTarget(index)}
                          type="button"
                        >
                          <span className="numeric block truncate text-[11px] text-primary">{dimensionText(target.width, target.height, '')}</span>
                          <span className="block truncate text-[9px] text-muted">{exportScaleLabel(target.scale)} · {target.fileName}</span>
                        </button>
                        <input
                          aria-label={'File suffix for export size ' + (index + 1).toString()}
                          className="focus-ring h-6 min-w-0 rounded border border-border bg-input px-1.5 font-mono text-[10px] text-secondary placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-40"
                          disabled={deepColor}
                          maxLength={32}
                          onChange={(event) => {
                            const suffix = event.currentTarget.value.slice(0, 32);
                            setActiveSizeIndex(index);
                            setSizeTargets((current) => current.map((candidate, candidateIndex) => (
                              candidateIndex === index ? { ...candidate, suffix } : candidate
                            )));
                          }}
                          placeholder={suggestedExportSuffix(target.scale)}
                          value={effectiveSizeTargets[index]?.suffix ?? ''}
                        />
                        <TooltipIconButton
                          disabled={deepColor || sizeTargets.length === 1}
                          label={
                            removeSizeRefusal
                              ? 'Remove export size ' + (index + 1).toString() + '. ' + removeSizeRefusal
                              : 'Remove export size ' + (index + 1).toString()
                          }
                          onClick={() => deleteSizeTarget(index)}
                          side="left"
                          size="sm"
                          tooltip={removeSizeRefusal ?? 'Remove this export size'}
                        >
                          <Trash2 aria-hidden="true" className="h-3 w-3" />
                        </TooltipIconButton>
                      </div>
                    ))}
                  </div>
                  {displayedQueueError ? <div className="rounded border border-danger bg-danger-surface px-2 py-1.5 text-[10px] leading-4 text-primary" role="alert">{displayedQueueError}</div> : null}
                </section>

                <section
                  className="overflow-hidden rounded border border-border bg-input"
                  data-export-metadata-supported={metadataSupported ? 'true' : 'false'}
                >
                  <button
                    aria-controls="export-metadata-fields"
                    aria-expanded={metadataOpen}
                    className="focus-ring flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                    onClick={() => setMetadataOpen((current) => !current)}
                    type="button"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">Metadata</span>
                        <span className="rounded border border-border bg-panel px-1.5 py-0.5 text-[9px] text-muted">Optional</span>
                      </span>
                      <span
                        aria-live="polite"
                        className={clsx('mt-0.5 block text-[10px]', metadataSupported ? 'text-secondary' : 'text-muted')}
                        id="export-metadata-support"
                      >
                        {metadataSupportSummary}
                      </span>
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={clsx('h-4 w-4 shrink-0 text-muted transition-transform duration-150 ease-pro', metadataOpen && 'rotate-180')}
                    />
                  </button>
                  <div
                    className="space-y-2 border-t border-border px-3 py-3"
                    hidden={!metadataOpen}
                    id="export-metadata-fields"
                  >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-[10px] leading-4 text-muted">
                          PNG, JPEG, TIFF, and PDF carry entries; WebP, AVIF, and BMP do not. Empty fields add nothing. No location, camera details, or timestamps are added.
                        </p>
                        <button
                          aria-disabled={!hasMetadata}
                          className="focus-ring min-h-7 shrink-0 rounded border border-border bg-panel px-2 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-panel aria-disabled:hover:text-secondary"
                          onClick={clearExportMetadata}
                          type="button"
                        >
                          Clear metadata
                        </button>
                      </div>
                      <span aria-live="polite" className="sr-only">{metadataStatusMessage}</span>
                      <div className="rounded border border-border bg-panel px-2 py-1.5 text-[10px] leading-4 text-secondary">
                        {metadataSupported
                          ? 'Applied to every queued file.'
                          : 'GIMPshop Web does not embed metadata in ' + metadataFormatLabel + ' exports. Entries stay available if you switch formats.'}
                      </div>
                      <fieldset className="space-y-2" disabled={!metadataSupported}>
                        <legend className="sr-only">Copyright and authorship metadata</legend>
                        <label className="block">
                          <span className="mb-1 block text-[10px] text-muted">Author</span>
                          <input
                            aria-describedby="export-metadata-support"
                            className="focus-ring h-8 w-full rounded border border-muted bg-panel px-2 text-[12px] text-primary placeholder:text-muted disabled:cursor-not-allowed disabled:text-muted disabled:opacity-100"
                            maxLength={EXPORT_METADATA_CHARACTER_LIMITS.author}
                            onChange={(event) => updateExportMetadata('author', event.currentTarget.value)}
                            placeholder="Photographer or creator name"
                            value={exportMetadata.author ?? ''}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[10px] text-muted">Copyright</span>
                          <input
                            aria-describedby="export-metadata-support"
                            className="focus-ring h-8 w-full rounded border border-muted bg-panel px-2 text-[12px] text-primary placeholder:text-muted disabled:cursor-not-allowed disabled:text-muted disabled:opacity-100"
                            maxLength={EXPORT_METADATA_CHARACTER_LIMITS.copyright}
                            onChange={(event) => updateExportMetadata('copyright', event.currentTarget.value)}
                            placeholder="© 2026 Jane Smith"
                            value={exportMetadata.copyright ?? ''}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[10px] text-muted">Description</span>
                          <textarea
                            aria-describedby="export-metadata-support"
                            className="focus-ring min-h-20 w-full resize-y rounded border border-muted bg-panel px-2 py-1.5 text-[12px] leading-4 text-primary placeholder:text-muted disabled:cursor-not-allowed disabled:text-muted disabled:opacity-100"
                            maxLength={EXPORT_METADATA_CHARACTER_LIMITS.description}
                            onChange={(event) => updateExportMetadata('description', event.currentTarget.value)}
                            placeholder="Describe the exported image"
                            value={exportMetadata.description ?? ''}
                          />
                        </label>
                      </fieldset>
                  </div>
                </section>

                <section className="rounded border border-border bg-input p-3">
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-normal text-muted">Saved preset</div>
                  <div className="grid grid-cols-[minmax(0,1fr)_28px] gap-1">
                    <Select
                      disabled={presets.length === 0}
                      disabledTooltip="Save a named export preset to reuse scope, format, quality, backdrop, and size queue settings."
                      label="Saved export preset"
                      onChange={applyPreset}
                      options={presetPickerOptions}
                      value={presetPickerValue}
                    />
                    <TooltipIconButton
                      disabled={selectedPresetName === EXPORT_PRESET_NONE}
                      label={selectedPresetName === EXPORT_PRESET_NONE ? 'Delete saved export preset. Choose a saved preset to delete' : 'Delete ' + selectedPresetName}
                      onClick={deletePreset}
                      side="bottom"
                      size="sm"
                      tooltip={selectedPresetName === EXPORT_PRESET_NONE ? 'Choose a saved preset to delete' : 'Delete ' + selectedPresetName}
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                    </TooltipIconButton>
                  </div>
                  <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-1">
                    {/* This input has no form owner, so composition cannot submit Export. */}
                    <input
                      aria-label="Export preset name"
                      className="focus-ring h-7 min-w-0 rounded border border-border bg-panel px-2 text-[11px] text-primary placeholder:text-muted"
                      form=""
                      maxLength={40}
                      onChange={(event) => setPresetName(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          savePreset();
                        }
                      }}
                      placeholder="Name this setup"
                      value={presetName}
                    />
                    <button
                      className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                      disabled={!presetName.trim() || Boolean(queueError)}
                      onClick={savePreset}
                      type="button"
                    >
                      <Save aria-hidden="true" className="h-3.5 w-3.5" />
                      Save
                    </button>
                  </div>
                  <div aria-live="polite" className="mt-1 min-h-4 text-[10px] text-muted">{presetStatus}</div>
                </section>
              </div>
            </div>

            <footer className="flex shrink-0 flex-col gap-3 border-t border-border bg-panel-raised px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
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
                  <div className="truncate text-[11px] text-secondary">
                    {exporting
                      ? exportBatchTotal === 1
                        ? countNoun(1, 'file') + (exportProgress?.singleFileName ? ' · ' + exportProgress.singleFileName : '')
                        : countNoun(exportBatchTotal, 'file') + ' with responsive suffixes'
                      : downloadTargets.length === 1
                        ? '1 file · ' + (downloadTargets[0]?.fileName ?? fileNamePreview.downloadName)
                        : countNoun(downloadTargets.length, 'file') + ' with responsive suffixes'}
                  </div>
                  {exportBatchProgress ? (
                    <div className="mt-1 h-px w-full overflow-hidden rounded-full bg-input">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro"
                        style={{ width: `${exportBatchProgress.percent}%` }}
                      />
                    </div>
                  ) : null}
                </div>
                {/* E4-5 — a refusal reason is the one string in this footer the
                    user has to read in full; `truncate` cut it to a handful of
                    characters at the dialog's phone width. The file-name preview
                    above stays truncated — shortening a name is correct. */}
                {exportError ? <div className="mt-0.5 line-clamp-3 rounded border border-danger bg-danger-surface px-1.5 py-0.5 text-[10px] leading-4 text-primary" role="alert">{exportError}</div> : null}
                {partialBatch ? (
                  <div className="mt-1 text-[10px] leading-4 text-secondary" role="status">
                    {partialBatchInvalid
                      ? 'Export settings or the document changed. Restart All uses the current settings.'
                      : 'Export Remaining continues with the frozen settings and file list.'}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap justify-end gap-2 sm:shrink-0 sm:flex-nowrap">
                {/* The run's spoken channel, mounted whether or not an export is
                    running. A live region created together with its text is
                    announced by nothing, so this one is present and empty at rest
                    and the arrival of a count is the change a screen reader reads.
                    It is silent outside a run, which is what keeps it from talking
                    over the `role="alert"` that carries a refusal. `aria-busy` on
                    the form is the machine-readable half of the same fact.

                    The `data-export-progress` hook exists because this dialog
                    already renders a conditional `role="status"` for the scope
                    fallback, so a role query alone is ambiguous. */}
                <span aria-atomic="true" aria-live="polite" className="sr-only" data-export-progress role="status">
                  {exporting ? exportProgress?.stopRequested ? EXPORT_BATCH_STOP_REQUESTED_STATUS : exportEncodingLabel : ''}
                </span>
                {/* Stop aborts the current controller once and marks its existing
                    progress record while the current file finishes. The header
                    close stays shut so a partial batch cannot vanish before it
                    reports at the file boundary. */}
                <Tooltip content={exportFooterAction.tooltip} side="top">
                  <button
                    aria-label={exportFooterAction.ariaLabel}
                    className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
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

                      onOpenChange(false);
                    }}
                    type="button"
                  >
                    {exportFooterAction.label}
                  </button>
                </Tooltip>
                {partialBatch ? (
                  <Tooltip content={avifSupportPending && !exporting ? EXPORT_AVIF_PENDING_COPY.actionReason : 'Restart All'} side="top">
                    <button
                      aria-label={avifSupportPending && !exporting ? exportAvifPendingActionLabel('Restart All') : undefined}
                      className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
                      disabled={exporting || Boolean(queueError) || avifExportBlocked}
                      onClick={() => { void submit('restart'); }}
                      type="button"
                    >
                      Restart All
                    </button>
                  </Tooltip>
                ) : null}
                <Tooltip content={avifSupportPending && !exporting ? EXPORT_AVIF_PENDING_COPY.actionReason : exportPrimaryLabel} side="top">
                  <button
                    aria-label={avifSupportPending && !exporting ? exportAvifPendingActionLabel(exportPrimaryLabel) : undefined}
                    className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white disabled:cursor-not-allowed disabled:opacity-40`}
                    disabled={exporting || Boolean(queueError) || downloadTargets.length === 0 || avifExportBlocked}
                    type="submit"
                  >
                    {exporting ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Download aria-hidden="true" className="h-4 w-4" />}
                    {exportPrimaryLabel}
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
