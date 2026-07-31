import { Suspense, lazy, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type SetStateAction, type WheelEvent } from 'react';

import { Blend, Check, Columns2, Copy, Grid3X3, GripVertical, Maximize2, Ruler, Scan, Sparkles, X, ZoomIn, ZoomOut } from 'lucide-react';

import { Compositor, type ReadbackPixels } from '@/engine/Compositor';
import type { LayerResourceSnapshot, ResourceManagerSnapshot } from '@/engine/ResourceManager';
import {
  agentLayerResourceSnapshotByteLength,
  agentLayerResourceSnapshotsEqual,
  transformAgentLayerResourceSnapshot,
} from '@/engine/agentResourceSnapshot';
import { createDocument, getLayerAndDescendantIds, replaceLayers, updateLayer, type Document as EditorDocument } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import {
  applyFeatherRadius,
  createSelectionFromMask,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  type PointShape,
  type RectShape,
  type Selection,
  type SelectionBounds,
} from '@/model/Selection';
import { errorMessage } from '@/lib/errors';
import { createSampleDocument } from '@/lib/image/sample';
import { APPEARANCE_RESOLVED_EVENT, canvasBackdropRgb } from '@/lib/appearance';
import {
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySessions,
  loadTiledRecoveryPixels,
  recoveryAgeLabel,
  recoverySummary,
  saveTiledRecoverySession,
  type StoredSession,
  type StoredTiledSession,
} from '@/lib/sessionRecovery';
import {
  canvasHudToggleLabel,
  canvasHudToggleTooltip,
  canvasHudZoomActionLabel,
  canvasHudZoomActionTooltip,
  canvasHudZoomInputMeta,
} from '@/lib/canvasHud';
import {
  effectComparisonControlMeta,
  effectComparisonOwnsEscape,
  effectComparisonSliderValueText,
  effectComparisonSplitFromKey,
  effectComparisonSplitFromPointer,
  effectComparisonSummary,
  effectComparisonVisibleGeometry,
} from '@/lib/effectComparison';
import { clampNumber } from '@/lib/mathUtils';
import { navigatorFitRectViewport } from '@/lib/navigator';
import { viewportForPinch } from '@/lib/touchGesture';
import {
  canAddDocumentTab as hasDocumentTabCapacity,
  createEmptyDocumentTab,
  documentTabSessionCapacityError,
  documentTabLimitMessage,
  documentTabTitle,
  estimateDocumentSessionBytes,
  formatDocumentTabsMemory,
  nextDocumentTabIdAfterClose,
  toDocumentTabSummary,
  type DocumentTabSession,
} from '@/lib/documentTabs';
import {
  documentToSourcePoint,
  layerContainsDocumentPoint,
  layerDocumentBounds,
  layerHasVisibleAncestry,
  sourceSelectionToDocument,
  sourceToDocumentPoint,
  nearestLayerGroup,
} from '@/lib/layerTransform';
import { textToSelection } from '@/lib/textSelection';
import { shouldPublishCanvasSizeDuringRecovery, transientRecoveryCheckpointDisposition, transientSourceRestorationHolds } from './transientDocumentLifecycle';
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer, isSupportedImageFile } from '@/lib/image/open';
import {
  ensureReadPermission,
  getHandleFromDataTransferItem,
  listOpenableFilesInDirectory,
  pickDirectory,
  pickOpenFile,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
} from '@/lib/fsAccess';
import { MAX_LIBRARY_THUMBNAIL_BYTES, recentAssetId } from '@/lib/library/libraryDb';
// `saveProjectDocumentSnapshotDetailed` is statically imported (it already lives in
// the entry chunk via `libraryStore`, so this costs no bytes) to avoid the mixed
// static/dynamic-import warning; the heavy archive/ingest codecs stay dynamic below.
import {
  assessProjectSnapshotCapacity,
  loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotResource,
  saveProjectDocumentSnapshotDetailed,
  type AuthoritativeSavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { RecentFileEntry, RecentFileKind } from '@/lib/recent';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit, textureLimitError } from '@/lib/gpuTextureLimits';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboardText';
import {
  emptyCanvasActionMeta,
  emptyCanvasDropOverlayMeta,
  emptyCanvasSampleTourItems,
  type EmptyCanvasSampleTourItem,
} from '@/lib/emptyCanvas';
// The IMP8 Project Hub is the PM-first landing surface — a full-bleed sibling of
// the always-mounted WebGL canvas. Shell + Start/Recents/Continue + the Projects
// grid ride the eager entry chunk (HomeDashboard was already eager); only
// ProjectDetail defers, inside ProjectsSection's own lazy() boundary.
import { ProjectHub } from '@/ui/hub/ProjectHub';
import { ProjectsSection } from '@/ui/hub/ProjectsSection';
import { CloseDocumentDialog, type CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { editorDocumentSessionsEqual, useEditorStore, type AspectRatioPreset, type CursorPosition, type DocumentCommitWitness, type DocumentIsolationToken, type DocumentTransitionToken, type EditorDocumentSession, type LayerThumbnail, type PickedColorReadout } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { openProjectHub } from '@/lib/projectHub';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { ConfirmDialog, Dialog, IconButton, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { ProjectArchiveResultDialog } from '@/ui/projects/ProjectArchiveResultDialog';
import type { ArchiveResultItem } from '@/ui/projects/projectArchiveResultModel';
import { byteRgbaToHex, hexToRgba, lumaSrgb, rgbaToHex, rgbaToLinearTuple, type RgbaColor } from '@/lib/color';
import { clampSizedRectWithinBounds, fixedSizeRect, moveRectWithinBounds, resizeRectFromHandle } from '@/lib/rect';
import { buildRulerTicks, type RulerTick } from '@/lib/rulers';
import {
  cropGuides,
  DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
  guidePositionInBounds,
  scaleGuides,
  snapLayerOffsetToGuides,
} from '@/lib/guides';
import { selectionHudActionLabel, selectionHudActionTooltip, selectionHudSummary, selectionStatusCopyText } from '@/lib/selectionHud';
import { stampVisibleSummary } from '@/lib/stampVisible';
import { isAutomationWorkspaceTarget, isEditableTarget, SHORTCUTS } from '@/lib/keymap';
import { automationExecutionGate } from '@/lib/automation/executionGate';
import { estimateAgentCanvasCapability } from '@/lib/automation/agentCanvasCapability';
import {
  appendNotificationHistory,
  notificationAutoDismissDelay,
  type EditorNotification,
} from '@/lib/notifications';
import { recordDiagnostic } from '@/lib/errorLog';
import { brushCursorMetrics } from '@/lib/brushCursor';
import { formatZoomPercent, nextZoomPercent, parseZoomPercentInput, type ZoomStepDirection } from '@/lib/viewportZoom';
import {
  beginBrushStroke,
  combinedStrokeDirtyRect,
  coverageToTextureBytes,
  coverageToTextureBytesRegion,
  extendBrushStroke,
  forkBrushStroke,
  strokeDirtyRect,
  type BrushOptions,
  type BrushSample,
  type BrushStroke,
} from '@/tools/paint/brush';
import {
  createSmoother,
  flushSmoother,
  smoothSample,
  type StrokeSmoother,
} from '@/tools/paint/strokeSmoothing';
import { mirrorSourceSamples, type SymmetryMode } from '@/tools/paint/symmetry';
import { clonePreviewSourcePoint, cloneSampleOffset } from '@/tools/paint/clone';
import { buildHoleMaskFromCoverage, healRegion } from '@/tools/paint/heal';
import { applyLiquifyDab, createLiquifyField, liquifyGridSize, type LiquifyField } from '@/tools/paint/liquify';
import { createGradientPixels, type GradientLine } from '@/tools/paint/gradient';
import { fuzzySelect, selectByColor, type PixelBuffer } from '@/tools/select/fuzzy';
import { copyImageBlobToClipboard, downloadBlob, encodePixelsToBlob, exportExtension, imageDataToMask, decodeBlobToImageData, uint8ArrayToArrayBuffer, type PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { resampleBilinear, seamCarve, type CarveImage } from '@/lib/seamCarving';
import { inpaint } from '@/lib/patchMatch';
import { solveLaplaceFill } from '@/lib/poisson';
import { matchColor } from '@/lib/matchColor';
import { medianCut } from '@/lib/medianCut';
import { WHOLE_LAYER_FILTERS } from './pixelOps/wholeLayerFilterRegistry';
import {
  createLayerBlendPreview,
  documentForLayerBlendPreview,
  INITIAL_TRANSIENT_RENDER_REVISION,
  isTransientRenderRevision,
  layerBlendPreviewMatches,
  nextTransientRenderRevision,
  type LayerBlendPreview,
} from '@/lib/layerBlendPreview';
import {
  createLookPresetPreview,
  documentForLookPresetPreview,
  lookPresetPreviewMatches,
  lookPresetPreviewSummary,
  type LookPresetPreview,
  type LookPresetPreviewRequest,
  type LookPresetPreviewSummary,
} from '@/lib/lookPresetPreview';
import {
  createEffectSoloPreview,
  documentForEffectSoloPreview,
  effectSoloOwnsEscape,
  effectSoloPreviewMatches,
  effectSoloPreviewSummary,
  type EffectSoloPreview,
  type EffectSoloPreviewSummary,
  type EffectSoloTarget,
} from '@/lib/effectSoloPreview';
import type { BlendMode } from '@/model/types';
import {
  createGimpshopArchive,
  isGimpshopProjectFile,
  parseGimpshopProject,
  projectAssetBlob,
  projectDownloadName,
  sanitizeFileName,
} from '@/lib/project/gimpshop';
import {
  OPEN_RASTER_MIME_TYPE,
  createFlattenedOpenRasterArchive,
  createOpenRasterArchive,
  isOpenRasterFile,
  openRasterDownloadName,
  openRasterWarningSummary,
  parseOpenRasterFile,
} from '@/lib/project/openRaster';
import { captureAgentImageInspectionV1, captureAgentRectInspectionV2 } from '@/lib/automation/agentImageInspection';
import { parseAgentDocumentPixelRectV2 } from '@/lib/automation/agentObservationContractV2';
import { AgentCheckpointDiffBaselineStoreV1, type AgentCheckpointDiffCapabilityV1 } from '@/lib/automation/agentCheckpointDiff';
import { parseAgentRasterTransformV1, type AgentRasterTransformV1 } from '@/lib/automation/agentRasterTransform';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agentDocumentGraph';
import { executeExactAgentResourceCommand, type ExactAgentResourceCommandResult } from '@/lib/automation/agentExactResourceCommand';
import { agentImageInspectionMaxEdge, agentImageInspectionReadbackIsBounded, maskAgentImageInspectionSelectionSample } from './agentImageInspectionSample';
import { createCanvasActionOutcome, useCanvasActionsRegistry, type AgentImageInspectionRequest, type AutomationDocumentLease, type AutomationTransientDocumentLease, type CanvasActionOutcome, type CanvasMutationOptions, type CompositeSnapshot, type CompositeSnapshotRequest, type ExportRequest, type ExportScope, type LibrarySnapshotCaptureRequest, type NewDocumentRequest, type OpenFileListOptions, type OpenImageFileOptions, type OpenLibrarySnapshotResult, type SizeRequest, type ToastAction, type ToastTone } from './CanvasActionsContext';
import { createExactCompositeSnapshot, encodeBoundedCompositeSnapshot } from './boundedCompositeSnapshot';
import { ensureSnapshotMaskLayerResource } from './snapshotLayerHydration';
import {
  commitSpatialContentAwareFillResourceTransaction,
  spatialContentAwareFillMutationIsAllowed,
  sourceRasterEditSessionBlocksTransientDocument,
  sourceDocumentDraftBlocksTransientDocument,
  liveSessionIsTransientDocument,
  SpatialContentAwareFillIntegrityError,
  selectionFromSpatialContentAwareFillMask,
  snapshotSpatialContentAwareFillRequest,
  type SpatialContentAwareFillRequest,
} from './spatialContentAwareFill';
import {
  commitSpatialOpaqueCoverResourceTransaction,
  opaqueCoverReviewedMask as applyOpaqueCoverReviewedMask,
  SpatialOpaqueCoverIntegrityError,
  type SpatialOpaqueCoverRequest,
} from './spatialOpaqueCover';
import {
  commitSpatialRegionalGaussianBlurResourceTransaction,
  regionalGaussianBlurOutsideMaskBytesMatch,
  regionalGaussianBlurMaskOverlapsSource,
  regionalGaussianBlurSourceFitsBound,
  SpatialRegionalGaussianBlurIntegrityError,
  validateRegionalGaussianBlurMask,
  type SpatialRegionalGaussianBlurRequest,
} from './spatialRegionalGaussianBlur';
import { consumeApprovedMaskCapabilityV1 } from '@/lib/automation/approvedMaskAuthority';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
} from './wholeLayerPixelOpTransaction';
import { NotificationCenter } from './NotificationCenter';
import { PerfHud } from './PerfHud';
import {
  clampRectToDocument,
  cropCursorClass,
  CropGeometryInput,
  hitCropTarget,
  isCropResizeHandle,
  layerRect,
  normalizedRect,
  rectCenter,
  rectHasArea,
  rotatedRectCorners,
  rotateHandlePoints,
  shouldRotateTransform,
  snappedRotation,
  type LocalPoint,
  type RectDragKind,
} from './geometry/rectTransform';
import {
  coverageFromSelection,
  fillSelectionRegion,
  hasVisibleAlpha,
  intersectRects,
  samplePixels,
  selectionValue,
  type DrawableTarget,
  type RegionFillConfig,
  type RegionFillFn,
} from './pixelOps/coverage';

// The immersive cull lightbox is a full-bleed sibling of ProjectHub (gated on
// `hubOpen && cullRequest`), NOT a child of ProjectDetail. It pulls in the
// composite-decode preview pipeline the grid never needs, so it defers behind its
// own `React.lazy` chunk — reached only when the user opens Cull from a project.
class CleanupAggregateError extends Error {
  readonly errors: readonly unknown[];

  constructor(errors: readonly unknown[], message: string) {
    super(message);
    this.name = 'AggregateError';
    this.errors = errors;
  }
}

const CullModeLazy = lazy(() => import('@/ui/projects/CullMode').then((module) => ({ default: module.CullMode })));

const NEW_DOCUMENT_COMMAND_ID = 'editor.file.new';
const QUICK_CANVAS_REQUEST: NewDocumentRequest = {
  width: 1600,
  height: 1000,
  dpi: 72,
  fill: 'transparent',
};

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  panX: number;
  panY: number;
}

interface PinchGesture {
  anchor: LocalPoint;
  pointerIds: [number, number];
  startDistance: number;
  startZoom: number;
}

interface StrokeSession {
  pointerId: number;
  layerId: string;
  targetKind: 'layer' | 'mask';
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
  /** Symmetry mode, captured at stroke start so mid-stroke option changes don't desync mirrors. */
  symmetryMode: SymmetryMode;
  /**
   * Mirror-image strokes (one per symmetry reflection, `[]` when off). Each shares `stroke`'s
   * coverage buffer — so the whole symmetric stroke is one undo snapshot — but tracks its own
   * polyline continuity. Order matches `mirrorSourceSamples`' output for the same mode.
   */
  mirrorStrokes: BrushStroke[];
  /** Stabilizer cursor (layer/source space) trailing the raw pointer polyline. */
  smoother: StrokeSmoother;
  /** Most recent raw pointer sample, used to flush the trailing segment on release. */
  lastRaw: BrushSample;
}

interface CloneSession {
  pointerId: number;
  layerId: string;
  /** 'clone' copies source pixels verbatim; 'heal' blends source texture into the destination tone. */
  mode: 'clone' | 'heal';
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
  sourcePixels: ExportPixelBuffer;
  /** Pre-stroke active-layer pixels, used as the heal boundary tone. Null for clone. */
  destPixels: ExportPixelBuffer | null;
  outputPixels: Uint8Array;
  sampleOffset: LocalPoint;
  sampleSpace: 'document' | 'layer';
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'>;
  /** Stabilizer cursor (layer/source space) trailing the raw pointer polyline. */
  smoother: StrokeSmoother;
  /** Most recent raw pointer sample, used to flush the trailing segment on release. */
  lastRaw: BrushSample;
}

interface LiquifySession {
  pointerId: number;
  layerId: string;
  width: number;
  height: number;
  backupId: string;
  field: LiquifyField;
  /** Grid-pixels per layer-pixel (the grid is a downscaled proxy for the layer). */
  gridScale: number;
  lastLayerPoint: LocalPoint;
}

interface MoveSession {
  pointerId: number;
  before: EditorDocument;
  layerId: string;
  start: LocalPoint;
  offset: LocalPoint;
  offsets: Record<string, LocalPoint>;
}

interface LayerPickerState {
  x: number;
  y: number;
  layerIds: string[];
}

interface InlineTextEditState {
  bounds: SelectionBounds;
  draft: string;
  layerId: string;
  original: string;
}

interface GuideDragSession {
  guideId: string | null;
  orientation: GuideOrientation;
  pointerId: number;
  point: LocalPoint;
  position: number;
}

interface RectDragSession {
  pointerId: number;
  kind: RectDragKind;
  start: LocalPoint;
  baseRect: RectShape;
}

interface RectInteraction {
  type: 'marquee' | 'crop';
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  drag?: RectDragSession;
}

interface TransformInteraction {
  type: 'transform';
  mode: 'scale' | 'rotate';
  layerId: string;
  before: EditorDocument;
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  startRotation: number;
  rotation: number;
}

interface LassoInteraction {
  type: 'lasso';
  mode: 'freehand' | 'polygon';
  points: PointShape[];
  preview?: PointShape;
}

interface GradientInteraction {
  type: 'gradient';
  start: LocalPoint;
  current: LocalPoint;
}

type CanvasInteraction = RectInteraction | TransformInteraction | LassoInteraction | GradientInteraction | null;
type FilePickerMode = 'open' | 'place';

const RULER_TOP_HEIGHT = 24;
const RULER_LEFT_WIDTH = 28;
const CANVAS_GUIDE_DRAFT_ID = '__canvas-guide-draft__';

interface ConfirmDiscardState {
  resolve: (confirmed: boolean) => void;
}

interface OpenProjectRuntimeOptions {
  dirty?: boolean;
  savedProjectName?: string | null;
  startContext?: 'blank-canvas' | null;
  rememberRecent?: boolean;
  announce?: boolean;
  transitionToken?: DocumentTransitionToken;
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

function firstImageFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find((file) => !isPhotoshopFileCandidate(file) && isSupportedImageFile(file)) ?? null;
}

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
    || lower.endsWith('.png')
    || lower.endsWith('.jpg')
    || lower.endsWith('.jpeg')
    || lower.endsWith('.webp')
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

function normalizeExportFileName(name: string, format: ExportRequest['format']): string {
  const withoutExtension = name.trim().replace(/\.(?:png|jpe?g|webp|avif|tiff?)$/i, '');
  return sanitizeFileName(withoutExtension) + '.' + exportExtension(format);
}

function remapImportedProjectIds(document: EditorDocument): {
  document: EditorDocument;
  sourceLayerIdByRuntimeId: Map<string, string>;
} {
  const layerIdMap = new Map(document.layers.map((layer) => [layer.id, createId('layer')]));
  const sourceLayerIdByRuntimeId = new Map<string, string>();
  const layers = document.layers.map((layer) => {
    const id = layerIdMap.get(layer.id) ?? createId('layer');
    sourceLayerIdByRuntimeId.set(id, layer.id);
    return {
      ...layer,
      id,
      parentId: layer.parentId ? layerIdMap.get(layer.parentId) ?? null : null,
      effects: layer.effects.map((effect) => ({ ...effect, id: createId('effect') })),
      styles: layer.styles.map((style) => ({ ...style, id: createId('style') })),
    };
  });

  return {
    sourceLayerIdByRuntimeId,
    document: {
      ...document,
      id: createId('doc'),
      layers,
      activeLayerId: document.activeLayerId ? layerIdMap.get(document.activeLayerId) ?? null : null,
      guides: document.guides.map((guide) => ({ ...guide, id: createId('guide') })),
      selection: document.selection ? { ...document.selection, id: createId('selection') } : null,
    },
  };
}

const CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES = 384 * 1024 * 1024;
const checkpointObjectIds = new WeakMap<object, number>();
let nextCheckpointObjectId = 1;

function checkpointObjectId(value: object | null): number {
  if (!value) {
    return 0;
  }

  const existing = checkpointObjectIds.get(value);

  if (existing) {
    return existing;
  }

  const id = nextCheckpointObjectId;
  nextCheckpointObjectId += 1;
  checkpointObjectIds.set(value, id);
  return id;
}

function resourceCheckpointSignature(tabs: readonly DocumentTabSession[]): string {
  return tabs.map((tab) => {
    const session = tab.session;

    if (!session?.document) {
      return `${tab.id}:empty`;
    }

    return [
      tab.id,
      checkpointObjectId(session.document),
      session.document.revision,
      checkpointObjectId(session.history),
      session.history.undoStack.length,
      session.history.redoStack.length,
      session.history.estimatedMemoryBytes,
    ].join(':');
  }).join('|');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.addEventListener('error', () => reject(new Error('The browser could not read the snapshot image.')));
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
        return;
      }

      reject(new Error('The browser returned an invalid snapshot image.'));
    });
    reader.readAsDataURL(blob);
  });
}

type SnapshotEncodeCanvas = HTMLCanvasElement | OffscreenCanvas;

interface PreparedBoundedPngSource {
  canvas: SnapshotEncodeCanvas;
  height: number;
  width: number;
}

function createSnapshotEncodeCanvas(width: number, height: number): SnapshotEncodeCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function snapshotCanvas2dContext(
  canvas: SnapshotEncodeCanvas,
  options: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.getContext('2d', options);
  }
  return (canvas as HTMLCanvasElement).getContext('2d', options);
}

function snapshotCanvasToPngBlob(canvas: SnapshotEncodeCanvas): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/png' });
  }

  return new Promise((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error('The browser could not encode the snapshot image.'));
    }, 'image/png');
  });
}

/** Prepares the full-resolution ImageData and source canvas once for bounded preview retries. */
function prepareBoundedPngSource(pixels: ReadbackPixels): PreparedBoundedPngSource {
  const canvas = createSnapshotEncodeCanvas(pixels.width, pixels.height);
  const context = snapshotCanvas2dContext(canvas, { alpha: true });

  if (!context) {
    throw new Error('Unable to encode snapshot: 2D canvas context is unavailable.');
  }

  // Keep the compositor readback buffer as the ImageData backing store. Unlike
  // encodePixelsToBlob, bounded retries never recreate a full-size ImageData.
  const data = new Uint8ClampedArray(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength);
  context.putImageData(new ImageData(data, pixels.width, pixels.height), 0, 0);
  return { canvas, height: pixels.height, width: pixels.width };
}

function encodePreparedBoundedPng(
  source: PreparedBoundedPngSource,
  scale: number,
  matte: readonly [number, number, number],
  flattenAlpha: boolean,
): Promise<Blob> {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  if (!flattenAlpha && width === source.width && height === source.height) {
    return snapshotCanvasToPngBlob(source.canvas);
  }

  const canvas = createSnapshotEncodeCanvas(width, height);
  const context = snapshotCanvas2dContext(canvas, { alpha: !flattenAlpha });

  if (!context) {
    return Promise.reject(new Error('Unable to encode snapshot: 2D canvas context is unavailable.'));
  }

  if (flattenAlpha) {
    context.fillStyle = `rgb(${matte[0].toString()} ${matte[1].toString()} ${matte[2].toString()})`;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source.canvas, 0, 0, width, height);
  return snapshotCanvasToPngBlob(canvas);
}

async function readImageFileFromClipboard(): Promise<File | null> {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    throw new Error('Reading images from the clipboard is not supported in this browser.');
  }

  const items = await navigator.clipboard.read();

  for (const item of items) {
    const type = item.types.find((candidate) => candidate.startsWith('image/'));

    if (type) {
      const blob = await item.getType(type);
      const extension = type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
      return new File([blob], `Clipboard Image.${extension}`, { type });
    }
  }

  return null;
}

function closeLoadedProjectLayers(layers: LoadedProjectLayer[]): void {
  for (const layer of layers) {
    layer.bitmap?.close();
  }
}

function recoveryRgbaToMask(pixels: Uint8Array, width: number, height: number): Float32Array {
  if (pixels.byteLength !== width * height * 4) {
    throw new Error('A recovery mask tile set has an invalid byte length.');
  }

  const mask = new Float32Array(width * height);

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = (pixels[index * 4] ?? 0) / 255;
  }

  return mask;
}

/** Snapshot mask resources are RGBA8 for tile-store uniformity; only red is coverage. */
function snapshotRgbaToMask(pixels: Uint8Array, width: number, height: number): Float32Array {
  return recoveryRgbaToMask(pixels, width, height);
}

function assertSnapshotResourcePixels(
  pixels: ReadbackPixels,
  width: number,
  height: number,
  label: string,
): void {
  if (pixels.width !== width || pixels.height !== height || pixels.data.byteLength !== width * height * 4) {
    throw new Error(`Library snapshot ${label} dimensions do not match its document metadata.`);
  }
}

function activeRasterLayer(document: EditorDocument | null): Layer | null {
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId) ?? null;
  return layer?.type === 'raster' && !layer.locked ? layer : null;
}

function textLayerContainsDocumentPoint(layer: Layer, point: LocalPoint): boolean {
  if (!layer.text || !layerContainsDocumentPoint(layer, point)) {
    return false;
  }

  const localPoint = documentToSourcePoint(layer, point);
  const sourceSize = layerSourceSize(layer);
  const selection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
  const exactCoverage = selectionValue(selection, localPoint.x, localPoint.y);

  if (exactCoverage > 0.02) {
    return true;
  }

  const bounds = selection.bounds;
  const padding = Math.max(4, layer.text.fontSize * 0.15);
  return Boolean(
    bounds &&
    localPoint.x >= bounds.x - padding &&
    localPoint.y >= bounds.y - padding &&
    localPoint.x <= bounds.x + bounds.w + padding &&
    localPoint.y <= bounds.y + bounds.h + padding,
  );
}

function layersAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer[] {
  const matches: Layer[] = [];

  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index];

    if (
      !layer ||
      layer.type !== 'raster' ||
      !layerHasVisibleAncestry(document, layer) ||
      !layerContainsDocumentPoint(layer, point)
    ) {
      continue;
    }

    if (layer.text && !textLayerContainsDocumentPoint(layer, point)) {
      continue;
    }

    matches.push(layer);
  }

  return matches;
}

function textLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  return layersAtDocumentPoint(document, point).find((layer) => layer.text && !layer.locked) ?? null;
}

function moveTargetLayer(document: EditorDocument, point: LocalPoint, mode: 'off' | 'layer' | 'group'): Layer | null {
  if (mode === 'off') {
    return document.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  }

  const hit = layersAtDocumentPoint(document, point).find((layer) => !layer.locked) ?? null;

  if (!hit || mode === 'layer') {
    return hit;
  }

  return nearestLayerGroup(document, hit) ?? hit;
}

function moveTargetOffsets(document: EditorDocument, target: Layer): Record<string, LocalPoint> {
  const ids = target.type === 'group' ? getLayerAndDescendantIds(document, target.id) : new Set([target.id]);
  const offsets: Record<string, LocalPoint> = {};

  for (const layer of document.layers) {
    if (ids.has(layer.id)) {
      offsets[layer.id] = { ...layer.offset };
    }
  }

  return offsets;
}

function updateMovedLayerOffsets(
  document: EditorDocument,
  offsets: Record<string, LocalPoint>,
  dx: number,
  dy: number,
): EditorDocument {
  if (Math.abs(dx) <= 1e-9 && Math.abs(dy) <= 1e-9) {
    return document;
  }

  return replaceLayers(
    document,
    document.layers.map((layer) => {
      const offset = offsets[layer.id];
      return offset ? { ...layer, offset: { x: offset.x + dx, y: offset.y + dy } } : layer;
    }),
    document.activeLayerId,
  );
}

function aspectRatioPresetValue(aspectRatio: AspectRatioPreset): number | null {
  if (aspectRatio === '1:1') return 1;
  if (aspectRatio === '4:3') return 4 / 3;
  if (aspectRatio === '3:2') return 3 / 2;
  if (aspectRatio === '16:9') return 16 / 9;
  return null;
}

function pickerTargetShortLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'FG' : 'BG';
}

function pickerSourceShortLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'Merged' : 'Layer';
}

function pickerSampleSizeShortLabel(sampleSize: PickedColorReadout['sampleSize']): string {
  return sampleSize === 1 ? 'Point' : sampleSize.toString() + 'x' + sampleSize.toString();
}

function selectedLayerPixelsToClipboardBuffer(layer: Layer, source: ExportPixelBuffer, documentSelection: Selection | null): ExportPixelBuffer | null {
  if (documentSelection?.bounds === null) {
    return null;
  }

  const displayedBounds = layerDocumentBounds(layer);
  const layerDocBounds = {
    x: Math.floor(displayedBounds.x),
    y: Math.floor(displayedBounds.y),
    w: Math.max(1, Math.ceil(displayedBounds.x + displayedBounds.w) - Math.floor(displayedBounds.x)),
    h: Math.max(1, Math.ceil(displayedBounds.y + displayedBounds.h) - Math.floor(displayedBounds.y)),
  };
  const region = documentSelection?.bounds
    ? intersectRects(layerDocBounds, documentSelection.bounds)
    : layerDocBounds;

  if (!region || region.w < 1 || region.h < 1) {
    return null;
  }

  const data = new Uint8Array(region.w * region.h * 4);

  for (let y = 0; y < region.h; y += 1) {
    for (let x = 0; x < region.w; x += 1) {
      const docX = region.x + x;
      const docY = region.y + y;
      const localPoint = documentToSourcePoint(layer, { x: docX + 0.5, y: docY + 0.5 });
      const localX = Math.floor(localPoint.x);
      const localY = Math.floor(localPoint.y);
      const coverage = selectionValue(documentSelection, docX, docY);

      if (coverage <= 0 || localX < 0 || localY < 0 || localX >= source.width || localY >= source.height) {
        continue;
      }

      const sourceOffset = (localY * source.width + localX) * 4;
      const targetOffset = (y * region.w + x) * 4;
      data[targetOffset] = source.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = source.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = source.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((source.data[sourceOffset + 3] ?? 0) * coverage);
    }
  }

  return { width: region.w, height: region.h, data };
}

function scopedExportPixels(compositor: Compositor, document: EditorDocument, scope: ExportScope): ReadbackPixels {
  if (scope === 'document') {
    return compositor.readCompositePixelsSrgb(document);
  }

  if (scope === 'selection') {
    const selection = document.selection;

    if (!selection?.bounds) {
      throw new Error('Make a selection before exporting the selection.');
    }

    const composite = compositor.readCompositePixelsSrgb(document);
    const bounds = clippedIntegerBounds(selection.bounds, document.width, document.height);
    const data = new Uint8Array(bounds.w * bounds.h * 4);

    for (let y = 0; y < bounds.h; y += 1) {
      for (let x = 0; x < bounds.w; x += 1) {
        const documentX = bounds.x + x;
        const documentY = bounds.y + y;
        const sourceOffset = (documentY * composite.width + documentX) * 4;
        const targetOffset = (y * bounds.w + x) * 4;
        const coverage = selectionValue(selection, documentX, documentY);
        data[targetOffset] = composite.data[sourceOffset] ?? 0;
        data[targetOffset + 1] = composite.data[sourceOffset + 1] ?? 0;
        data[targetOffset + 2] = composite.data[sourceOffset + 2] ?? 0;
        data[targetOffset + 3] = Math.round((composite.data[sourceOffset + 3] ?? 0) * coverage);
      }
    }

    return { width: bounds.w, height: bounds.h, data };
  }

  const active = document.layers.find((layer) => layer.id === document.activeLayerId) ?? null;

  if (!active) {
    throw new Error('Select a layer before exporting the active layer.');
  }

  if (active.type === 'adjustment') {
    throw new Error('Adjustment layers need a backdrop and cannot be exported as standalone pixels.');
  }

  const includedIds = active.type === 'group'
    ? getLayerAndDescendantIds(document, active.id)
    : new Set([active.id]);
  const layers = document.layers
    .filter((layer) => includedIds.has(layer.id))
    .map((layer) => layer.id === active.id
      ? { ...layer, clipToBelow: false, parentId: null }
      : layer);
  const isolated: EditorDocument = {
    ...document,
    activeLayerId: active.id,
    layers,
    revision: document.revision + 1_000_013,
    selection: null,
  };
  const pixels = compositor.readCompositePixelsSrgb(isolated);
  const alphaBounds = opaquePixelBounds(pixels);
  const geometryBounds = layerBoundsForExport(document, includedIds);
  return cropReadbackPixels(pixels, alphaBounds ?? geometryBounds);
}

function clippedIntegerBounds(rect: RectShape, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(width - 1, Math.floor(rect.x)));
  const y = Math.max(0, Math.min(height - 1, Math.floor(rect.y)));
  const right = Math.max(x + 1, Math.min(width, Math.ceil(rect.x + rect.w)));
  const bottom = Math.max(y + 1, Math.min(height, Math.ceil(rect.y + rect.h)));
  return { x, y, w: right - x, h: bottom - y };
}

function opaquePixelBounds(pixels: ReadbackPixels): RectShape | null {
  let minX = pixels.width;
  let minY = pixels.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      if ((pixels.data[(y * pixels.width + x) * 4 + 3] ?? 0) === 0) {
        continue;
      }

      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
    : null;
}

function layerBoundsForExport(document: EditorDocument, includedIds: ReadonlySet<string>): RectShape {
  const bounds = document.layers
    .filter((layer) => includedIds.has(layer.id) && layer.type === 'raster')
    .map(layerDocumentBounds);

  if (bounds.length === 0) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }

  const left = Math.min(...bounds.map((rect) => rect.x));
  const top = Math.min(...bounds.map((rect) => rect.y));
  const right = Math.max(...bounds.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...bounds.map((rect) => rect.y + rect.h));
  return {
    x: Math.max(0, Math.floor(left)),
    y: Math.max(0, Math.floor(top)),
    w: Math.max(1, Math.min(document.width, Math.ceil(right)) - Math.max(0, Math.floor(left))),
    h: Math.max(1, Math.min(document.height, Math.ceil(bottom)) - Math.max(0, Math.floor(top))),
  };
}

function cropReadbackPixels(pixels: ReadbackPixels, rect: RectShape): ReadbackPixels {
  const bounds = clippedIntegerBounds(rect, pixels.width, pixels.height);
  const data = new Uint8Array(bounds.w * bounds.h * 4);

  for (let y = 0; y < bounds.h; y += 1) {
    const start = ((bounds.y + y) * pixels.width + bounds.x) * 4;
    data.set(pixels.data.subarray(start, start + bounds.w * 4), y * bounds.w * 4);
  }

  return { width: bounds.w, height: bounds.h, data };
}

function eraseCoverageForTarget(target: DrawableTarget, documentSelection: Selection | null): Uint8Array {
  const data = new Float32Array(target.width * target.height);

  for (let y = 0; y < target.height; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const documentPoint = sourceToDocumentPoint(target.layer, { x: x + 0.5, y: y + 0.5 });
      data[y * target.width + x] = selectionValue(documentSelection, documentPoint.x, documentPoint.y);
    }
  }

  return coverageToTextureBytes(data);
}

/**
 * Map a stroke-buffer pixel to its integer source-buffer sample coordinate using
 * the clone/heal sample offset. Returns null when the sample lands outside the
 * source buffer.
 */
function strokeToSourceSample(
  x: number,
  y: number,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
  sourceWidth: number,
  sourceHeight: number,
): { sx: number; sy: number } | null {
  const sourcePoint = sampleSpace === 'document' && layerGeometry
    ? (() => {
        const destinationPoint = sourceToDocumentPoint(layerGeometry, { x: x + 0.5, y: y + 0.5 });
        return {
          x: destinationPoint.x + sampleOffset.x,
          y: destinationPoint.y + sampleOffset.y,
        };
      })()
    : { x: x + sampleOffset.x, y: y + sampleOffset.y };
  const sx = Math.floor(sourcePoint.x);
  const sy = Math.floor(sourcePoint.y);

  if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
    return null;
  }

  return { sx, sy };
}

function clonePixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer' = 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null = null,
): Uint8Array {
  const data = new Uint8Array(stroke.width * stroke.height * 4);

  for (let y = 0; y < stroke.height; y += 1) {
    for (let x = 0; x < stroke.width; x += 1) {
      const coverage = stroke.coverage[y * stroke.width + x] ?? 0;

      if (coverage <= 0) {
        continue;
      }

      const sample = strokeToSourceSample(x, y, sampleOffset, sampleSpace, layerGeometry, source.width, source.height);

      if (!sample) {
        continue;
      }

      const sourceOffset = (sample.sy * source.width + sample.sx) * 4;
      const targetOffset = (y * stroke.width + x) * 4;
      data[targetOffset] = source.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = source.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = source.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((source.data[sourceOffset + 3] ?? 0) * coverage);
    }
  }

  return data;
}

/** Long-edge cap (px) for the per-continue heal membrane solve, bounding cost on long strokes. */
const HEAL_SOLVE_CAP = 320;
/** Extra ring (px) of destination boundary added around the stroke's covered rect for the solve. */
const HEAL_BOUNDARY_MARGIN = 6;

/**
 * Gradient-domain healing brush: like {@link clonePixelsFromStroke} but the RGB
 * of the covered pixels is reconstructed so that source *texture* is kept while
 * the *tone* blends into the destination (the pre-stroke layer content) at the
 * stroke boundary — a seamless repair. Alpha stays coverage-scaled source alpha,
 * so compositing matches the clone path exactly. The Poisson solve runs on the
 * covered bounding rect plus a small boundary margin, capped in resolution.
 */
function healPixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
): Uint8Array {
  // Baseline: covered pixels carry raw source RGB + coverage-scaled source alpha.
  const output = clonePixelsFromStroke(stroke, source, sampleOffset, sampleSpace, layerGeometry);

  const covered = strokeDirtyRect(stroke);
  // Destination must line up with the stroke buffer (both are active-layer source space).
  if (!covered || destination.width !== stroke.width || destination.height !== stroke.height) {
    return output;
  }

  // Expand the covered rect by a boundary ring so the membrane has fixed
  // destination-tone pixels to blend toward.
  const px0 = Math.max(0, covered.x - HEAL_BOUNDARY_MARGIN);
  const py0 = Math.max(0, covered.y - HEAL_BOUNDARY_MARGIN);
  const px1 = Math.min(stroke.width, covered.x + covered.w + HEAL_BOUNDARY_MARGIN);
  const py1 = Math.min(stroke.height, covered.y + covered.h + HEAL_BOUNDARY_MARGIN);
  const patchW = px1 - px0;
  const patchH = py1 - py0;
  if (patchW < 3 || patchH < 3) {
    return output;
  }

  const srcPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const dstPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const holeMask = new Uint8Array(patchW * patchH);

  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const dstOffset = (ly * destination.width + lx) * 4;
      const dr = destination.data[dstOffset] ?? 0;
      const dg = destination.data[dstOffset + 1] ?? 0;
      const db = destination.data[dstOffset + 2] ?? 0;
      const da = destination.data[dstOffset + 3] ?? 0;
      dstPatch[di] = dr;
      dstPatch[di + 1] = dg;
      dstPatch[di + 2] = db;
      dstPatch[di + 3] = da;

      // Source sampled at every patch pixel (ignoring coverage) so the boundary
      // ring has real source values. Where the source is out of bounds, fall
      // back to the destination so the correction there is neutral (diff 0).
      const sample = strokeToSourceSample(lx, ly, sampleOffset, sampleSpace, layerGeometry, source.width, source.height);
      if (sample) {
        const sourceOffset = (sample.sy * source.width + sample.sx) * 4;
        srcPatch[di] = source.data[sourceOffset] ?? 0;
        srcPatch[di + 1] = source.data[sourceOffset + 1] ?? 0;
        srcPatch[di + 2] = source.data[sourceOffset + 2] ?? 0;
        srcPatch[di + 3] = source.data[sourceOffset + 3] ?? 0;
      } else {
        srcPatch[di] = dr;
        srcPatch[di + 1] = dg;
        srcPatch[di + 2] = db;
        srcPatch[di + 3] = da;
      }

      if ((stroke.coverage[ly * stroke.width + lx] ?? 0) > 0) {
        holeMask[y * patchW + x] = 1;
      }
    }
  }

  const healed = healRegion(srcPatch, dstPatch, holeMask, patchW, patchH, { cap: HEAL_SOLVE_CAP });

  // Write the healed RGB back into the covered output pixels; keep the
  // coverage-scaled alpha computed by the clone baseline.
  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      if (!holeMask[y * patchW + x]) {
        continue;
      }
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const oi = (ly * stroke.width + lx) * 4;
      // Only override where the clone baseline actually placed a source sample.
      if ((output[oi + 3] ?? 0) === 0) {
        continue;
      }
      output[oi] = healed[di] ?? output[oi];
      output[oi + 1] = healed[di + 1] ?? output[oi + 1];
      output[oi + 2] = healed[di + 2] ?? output[oi + 2];
    }
  }

  return output;
}

function updateLayerOffset(document: EditorDocument, layerId: string, offset: LocalPoint): EditorDocument {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer || (layer.offset.x === offset.x && layer.offset.y === offset.y)) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({ ...current, offset }));
}

function guideCoordinate(point: LocalPoint, orientation: GuideOrientation): number {
  return orientation === 'vertical' ? point.x : point.y;
}

function guidesWithDraft(guides: readonly Guide[], draft: GuideDragSession | null): Guide[] {
  const displayed = guides.map((guide) => (
    draft?.guideId === guide.id ? { ...guide, position: draft.position } : guide
  ));

  if (draft?.guideId === null) {
    displayed.push({
      id: CANVAS_GUIDE_DRAFT_ID,
      orientation: draft.orientation,
      position: draft.position,
    });
  }

  return displayed;
}

function nearestGuideAtPoint(
  guides: readonly Guide[],
  point: LocalPoint,
  zoom: number,
): Guide | null {
  let nearest: Guide | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (const guide of guides) {
    const distance = Math.abs(guide.position - guideCoordinate(point, guide.orientation)) * zoom;

    if (distance <= DEFAULT_GUIDE_SNAP_THRESHOLD_PX && distance < nearestDistance) {
      nearest = guide;
      nearestDistance = distance;
    }
  }

  return nearest;
}

function guideAccessibleLabel(guide: Guide): string {
  const orientation = guide.orientation === 'vertical' ? 'Vertical' : 'Horizontal';
  const arrows = guide.orientation === 'vertical' ? 'Left and Right' : 'Up and Down';

  return orientation + ' guide at ' + Math.round(guide.position).toString() + ' pixels. Use the Move tool to drag it, ' + arrows + ' arrows to nudge, Shift for 10 pixels, or Delete to remove.';
}

function layerSelectionToDocument(document: EditorDocument, layer: Layer, selection: Selection): Selection {
  return sourceSelectionToDocument(selection, layer, { width: document.width, height: document.height });
}

function RulerOverlay({
  horizontalTicks,
  verticalTicks,
}: {
  horizontalTicks: RulerTick[];
  verticalTicks: RulerTick[];
}) {
  return (
    <>
      <div className="pointer-events-none absolute left-0 right-0 top-0 z-10 h-6 overflow-hidden border-b border-strong bg-panel/85 backdrop-blur-sm">
        <div className="absolute inset-y-0 left-0 z-10 w-7 border-r border-strong bg-panel-raised/90" />
        {horizontalTicks.map((tick) => (
          <div
            className="absolute bottom-0 w-px bg-border"
            key={'x-' + tick.value.toString()}
            style={{ height: tick.major ? 12 : 6, left: tick.position }}
          />
        ))}
        {horizontalTicks.map((tick) => (
          tick.label ? (
            <span
              className="numeric absolute top-1 -translate-x-1/2 text-[10px] text-muted"
              key={'x-label-' + tick.value.toString()}
              style={{ left: tick.position }}
            >
              {tick.label}
            </span>
          ) : null
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 overflow-hidden border-r border-strong bg-panel/85 backdrop-blur-sm">
        {verticalTicks.map((tick) => (
          <div
            className="absolute right-0 h-px bg-border"
            key={'y-' + tick.value.toString()}
            style={{ top: tick.position - RULER_TOP_HEIGHT, width: tick.major ? 12 : 6 }}
          />
        ))}
        {verticalTicks.map((tick) => (
          tick.label ? (
            <span
              className="numeric absolute right-3 origin-center -translate-y-1/2 -rotate-90 text-[10px] text-muted"
              key={'y-label-' + tick.value.toString()}
              style={{ top: tick.position - RULER_TOP_HEIGHT }}
            >
              {tick.label}
            </span>
          ) : null
        ))}
      </div>
    </>
  );
}

function drawMarchingAnts(
  context: CanvasRenderingContext2D,
  selection: Selection,
  viewport: { zoom: number; panX: number; panY: number },
  phase: number,
): void {
  const drawSegments = (strokeStyle: string, offset: number) => {
    context.save();
    context.strokeStyle = strokeStyle;
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    context.lineDashOffset = -phase + offset;
    context.beginPath();

    for (let y = 0; y < selection.height; y += 1) {
      for (let x = 0; x < selection.width; x += 1) {
        const value = (selection.data[y * selection.width + x] ?? 0) >= 0.5;
        const right = x + 1 < selection.width ? (selection.data[y * selection.width + x + 1] ?? 0) >= 0.5 : false;
        const down = y + 1 < selection.height ? (selection.data[(y + 1) * selection.width + x] ?? 0) >= 0.5 : false;
        const sx = viewport.panX + x * viewport.zoom;
        const sy = viewport.panY + y * viewport.zoom;

        if (value !== right) {
          const px = sx + viewport.zoom;
          context.moveTo(px, sy);
          context.lineTo(px, sy + viewport.zoom);
        }

        if (value !== down) {
          const py = sy + viewport.zoom;
          context.moveTo(sx, py);
          context.lineTo(sx + viewport.zoom, py);
        }
      }
    }

    context.stroke();
    context.restore();
  };

  drawSegments('rgba(0,0,0,0.9)', 0);
  drawSegments('rgba(255,255,255,0.95)', 4);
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

/**
 * Canvas photo operations can yield before their GPU readback. Keep the
 * Agent-Run cancellation proof alongside the existing transient-document
 * authority so a stopped queued operation cannot begin mutating later.
 */
function assertCanvasMutationActive(options?: CanvasMutationOptions): void {
  if (options?.signal?.aborted) throw new Error('Canvas mutation was cancelled before it began.');
  options?.assertActive?.();
  options?.mutationAuthority?.assertActive();
  if (options?.signal?.aborted) throw new Error('Canvas mutation was cancelled before it began.');
}

/** Returns only a healthy live compositor; callers retain its identity locally. */
export function agentRasterTransformLiveRuntime(compositor: Compositor | null): Compositor | null {
  return compositor && !compositor.gl.isContextLost() ? compositor : null;
}

/**
 * The renderer resource must exactly match the local layer model before a
 * resource command can write. This closes hydration/recovery drift without
 * exposing either dimensions or bytes through the provider-facing seam.
 */
export function agentRasterTransformSnapshotMatchesLayer(snapshot: LayerResourceSnapshot, layer: Layer): boolean {
  const size = layerSourceSize(layer);
  return snapshot.id === layer.id
    && snapshot.source.width === size.w
    && snapshot.source.height === size.h
    && (snapshot.mask !== null) === layer.hasMask;
}

export interface AgentRasterTransformLocalPlan {
  readonly layerId: string;
  readonly horizontal: boolean;
  readonly vertical: boolean;
  readonly transform: AgentRasterTransformV1['operation'];
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly hasMask: boolean;
}

/** Live, lock-held target fence for the opaque raster flip binding. */
export function assessAgentRasterTransformTarget(
  document: EditorDocument,
  observed: EditorDocument,
  binding: AgentLayerBindingV1,
  plan: AgentRasterTransformLocalPlan,
): 'ok' | 'locked' | 'incompatible' | 'selection' {
  if (document !== observed) return 'incompatible';
  if (document.selection !== null) return 'selection';
  let resolvedLayerId: string | null = null;
  try {
    const resolved = resolveAgentLayerHandleV1(document, binding);
    if (!resolved.ok || resolved.layerId !== plan.layerId) return 'incompatible';
    resolvedLayerId = resolved.layerId;
  } catch {
    return 'incompatible';
  }
  const layer = document.layers.find((candidate) => candidate.id === resolvedLayerId) ?? null;
  if (!layer || layer.type !== 'raster') return 'incompatible';
  if (document.activeLayerId !== resolvedLayerId || layer.locked) return 'locked';
  const sourceSize = layerSourceSize(layer);
  return sourceSize.w === plan.sourceWidth
    && sourceSize.h === plan.sourceHeight
    && layer.hasMask === plan.hasMask
    ? 'ok'
    : 'incompatible';
}

export function CanvasView() {
  const containerRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const comparisonDividerRef = useRef<HTMLDivElement | null>(null);
  const inlineTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const restoreComparisonDividerFocusRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerModeRef = useRef<FilePickerMode>('open');
  // File System Access handles captured during a picker/drop, keyed by file name.
  // Read (and consumed) by captureRecentAsset when the matching open/save records a
  // recent entry, so the Home recents card can reopen the file losslessly later.
  const pendingHandlesRef = useRef<Map<string, FileSystemFileHandle>>(new Map());
  // Stable indirection so the open/save callbacks (defined above snapshotComposite)
  // can trigger recents-card capture without pulling it into their dependency arrays.
  const captureRecentAssetRef = useRef<(name: string, kind: RecentFileKind) => void>(() => {});
  const compositorRef = useRef<Compositor | null>(null);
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

  const documentTabsRef = useRef<DocumentTabSession[]>([initialDocumentTabRef.current]);
  const activeDocumentTabIdRef = useRef(initialDocumentTabRef.current.id);
  const tabTransitionRef = useRef(false);
  const tabOperationBusyRef = useRef(false);
  /** Exact frozen transient authority accepted by reviewed spatial fill. */
  const activeSpatialContentAwareFillLeaseRef = useRef<AutomationTransientDocumentLease | null>(null);
  /** Isolation capability is retained only for the exact leased transient tab. */
  const activeSpatialDocumentIsolationRef = useRef<{
    lease: AutomationTransientDocumentLease;
    token: DocumentIsolationToken;
  } | null>(null);
  const interactionRef = useRef<CanvasInteraction>(null);
  const panRef = useRef<PanState | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);
  const touchPointersRef = useRef(new Map<number, LocalPoint>());
  const touchGesturePointerIdsRef = useRef(new Set<number>());
  const strokeRef = useRef<StrokeSession | null>(null);
  const cloneRef = useRef<CloneSession | null>(null);
  const liquifyRef = useRef<LiquifySession | null>(null);
  const cloneSourceRef = useRef<LocalPoint | null>(null);
  const cloneAlignedOffsetRef = useRef<LocalPoint | null>(null);
  const moveRef = useRef<MoveSession | null>(null);
  const guideDragRef = useRef<GuideDragSession | null>(null);
  const commitCropRef = useRef<((rect: RectShape) => void) | null>(null);
  const brushCursorRef = useRef<LocalPoint | null>(null);
  const lastCursorRef = useRef<CursorPosition | null>(null);
  const spacePressedRef = useRef(false);
  const skipZoomCommitRef = useRef(false);
  const zoomReadoutTimeoutRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const dirtyRef = useRef(true);
  const layerBlendPreviewRef = useRef<LayerBlendPreview | null>(null);
  const lookPresetPreviewRef = useRef<LookPresetPreview | null>(null);
  const effectSoloPreviewRef = useRef<EffectSoloPreview | null>(null);
  const transientRenderRevisionRef = useRef(INITIAL_TRANSIENT_RENDER_REVISION);
  const renderHaltedRef = useRef(false);
  const contextRestorePendingRef = useRef(false);
  const resourceCheckpointRef = useRef<{
    capturedAt: number;
    signature: string;
    snapshot: ResourceManagerSnapshot;
  } | null>(null);
  const latestRef = useRef({
    document: useEditorStore.getState().document,
    viewport: useEditorStore.getState().viewport,
    canvasSize: useEditorStore.getState().canvasSize,
    compareEffectsEnabled: useEditorStore.getState().compareEffectsEnabled,
    compareEffectsPeek: useEditorStore.getState().compareEffectsPeek,
    compareEffectsSplit: useEditorStore.getState().compareEffectsSplit,
  });
  const setCanvasActions = useCanvasActionsRegistry().setActions;
  const commandRegistry = useEditorCommandRegistry();
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const history = useEditorStore((state) => state.history);
  const historyMemoryWarning = useEditorStore((state) => state.historyMemoryWarning);
  const dismissHistoryMemoryWarning = useEditorStore((state) => state.dismissHistoryMemoryWarning);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const themeMode = useEditorStore((state) => state.appearance.theme);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const activeTool = useEditorStore((state) => state.activeTool);
  const showRulers = useEditorStore((state) => state.showRulers);
  const showGuides = useEditorStore((state) => state.showGuides);
  const snapToGuides = useEditorStore((state) => state.snapToGuides);
  const showPixelGrid = useEditorStore((state) => state.showPixelGrid);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const effectSoloTarget = useEditorStore((state) => state.effectSoloTarget);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const toggleRulers = useEditorStore((state) => state.toggleRulers);
  const togglePixelGrid = useEditorStore((state) => state.togglePixelGrid);
  const setCompareEffectsEnabled = useEditorStore((state) => state.setCompareEffectsEnabled);
  const setCompareEffectsPeek = useEditorStore((state) => state.setCompareEffectsPeek);
  const setCompareEffectsSplit = useEditorStore((state) => state.setCompareEffectsSplit);
  const setEffectSoloTarget = useEditorStore((state) => state.setEffectSoloTarget);
  const toggleCompareEffects = useEditorStore((state) => state.toggleCompareEffects);
  const setDocument = useEditorStore((state) => state.setDocument);
  const markDocumentSaved = useEditorStore((state) => state.markDocumentSaved);
  const rememberRecentFile = useEditorStore((state) => state.rememberRecentFile);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const putRecentAsset = useLibraryStore((state) => state.putRecentAsset);
  // The immersive cull lightbox mounts as a full-bleed sibling of the hub when a
  // project requests it (see CullModeLazy). Non-null ⇒ overlay is open.
  const cullRequest = useLibraryStore((state) => state.cullRequest);
  // Drives the IMP8 Project Hub — the full-bleed landing surface rendered as a
  // sibling of the always-mounted canvas. `document === null ⇒ hubOpen === true`
  // (the store enforces the invariant); document-opening paths leave it and the
  // last-tab close returns to it.
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const setHubOpen = useEditorStore((state) => state.setHubOpen);
  const setViewport = useEditorStore((state) => state.setViewport);
  const zoomTo = useEditorStore((state) => state.zoomTo);
  const zoomAtPoint = useEditorStore((state) => state.zoomAtPoint);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  const resizeCanvasInStore = useEditorStore((state) => state.resizeCanvas);
  const addGuide = useEditorStore((state) => state.addGuide);
  const moveGuide = useEditorStore((state) => state.moveGuide);
  const deleteGuide = useEditorStore((state) => state.deleteGuide);
  const setCanvasSize = useEditorStore((state) => state.setCanvasSize);
  const setCursor = useEditorStore((state) => state.setCursor);
  const setResourceBridge = useEditorStore((state) => state.setResourceBridge);
  const setLayerThumbnails = useEditorStore((state) => state.setLayerThumbnails);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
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
  const markDocumentDirty = useEditorStore((state) => state.markDocumentDirty);
  const [interaction, setInteraction] = useState<CanvasInteraction>(null);
  interactionRef.current = interaction;
  const [guideDraft, setGuideDraft] = useState<GuideDragSession | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const [cropHoverTarget, setCropHoverTarget] = useState<RectDragKind | null>(null);
  const [zoomDraft, setZoomDraft] = useState<string | null>(null);
  const [zoomReadout, setZoomReadout] = useState<number | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [renderPrecision, setRenderPrecision] = useState<'float16' | 'uint8' | null>(null);
  const [canvasGeneration, setCanvasGeneration] = useState(0);
  const [toasts, setToasts] = useState<EditorNotification[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<EditorNotification[]>([]);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [lookPresetPreviewState, setLookPresetPreviewState] = useState<LookPresetPreviewSummary | null>(null);
  const [effectSoloPreviewState, setEffectSoloPreviewState] = useState<EffectSoloPreviewSummary | null>(null);
  const [effectSoloAnnouncement, setEffectSoloAnnouncement] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState<ConfirmDiscardState | null>(null);
  const [closeDocumentRequest, setCloseDocumentRequest] = useState<CloseDocumentRequest | null>(null);
  const [documentTabs, setDocumentTabs] = useState<DocumentTabSession[]>(documentTabsRef.current);
  const [activeDocumentTabId, setActiveDocumentTabId] = useState(activeDocumentTabIdRef.current);
  const [documentTabsBusy, setDocumentTabsBusy] = useState(false);

  // Opening/restoring a tab can await image decoding before document isolation
  // exists. Fence the entire editor chrome during that window so an already
  // open menu or keyboard command cannot mutate the captured source session.
  useEffect(() => {
    publishDocumentTabsBusyToEditorChrome(documentTabsBusy);
  }, [documentTabsBusy]);

  useEffect(() => {
    const blockUserInputDuringTabTransition = (event: Event) => {
      if (
        !tabOperationBusyRef.current
        || isAutomationWorkspaceTarget(event.target)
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
  }, []);
  const [recoverySessions, setRecoverySessions] = useState<StoredSession[]>([]);
  const [showMoreStartOptions, setShowMoreStartOptions] = useState(false);
  const [archiveImportResult, setArchiveImportResult] = useState<{
    added: number;
    projectId: string;
    projectName: string;
    addedDocuments: ArchiveResultItem[];
    skipped: ArchiveResultItem[];
  } | null>(null);
  const [confirmDeleteEmptyImport, setConfirmDeleteEmptyImport] = useState(false);
  const [layerPicker, setLayerPicker] = useState<LayerPickerState | null>(null);
  const [inlineTextEdit, setInlineTextEditState] = useState<InlineTextEditState | null>(null);
  const inlineTextEditRef = useRef<InlineTextEditState | null>(null);
  const setInlineTextEdit = useCallback((next: SetStateAction<InlineTextEditState | null>) => {
    const resolved = typeof next === 'function'
      ? next(inlineTextEditRef.current)
      : next;
    // Keep an imperative witness in sync before React schedules the render.
    // A document transition may already be queued behind the automation Web
    // Lock, so its eventual post-lock check cannot rely on an older closure.
    inlineTextEditRef.current = resolved;
    setInlineTextEditState(resolved);
  }, []);
  const sourceDocumentDraftIsActive = useCallback((): boolean => {
    const state = useEditorStore.getState();
    return inlineTextEditRef.current !== null || sourceDocumentDraftBlocksTransientDocument({
      move: moveRef.current !== null,
      transform: interactionRef.current?.type === 'transform',
      opacityDraft: state.opacityDraft !== null,
      effectDraft: state.effectDraft !== null,
    });
  }, []);
  const sourceDocumentEditIsActive = useCallback((): boolean => (
    sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)
    || sourceDocumentDraftIsActive()
  ), [sourceDocumentDraftIsActive]);
  const recoveryCheckedRef = useRef(false);
  const currentZoomPercent = formatZoomPercent(viewport.zoom);
  const zoomInputValue = zoomDraft ?? currentZoomPercent;

  const commitDocumentTabState = useCallback((tabs: DocumentTabSession[], activeTabId = activeDocumentTabIdRef.current) => {
    documentTabsRef.current = tabs;
    activeDocumentTabIdRef.current = activeTabId;
    setDocumentTabs(tabs);
    setActiveDocumentTabId(activeTabId);
  }, []);

  useEffect(() => {
    latestRef.current = {
      document,
      viewport,
      canvasSize,
      compareEffectsEnabled,
      compareEffectsPeek,
      compareEffectsSplit,
    };
    dirtyRef.current = true;
  }, [canvasSize, compareEffectsEnabled, compareEffectsPeek, compareEffectsSplit, document, viewport]);

  // Hydrate the Home & Library cache once on mount so the recents cards can show
  // thumbnails and reopen from captured handles. Best-effort — a failure just
  // leaves the localStorage MRU (name/kind/time) rendering without thumbnails.
  useEffect(() => {
    void useLibraryStore.getState().hydrateLibrary();
  }, []);

  useEffect(() => {
    if (tabTransitionRef.current) {
      return;
    }

    const activeTabId = activeDocumentTabIdRef.current;
    const currentTab = documentTabsRef.current.find((tab) => tab.id === activeTabId);

    if (!currentTab) {
      return;
    }

    const session = useEditorStore.getState().captureDocumentSession();
    const nextTab: DocumentTabSession = document
      ? {
          ...currentTab,
          title: documentTabTitle(document.name, savedProjectName),
          kind: 'document',
          dirty,
          memoryBytes: estimateDocumentSessionBytes(session),
          session,
        }
      : createEmptyDocumentTab(currentTab.id);

    if (
      currentTab.title === nextTab.title
      && currentTab.kind === nextTab.kind
      && currentTab.dirty === nextTab.dirty
      && currentTab.session?.document === nextTab.session?.document
      && currentTab.session?.history === nextTab.session?.history
      && currentTab.memoryBytes === nextTab.memoryBytes
    ) {
      return;
    }

    commitDocumentTabState(
      documentTabsRef.current.map((tab) => tab.id === activeTabId ? nextTab : tab),
      activeTabId,
    );
  }, [commitDocumentTabState, dirty, document, history, savedProjectName]);

  useEffect(() => {
    if (!inlineTextEdit) {
      return;
    }

    const layer = document?.layers.find((candidate) => candidate.id === inlineTextEdit.layerId) ?? null;

    if (!layer?.text || layer.locked) {
      setInlineTextEdit(null);
    }
  }, [document, inlineTextEdit]);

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
    layerBlendPreviewRef.current = null;
    transientRenderRevisionRef.current = renderRevision;
    effectSoloPreviewRef.current = nextPreview;
    const summary = effectSoloPreviewSummary(nextPreview);
    setEffectSoloPreviewState(summary);
    const layerName = currentDocument.layers.find((layer) => layer.id === target.layerId)?.name ?? 'active layer';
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
      + 'No document or history change. Press Escape to restore the full stack on ' + layerName + '.',
    );
    dirtyRef.current = true;

    if (updateStore) {
      setEffectSoloTarget(target);
    }

    return true;
  }, [clearLookPresetPreview, setEffectSoloTarget]);

  const previewEffectSolo = useCallback((target: EffectSoloTarget | null): boolean => {
    if (target === null) {
      setEffectSoloTarget(null);
      return clearEffectSoloPreview();
    }

    return activateEffectSoloPreview(target, true);
  }, [activateEffectSoloPreview, clearEffectSoloPreview, setEffectSoloTarget]);

  const previewLayerBlendMode = useCallback((layerId: string, blendMode: BlendMode | null) => {
    const currentPreview = layerBlendPreviewRef.current;

    if (blendMode === null) {
      // A Select unmount can run after another layer has already started a
      // preview. Target-guard the clear so stale cleanup cannot erase it.
      if (currentPreview?.layerId === layerId) {
        layerBlendPreviewRef.current = null;
        dirtyRef.current = true;
      }
      return;
    }

    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) {
      return;
    }

    if (layerBlendPreviewMatches(currentPreview, currentDocument, layerId, blendMode)) {
      return;
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const nextPreview = createLayerBlendPreview(currentDocument, layerId, blendMode, renderRevision);

    if (!nextPreview) {
      if (currentPreview?.layerId === layerId) {
        layerBlendPreviewRef.current = null;
        dirtyRef.current = true;
      }
      return;
    }

    setEffectSoloTarget(null);
    clearEffectSoloPreview();
    clearLookPresetPreview();
    transientRenderRevisionRef.current = renderRevision;
    layerBlendPreviewRef.current = nextPreview;
    dirtyRef.current = true;
  }, [clearEffectSoloPreview, clearLookPresetPreview, setEffectSoloTarget]);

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
    if (lookPresetPreviewMatches(currentPreview, currentDocument, request.layerId, request.preset)) {
      return true;
    }

    const renderRevision = nextTransientRenderRevision(transientRenderRevisionRef.current);
    const nextPreview = createLookPresetPreview(
      currentDocument,
      request.layerId,
      request.preset,
      renderRevision,
    );

    if (!nextPreview) {
      clearLookPresetPreview({ layerId: request.layerId, presetId: request.preset.id });
      return false;
    }

    setEffectSoloTarget(null);
    clearEffectSoloPreview();
    clearLookPresetPreview();
    layerBlendPreviewRef.current = null;
    transientRenderRevisionRef.current = renderRevision;
    lookPresetPreviewRef.current = nextPreview;
    setLookPresetPreviewState(lookPresetPreviewSummary(nextPreview));
    dirtyRef.current = true;
    return true;
  }, [clearEffectSoloPreview, clearLookPresetPreview, setEffectSoloTarget]);

  useEffect(() => {
    const blendPreview = layerBlendPreviewRef.current;

    if (
      blendPreview
      && (
        !document
        || blendPreview.documentId !== document.id
        || blendPreview.baseRevision !== document.revision
        || blendPreview.layerId !== document.activeLayerId
      )
    ) {
      layerBlendPreviewRef.current = null;
      dirtyRef.current = true;
    }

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
    layerBlendPreviewRef.current = null;
    transientRenderRevisionRef.current = renderRevision;
    effectSoloPreviewRef.current = rebasedPreview;
    setEffectSoloPreviewState(effectSoloPreviewSummary(rebasedPreview));
    dirtyRef.current = true;
  }, [
    clearEffectSoloPreview,
    clearLookPresetPreview,
    document,
    effectSoloTarget,
    selectedEffectId,
    setEffectSoloTarget,
  ]);

  // Dispose the GPU backup texture of an in-flight clone/liquify stroke that is
  // being abandoned (document or layer changed mid-stroke, or the clone sample
  // source toggled). Without this the snapshot copyLayer() made never reaches the
  // history command that would free it, so it would leak VRAM until tab close.
  const disposeCloneBackup = () => {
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
    cloneSourceRef.current = null;
    cloneAlignedOffsetRef.current = null;
    guideDragRef.current = null;
    setGuideDraft(null);
    setSelectedGuideId(null);
    disposeAbandonedStrokeBackups();
  }, [document?.id]);

  useEffect(() => {
    if (selectedGuideId && !document?.guides.some((guide) => guide.id === selectedGuideId)) {
      setSelectedGuideId(null);
    }
  }, [document?.guides, selectedGuideId]);

  useEffect(() => {
    cloneAlignedOffsetRef.current = null;
    disposeAbandonedStrokeBackups();
  }, [document?.activeLayerId]);

  useEffect(() => {
    cloneAlignedOffsetRef.current = null;
    disposeCloneBackup();
  }, [toolOptions.cloneSampleMerged]);

  useEffect(() => {
    const titleName = document?.name ?? 'GIMPshop Web';
    window.document.title = document ? `${titleName}${dirty ? '*' : ''} — GIMPshop Web` : 'GIMPshop Web';
  }, [dirty, document]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!useEditorStore.getState().dirty && !documentTabsRef.current.some((tab) => tab.dirty)) {
        return;
      }

      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      renderHaltedRef.current = true;
      contextRestorePendingRef.current = true;
      dirtyRef.current = false;
      strokeRef.current = null;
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
      setEngineError('WebGL context was lost. Waiting for the browser to restore it…');
    };
    const handleContextRestored = () => {
      renderHaltedRef.current = true;
      setEngineError('WebGL context restored. Validating the last exact raw GPU checkpoint…');
      setCanvasGeneration((generation) => generation + 1);
    };

    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    try {
      const compositor = new Compositor(canvas);
      setRenderPrecision(compositor.caps.colorBufferFloat ? 'float16' : 'uint8');
      compositor.setBackdrop(canvasBackdropRgb(useEditorStore.getState().appearance.theme));
      const restoringContext = contextRestorePendingRef.current;
      let exactContextRestore = false;
      let contextRestoreFailure: string | null = null;

      if (restoringContext) {
        const checkpoint = resourceCheckpointRef.current;
        const currentSignature = resourceCheckpointSignature(documentTabsRef.current);

        if (!checkpoint || checkpoint.signature !== currentSignature) {
          contextRestoreFailure = 'No exact raw checkpoint matches the current editor state.';
        } else {
          try {
            compositor.restoreResourceSnapshot(
              checkpoint.snapshot,
              CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES,
            );
            exactContextRestore = true;
          } catch (error) {
            contextRestoreFailure = errorMessage(error, 'The raw GPU checkpoint could not be restored.');
          }
        }
      }

      renderHaltedRef.current = restoringContext && !exactContextRestore;
      compositorRef.current = compositor;

      if (!restoringContext || exactContextRestore) {
        setEngineError(null);
      } else {
        setEngineError(
          `WebGL context restored, but exact GPU recovery was unavailable: ${contextRestoreFailure ?? 'unknown checkpoint error'} Reload the page to use per-tab crash recovery; recovered tabs use 8-bit pixels and start with empty undo history.`,
        );
      }
      contextRestorePendingRef.current = false;
      setResourceBridge({
        createLayer: (layer, fill) => compositor.createLayerTexture(layer, fill),
        installLayerPixelsChecked: (layer, width, height, pixels) => compositor.installLayerPixelsChecked(layer, width, height, pixels),
        duplicateLayer: (sourceId, layer) => compositor.duplicateLayerTexture(sourceId, layer),
        disposeLayer: (layerId) => compositor.disposeLayerResource(layerId),
        disposeBackup: (backupId) => compositor.disposeBackupResource(backupId),
        flipLayer: (layerId, horizontal, vertical) => compositor.flipLayerResources(layerId, horizontal, vertical),
        rotateLayer: (layerId, clockwise) => compositor.rotateLayerResources(layerId, clockwise),
        clearLayer: (layerId) => compositor.clearLayer(layerId, [0, 0, 0, 0]),
        createMask: (layer, fill) => compositor.createMask(layer, fill),
        deleteMask: (layerId) => compositor.deleteMaskResource(layerId),
        copyLayer: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        restoreLayer: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        copyLayerChecked: (sourceId, targetId) => compositor.copyLayerTexture(sourceId, targetId),
        restoreLayerChecked: (sourceId, targetId) => compositor.restoreLayerTexture(sourceId, targetId),
        replaceLayer: (sourceId, targetId) => compositor.replaceLayerTexture(sourceId, targetId),
        copyMask: (layerId, targetId) => compositor.copyMaskTexture(layerId, targetId),
        restoreMask: (sourceId, layerId) => compositor.restoreMaskTexture(sourceId, layerId),
        replaceMask: (sourceId, layerId) => compositor.replaceMaskTexture(sourceId, layerId),
        uploadMask: (layerId, width, height, data) => compositor.resources.uploadMaskData(layerId, width, height, data),
        applyMask: (layerId) => compositor.applyMaskToLayer(layerId),
        applyCoverage: (layerId, kind, width, height, coverage, color, opacity, erase, blendMode) =>
          compositor.applyCoverageToDrawable(layerId, kind, width, height, coverage, color, opacity, erase, blendMode),
        applyCoverageRegion: (layerId, kind, backupId, width, height, rect, coverage, color, opacity, erase, blendMode) =>
          compositor.applyCoverageRegionToDrawable(layerId, kind, backupId, width, height, rect, coverage, color, opacity, erase, blendMode),
        applyImage: (layerId, kind, width, height, pixels, opacity) =>
          compositor.applyImageToDrawable(layerId, kind, width, height, pixels, opacity),
        applyDisplacementWarp: (layerId, backupId, gridWidth, gridHeight, displacement) =>
          compositor.applyDisplacementWarp(layerId, backupId, gridWidth, gridHeight, displacement),
        resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) =>
          compositor.resampleDrawableToLayer(layerId, kind, sourceRect, nextWidth, nextHeight),
        invalidateEffectCache: (nodeId) => compositor.invalidateEffectCache(nodeId),
        invalidateEffectCaches: (nodeIds) => compositor.invalidateEffectCaches(nodeIds),
        captureHistogram: (layer) => compositor.captureLayerHistogram(layer),
        captureCompositeSample: (maxEdge) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument ? compositor.captureCompositeSample(currentDocument, maxEdge) : null;
        },
        getPerfStats: () => compositor.getPerfStats(),
        runBenchmark: (iterations) => {
          const currentDocument = useEditorStore.getState().document;
          return currentDocument ? compositor.runBenchmark(currentDocument, iterations) : null;
        },
      });
    } catch (error) {
      renderHaltedRef.current = true;
      setRenderPrecision(null);
      setEngineError(errorMessage(error, 'Unable to initialize WebGL2.'));
    }

    return () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      setResourceBridge(null);
      compositorRef.current?.dispose();
      compositorRef.current = null;
      setRenderPrecision(null);
    };
  }, [canvasGeneration, setResourceBridge]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;

    if (!container || !canvas || !overlay) {
      return undefined;
    }

    const resize = () => {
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
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    window.addEventListener('resize', resize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [canvasGeneration, setCanvasSize]);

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
    let frame = 0;

    const render = () => {
      const compositor = compositorRef.current;

      if (compositor && dirtyRef.current && !renderHaltedRef.current && !compositor.isContextLost()) {
        const latest = latestRef.current;

        try {
          if (latest.document) {
            const renderDocument = effectSoloPreviewRef.current
              ? documentForEffectSoloPreview(latest.document, effectSoloPreviewRef.current)
              : lookPresetPreviewRef.current
                ? documentForLookPresetPreview(latest.document, lookPresetPreviewRef.current)
                : documentForLayerBlendPreview(latest.document, layerBlendPreviewRef.current);
            if (latest.compareEffectsEnabled || latest.compareEffectsPeek) {
              compositor.renderComparison(
                renderDocument,
                latest.viewport,
                latest.canvasSize,
                latest.compareEffectsPeek ? 1 : latest.compareEffectsSplit,
              );
            } else {
              compositor.render(renderDocument, latest.viewport, latest.canvasSize);
            }
          } else {
            compositor.clear(latest.canvasSize);
          }

          dirtyRef.current = false;
        } catch (error) {
          renderHaltedRef.current = true;
          setEngineError(errorMessage(error, 'Rendering failed.'));
        }
      }

      frame = window.requestAnimationFrame(render);
    };

    frame = window.requestAnimationFrame(render);

    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    let frame = 0;
    const overlay = overlayRef.current;
    const context = overlay?.getContext('2d');

    if (!overlay || !context) {
      return undefined;
    }

    const toScreen = (point: LocalPoint): LocalPoint => ({
      x: viewport.panX + point.x * viewport.zoom,
      y: viewport.panY + point.y * viewport.zoom,
    });

    const drawRect = (rect: RectShape, accent = '#3b82f6') => {
      const a = toScreen({ x: rect.x, y: rect.y });
      const w = rect.w * viewport.zoom;
      const h = rect.h * viewport.zoom;
      context.strokeStyle = accent;
      context.lineWidth = 1;
      context.setLineDash([]);
      context.strokeRect(a.x, a.y, w, h);

      for (const handle of [
        [a.x, a.y],
        [a.x + w / 2, a.y],
        [a.x + w, a.y],
        [a.x, a.y + h / 2],
        [a.x + w, a.y + h / 2],
        [a.x, a.y + h],
        [a.x + w / 2, a.y + h],
        [a.x + w, a.y + h],
      ] as const) {
        context.fillStyle = '#1f1f22';
        context.strokeStyle = accent;
        context.fillRect(handle[0] - 4, handle[1] - 4, 8, 8);
        context.strokeRect(handle[0] - 4, handle[1] - 4, 8, 8);
      }
    };

    const drawRectMeasurement = (rect: RectShape) => {
      if (rect.w < 1 || rect.h < 1) {
        return;
      }

      const a = toScreen({ x: rect.x, y: rect.y });
      const w = rect.w * viewport.zoom;
      const h = rect.h * viewport.zoom;
      const label = Math.round(rect.w).toString() + ' x ' + Math.round(rect.h).toString() + ' px';
      const padX = 6;
      const height = 20;

      context.font = '11px Inter, system-ui, sans-serif';
      context.textBaseline = 'middle';

      const width = Math.ceil(context.measureText(label).width) + padX * 2;
      let x = a.x + w + 8;
      let y = a.y + h + 8;

      if (x + width > canvasSize.width - 8 && a.x - width - 8 >= 8) {
        x = a.x - width - 8;
      }

      if (y + height > canvasSize.height - 8 && a.y - height - 8 >= 8) {
        y = a.y - height - 8;
      }

      x = Math.min(Math.max(8, canvasSize.width - width - 8), Math.max(8, x));
      y = Math.min(Math.max(8, canvasSize.height - height - 8), Math.max(8, y));

      context.setLineDash([]);
      context.fillStyle = 'rgba(31,31,34,0.94)';
      context.strokeStyle = 'rgba(58,58,66,0.95)';
      context.lineWidth = 1;
      context.fillRect(x, y, width, height);
      context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
      context.fillStyle = '#ececf0';
      context.fillText(label, x + padX, y + height / 2);
    };

    const drawCropShield = (rect: RectShape) => {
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
      context.fillStyle = 'rgba(0, 0, 0, 0.42)';
      context.beginPath();
      context.rect(documentOrigin.x, documentOrigin.y, documentWidth, documentHeight);
      context.rect(cropOrigin.x, cropOrigin.y, cropWidth, cropHeight);
      context.fill('evenodd');
      context.restore();
    };

    const drawTransformedRect = (rect: RectShape, rotation: number, accent = '#5a98ff') => {
      const corners = rotatedRectCorners(rect, rotation).map(toScreen);
      const first = corners[0];

      if (!first) {
        return;
      }

      context.strokeStyle = accent;
      context.lineWidth = 1;
      context.setLineDash([]);
      context.beginPath();
      context.moveTo(first.x, first.y);

      for (let index = 1; index < corners.length; index += 1) {
        const corner = corners[index];

        if (corner) {
          context.lineTo(corner.x, corner.y);
        }
      }

      context.closePath();
      context.stroke();

      for (const corner of corners) {
        context.fillStyle = '#1f1f22';
        context.strokeStyle = accent;
        context.fillRect(corner.x - 4, corner.y - 4, 8, 8);
        context.strokeRect(corner.x - 4, corner.y - 4, 8, 8);
      }

      for (const handle of rotateHandlePoints(rect, rotation, viewport.zoom).map(toScreen)) {
        context.beginPath();
        context.arc(handle.x, handle.y, 4.5, 0, Math.PI * 2);
        context.fillStyle = '#1f1f22';
        context.strokeStyle = 'rgba(236,236,240,0.85)';
        context.fill();
        context.stroke();
      }
    };

    const drawPixelGrid = () => {
      if (!document || !showPixelGrid || viewport.zoom < 8) {
        return;
      }

      const left = viewport.panX;
      const top = viewport.panY;
      const right = viewport.panX + document.width * viewport.zoom;
      const bottom = viewport.panY + document.height * viewport.zoom;
      const startX = Math.max(0, Math.floor((0 - viewport.panX) / viewport.zoom));
      const endX = Math.min(document.width, Math.ceil((canvasSize.width - viewport.panX) / viewport.zoom));
      const startY = Math.max(0, Math.floor((0 - viewport.panY) / viewport.zoom));
      const endY = Math.min(document.height, Math.ceil((canvasSize.height - viewport.panY) / viewport.zoom));
      const minY = Math.max(0, top);
      const maxY = Math.min(canvasSize.height, bottom);
      const minX = Math.max(0, left);
      const maxX = Math.min(canvasSize.width, right);

      if (minX >= maxX || minY >= maxY) {
        return;
      }

      context.setLineDash([]);
      context.lineWidth = 1;
      context.strokeStyle = viewport.zoom >= 16 ? 'rgba(236,236,240,0.18)' : 'rgba(236,236,240,0.11)';
      context.beginPath();

      for (let x = startX; x <= endX; x += 1) {
        const screenX = Math.round(viewport.panX + x * viewport.zoom) + 0.5;
        context.moveTo(screenX, minY);
        context.lineTo(screenX, maxY);
      }

      for (let y = startY; y <= endY; y += 1) {
        const screenY = Math.round(viewport.panY + y * viewport.zoom) + 0.5;
        context.moveTo(minX, screenY);
        context.lineTo(maxX, screenY);
      }

      context.stroke();
    };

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
        const active = guide.id === selectedGuideId || guide.id === CANVAS_GUIDE_DRAFT_ID || guide.id === guideDraft?.guideId;
        const position = Math.round(
          (guide.orientation === 'vertical' ? viewport.panX : viewport.panY) + guide.position * viewport.zoom,
        ) + 0.5;

        context.strokeStyle = active ? '#7aa8ff' : '#3b82f6';
        context.beginPath();

        if (guide.orientation === 'vertical') {
          context.moveTo(position, documentTop);
          context.lineTo(position, documentTop + documentHeight);
        } else {
          context.moveTo(documentLeft, position);
          context.lineTo(documentLeft + documentWidth, position);
        }

        context.stroke();
      }

      context.restore();
    };

    const drawSymmetryAxes = () => {
      if (
        !document ||
        toolOptions.symmetryMode === 'off' ||
        (activeTool !== 'brush' && activeTool !== 'pencil' && activeTool !== 'eraser')
      ) {
        return;
      }

      const documentLeft = viewport.panX;
      const documentTop = viewport.panY;
      const documentWidth = document.width * viewport.zoom;
      const documentHeight = document.height * viewport.zoom;
      const centreX = Math.round(documentLeft + documentWidth / 2) + 0.5;
      const centreY = Math.round(documentTop + documentHeight / 2) + 0.5;
      const mode = toolOptions.symmetryMode;

      context.save();
      context.setLineDash([6, 4]);
      context.lineWidth = 1;
      context.strokeStyle = 'rgba(122,168,255,0.9)';

      if (mode === 'vertical' || mode === 'both') {
        context.beginPath();
        context.moveTo(centreX, documentTop);
        context.lineTo(centreX, documentTop + documentHeight);
        context.stroke();
      }

      if (mode === 'horizontal' || mode === 'both') {
        context.beginPath();
        context.moveTo(documentLeft, centreY);
        context.lineTo(documentLeft + documentWidth, centreY);
        context.stroke();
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
        const layer = activeRasterLayer(document);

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

      context.setLineDash([]);
      context.lineWidth = 1;
      context.fillStyle = 'rgba(59,130,246,0.12)';
      context.strokeStyle = 'rgba(14,14,16,0.9)';

      if (footprintCorners) {
        const screenCorners = footprintCorners.map(toScreen);
        context.beginPath();
        context.moveTo(screenCorners[0]?.x ?? 0, screenCorners[0]?.y ?? 0);
        for (let index = 1; index < screenCorners.length; index += 1) {
          context.lineTo(screenCorners[index]?.x ?? 0, screenCorners[index]?.y ?? 0);
        }
        context.closePath();
        context.fill();
        context.stroke();
        context.strokeStyle = 'rgba(90,152,255,0.95)';
        context.stroke();
      } else {
        const origin = toScreen({ x: rect.x, y: rect.y });
        const width = Math.max(5, rect.w * viewport.zoom);
        const height = Math.max(5, rect.h * viewport.zoom);
        context.fillRect(origin.x, origin.y, width, height);
        context.strokeRect(origin.x - 1, origin.y - 1, width + 2, height + 2);
        context.strokeStyle = 'rgba(90,152,255,0.95)';
        context.strokeRect(origin.x, origin.y, width, height);
      }
    };

    const drawPickedColorHud = () => {
      if (!document || activeTool !== 'picker' || !lastPickedColor) {
        return;
      }

      if (lastPickedColor.x < 0 || lastPickedColor.y < 0 || lastPickedColor.x >= document.width || lastPickedColor.y >= document.height) {
        return;
      }

      const anchor = toScreen({ x: lastPickedColor.x + 0.5, y: lastPickedColor.y + 0.5 });
      const sampleLabel = pickerSampleSizeShortLabel(lastPickedColor.sampleSize);
      const detailText = pickerTargetShortLabel(lastPickedColor.target) + ' · ' + pickerSourceShortLabel(lastPickedColor.source) + ' · ' + sampleLabel;
      const panelWidth = 154;
      const panelHeight = 39;
      const panelX = clampNumber(anchor.x + 12, 6, Math.max(6, canvasSize.width - panelWidth - 6));
      const panelY = clampNumber(anchor.y - panelHeight - 12, 6, Math.max(6, canvasSize.height - panelHeight - 6));

      context.setLineDash([]);
      context.lineWidth = 1;
      context.strokeStyle = 'rgba(14,14,16,0.95)';
      context.beginPath();
      context.moveTo(anchor.x - 7, anchor.y);
      context.lineTo(anchor.x + 7, anchor.y);
      context.moveTo(anchor.x, anchor.y - 7);
      context.lineTo(anchor.x, anchor.y + 7);
      context.stroke();
      context.strokeStyle = 'rgba(90,152,255,0.95)';
      context.beginPath();
      context.moveTo(anchor.x - 6, anchor.y);
      context.lineTo(anchor.x + 6, anchor.y);
      context.moveTo(anchor.x, anchor.y - 6);
      context.lineTo(anchor.x, anchor.y + 6);
      context.stroke();
      context.strokeRect(anchor.x - 3, anchor.y - 3, 6, 6);

      context.fillStyle = 'rgba(31,31,34,0.94)';
      context.strokeStyle = 'rgba(58,58,66,0.98)';
      context.fillRect(panelX, panelY, panelWidth, panelHeight);
      context.strokeRect(panelX + 0.5, panelY + 0.5, panelWidth - 1, panelHeight - 1);
      context.fillStyle = lastPickedColor.hex;
      context.fillRect(panelX + 7, panelY + 7, 24, 24);
      context.strokeStyle = 'rgba(14,14,16,0.9)';
      context.strokeRect(panelX + 6.5, panelY + 6.5, 25, 25);
      context.font = '12px Inter, system-ui, sans-serif';
      context.fillStyle = '#ececf0';
      context.fillText(lastPickedColor.hex, panelX + 39, panelY + 16);
      context.font = '10px Inter, system-ui, sans-serif';
      context.fillStyle = '#a6a6b0';
      context.fillText(detailText, panelX + 39, panelY + 30);
    };

    const draw = () => {
      context.setTransform(canvasSize.dpr, 0, 0, canvasSize.dpr, 0, 0);
      context.clearRect(0, 0, canvasSize.width, canvasSize.height);

      drawPixelGrid();
      drawGuides();
      drawSymmetryAxes();
      drawPickerSampleFootprint();

      if (document?.selection?.bounds) {
        drawMarchingAnts(context, document.selection, viewport, performance.now() / 80);
      }

      if (interaction?.type === 'marquee') {
        drawRect(interaction.rect);
        drawRectMeasurement(interaction.rect);
      } else if (interaction?.type === 'lasso') {
        context.setLineDash([]);
        context.strokeStyle = '#5a98ff';
        context.lineWidth = 1;
        context.beginPath();
        interaction.points.forEach((point, index) => {
          const screen = toScreen(point);

          if (index === 0) {
            context.moveTo(screen.x, screen.y);
          } else {
            context.lineTo(screen.x, screen.y);
          }
        });
        if (interaction.mode === 'polygon' && interaction.preview && interaction.points.length > 0) {
          const preview = toScreen(interaction.preview);
          context.lineTo(preview.x, preview.y);
        }
        context.stroke();

        if (interaction.mode === 'polygon') {
          context.fillStyle = '#1f1f22';
          context.strokeStyle = '#5a98ff';
          for (const point of interaction.points) {
            const screen = toScreen(point);
            context.fillRect(screen.x - 3, screen.y - 3, 6, 6);
            context.strokeRect(screen.x - 3, screen.y - 3, 6, 6);
          }
        }
      } else if (interaction?.type === 'gradient') {
        const start = toScreen(interaction.start);
        const end = toScreen(interaction.current);
        context.setLineDash([]);
        context.strokeStyle = '#5a98ff';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
        context.fillStyle = '#3b82f6';
        context.fillRect(start.x - 3, start.y - 3, 6, 6);
        context.fillRect(end.x - 3, end.y - 3, 6, 6);
      } else if (interaction?.type === 'crop') {
        const cropRect = document ? clampRectToDocument(interaction.rect, document) : interaction.rect;

        if (rectHasArea(cropRect)) {
          drawCropShield(cropRect);
          drawRect(cropRect, '#5a98ff');
          drawRectMeasurement(cropRect);
          const a = toScreen({ x: cropRect.x, y: cropRect.y });
          const w = cropRect.w * viewport.zoom;
          const h = cropRect.h * viewport.zoom;
          context.strokeStyle = 'rgba(236,236,240,0.45)';
          context.beginPath();
          context.moveTo(a.x + w / 3, a.y);
          context.lineTo(a.x + w / 3, a.y + h);
          context.moveTo(a.x + (w * 2) / 3, a.y);
          context.lineTo(a.x + (w * 2) / 3, a.y + h);
          context.moveTo(a.x, a.y + h / 3);
          context.lineTo(a.x + w, a.y + h / 3);
          context.moveTo(a.x, a.y + (h * 2) / 3);
          context.lineTo(a.x + w, a.y + (h * 2) / 3);
          context.stroke();
        }
      } else if (interaction?.type === 'transform') {
        drawTransformedRect(interaction.rect, interaction.rotation, '#5a98ff');
        drawRectMeasurement(interaction.rect);
      } else if (activeTool === 'transform' && document) {
        const layer = activeRasterLayer(document);

        if (layer) {
          drawTransformedRect(layerRect(layer), layer.rotation, '#5a98ff');
          drawRectMeasurement(layerRect(layer));
        }
      }

      drawPickedColorHud();

      if ((activeTool === 'clone' || activeTool === 'heal') && cloneSourceRef.current && document) {
        const sourcePoint = cloneSourceRef.current;
        const source = toScreen(sourcePoint);
        const markerSize = 7;
        const panelWidth = 142;
        const panelHeight = 34;
        const panelX = clampNumber(source.x + 12, 6, Math.max(6, canvasSize.width - panelWidth - 6));
        const panelY = clampNumber(source.y - panelHeight - 12, 6, Math.max(6, canvasSize.height - panelHeight - 6));
        const modeText = (toolOptions.cloneAligned ? 'Aligned' : 'Fixed') + ' · ' + (toolOptions.cloneSampleMerged ? 'Merged' : 'Layer');
        const coordText = 'x ' + Math.floor(sourcePoint.x).toString() + ', y ' + Math.floor(sourcePoint.y).toString();

        context.setLineDash([]);
        context.lineWidth = 1;
        context.strokeStyle = 'rgba(14,14,16,0.95)';
        context.beginPath();
        context.moveTo(source.x - markerSize - 1, source.y);
        context.lineTo(source.x + markerSize + 1, source.y);
        context.moveTo(source.x, source.y - markerSize - 1);
        context.lineTo(source.x, source.y + markerSize + 1);
        context.stroke();
        context.strokeStyle = 'rgba(90,152,255,0.95)';
        context.beginPath();
        context.moveTo(source.x - markerSize, source.y);
        context.lineTo(source.x + markerSize, source.y);
        context.moveTo(source.x, source.y - markerSize);
        context.lineTo(source.x, source.y + markerSize);
        context.stroke();
        context.strokeRect(source.x - 3, source.y - 3, 6, 6);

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
            const previewSource = clonePreviewSourcePoint(sourcePoint, brushPoint, {
              aligned: toolOptions.cloneAligned,
              alignedOffset: cloneAlignedOffsetRef.current,
              sampleMerged: toolOptions.cloneSampleMerged,
              targetOffset: layer.offset,
              targetRotation: layer.rotation,
              targetSize: layer.size,
            });
            const sourceIsValid = toolOptions.cloneSampleMerged
              ? previewSource.x >= 0 && previewSource.y >= 0 && previewSource.x < document.width && previewSource.y < document.height
              : layerContainsDocumentPoint(layer, previewSource);

            if (sourceIsValid) {
              const preview = toScreen(previewSource);

              if (Math.hypot(preview.x - cursor.x, preview.y - cursor.y) > 2) {
                context.setLineDash([4, 4]);
                context.strokeStyle = 'rgba(90,152,255,0.45)';
                context.beginPath();
                context.moveTo(cursor.x, cursor.y);
                context.lineTo(preview.x, preview.y);
                context.stroke();
              }

              context.setLineDash([]);
              context.strokeStyle = 'rgba(90,152,255,0.85)';
              context.beginPath();
              context.arc(preview.x, preview.y, metrics.outerRadius, 0, Math.PI * 2);
              context.stroke();

              if (metrics.innerRadius) {
                context.setLineDash([3, 3]);
                context.strokeStyle = 'rgba(90,152,255,0.45)';
                context.beginPath();
                context.arc(preview.x, preview.y, metrics.innerRadius, 0, Math.PI * 2);
                context.stroke();
                context.setLineDash([]);
              }
            }
          }
        }

        context.fillStyle = 'rgba(31,31,34,0.94)';
        context.strokeStyle = 'rgba(58,58,66,0.98)';
        context.fillRect(panelX, panelY, panelWidth, panelHeight);
        context.strokeRect(panelX + 0.5, panelY + 0.5, panelWidth - 1, panelHeight - 1);
        context.fillStyle = 'rgba(59,130,246,0.25)';
        context.strokeStyle = 'rgba(90,152,255,0.95)';
        context.fillRect(panelX + 7, panelY + 8, 20, 18);
        context.strokeRect(panelX + 7.5, panelY + 8.5, 19, 17);
        context.font = '10px Inter, system-ui, sans-serif';
        context.fillStyle = '#ececf0';
        context.fillText('SRC', panelX + 9, panelY + 21);
        context.font = '11px Inter, system-ui, sans-serif';
        context.fillStyle = '#ececf0';
        context.fillText(modeText, panelX + 35, panelY + 15);
        context.font = '10px Inter, system-ui, sans-serif';
        context.fillStyle = '#a6a6b0';
        context.fillText(coordText, panelX + 35, panelY + 28);
      }

      if ((activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'liquify') && brushCursorRef.current && document) {
        const cursor = brushCursorRef.current;
        const metrics = brushCursorMetrics(activeTool, toolOptions, viewport.zoom);

        if (metrics) {
          context.setLineDash([]);
          context.lineWidth = 1;
          context.strokeStyle = activeTool === 'eraser'
            ? 'rgba(239,68,68,0.95)'
            : activeTool === 'clone' || activeTool === 'heal'
              ? 'rgba(90,152,255,0.95)'
              : 'rgba(236,236,240,0.95)';
          context.beginPath();
          context.arc(cursor.x, cursor.y, metrics.outerRadius, 0, Math.PI * 2);
          context.stroke();

          if (metrics.innerRadius) {
            context.setLineDash([3, 3]);
            context.strokeStyle = activeTool === 'eraser'
              ? 'rgba(239,68,68,0.55)'
              : activeTool === 'clone' || activeTool === 'heal'
                ? 'rgba(90,152,255,0.55)'
                : 'rgba(236,236,240,0.55)';
            context.beginPath();
            context.arc(cursor.x, cursor.y, metrics.innerRadius, 0, Math.PI * 2);
            context.stroke();
            context.setLineDash([]);
          }

          context.strokeStyle = 'rgba(0,0,0,0.7)';
          context.beginPath();
          context.arc(cursor.x, cursor.y, metrics.outerRadius + 1, 0, Math.PI * 2);
          context.stroke();
        }
      }

      frame = window.requestAnimationFrame(draw);
    };

    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, [activeTool, canvasSize.dpr, canvasSize.height, canvasSize.width, document, guideDraft, interaction, lastPickedColor, selectedGuideId, showGuides, showPixelGrid, toolOptions.brushHardness, toolOptions.brushSize, toolOptions.cloneAligned, toolOptions.cloneSampleMerged, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize, toolOptions.symmetryMode, viewport]);

  const thumbnailDocumentId = document?.id ?? null;
  const thumbnailDocumentRevision = document?.revision ?? null;

  useEffect(() => {
    const compositor = compositorRef.current;

    if (!compositor || thumbnailDocumentId === null || thumbnailDocumentRevision === null) {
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

    const frame = window.requestAnimationFrame(() => {
      const current = useEditorStore.getState().document;

      if (!current) {
        return;
      }

      const thumbnails: Record<string, LayerThumbnail> = {};

      for (const layer of current.layers) {
        const layerThumb = layer.type === 'raster' ? compositor.captureLayerThumbnail(layer) : null;
        const maskThumb = layer.hasMask ? compositor.captureLayerThumbnail(layer, true) : null;
        thumbnails[layer.id] = {
          layer: layerThumb ?? undefined,
          mask: maskThumb ?? undefined,
        };
      }

      setLayerThumbnails(thumbnails);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [thumbnailDocumentId, thumbnailDocumentRevision, setLayerThumbnails]);

  const showZoomReadout = useCallback((zoom: number) => {
    setZoomReadout(zoom);

    if (zoomReadoutTimeoutRef.current !== null) {
      window.clearTimeout(zoomReadoutTimeoutRef.current);
    }

    zoomReadoutTimeoutRef.current = window.setTimeout(() => setZoomReadout(null), 700);
  }, []);

  const stepViewportZoom = useCallback((direction: ZoomStepDirection) => {
    const nextZoom = nextZoomPercent(viewport.zoom, direction) / 100;
    zoomTo(nextZoom);
    showZoomReadout(nextZoom);
  }, [showZoomReadout, viewport.zoom, zoomTo]);

  const commitZoomDraft = useCallback(() => {
    if (skipZoomCommitRef.current) {
      skipZoomCommitRef.current = false;
      setZoomDraft(null);
      return;
    }

    if (!document) {
      setZoomDraft(null);
      return;
    }

    const nextPercent = parseZoomPercentInput(zoomDraft ?? currentZoomPercent);

    setZoomDraft(null);

    if (nextPercent === null) {
      return;
    }

    const nextZoom = nextPercent / 100;
    zoomTo(nextZoom);
    showZoomReadout(nextZoom);
  }, [currentZoomPercent, document, showZoomReadout, zoomDraft, zoomTo]);

  const showToast = useCallback((message: string, tone: ToastTone = 'info', action?: ToastAction) => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    const notification: EditorNotification = { action, createdAt: Date.now(), id, message, tone };
    // Mirror error-tone toasts into the local diagnostic ring buffer so an
    // exported bug report carries the surfaced error text, not just uncaught
    // throws. Never records the info/success tones — those are not failures.
    if (tone === 'error') {
      recordDiagnostic({ kind: 'notification', message });
    }
    setToasts((current) => [...current, notification]);
    setNotificationHistory((current) => appendNotificationHistory(current, notification));
    const delay = notificationAutoDismissDelay(tone);

    if (delay !== null) {
      window.setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, delay);
    }
  }, []);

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

  const clearNotificationHistory = useCallback(() => {
    setNotificationHistory([]);
  }, []);

  const openNewDocumentSetup = useCallback(() => {
    const command = commandRegistry.getCommands().find((candidate) => candidate.id === NEW_DOCUMENT_COMMAND_ID);

    if (!command?.enabled) {
      showToast('New Document setup is still starting. Use File > New to continue.', 'info');
      return;
    }

    const run = () => {
      try {
        void Promise.resolve(command.run()).catch((error: unknown) => {
          showToast(errorMessage(error, 'Could not open New Document setup.'), 'error', {
            label: 'Try again',
            run,
          });
        });
      } catch (error) {
        showToast(errorMessage(error, 'Could not open New Document setup.'), 'error', {
          label: 'Try again',
          run,
        });
      }
    };

    run();
  }, [commandRegistry, showToast]);

  const beginInlineTextEdit = useCallback((layer: Layer) => {
    if (!layer.text || layer.locked) {
      return false;
    }

    const sourceSize = layerSourceSize(layer);
    const selection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
    const bounds = selection.bounds ?? {
      x: Math.max(0, layer.text.x),
      y: Math.max(0, layer.text.y),
      w: Math.min(sourceSize.w, Math.max(160, layer.text.fontSize * 6)),
      h: Math.min(sourceSize.h, Math.max(48, layer.text.fontSize * layer.text.lineHeight * 2)),
    };
    useEditorStore.getState().setActiveLayer(layer.id);
    setLayerPicker(null);
    setInlineTextEdit({
      bounds,
      draft: layer.text.content,
      layerId: layer.id,
      original: layer.text.content,
    });
    window.requestAnimationFrame(() => {
      inlineTextAreaRef.current?.focus({ preventScroll: true });
      inlineTextAreaRef.current?.select();
    });
    return true;
  }, []);

  const cancelInlineTextEdit = useCallback(() => {
    setInlineTextEdit(null);
  }, []);

  const commitInlineTextEdit = useCallback(() => {
    const edit = inlineTextEdit;

    if (!edit) {
      return;
    }

    const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.id === edit.layerId) ?? null;
    setInlineTextEdit(null);

    if (!layer?.text || layer.locked || edit.draft === edit.original) {
      return;
    }

    useEditorStore.getState().setTextContent(edit.layerId, { content: edit.draft });
    showToast('Updated ' + layer.name, 'success');
  }, [inlineTextEdit, showToast]);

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
  }, []);

  const setLoadedDocument = useCallback(
    (
      nextDocument: NonNullable<typeof document>,
      options?: {
        dirty?: boolean;
        savedProjectName?: string | null;
        startContext?: 'blank-canvas' | null;
        transitionToken?: DocumentTransitionToken;
      },
    ) => {
      setDocument(nextDocument, options);
      dirtyRef.current = true;
    },
    [setDocument],
  );

  const openImage = useCallback(
    async (
      file: File,
      mode: FilePickerMode = 'open',
      options: OpenImageFileOptions = {},
      transitionToken?: DocumentTransitionToken,
    ) => {
      const compositor = compositorRef.current;

      if (!compositor || isPhotoshopFileCandidate(file) || !isSupportedImageFile(file)) {
        return;
      }

      if (mode === 'open') {
        const confirmed = options.confirmDiscard === false ? true : await confirmDiscardIfNeeded();

        if (!confirmed) {
          return;
        }

        const { document: nextDocument, warning } = await decodeToDocument(
          file,
          compositor.resources,
          (layerId, source) => {
            compositor.uploadImageToLayer(layerId, source);
          },
          {
            maxTextureSize: compositor.caps.maxTextureSize,
            preserveExistingResources: tabTransitionRef.current,
          },
        );
        try {
          setLoadedDocument(nextDocument, {
            dirty: false,
            savedProjectName: null,
            transitionToken,
          });
        } catch (error) {
          for (const layer of nextDocument.layers) {
            compositor.disposeLayerResource(layer.id);
          }
          throw error;
        }
        if (options.recordRecent !== false) {
          rememberRecentFile(file.name, 'image');
          captureRecentAssetRef.current(file.name, 'image');
        }

        if (warning) {
          showToast(warning, 'info');
        }

        return;
      }

      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        await openImage(file, 'open', options, transitionToken);
        return;
      }
      if (sourceDocumentEditIsActive()) {
        throw new Error('Finish or cancel the active edit before placing an image.');
      }
      const documentWitness = {
        document: currentDocument,
        id: currentDocument.id,
        revision: currentDocument.revision,
      };

      const { layer, warning } = await decodeToLayer(
        file,
        compositor.resources,
        (layerId, source) => {
          compositor.uploadImageToLayer(layerId, source);
        },
        {
          x: Math.round((currentDocument.width - Math.min(currentDocument.width, compositor.caps.maxTextureSize)) * 0.5),
          y: Math.round((currentDocument.height - Math.min(currentDocument.height, compositor.caps.maxTextureSize)) * 0.5),
        },
        { maxTextureSize: compositor.caps.maxTextureSize },
      );
      if (sourceDocumentEditIsActive()) {
        compositor.disposeLayerResource(layer.id);
        throw new Error('Finish or cancel the active edit before placing an image.');
      }
      const liveDocument = useEditorStore.getState().document;
      if (
        liveDocument !== documentWitness.document ||
        liveDocument.id !== documentWitness.id ||
        liveDocument.revision !== documentWitness.revision
      ) {
        compositor.disposeLayerResource(layer.id);
        throw new Error('The document changed while the image was being placed. Try again.');
      }
      const activeIndex = currentDocument.layers.findIndex((candidate) => candidate.id === currentDocument.activeLayerId);
      const insertIndex = activeIndex >= 0 ? activeIndex + 1 : currentDocument.layers.length;
      const layers = [...currentDocument.layers];
      layers.splice(insertIndex, 0, {
        ...layer,
        offset: {
          x: Math.round((currentDocument.width - layer.size.w) * 0.5),
          y: Math.round((currentDocument.height - layer.size.h) * 0.5),
        },
      });
      try {
        commitDocumentChange(
          'Place image',
          currentDocument,
          replaceLayers(currentDocument, layers, layer.id),
          { consumesFreshCanvas: true },
        );
      } catch (error) {
        compositor.disposeLayerResource(layer.id);
        throw error;
      }
      if (options.recordRecent !== false) {
        rememberRecentFile(file.name, 'image');
        captureRecentAssetRef.current(file.name, 'image');
      }

      if (warning) {
        showToast(warning, 'info');
      }
    },
    [commitDocumentChange, confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast, sourceDocumentEditIsActive],
  );

  const openProject = useCallback(
    async (file: File, runtimeOptions: OpenProjectRuntimeOptions = {}) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const project = await parseGimpshopProject(file);
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(project.document);
      const layerAssets = new Map(project.manifest.layers.map((layer) => [layer.id, layer]));
      const loadedLayers: LoadedProjectLayer[] = [];
      let selection: Selection | null = null;

      try {
        for (const layer of runtimeProject.document.layers) {
          if (layer.type !== 'raster' && !layer.hasMask) {
            continue;
          }

          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const manifestLayer = sourceLayerId ? layerAssets.get(sourceLayerId) : undefined;
          const asset = manifestLayer?.rasterAsset;
          let bitmap = layer.type === 'raster' && asset
            ? await createImageBitmap(projectAssetBlob(project, asset), {
                colorSpaceConversion: 'none',
                imageOrientation: 'from-image',
                premultiplyAlpha: 'none',
              })
            : null;

          try {
            const sourceSize = layerSourceSize(layer);

            if (bitmap) {
              assertLayerAssetFitsTextureLimit(layer, bitmap, compositor.caps.maxTextureSize);

              if (bitmap.width !== sourceSize.w || bitmap.height !== sourceSize.h) {
                throw new Error(`Project layer "${layer.name}" source dimensions do not match its pixel asset.`);
              }
            }

            const maskAsset = manifestLayer?.maskAsset;
            const maskImage = layer.hasMask && maskAsset
              ? await decodeBlobToImageData(projectAssetBlob(project, maskAsset))
              : null;

            if (maskImage) {
              assertLayerAssetFitsTextureLimit(layer, maskImage, compositor.caps.maxTextureSize, 'mask');

              if (maskImage.width !== sourceSize.w || maskImage.height !== sourceSize.h) {
                throw new Error(`Project mask "${layer.name}" source dimensions do not match its layer.`);
              }
            }

            loadedLayers.push({
              layer,
              bitmap,
              mask: maskImage
                ? {
                    width: maskImage.width,
                    height: maskImage.height,
                    data: imageDataToMask(maskImage),
                  }
                : null,
            });
            bitmap = null;
          } finally {
            bitmap?.close();
          }
        }

        const selectionManifest = project.manifest.document.selection;

        if (selectionManifest) {
          const selectionLimitError = textureLimitError(
            selectionManifest,
            compositor.caps.maxTextureSize,
            'Project selection mask',
          );

          if (selectionLimitError) {
            throw new Error(selectionLimitError);
          }
        }

        selection = selectionManifest
          ? createSelectionFromMask(
              selectionManifest.width,
              selectionManifest.height,
              imageDataToMask(await decodeBlobToImageData(projectAssetBlob(project, selectionManifest.asset))),
              selectionManifest.feather,
            )
          : null;
      } catch (error) {
        closeLoadedProjectLayers(loadedLayers);
        throw error;
      }

      const createdResourceIds = new Set<string>();

      try {
        if (!tabTransitionRef.current) {
          compositor.resources.disposeAll();
        }

        for (const loadedLayer of loadedLayers) {
          createdResourceIds.add(loadedLayer.layer.id);
          compositor.resources.createLayerSourceTexture(loadedLayer.layer);

          if (loadedLayer.bitmap) {
            compositor.uploadImageToLayer(loadedLayer.layer.id, loadedLayer.bitmap);
          } else {
            compositor.clearLayer(loadedLayer.layer.id, [0, 0, 0, 0]);
          }

          if (loadedLayer.mask) {
            compositor.resources.uploadMaskData(
              loadedLayer.layer.id,
              loadedLayer.mask.width,
              loadedLayer.mask.height,
              loadedLayer.mask.data,
            );
          }
        }

        setLoadedDocument(
          { ...runtimeProject.document, selection },
          {
            dirty: runtimeOptions.dirty ?? false,
            savedProjectName: runtimeOptions.savedProjectName === undefined
              ? file.name
              : runtimeOptions.savedProjectName,
            startContext: runtimeOptions.startContext ?? null,
            transitionToken: runtimeOptions.transitionToken,
          },
        );
        setViewport(project.viewport);

        if (runtimeOptions.rememberRecent !== false) {
          rememberRecentFile(file.name, 'project');
          captureRecentAssetRef.current(file.name, 'project');
        }

        if (runtimeOptions.announce !== false) {
          showToast('Opened ' + file.name, 'success');
        }
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      } finally {
        closeLoadedProjectLayers(loadedLayers);
      }
    },
    [confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, setViewport, showToast],
  );

  const openOpenRaster = useCallback(
    async (file: File, transitionToken?: DocumentTransitionToken) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const project = await parseOpenRasterFile(file);
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const runtimeProject = remapImportedProjectIds(project.document);
      const loadedLayers: LoadedProjectLayer[] = [];

      try {
        for (const layer of runtimeProject.document.layers) {
          if (layer.type !== 'raster') {
            continue;
          }

          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

          if (!asset) {
            throw new Error(`OpenRaster layer "${layer.name}" is missing its source asset.`);
          }

          const bytes = project.files[asset];

          if (!bytes) {
            throw new Error(`OpenRaster asset "${asset}" is missing.`);
          }

          const bitmap = await decodeBlobToSrgbBitmap(
            new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/png' }),
          );
          const sourceSize = layerSourceSize(layer);
          assertLayerAssetFitsTextureLimit(layer, bitmap, compositor.caps.maxTextureSize);

          if (bitmap.width !== sourceSize.w || bitmap.height !== sourceSize.h) {
            bitmap.close();
            throw new Error(`OpenRaster layer "${layer.name}" source dimensions do not match its pixel asset.`);
          }

          loadedLayers.push({ layer, bitmap, mask: null });
        }
      } catch (error) {
        closeLoadedProjectLayers(loadedLayers);
        throw error;
      }

      const createdResourceIds = new Set<string>();

      try {
        if (!tabTransitionRef.current) {
          compositor.resources.disposeAll();
        }

        for (const loadedLayer of loadedLayers) {
          createdResourceIds.add(loadedLayer.layer.id);
          compositor.resources.createLayerSourceTexture(loadedLayer.layer);

          if (loadedLayer.bitmap) {
            compositor.uploadImageToLayer(loadedLayer.layer.id, loadedLayer.bitmap);
          }
        }

        setLoadedDocument(runtimeProject.document, { dirty: false, savedProjectName: null, transitionToken });
        rememberRecentFile(file.name, 'project');
        captureRecentAssetRef.current(file.name, 'project');
        const warningSummary = openRasterWarningSummary(project.warnings);
        showToast(
          warningSummary ? `Opened ${file.name} · ${warningSummary}` : `Opened ${file.name}`,
          warningSummary ? 'info' : 'success',
        );
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      } finally {
        closeLoadedProjectLayers(loadedLayers);
      }
    },
    [confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast],
  );

  const openPhotoshop = useCallback(
    async (file: File, transitionToken?: DocumentTransitionToken) => {
      const compositor = compositorRef.current;

      if (!compositor || !isPhotoshopFileCandidate(file)) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const photoshop = await import('@/lib/project/photoshop');

      if (file.size > photoshop.MAX_PHOTOSHOP_FILE_BYTES) {
        throw new Error('PSD file exceeds the 512MB browser import limit.');
      }

      const content = await file.arrayBuffer();
      const sourceProvenancePromise = createRasterSourceProvenance(file, 'open', content);
      const project = photoshop.parsePhotoshopBuffer(new Uint8Array(content), { sourceName: file.name });
      assertDocumentFitsTextureLimit(project.document, compositor.caps.maxTextureSize);
      const sourceProvenance = await sourceProvenancePromise;

      const sourceDocument: EditorDocument = {
        ...project.document,
        layers: project.document.layers.map((layer) => (
          layer.type === 'raster' ? { ...layer, sourceProvenance } : layer
        )),
      };
      const runtimeProject = remapImportedProjectIds(sourceDocument);
      const nextDocument = runtimeProject.document;

      for (const layer of nextDocument.layers) {
        if (layer.type !== 'raster') {
          continue;
        }

        const sourceSize = layerSourceSize(layer);
        const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
        const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

        if (!asset) {
          throw new Error(`PSD layer "${layer.name}" is missing its decoded pixel asset.`);
        }

        assertLayerAssetFitsTextureLimit(layer, asset, compositor.caps.maxTextureSize);

        if (asset.width !== sourceSize.w || asset.height !== sourceSize.h) {
          throw new Error(`PSD layer "${layer.name}" source dimensions do not match its decoded pixels.`);
        }

        const mask = sourceLayerId ? project.maskAssets[sourceLayerId] : undefined;

        if (mask && (mask.width !== sourceSize.w || mask.height !== sourceSize.h)) {
          throw new Error(`PSD mask "${layer.name}" source dimensions do not match its layer.`);
        }

        if (mask) {
          assertLayerAssetFitsTextureLimit(layer, mask, compositor.caps.maxTextureSize, 'mask');
        }
      }

      if (!tabTransitionRef.current) {
        compositor.resources.disposeAll();
      }

      const createdResourceIds = new Set<string>();

      try {
        for (const layer of nextDocument.layers) {
          if (layer.type !== 'raster') {
            continue;
          }

          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const asset = sourceLayerId ? project.layerAssets[sourceLayerId] : undefined;

          if (!asset) {
            continue;
          }

          createdResourceIds.add(layer.id);
          compositor.uploadPixelsToLayer(layer.id, asset.width, asset.height, asset.data);
          const mask = sourceLayerId ? project.maskAssets[sourceLayerId] : undefined;

          if (mask) {
            compositor.resources.uploadMaskData(layer.id, mask.width, mask.height, mask.data);
          }
        }

        setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null, transitionToken });
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      }
      rememberRecentFile(file.name, 'project');
      captureRecentAssetRef.current(file.name, 'project');
      const warningSummary = photoshop.photoshopWarningSummary(project.warnings);
      showToast(
        warningSummary ? `Opened ${file.name} · ${warningSummary}` : `Opened ${file.name}`,
        warningSummary ? 'info' : 'success',
      );
    },
    [confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast],
  );

  const createNewDocument = useCallback(
    async ({ width, height, dpi, fill }: NewDocumentRequest, transitionToken?: DocumentTransitionToken) => {
      const compositor = compositorRef.current;

      if (!compositor) {
        return;
      }

      const confirmed = await confirmDiscardIfNeeded();

      if (!confirmed) {
        return;
      }

      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (
        !Number.isFinite(safeWidth) ||
        !Number.isFinite(safeHeight) ||
        safeWidth > compositor.caps.maxTextureSize ||
        safeHeight > compositor.caps.maxTextureSize
      ) {
        showToast(`Canvas size must be between 1 and ${compositor.caps.maxTextureSize}px per side.`, 'error');
        return;
      }

      const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight });
      const nextDocument = createDocument({
        name: 'Untitled',
        width: safeWidth,
        height: safeHeight,
        dpi: Math.max(1, Math.round(dpi)),
        layers: [layer],
        activeLayerId: layer.id,
      });
      const fillColor = fill === 'white'
        ? [1, 1, 1, 1] as const
        : fill === 'foreground'
          ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().foregroundColor))
          : fill === 'background'
            ? rgbaToLinearTuple(hexToRgba(useEditorStore.getState().backgroundColor))
            : [0, 0, 0, 0] as const;

      if (!tabTransitionRef.current) {
        compositor.resources.disposeAll();
      }
      compositor.resources.createLayerTexture(layer.id, safeWidth, safeHeight);
      compositor.clearLayer(layer.id, fillColor);
      setLoadedDocument(nextDocument, {
        dirty: true,
        savedProjectName: null,
        startContext: 'blank-canvas',
        transitionToken,
      });
      showToast('Created new document', 'success');
    },
    [confirmDiscardIfNeeded, setLoadedDocument, showToast],
  );

  const createSample = useCallback(async (transitionToken?: DocumentTransitionToken) => {
    const compositor = compositorRef.current;

    if (!compositor) {
      return false;
    }

    const confirmed = await confirmDiscardIfNeeded();

    if (!confirmed) {
      return false;
    }

    if (!tabTransitionRef.current) {
      compositor.resources.disposeAll();
    }
    const nextDocument = await createSampleDocument(compositor.resources, (layerId, source) => {
      compositor.uploadImageToLayer(layerId, source);
    });
    setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null, transitionToken });
    showToast('Opened layered sample project', 'success');
    return true;
  }, [confirmDiscardIfNeeded, setLoadedDocument, showToast]);

  const syncLiveDocumentTab = useCallback((tabId: string) => {
    const session = useEditorStore.getState().captureDocumentSession();
    const currentTab = documentTabsRef.current.find((tab) => tab.id === tabId);

    if (!currentTab) return;

    const nextTab = session.document
      ? {
          ...currentTab,
          title: documentTabTitle(session.document.name, session.savedProjectName),
          kind: 'document' as const,
          dirty: session.dirty,
          memoryBytes: estimateDocumentSessionBytes(session),
          session,
        }
      : createEmptyDocumentTab(tabId);
    commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? nextTab : tab), tabId);
  }, [commitDocumentTabState]);

  const captureLiveDocumentTab = useCallback((tabId: string): DocumentTabSession => {
    const currentTab = documentTabsRef.current.find((tab) => tab.id === tabId);

    if (!currentTab) throw new Error('The current document tab is no longer available.');

    const session = useEditorStore.getState().captureDocumentSession();

    if (!session.document) {
      const empty = createEmptyDocumentTab(tabId);
      commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? empty : tab), tabId);
      return empty;
    }

    const memoryBytes = estimateDocumentSessionBytes(session);
    const capacityError = documentTabSessionCapacityError(documentTabsRef.current, memoryBytes, tabId);

    if (capacityError) throw new Error(capacityError);

    const captured: DocumentTabSession = {
      ...currentTab,
      title: documentTabTitle(session.document.name, session.savedProjectName),
      kind: 'document',
      dirty: session.dirty,
      memoryBytes,
      session,
    };
    commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === tabId ? captured : tab), tabId);
    return captured;
  }, [commitDocumentTabState]);

  const restoreLiveDocumentTab = useCallback((
    tab: DocumentTabSession,
    transitionToken?: DocumentTransitionToken,
  ) => {
    if (!tab.session) {
      setDocument(null, { transitionToken });
      return;
    }

    useEditorStore.getState().restoreDocumentSession(tab.session, undefined, transitionToken);
    compositorRef.current?.invalidate();
    dirtyRef.current = true;
  }, [setDocument]);

  const runAsNewDocumentTab = useCallback(async (
    suggestedTitle: string,
    operation: (transitionToken: DocumentTransitionToken) => Promise<unknown>,
    options: {
      retainBusyOnSuccess?: boolean;
      executionGateAlreadyOwned?: boolean;
      /** A transient automation lease keeps this token through isolation setup. */
      transitionToken?: DocumentTransitionToken;
    } = {},
  ): Promise<boolean> => {
    if (tabOperationBusyRef.current) {
      showToast('Another document tab is still loading.', 'info');
      return false;
    }
    if (sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)) {
      showToast('Finish the active raster edit before changing document tabs.', 'info');
      return false;
    }
    if (sourceDocumentDraftIsActive()) {
      showToast('Finish or cancel the active edit before changing document tabs.', 'info');
      return false;
    }

    const transition = async (): Promise<boolean> => {
      // The Web Lock may have queued behind automation. Re-check the local
      // fences only after it is acquired, before taking a source snapshot.
      if (tabOperationBusyRef.current) {
        showToast('Another document tab is still loading.', 'info');
        return false;
      }
      if (sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)) {
        showToast('Finish the active raster edit before changing document tabs.', 'info');
        return false;
      }
      if (sourceDocumentDraftIsActive()) {
        showToast('Finish or cancel the active edit before changing document tabs.', 'info');
        return false;
      }
      // The token must exist before reading/capturing the source document. A
      // concurrent tab can otherwise mutate the session while a loader awaits.
      const transitionToken = options.transitionToken ?? useEditorStore.getState().acquireDocumentTransition();
      let tokenActive = options.transitionToken === undefined;
      const previousTabId = activeDocumentTabIdRef.current;
      const previousTab = documentTabsRef.current.find((tab) => tab.id === previousTabId);
      const documentBefore = useEditorStore.getState().document;
      const reuseEmptyTab = !documentBefore && previousTab?.kind === 'empty';

      if (!previousTab) {
        if (tokenActive) useEditorStore.getState().releaseDocumentTransition(transitionToken);
        return false;
      }

      if (!reuseEmptyTab && !hasDocumentTabCapacity(documentTabsRef.current)) {
        if (tokenActive) useEditorStore.getState().releaseDocumentTransition(transitionToken);
        showToast(documentTabLimitMessage(), 'error');
        return false;
      }

      tabOperationBusyRef.current = true;
      publishDocumentTabsBusyToEditorChrome(true);
      tabTransitionRef.current = true;
      setDocumentTabsBusy(true);
      let nextTabId = previousTabId;
      let addedTab = false;
      let operationSucceeded = false;

      try {
      if (documentBefore) {
        captureLiveDocumentTab(previousTabId);
      }

      if (reuseEmptyTab) {
        const pendingTab = { ...createEmptyDocumentTab(previousTabId), title: suggestedTitle || 'Untitled' };
        commitDocumentTabState(
          documentTabsRef.current.map((tab) => tab.id === previousTabId ? pendingTab : tab),
          previousTabId,
        );
      } else {
        nextTabId = createId('document-tab');
        addedTab = true;
        commitDocumentTabState(
          [...documentTabsRef.current, { ...createEmptyDocumentTab(nextTabId), title: suggestedTitle || 'Untitled' }],
          nextTabId,
        );
      }

      await operation(transitionToken);
      const documentAfter = useEditorStore.getState().document;

      if (!documentAfter || documentAfter === documentBefore) {
        throw new Error('The new document was not created or opened.');
      }

      captureLiveDocumentTab(nextTabId);
      // Every document-opening path funnels through here (file/project open,
      // drag-drop, sample + tours, quick canvas, New Document, recents, bridge
      // openProjectDocument, session recovery), so leaving the hub once on success
      // covers them all. The guard in setHubOpen is satisfied now that a live
      // document exists.
      setHubOpen(false);
      operationSucceeded = true;
      return true;
    } catch (error) {
      if (addedTab) {
        const failedSession = useEditorStore.getState().captureDocumentSession();
        const previousLiveTab = documentTabsRef.current.find((tab) => tab.id === previousTabId);
        if (failedSession.document && failedSession.document !== documentBefore) {
          useEditorStore.getState().disposeDocumentSession(failedSession);
        }
        commitDocumentTabState(
          documentTabsRef.current.filter((tab) => tab.id !== nextTabId),
          previousTabId,
        );

        if (previousLiveTab) {
          restoreLiveDocumentTab(previousLiveTab, transitionToken);
        }
      } else if (!documentBefore) {
        compositorRef.current?.resources.disposeAll();
        setDocument(null, { transitionToken });
        commitDocumentTabState([createEmptyDocumentTab(previousTabId)], previousTabId);
      }

      showToast(errorMessage(error, 'The document tab could not be opened.'), 'error');
      return false;
      } finally {
        if (tokenActive) {
          useEditorStore.getState().releaseDocumentTransition(transitionToken);
          tokenActive = false;
        }
        if (!operationSucceeded || !options.retainBusyOnSuccess) {
          tabTransitionRef.current = false;
          tabOperationBusyRef.current = false;
          publishDocumentTabsBusyToEditorChrome(false);
          setDocumentTabsBusy(false);
        }
      }
    };

    if (options.executionGateAlreadyOwned) {
      return transition();
    }

    const capability = automationExecutionGate.getCapability();
    if (!capability.available && capability.reason !== 'web-locks-rejected') {
      return transition();
    }

    try {
      return await automationExecutionGate.runExclusive(transition);
    } catch (error) {
      // A lock advertised at capability-check time but rejected at acquisition
      // is a fail-closed condition: never retry the transition unlocked.
      showToast(errorMessage(error, 'The document tab could not be opened.'), 'error');
      return false;
    }
  }, [captureLiveDocumentTab, commitDocumentTabState, restoreLiveDocumentTab, setDocument, setHubOpen, showToast, sourceDocumentDraftIsActive]);

  const openImageInDocumentTab = useCallback(async (
    file: File,
    mode: FilePickerMode = 'open',
    options: OpenImageFileOptions = {},
    retainBusyOnSuccess = false,
    transitionToken?: DocumentTransitionToken,
  ) => {
    if (mode === 'place' && useEditorStore.getState().document) {
      const placeImage = async () => {
        if (!useEditorStore.getState().document) {
          throw new Error('Open or create a document before placing an image.');
        }
        await openImage(file, 'place', options);
      };
      if (options.executionGateAlreadyOwned) {
        await placeImage();
        return;
      }
      const capability = automationExecutionGate.getCapability();
      if (!capability.available && capability.reason !== 'web-locks-rejected') {
        await placeImage();
        return;
      }
      await automationExecutionGate.runExclusive(placeImage);
      return;
    }

    const opened = await runAsNewDocumentTab(
      file.name.replace(/\.[^.]+$/, '') || 'Image',
      async (transitionToken) => {
        await openImage(
          file,
          'open',
          { ...options, confirmDiscard: false },
          transitionToken,
        );
      },
      {
        retainBusyOnSuccess,
        executionGateAlreadyOwned: options.executionGateAlreadyOwned,
        transitionToken,
      },
    );

    if (!opened) {
      throw new Error('The image could not be opened into a document tab.');
    }
  }, [openImage, runAsNewDocumentTab]);

  const withTransientImageDocument = useCallback(async <T,>(
    file: File,
    callback: (lease: AutomationTransientDocumentLease) => Promise<T>,
    options: { isolateDocument?: boolean } = {},
  ): Promise<T> => {
    if (tabOperationBusyRef.current) {
      throw new Error('Another document tab is still loading.');
    }
    if (deferHeavyWorkRef.current.size > 0) {
      throw new Error('Wait for the current canvas operation before opening a transient automation document.');
    }
    // Inline text owns an uncommitted user draft outside editor-store history.
    // A transient tab change must neither commit it nor discard it implicitly.
    if (inlineTextEditRef.current) {
      throw new Error('Finish or cancel the active text edit before opening a transient automation document.');
    }
    const sourceState = useEditorStore.getState();
    // Fail before opening a tab. Every transient run owns an exact-object
    // store capability, so opening first would create a disposable document we
    // could not safely acquire/restore under an existing lease.
    if (sourceState.automationDocumentIsolationActive) {
      throw new Error('Another automation variant is still restoring the active document.');
    }
    if (
      sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)
      || sourceDocumentDraftBlocksTransientDocument({
        move: moveRef.current !== null,
        transform: interactionRef.current?.type === 'transform',
        opacityDraft: sourceState.opacityDraft !== null,
        effectDraft: sourceState.effectDraft !== null,
      })
    ) {
      throw new Error('Finish the active raster edit before opening a transient automation document.');
    }

    const transitionToken = sourceState.acquireDocumentTransition();
    let transitionActive = true;
    const sourceTabId = activeDocumentTabIdRef.current;
    const sourceTab = documentTabsRef.current.find((tab) => tab.id === sourceTabId);

    if (!sourceTab) {
      sourceState.releaseDocumentTransition(transitionToken);
      throw new Error('The current document tab is unavailable.');
    }

    const sourceDocumentId = useEditorStore.getState().document?.id ?? null;
    const sourceHubOpen = useEditorStore.getState().hubOpen;
    const sourceSession = useEditorStore.getState().captureDocumentSession();

    try {
      await openImageInDocumentTab(
        file,
        'open',
        { recordRecent: false, executionGateAlreadyOwned: true },
        true,
        transitionToken,
      );
    } catch (error) {
      sourceState.releaseDocumentTransition(transitionToken);
      transitionActive = false;
      throw error;
    }
    const tabId = activeDocumentTabIdRef.current;
    const openedDocument = useEditorStore.getState().document;
    const reusedSourceTab = tabId === sourceTabId;

    if (!openedDocument || !documentTabsRef.current.some((tab) => tab.id === tabId)) {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      publishDocumentTabsBusyToEditorChrome(false);
      setDocumentTabsBusy(false);
      sourceState.releaseDocumentTransition(transitionToken);
      transitionActive = false;
      throw new Error('The image could not be opened into a document tab.');
    }

    // From this point every exit is owned by this unwind boundary.  It starts
    // before refs, capability acquisition, and the callback so a synchronous
    // subscriber failure cannot strand the transient tab or busy affordance.
    tabOperationBusyRef.current = true;
    publishDocumentTabsBusyToEditorChrome(true);
    tabTransitionRef.current = true;
    setDocumentTabsBusy(true);
    const leaseId = createId('automation-lease');
    let leaseActive = true;
    let isolationToken: DocumentIsolationToken | null = null;
    const cleanupErrors: unknown[] = [];
    let restorationPublished = false;
    const assertActive = () => {
      const active = useEditorStore.getState().document;

      if (
        !leaseActive
        || activeDocumentTabIdRef.current !== tabId
        || !isolationToken
        || !active
        || !useEditorStore.getState().automationDocumentIsolationActive
        || !useEditorStore.getState().isolationOwnsDocument(isolationToken, active)
      ) {
        throw new Error('Automation lost its leased document tab.');
      }
    };
    const mutationAuthority = Object.freeze({
      get isolationToken(): DocumentIsolationToken {
        if (!isolationToken) throw new Error('Automation mutation authority is unavailable.');
        return isolationToken;
      },
      assertActive,
    });
    const lease = Object.freeze({
      documentId: openedDocument.id,
      leaseId,
      sourceDocumentId,
      sourceTabId,
      tabId,
      assertActive,
      mutationAuthority,
    });
    let result: T | undefined;
    let workError: unknown;

    try {
      activeSpatialContentAwareFillLeaseRef.current = lease;
      isolationToken = useEditorStore.getState().acquireDocumentIsolation(openedDocument.id, {
        mode: options.isolateDocument ? 'strict' : 'permissive',
      });
      activeSpatialDocumentIsolationRef.current = { lease, token: isolationToken };
      sourceState.releaseDocumentTransition(transitionToken);
      transitionActive = false;
      if (deferHeavyWorkRef.current.size > 0) {
        throw new Error('Canvas work started while the transient document was opening.');
      }
      lease.assertActive();
      result = await callback(lease);
      lease.assertActive();
    } catch (error) {
      workError = error;
    } finally {
      // Each phase runs independently.  A bad resource disposer must not keep
      // the source session, tab bookkeeping, capability, or UI busy reset from
      // running; a caller receives every failure after the best-effort unwind.
      try {
        if (activeSpatialContentAwareFillLeaseRef.current === lease) {
          activeSpatialContentAwareFillLeaseRef.current = null;
        }
        if (activeSpatialDocumentIsolationRef.current?.lease === lease) {
          activeSpatialDocumentIsolationRef.current = null;
        }
      } catch (error) {
        cleanupErrors.push(error);
      }
      leaseActive = false;
      let live: EditorDocumentSession | null = null;
      let leasedTab: DocumentTabSession | undefined;
      let originalTab: DocumentTabSession | undefined;
      try {
        live = useEditorStore.getState().captureDocumentSession();
        leasedTab = documentTabsRef.current.find((tab) => tab.id === tabId);
        originalTab = documentTabsRef.current.find((tab) => tab.id === sourceTabId);
      } catch (error) {
        cleanupErrors.push(error);
      }

      const leasedIsActive = activeDocumentTabIdRef.current === tabId;
      const liveIsExactLease = leasedIsActive
        && liveSessionIsTransientDocument(live?.document?.id, openedDocument.id)
        && live?.document !== null
        && live !== null
        && isolationToken !== null
        && useEditorStore.getState().isolationOwnsDocument(isolationToken, live.document);
      const liveIsForeignOnLeaseTab = leasedIsActive && live?.document !== null && !liveIsExactLease;

      let mayClearRecovery = false;
      if (liveIsForeignOnLeaseTab) {
        // Never overwrite a same-tab document that appeared while the lease was
        // active.  It is an integrity failure, but the newer user/foreign state
        // remains visible and intact for recovery.
        cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the leased document.'));
        try {
          // Preserve the foreign live document and make its tab metadata match
          // it, rather than leaving stale transient title/session references.
          syncLiveDocumentTab(tabId);
        } catch (error) {
          cleanupErrors.push(error);
        }
        // Do not dispose the last owned session here: a same-ID foreign clone
        // may share layer/resource ids. Retain those resources until reload.
      } else if (liveIsExactLease && live) {
        let sourcePublished = false;
        try {
          // Restore the source before disposing the owned transient session so
          // the old source resources/history are never torn down by accident.
          if (!isolationToken) throw new Error('Automation isolation capability is unavailable during restore.');
          useEditorStore.getState().restoreDocumentSession(
            sourceSession,
            isolationToken,
            transitionActive ? transitionToken : undefined,
          );
        } catch (error) {
          cleanupErrors.push(error);
        }
        try {
          const restored = useEditorStore.getState().captureDocumentSession();
          sourcePublished = editorDocumentSessionsEqual(restored, sourceSession);
        } catch (error) {
          cleanupErrors.push(error);
        }

        if (!sourcePublished) {
          cleanupErrors.push(new Error('Automation isolation integrity check failed while publishing the source session.'));
        } else {
          try {
            compositorRef.current?.invalidate();
            dirtyRef.current = true;
            if (reusedSourceTab) {
              syncLiveDocumentTab(tabId);
            } else if (originalTab) {
              commitDocumentTabState(documentTabsRef.current.filter((tab) => tab.id !== tabId), sourceTabId);
            } else {
              cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source tab.'));
            }
          } catch (error) {
            cleanupErrors.push(error);
          }
          try {
            setHubOpen(sourceDocumentId ? sourceHubOpen : true);
          } catch (error) {
            cleanupErrors.push(error);
          }
          try {
            const sourceTabPublished = activeDocumentTabIdRef.current === sourceTabId
              && documentTabsRef.current.some((tab) => tab.id === sourceTabId)
              && useEditorStore.getState().hubOpen === (sourceDocumentId ? sourceHubOpen : true);
            if (!sourceTabPublished) {
              cleanupErrors.push(new Error('Automation isolation integrity check failed while publishing the source tab.'));
            } else restorationPublished = true;
          } catch (error) {
            cleanupErrors.push(error);
          }
          mayClearRecovery = restorationPublished;
        }
      } else if (leasedTab && !leasedIsActive && !reusedSourceTab) {
        // We cannot prove the source tab/workspace was restored while another
        // tab is active. Keep the transient resources and quarantine rather
        // than disposing anything before the release proof.
        cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the inactive leased document.'));
      } else if (!liveIsForeignOnLeaseTab) {
        cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the leased document.'));
      }

      let releaseSucceeded = false;
      if (isolationToken && restorationPublished) {
        try {
          useEditorStore.getState().releaseDocumentIsolation(isolationToken, () => transientSourceRestorationHolds({
            currentSession: useEditorStore.getState().captureDocumentSession(), sourceSession,
            activeTabId: activeDocumentTabIdRef.current, sourceTabId,
            sourceTabPresent: documentTabsRef.current.some((tab) => tab.id === sourceTabId),
            hubOpen: useEditorStore.getState().hubOpen, expectedHubOpen: sourceDocumentId ? sourceHubOpen : true,
            automationDocumentIsolationActive: useEditorStore.getState().automationDocumentIsolationActive,
          }), () => useEditorStore.getState().disposeDocumentSession(live!));
          releaseSucceeded = true;
          if (activeSpatialContentAwareFillLeaseRef.current === lease) {
            activeSpatialContentAwareFillLeaseRef.current = null;
          }
          if (activeSpatialDocumentIsolationRef.current?.lease === lease) {
            activeSpatialDocumentIsolationRef.current = null;
          }
        } catch (error) {
          cleanupErrors.push(error);
        }
      } else if (isolationToken) {
        try {
          useEditorStore.getState().quarantineDocumentIsolation(isolationToken, 'restore-integrity-failed');
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      const checkpointDisposition = transientRecoveryCheckpointDisposition(
        releaseSucceeded ? 'succeeded' : 'failed',
      );
      if (mayClearRecovery && checkpointDisposition === 'clear-once') {
        try {
          void clearRecoverySession(tabId);
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      if (transitionActive) {
        try {
          sourceState.releaseDocumentTransition(transitionToken);
          transitionActive = false;
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      try {
        tabTransitionRef.current = false;
        tabOperationBusyRef.current = false;
        publishDocumentTabsBusyToEditorChrome(false);
        setDocumentTabsBusy(false);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }

    if (workError && cleanupErrors.length > 0) {
      throw new CleanupAggregateError([workError, ...cleanupErrors], 'Transient automation failed and cleanup was incomplete.');
    }
    if (workError) throw workError;
    if (cleanupErrors.length > 0) {
      throw new CleanupAggregateError(cleanupErrors, 'Transient automation cleanup was incomplete.');
    }
    return result as T;
  }, [commitDocumentTabState, openImageInDocumentTab, restoreLiveDocumentTab, setDocument, setHubOpen, syncLiveDocumentTab]);

  const withRevertedDocumentState = useCallback(async <T,>(
    callback: (lease: AutomationDocumentLease) => Promise<T>,
  ): Promise<T> => {
    if (tabOperationBusyRef.current) {
      throw new Error('Another document tab is still loading.');
    }

    const tabId = activeDocumentTabIdRef.current;
    const active = useEditorStore.getState().document;

    if (!active || !documentTabsRef.current.some((tab) => tab.id === tabId)) {
      throw new Error('Open or create a document before running an automation variant.');
    }

    tabOperationBusyRef.current = true;
    publishDocumentTabsBusyToEditorChrome(true);
    tabTransitionRef.current = true;
    setDocumentTabsBusy(true);
    const documentId = active.id;
    let leaseActive = true;
    const assertActive = () => {
      if (activeDocumentTabIdRef.current !== tabId || useEditorStore.getState().document?.id !== documentId) {
        throw new Error('Automation lost its source document tab.');
      }
      if (!leaseActive) throw new Error('Automation source branch has ended.');
    };

    try {
      return await useEditorStore.getState().withRevertedDocumentState(async () => {
        assertActive();
        const result = await callback({
          documentId,
          leaseId: createId('automation-variant'),
          sourceDocumentId: documentId,
          sourceTabId: tabId,
          tabId,
          assertActive,
        });
        assertActive();
        return result;
      });
    } finally {
      leaseActive = false;
      const sourceStillActive = activeDocumentTabIdRef.current === tabId
        && useEditorStore.getState().document?.id === documentId;

      if (sourceStillActive) {
        syncLiveDocumentTab(tabId);
      }
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      publishDocumentTabsBusyToEditorChrome(false);
      setDocumentTabsBusy(false);

      if (!sourceStillActive) {
        throw new Error('Automation lost its source document tab.');
      }
    }
  }, [syncLiveDocumentTab]);

  const openProjectInDocumentTab = useCallback(async (file: File, options: OpenImageFileOptions = {}) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.gimpshop)+$/i, '') || 'Project', async (transitionToken) => {
      await openProject(file, { transitionToken });
    }, { executionGateAlreadyOwned: options.executionGateAlreadyOwned });
  }, [openProject, runAsNewDocumentTab]);

  const openOpenRasterInDocumentTab = useCallback(async (file: File, options: OpenImageFileOptions = {}) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.ora)+$/i, '') || 'OpenRaster', async (transitionToken) => {
      await openOpenRaster(file, transitionToken);
    }, { executionGateAlreadyOwned: options.executionGateAlreadyOwned });
  }, [openOpenRaster, runAsNewDocumentTab]);

  const openPhotoshopInDocumentTab = useCallback(async (file: File, options: OpenImageFileOptions = {}) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.ps[db])+$/i, '') || 'Photoshop', async (transitionToken) => {
      await openPhotoshop(file, transitionToken);
    }, { executionGateAlreadyOwned: options.executionGateAlreadyOwned });
  }, [openPhotoshop, runAsNewDocumentTab]);

  const createNewDocumentInTab = useCallback(async (request: NewDocumentRequest) => {
    await runAsNewDocumentTab('Untitled', async (transitionToken) => {
      await createNewDocument(request, transitionToken);
    });
  }, [createNewDocument, runAsNewDocumentTab]);

  const createSampleInTab = useCallback(async (): Promise<boolean> => (
    runAsNewDocumentTab('Layered sample', async (transitionToken) => {
      await createSample(transitionToken);
    })
  ), [createSample, runAsNewDocumentTab]);

  const switchDocumentTab = useCallback(async (targetTabId: string) => {
    const currentTabId = activeDocumentTabIdRef.current;

    if (targetTabId === currentTabId || tabOperationBusyRef.current) {
      return;
    }
    if (sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)) {
      showToast('Finish the active raster edit before changing document tabs.', 'info');
      return;
    }
    if (sourceDocumentDraftIsActive()) {
      showToast('Finish or cancel the active edit before changing document tabs.', 'info');
      return;
    }

    const targetTab = documentTabsRef.current.find((tab) => tab.id === targetTabId);

    if (!targetTab) {
      showToast('That document tab is no longer open.', 'error');
      return;
    }

    tabOperationBusyRef.current = true;
    publishDocumentTabsBusyToEditorChrome(true);
    tabTransitionRef.current = true;
    setDocumentTabsBusy(true);

    try {
      captureLiveDocumentTab(currentTabId);
      commitDocumentTabState(documentTabsRef.current, targetTabId);
      restoreLiveDocumentTab(targetTab);
      syncLiveDocumentTab(targetTabId);
      showToast(`Switched to ${targetTab.title}`, 'info');
    } catch (error) {
      const currentTab = documentTabsRef.current.find((tab) => tab.id === currentTabId);
      commitDocumentTabState(documentTabsRef.current, currentTabId);

      if (currentTab) restoreLiveDocumentTab(currentTab);

      showToast(errorMessage(error, 'The document tab could not be switched.'), 'error');
    } finally {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      publishDocumentTabsBusyToEditorChrome(false);
      setDocumentTabsBusy(false);
    }
  }, [captureLiveDocumentTab, commitDocumentTabState, restoreLiveDocumentTab, showToast, sourceDocumentDraftIsActive, syncLiveDocumentTab]);

  const confirmCloseDocumentTab = useCallback(async (tab: DocumentTabSession): Promise<boolean> => {
    if (!tab.dirty) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      setCloseDocumentRequest({
        resolve: (confirmed) => {
          setCloseDocumentRequest(null);
          resolve(confirmed);
        },
        title: tab.title,
      });
    });
  }, []);

  const closeDocumentTab = useCallback(async (tabId: string) => {
    if (tabOperationBusyRef.current) {
      return;
    }
    if (sourceRasterEditSessionBlocksTransientDocument(strokeRef.current, cloneRef.current, liquifyRef.current)) {
      showToast('Finish the active raster edit before changing document tabs.', 'info');
      return;
    }
    if (sourceDocumentDraftIsActive()) {
      showToast('Finish or cancel the active edit before changing document tabs.', 'info');
      return;
    }

    const closingTab = documentTabsRef.current.find((tab) => tab.id === tabId);

    if (!closingTab || !(await confirmCloseDocumentTab(closingTab))) {
      return;
    }

    if (tabId !== activeDocumentTabIdRef.current) {
      if (closingTab.session) useEditorStore.getState().disposeDocumentSession(closingTab.session);
      void clearRecoverySession(tabId);
      commitDocumentTabState(documentTabsRef.current.filter((tab) => tab.id !== tabId));
      return;
    }

    const targetId = nextDocumentTabIdAfterClose(documentTabsRef.current, tabId);

    if (!targetId) {
      const live = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().disposeDocumentSession(live);
      setDocument(null);
      // Closing the last tab drops back to the Project Hub (document === null now
      // makes this unconditional, but set it explicitly to keep the intent local).
      setHubOpen(true);
      const emptyTab = createEmptyDocumentTab(createId('document-tab'));
      void clearRecoverySession(tabId);
      commitDocumentTabState([emptyTab], emptyTab.id);
      return;
    }

    const targetTab = documentTabsRef.current.find((tab) => tab.id === targetId);

    if (!targetTab) {
      return;
    }

    tabOperationBusyRef.current = true;
    publishDocumentTabsBusyToEditorChrome(true);
    tabTransitionRef.current = true;
    setDocumentTabsBusy(true);

    try {
      const live = useEditorStore.getState().captureDocumentSession();
      commitDocumentTabState(documentTabsRef.current, targetId);
      restoreLiveDocumentTab(targetTab);
      useEditorStore.getState().disposeDocumentSession(live);
      void clearRecoverySession(tabId);
      syncLiveDocumentTab(targetId);
      commitDocumentTabState(documentTabsRef.current.filter((tab) => tab.id !== tabId), targetId);
    } catch (error) {
      commitDocumentTabState(documentTabsRef.current, tabId);
      showToast(errorMessage(error, 'The document tab could not be closed.'), 'error');
    } finally {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      publishDocumentTabsBusyToEditorChrome(false);
      setDocumentTabsBusy(false);
    }
  }, [commitDocumentTabState, confirmCloseDocumentTab, restoreLiveDocumentTab, setDocument, setHubOpen, showToast, sourceDocumentDraftIsActive, syncLiveDocumentTab]);

  const openSampleTour = useCallback(async (item: EmptyCanvasSampleTourItem) => {
    const opened = await createSampleInTab();

    if (!opened) {
      return;
    }

    const state = useEditorStore.getState();
    if (!state.showPanels) {
      state.togglePanels();
    }
    state.focusPanel(item.targetPanel);
  }, [createSampleInTab]);

  const placeFilePicker = useCallback(() => {
    filePickerModeRef.current = 'place';
    fileInputRef.current?.click();
  }, []);

  const saveProject = useCallback(async (requestedFileName?: string) => {
    const compositor = compositorRef.current;
    const savingTabId = activeDocumentTabIdRef.current;
    const savingSession = useEditorStore.getState().captureDocumentSession();
    const currentDocument = savingSession.document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const archive = await createGimpshopArchive({
        document: currentDocument,
        viewport: savingSession.viewport,
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
      });
      const fileName = requestedFileName
        ? normalizeProjectFileName(requestedFileName)
        : savingSession.savedProjectName ?? projectDownloadName(currentDocument);
      downloadBlob(new Blob([uint8ArrayToArrayBuffer(archive)], { type: 'application/x-gimpshop' }), fileName);
      rememberRecentFile(fileName, 'project');
      captureRecentAssetRef.current(fileName, 'project');
      const activeNow = activeDocumentTabIdRef.current === savingTabId;
      const latestSession = activeNow
        ? useEditorStore.getState().captureDocumentSession()
        : documentTabsRef.current.find((tab) => tab.id === savingTabId)?.session ?? null;
      const savedCurrentRevision = latestSession?.document?.id === currentDocument.id
        && latestSession.document.revision === currentDocument.revision;

      if (latestSession?.document && savedCurrentRevision) {
        if (activeNow) {
          markDocumentSaved(fileName);
          syncLiveDocumentTab(savingTabId);
        } else {
          const savedSession = { ...latestSession, dirty: false, savedProjectName: fileName };
          const savedTab = documentTabsRef.current.find((tab) => tab.id === savingTabId);

          if (savedTab) {
            commitDocumentTabState(documentTabsRef.current.map((tab) => tab.id === savingTabId ? {
              ...savedTab,
              dirty: false,
              title: documentTabTitle(savedSession.document?.name, fileName),
              session: savedSession,
            } : tab));
          }
        }

        void clearRecoverySession(savingTabId);
        showToast(`Saved ${fileName}`, 'success');
      } else {
        showToast(`Downloaded ${fileName}, but the tab changed during save and remains unsaved.`, 'info');
      }
    } catch (error) {
      showToast(errorMessage(error, 'Save failed.'), 'error');
    }
  }, [commitDocumentTabState, markDocumentSaved, rememberRecentFile, showToast, syncLiveDocumentTab]);

  const exportOpenRaster = useCallback(async (requestedFileName?: string) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const result = await createOpenRasterArchive({
        document: currentDocument,
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readMergedPixels: () => compositor.readCompositePixelsSrgb(currentDocument),
      });
      const fileName = requestedFileName
        ? requestedFileName.trim().replace(/(?:\.ora)+$/i, '') + '.ora'
        : openRasterDownloadName(currentDocument);
      downloadBlob(
        new Blob([uint8ArrayToArrayBuffer(result.archive)], { type: OPEN_RASTER_MIME_TYPE }),
        fileName,
      );
      rememberRecentFile(fileName, 'export');
      const warningSummary = openRasterWarningSummary(result.warnings);
      showToast(
        warningSummary ? `Exported ${fileName} · ${warningSummary}` : `Exported ${fileName}`,
        warningSummary ? 'info' : 'success',
      );
    } catch (error) {
      showToast(errorMessage(error, 'OpenRaster export failed.'), 'error');
    }
  }, [rememberRecentFile, showToast]);

  const exportFlattenedOpenRaster = useCallback(async (requestedFileName?: string) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const result = await createFlattenedOpenRasterArchive({
        document: currentDocument,
        readMergedPixels: () => compositor.readCompositePixelsSrgb(currentDocument),
      });
      const requestedBaseName = requestedFileName?.trim().replace(/(?:\.ora)+$/i, '');
      const defaultBaseName = `${currentDocument.name || 'Untitled'}-flattened`;
      const fileName = `${sanitizeFileName(requestedBaseName || defaultBaseName)}.ora`;
      downloadBlob(
        new Blob([uint8ArrayToArrayBuffer(result.archive)], { type: OPEN_RASTER_MIME_TYPE }),
        fileName,
      );
      rememberRecentFile(fileName, 'export');
      showToast(`Exported ${fileName} · appearance preserved in one raster layer; source editability was intentionally flattened`, 'info');
    } catch (error) {
      showToast(errorMessage(error, 'Flattened OpenRaster export failed.'), 'error');
    }
  }, [rememberRecentFile, showToast]);

  const exportPhotoshop = useCallback(async (requestedFileName?: string) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const photoshop = await import('@/lib/project/photoshop');
      const result = photoshop.createPhotoshopDocument({
        document: currentDocument,
        readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
        readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
        readMergedPixels: () => compositor.readCompositePixelsSrgb(currentDocument),
      });
      const requestedBaseName = requestedFileName?.trim().replace(/(?:\.psd)+$/i, '');
      const fileName = photoshop.photoshopDownloadName({
        name: requestedBaseName || currentDocument.name,
      });
      downloadBlob(
        new Blob([uint8ArrayToArrayBuffer(result.data)], { type: photoshop.PHOTOSHOP_MIME_TYPE }),
        fileName,
      );
      rememberRecentFile(fileName, 'export');
      const warningSummary = photoshop.photoshopWarningSummary(result.warnings);
      showToast(
        warningSummary ? `Exported ${fileName} · ${warningSummary}` : `Exported ${fileName}`,
        warningSummary ? 'info' : 'success',
      );
    } catch (error) {
      showToast(errorMessage(error, 'Photoshop export failed.'), 'error');
    }
  }, [rememberRecentFile, showToast]);

  // Crash recovery is intentionally separate from ordinary live tab switching.
  // Every dirty tab gets one structured metadata record plus fingerprinted
  // RGBA8 tiles; clean tabs remove only their own record/tile document. This is
  // a last-resort 8-bit checkpoint, not the transport used by tab switches.
  const autosaveRecovery = useCallback(async () => {
    const compositor = compositorRef.current;

    if (tabTransitionRef.current || !compositor || compositor.isContextLost()) {
      return;
    }

    syncLiveDocumentTab(activeDocumentTabIdRef.current);

    const signatureBeforeCapture = resourceCheckpointSignature(documentTabsRef.current);

    try {
      const snapshot = compositor.captureResourceSnapshot(CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES);

      if (signatureBeforeCapture === resourceCheckpointSignature(documentTabsRef.current)) {
        resourceCheckpointRef.current = {
          capturedAt: Date.now(),
          signature: signatureBeforeCapture,
          snapshot,
        };
      }
    } catch {
      // Release a stale checkpoint rather than implying an oversized or changed
      // resource map can be restored exactly.
      resourceCheckpointRef.current = null;
    }

    for (const tab of documentTabsRef.current) {
      const session = tab.session;

      if (!session?.document || !session.dirty) {
        void clearRecoverySession(tab.id);
        continue;
      }

      try {
        const result = await saveTiledRecoverySession({
          document: session.document,
          isCurrent: () => {
            const latest = tab.id === activeDocumentTabIdRef.current
              ? useEditorStore.getState().captureDocumentSession()
              : documentTabsRef.current.find((candidate) => candidate.id === tab.id)?.session ?? null;
            return latest?.dirty === true && latest.document === session.document;
          },
          tabId: tab.id,
          viewport: session.viewport,
          readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
          readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
        });

        if (result.status === 'superseded') {
          const latest = tab.id === activeDocumentTabIdRef.current
            ? useEditorStore.getState().captureDocumentSession()
            : documentTabsRef.current.find((candidate) => candidate.id === tab.id)?.session ?? null;

          if (!latest?.dirty) {
            void clearRecoverySession(tab.id);
          }
        }
      } catch (error) {
        /* best-effort per tab; one failure must not block the other dirty tabs */
      }
    }
  }, [syncLiveDocumentTab]);

  const restoreTiledSession = useCallback(async (session: StoredTiledSession, transitionToken?: DocumentTransitionToken) => {
    const compositor = compositorRef.current;

    if (!compositor) {
      throw new Error('The WebGL compositor is unavailable for tiled recovery.');
    }

    const storedSelection = session.document.selection;
    let selection: Selection | null = null;

    if (storedSelection) {
      if (!session.selectionResource) {
        throw new Error('The recovery checkpoint is missing its selection tile manifest.');
      }

      const pixels = await loadTiledRecoveryPixels(session, session.selectionResource);

      if (!pixels) {
        throw new Error('The recovery selection tiles are incomplete.');
      }

      selection = createSelectionFromMask(
        storedSelection.width,
        storedSelection.height,
        recoveryRgbaToMask(pixels.data, pixels.width, pixels.height),
        storedSelection.feather,
      );
    }

    const sourceDocument: EditorDocument = {
      ...session.document,
      selection,
    };
    assertDocumentFitsTextureLimit(sourceDocument, compositor.caps.maxTextureSize);
    const runtimeProject = remapImportedProjectIds(sourceDocument);
    const referencesByLayerId = new Map(session.layerResources.map((references) => [references.layerId, references]));
    const loadedResources: Array<{
      layer: Layer;
      mask: Float32Array | null;
      source: Uint8Array | null;
    }> = [];

    for (const layer of runtimeProject.document.layers) {
      const storedLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
      const references = storedLayerId ? referencesByLayerId.get(storedLayerId) : null;
      const sourceSize = layerSourceSize(layer);
      let source: Uint8Array | null = null;
      let mask: Float32Array | null = null;

      if (layer.type === 'raster') {
        if (!references?.source) {
          throw new Error(`The recovery checkpoint is missing pixels for layer "${layer.name}".`);
        }

        const pixels = await loadTiledRecoveryPixels(session, references.source);

        if (!pixels || pixels.width !== sourceSize.w || pixels.height !== sourceSize.h) {
          throw new Error(`The recovery tiles for layer "${layer.name}" are incomplete.`);
        }

        source = pixels.data;
      }

      if (layer.hasMask) {
        if (!references?.mask) {
          throw new Error(`The recovery checkpoint is missing the mask for layer "${layer.name}".`);
        }

        const pixels = await loadTiledRecoveryPixels(session, references.mask);

        if (!pixels || pixels.width !== sourceSize.w || pixels.height !== sourceSize.h) {
          throw new Error(`The recovery mask tiles for layer "${layer.name}" are incomplete.`);
        }

        mask = recoveryRgbaToMask(pixels.data, pixels.width, pixels.height);
      }

      if (source || mask) {
        loadedResources.push({ layer, mask, source });
      }
    }

    const createdResourceIds: string[] = [];

    try {
      for (const loaded of loadedResources) {
        const sourceSize = layerSourceSize(loaded.layer);

        createdResourceIds.push(loaded.layer.id);

        if (loaded.source) {
          compositor.uploadPixelsToLayer(loaded.layer.id, sourceSize.w, sourceSize.h, loaded.source);
        } else if (loaded.mask) {
          compositor.resources.ensureLayerSourceTexture(loaded.layer);
        }

        if (loaded.mask) {
          compositor.resources.uploadMaskData(
            loaded.layer.id,
            sourceSize.w,
            sourceSize.h,
            loaded.mask,
          );
        }
      }

      compositor.resources.updateSelectionTexture(
        runtimeProject.document.width,
        runtimeProject.document.height,
        runtimeProject.document.selection?.data ?? null,
      );
      setLoadedDocument(runtimeProject.document, { dirty: true, savedProjectName: null, transitionToken });
      setViewport(session.viewport);
      compositor.invalidate();
    } catch (error) {
      for (const resourceId of createdResourceIds) {
        compositor.disposeLayerResource(resourceId);
      }

      throw error;
    }
  }, [setLoadedDocument, setViewport]);

  const restoreSessions = useCallback(async (sessions: StoredSession[]) => {
    setRecoverySessions([]);
    let restored = 0;

    for (const session of sessions) {
      const opened = await runAsNewDocumentTab(session.name, async (transitionToken) => {
        if (isTiledRecoverySession(session)) {
          await restoreTiledSession(session, transitionToken);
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
      });

      if (opened) {
        restored += 1;
        void clearRecoverySession(session.tabId ?? 'current');
      }
    }

    showToast(
      restored > 0
        ? `Recovered ${restored.toString()} dirty ${restored === 1 ? 'tab' : 'tabs'} from 8-bit crash checkpoints. Undo history is unavailable and float precision may have been reduced.`
        : 'No recovery tabs could be restored.',
      restored > 0 ? 'info' : 'error',
    );
  }, [openProject, restoreTiledSession, runAsNewDocumentTab, showToast]);

  const discardRecoverySessions = useCallback(() => {
    const sessions = recoverySessions;
    setRecoverySessions([]);
    for (const session of sessions) void clearRecoverySession(session.tabId ?? 'current');
  }, [recoverySessions]);

  // Re-arm the debounced snapshot on every document revision. IndexedDB writes
  // remain dirty-only inside autosaveRecovery.
  useEffect(() => {
    if (!document) {
      return;
    }

    const timer = window.setTimeout(() => {
      void autosaveRecovery();
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [document, dirty, history, autosaveRecovery]);

  // On first load with no open document, offer every retained dirty tab.
  useEffect(() => {
    if (recoveryCheckedRef.current) {
      return;
    }

    recoveryCheckedRef.current = true;

    if (useEditorStore.getState().document) {
      return;
    }

    void loadRecoverySessions().then((sessions) => {
      if (sessions.length > 0 && !useEditorStore.getState().document) {
        setRecoverySessions(sessions);
      }
    });
  }, []);

  const exportComposite = useCallback(
    async ({ fileName: requestedFileName, format, quality, scale, background, scope = 'document', beforeDownload }: ExportRequest) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        const failure = new Error('The canvas export engine is still starting. Try again in a moment.');
        showToast(failure.message, 'error');
        throw failure;
      }

      try {
        const pixels = scopedExportPixels(compositor, currentDocument, scope);
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Export image');
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        const blob = await encodePixelsToBlob(pixels, { format, quality, matte, scale, flattenAlpha });
        const fileName = requestedFileName
          ? normalizeExportFileName(requestedFileName, format)
          : normalizeExportFileName(currentDocument.name, format);
        // Encoding can monopolize the main thread long enough for an
        // automation lease to expire. Re-establish its durable fence before
        // the irrevocable browser download/recent/toast side effects.
        await beforeDownload?.();
        downloadBlob(blob, fileName);
        rememberRecentFile(fileName, 'export');
        showToast(`Exported ${fileName}`, 'success');
      } catch (error) {
        const failure = error instanceof Error ? error : new Error('Export failed.');
        showToast(failure.message, 'error');
        throw failure;
      }
    },
    [rememberRecentFile, showToast],
  );

  const snapshotComposite = useCallback(
    async ({ background, documentId, expectedDocument, expectedRevision, includeDataUrl = true, maxBytes, maxEdge, minEdge, scope = 'document' }: CompositeSnapshotRequest = {}): Promise<CompositeSnapshot | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const capturedDocument = expectedDocument ?? currentDocument;
      const capturedDocumentId = documentId ?? currentDocument?.id;
      const capturedRevision = expectedRevision ?? currentDocument?.revision;

      if (!compositor || !currentDocument || !capturedDocument || !compositeSnapshotIdentityMatches(currentDocument, capturedDocument, capturedDocumentId, capturedRevision)) {
        return null;
      }

      try {
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';

        if (maxBytes !== undefined) {
          return await encodeBoundedCompositeSnapshot({
            includeDataUrl,
            isCurrent: () => compositeSnapshotIdentityMatches(
              useEditorStore.getState().document,
              currentDocument,
              documentId,
              expectedRevision,
            ),
            maxBytes,
            maxEdge: Math.max(64, Math.floor(maxEdge ?? 768)),
            minEdge: Math.max(1, Math.floor(minEdge ?? 128)),
            readPixels: () => {
              // Agent Run previews are always document scoped. Downsample in
              // WebGL before the sole CPU readback: a 16,384px source must
              // never first allocate a document-sized RGBA8 buffer merely to
              // produce a 768px reviewed preview. Other scopes retain their
              // exact scoped-export semantics and are never silently replaced
              // by a full-document composite.
              if (scope === 'document') {
                const boundedMaxEdge = Math.max(64, Math.floor(maxEdge ?? 768));
                const pixels = compositor.captureCompositeSample(currentDocument, boundedMaxEdge);
                if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, documentId, expectedRevision)) {
                  throw new Error('Document changed during bounded preview readback.');
                }
                checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
                return pixels;
              }
              const pixels = scopedExportPixels(compositor, currentDocument, scope);
              checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
              return pixels;
            },
            prepareSource: prepareBoundedPngSource,
            encode: (source, candidateScale) => encodePreparedBoundedPng(source, candidateScale, matte, flattenAlpha),
            toDataUrl: blobToDataUrl,
          });
        }

        const pixels = scopedExportPixels(compositor, currentDocument, scope);
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
        const largestEdge = Math.max(pixels.width, pixels.height);
        const safeMaxEdge = Math.max(64, Math.floor(maxEdge ?? 768));
        const scale = Math.min(1, safeMaxEdge / largestEdge);
        const width = Math.max(1, Math.round(pixels.width * scale));
        const height = Math.max(1, Math.round(pixels.height * scale));

        const blob = await encodePixelsToBlob(pixels, { format: 'png', scale, matte, flattenAlpha });
        const dataUrl = includeDataUrl ? await blobToDataUrl(blob) : '';

        // Encoding is asynchronous. A later command, tab switch, or document
        // replacement must never be attributed to this reviewed PNG.
        if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, documentId, expectedRevision)) {
          return null;
        }

        return createExactCompositeSnapshot(blob, dataUrl, height, pixels.height, pixels.width, width);
      } catch {
        return null;
      }
    },
    [],
  );

  const inspectImage = useCallback(
    async ({ documentId, expectedDocument, expectedRevision, metrics, scope, rect }: AgentImageInspectionRequest) => {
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
        const maxEdge = agentImageInspectionMaxEdge(currentDocument.width, currentDocument.height);
        if (maxEdge === null) return null;
        return await (scope === 'rect' ? captureAgentRectInspectionV2 : captureAgentImageInspectionV1)(
          { metrics, scope, ...(trustedRect ? { rect: trustedRect } : {}) },
          {
            isCurrent: () => compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, capturedDocumentId, capturedRevision),
            readPixels: () => {
              // captureCompositeSample downsamples in GL before readPixels, so an
              // inspection never allocates a document-sized CPU readback.
              let sampledDocument = currentDocument;
              if (scope === 'active-layer') {
                const active = currentDocument.layers.find((layer) => layer.id === currentDocument.activeLayerId) ?? null;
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
              const sampled = scope === 'rect'
                ? compositor.captureCompositeRectSample(sampledDocument, trustedRect!, 65_536)
                : compositor.captureCompositeSample(sampledDocument, maxEdge);
              if (!agentImageInspectionReadbackIsBounded(sampled)) throw new Error('Image inspection sample exceeded its local readback limit.');
              if (scope === 'rect') return sampled;
              if (scope !== 'selection') return sampled;
              const selection = currentDocument.selection;
              if (!selection?.bounds) throw new Error('Make a selection before inspecting the selection.');
              const masked = maskAgentImageInspectionSelectionSample(sampled, currentDocument.width, currentDocument.height, selection);
              if (!masked) throw new Error('The selection inspection sample was unavailable.');
              return masked;
            },
          },
        );
      } catch {
        return null;
      }
    },
    [],
  );

  const agentCheckpointDiffRef = useRef(new AgentCheckpointDiffBaselineStoreV1());
  const agentCheckpointCapabilityRef = useRef<AgentCheckpointDiffCapabilityV1 | null>(null);
  const checkpointDiff = useCallback(async ({ documentId, expectedDocument, expectedRevision, previewDigest, samplerVersion, scope, mode }: import('./CanvasActionsContext').AgentCheckpointDiffRequest) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    if (scope !== 'document' || !compositor || !currentDocument || !compositeSnapshotIdentityMatches(currentDocument, expectedDocument, documentId, expectedRevision)) return null;
    try {
      const maxEdge = agentImageInspectionMaxEdge(currentDocument.width, currentDocument.height);
      if (maxEdge === null) return null;
      const pixels = compositor.captureCompositeSample(currentDocument, maxEdge);
      if (!agentImageInspectionReadbackIsBounded(pixels)) return null;
      const input = { document: currentDocument, documentId, revision: currentDocument.revision, previewDigest, samplerVersion, scope, documentWidth: currentDocument.width, documentHeight: currentDocument.height, pixels } as const;
      if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, currentDocument, documentId, expectedRevision)) return null;
      if (mode === 'capture') { const captured = agentCheckpointDiffRef.current.captureWithCapability(input); agentCheckpointCapabilityRef.current = captured?.capability ?? null; return null; }
      return agentCheckpointCapabilityRef.current ? agentCheckpointDiffRef.current.diffWithCapability(agentCheckpointCapabilityRef.current, input) : null;
    } catch { return null; }
  }, []);

  // This is the sole Canvas gateway for the first agent-owned raster resource
  // command. It translates the provider-safe DTO into a local plan without
  // ever returning renderer identities, layer ids, or captured pixel data.
  const executeAgentRasterTransform = useCallback(
    async (
      candidate: AgentRasterTransformV1,
      options: Readonly<{
        expectedDocument: EditorDocument;
        binding: AgentLayerBindingV1;
        signal?: AbortSignal;
        assertActive?: () => boolean;
      }>,
    ): Promise<ExactAgentResourceCommandResult> => {
      const request = parseAgentRasterTransformV1(candidate);
      const observed = useEditorStore.getState().document;
      if (!request || !observed || observed !== options.expectedDocument) return Object.freeze({ code: 'stale' });

      let resolvedLayerId: string | null = null;
      try {
        const resolved = resolveAgentLayerHandleV1(observed, options.binding);
        if (!resolved.ok || options.binding.handle !== request.layer) return Object.freeze({ code: 'stale' });
        resolvedLayerId = resolved.layerId;
      } catch {
        return Object.freeze({ code: 'stale' });
      }

      const layer = observed.layers.find((current) => current.id === resolvedLayerId) ?? null;
      const runtime = compositorRef.current;
      if (!layer || !runtime || runtime.gl.isContextLost()) return Object.freeze({ code: 'capability' });

      const maxSnapshotBytes = 64 * 1024 * 1024;
      const sourceSize = layerSourceSize(layer);
      // Raw float color snapshots take 16 bytes per pixel; a mask is RGBA8.
      // This is deliberately a conservative pre-readback guard.
      const estimatedBytes = sourceSize.w * sourceSize.h * (layer.hasMask ? 20 : 16);
      const localPlan = Object.freeze({
        layerId: resolvedLayerId,
        horizontal: request.operation === 'flip-horizontal',
        vertical: request.operation === 'flip-vertical',
        transform: request.operation,
        sourceWidth: sourceSize.w,
        sourceHeight: sourceSize.h,
        hasMask: layer.hasMask,
      });
      const stableRuntime = (): Compositor | null => {
        const current = compositorRef.current;
        return current === runtime && !current.gl.isContextLost() ? current : null;
      };
      const liveRuntime = (): Compositor | null => agentRasterTransformLiveRuntime(compositorRef.current);
      const captureChecked = (compositor: Compositor | null, label: string): LayerResourceSnapshot => {
        const snapshot = compositor?.captureLayerResourceSnapshot(localPlan.layerId, maxSnapshotBytes) ?? null;
        if (!snapshot || !agentRasterTransformSnapshotMatchesLayer(snapshot, layer)) {
          throw new Error(`The raster ${label} snapshot is unavailable or does not match the active layer.`);
        }
        return snapshot;
      };

      return executeExactAgentResourceCommand({
        expectedDocument: observed,
        signal: options.signal,
        assertActive: options.assertActive,
        plan: {
          operation: request.operation,
          localPlan,
          binding: options.binding,
          runtimeIdentity: runtime,
          // The store performs the one committed revision bump. No document
          // fields change for a resource-only flip, so retain a shallow,
          // revision-neutral draft for its checked completed-command API.
          after: { ...observed },
          label: request.operation === 'flip-horizontal' ? 'Agent Flip Horizontal' : 'Agent Flip Vertical',
          maxSnapshotBytes,
          selectionPolicy: 'empty',
        },
        adapter: {
          resolveBinding: (document) => {
            try {
              const resolved = document === observed ? resolveAgentLayerHandleV1(document, options.binding) : null;
              return resolved?.ok && resolved.layerId === localPlan.layerId ? options.binding : null;
            } catch { return null; }
          },
          // Before publication the harness compares this against `runtime`, so
          // a renderer replacement still fails closed. After publication it
          // must surface the replacement so the harness can re-home captured
          // final bytes into the current live compositor and re-capture them.
          currentRuntimeIdentity: () => liveRuntime(),
          editSessionIsIdle: () => !sourceDocumentEditIsActive(),
          assessTarget: (currentDocument, currentPlan) => assessAgentRasterTransformTarget(
            currentDocument,
            observed,
            options.binding,
            currentPlan,
          ),
          estimateSnapshotBytes: () => Number.isSafeInteger(estimatedBytes) && estimatedBytes >= 0 ? estimatedBytes : Number.MAX_SAFE_INTEGER,
          capture: () => {
            return captureChecked(stableRuntime(), 'source');
          },
          snapshotBytes: (snapshot: LayerResourceSnapshot) => agentLayerResourceSnapshotByteLength(snapshot, maxSnapshotBytes),
          apply: () => {
            const compositor = stableRuntime();
            if (!compositor) throw new Error('The raster renderer changed.');
            compositor.flipLayerResources(localPlan.layerId, localPlan.horizontal, localPlan.vertical);
          },
          captureAfter: () => {
            return captureChecked(liveRuntime(), 'postcondition');
          },
          verify: (_plan, before: LayerResourceSnapshot, after: LayerResourceSnapshot) => {
            const expected = transformAgentLayerResourceSnapshot(before, localPlan.transform, maxSnapshotBytes);
            return agentLayerResourceSnapshotsEqual(expected, after, maxSnapshotBytes);
          },
          // Resolve compositorRef at every history restore; the old WebGL
          // instance may be retired by undo/redo time.
          restoreChecked: (_plan, snapshot: LayerResourceSnapshot) => {
            const compositor = compositorRef.current;
            if (!compositor || compositor.gl.isContextLost()) throw new Error('The raster renderer is unavailable.');
            compositor.restoreLayerResourceSnapshotChecked(snapshot, maxSnapshotBytes);
          },
          snapshotsEqual: (left: LayerResourceSnapshot, right: LayerResourceSnapshot) => agentLayerResourceSnapshotsEqual(left, right, maxSnapshotBytes),
          disposeUnowned: () => undefined,
        },
      });
    },
    [sourceDocumentEditIsActive],
  );

  // This intentionally stays synchronous: Agent recipe executors call it only
  // after acquiring their mutation lock and immediately before allocating a
  // text resource or publishing a resized document.  Bind it to the exact
  // object, not merely an id/revision, so a same-id ABA replacement fails.
  const assessAgentCanvasCapability = useCallback(
    (request: Readonly<
      | { readonly kind: 'resize'; readonly width: number; readonly height: number }
      | { readonly kind: 'text'; readonly width: number; readonly height: number }
    >, expectedDocument: EditorDocument): 'ok' | 'capability-unavailable' | 'unsafe' => {
      try {
        const compositor = compositorRef.current;
        const state = useEditorStore.getState();
        if (!compositor || !state.resourceBridge || state.document !== expectedDocument || !renderPrecision) {
          return 'capability-unavailable';
        }
        if (compositor.gl.isContextLost()) return 'capability-unavailable';
        const estimate = estimateAgentCanvasCapability({
          document: expectedDocument,
          action: request.kind === 'resize'
            ? { kind: 'resize-canvas', width: request.width, height: request.height }
            : { kind: 'add-text-layer', width: request.width, height: request.height },
          precision: renderPrecision,
          maxTextureSize: compositor.caps.maxTextureSize,
          contextLost: false,
        });
        return estimate.allowed ? 'ok' : 'unsafe';
      } catch {
        return 'capability-unavailable';
      }
    },
    [renderPrecision],
  );

  // Best-effort side-table capture for the Home recents cards. Runs alongside the
  // localStorage MRU write (rememberRecentFile): snapshots a small composite
  // thumbnail and pairs it with any handle captured during the picker/drop. The
  // handle is consumed (deleted) so a later same-name save can't reuse a stale
  // one. Everything is caught — a snapshot/IDB failure must never break an open.
  const captureRecentAsset = useCallback((name: string, kind: RecentFileKind) => {
    const handle = pendingHandlesRef.current.get(name);
    pendingHandlesRef.current.delete(name);

    void (async () => {
      try {
        const snapshot = await snapshotComposite({ maxEdge: 192 });
        let thumbnail = snapshot?.dataUrl;

        // Drop an oversized thumbnail rather than let saveRecentAsset reject the
        // whole record — keeping the handle (for lossless reopen) is worth more.
        if (thumbnail && new TextEncoder().encode(thumbnail).byteLength > MAX_LIBRARY_THUMBNAIL_BYTES) {
          thumbnail = undefined;
        }

        if (!thumbnail && !handle) {
          return;
        }

        const id = recentAssetId(name, kind);
        await putRecentAsset(id, { id, thumbnail, handle, updatedAt: Date.now() });
      } catch {
        /* best-effort — never surfaces to the open/save flow */
      }
    })();
  }, [putRecentAsset, snapshotComposite]);
  captureRecentAssetRef.current = captureRecentAsset;

  const quickExportPng = useCallback(async () => {
    try {
      await exportComposite({ format: 'png', quality: 1 });
    } catch {
      // exportComposite already reports the failure. Menu-triggered quick
      // export has no dialog that needs a rejection to remain open.
    }
  }, [exportComposite]);

  const copyCompositeToClipboard = useCallback(async () => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      checkedRgba8BufferByteLength(currentDocument.width, currentDocument.height, 'Copy image');
      const pixels = compositor.readCompositePixelsSrgb(currentDocument);
      const blob = await encodePixelsToBlob(pixels, { format: 'png' });
      await copyImageBlobToClipboard(blob);
      showToast('Copied image to clipboard', 'success');
    } catch (error) {
      showToast(errorMessage(error, 'Copy to clipboard failed.'), 'error');
    }
  }, [showToast]);

  const copySelectionStatusFromHud = useCallback(async () => {
    const selection = document?.selection;

    if (!selection?.bounds) {
      showToast('Make a selection before copying selection status', 'error');
      return;
    }

    try {
      await copyTextToClipboard(selectionStatusCopyText(selection));
      showToast('Copied selection status', 'success');
    } catch (error) {
      showToast(clipboardErrorMessage(error, 'Could not copy selection status.'), 'error');
    }
  }, [document?.selection, showToast]);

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
      showToast('Selection cannot be fit in the current viewport.', 'error');
      return;
    }

    setViewport(nextViewport);
  }, [canvasSize.height, canvasSize.width, document, setViewport, showToast]);

  const cutPixelsToClipboard = useCallback(async () => {
    const compositor = compositorRef.current;
    const { document: currentDocument, resourceBridge } = useEditorStore.getState();
    const layer = activeRasterLayer(currentDocument);

    if (!compositor || !currentDocument || !resourceBridge || !layer) {
      showToast('Select an unlocked raster layer to cut pixels.', 'error');
      return;
    }

    try {
      const sourcePixels = compositor.readLayerPixelsSrgb(layer);
      const clipboardPixels = sourcePixels
        ? selectedLayerPixelsToClipboardBuffer(layer, sourcePixels, currentDocument.selection)
        : null;

      if (!clipboardPixels) {
        showToast('No selected pixels on the active layer.', 'info');
        return;
      }

      const blob = await encodePixelsToBlob(clipboardPixels, { format: 'png' });
      await copyImageBlobToClipboard(blob);

      const backupId = createId('cut-backup');
      const finalId = createId('cut-final');
      const sourceSize = layerSourceSize(layer);
      resourceBridge.copyLayer(layer.id, backupId);
      resourceBridge.applyCoverage(
        layer.id,
        'layer',
        sourceSize.w,
        sourceSize.h,
        eraseCoverageForTarget({
          layer,
          kind: 'layer',
          width: sourceSize.w,
          height: sourceSize.h,
          offset: layer.offset,
        }, currentDocument.selection),
        [0, 0, 0, 0],
        1,
        true,
      );
      dirtyRef.current = true;
      resourceBridge.copyLayer(layer.id, finalId);
      commitCompletedResourceCommand(
        'Cut pixels',
        () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
        () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
        [finalId, backupId],
        sourceSize.w * sourceSize.h * 8 * 2,
      );
      showToast('Cut pixels to clipboard', 'success');
    } catch (error) {
      showToast(errorMessage(error, 'Cut failed.'), 'error');
    }
  }, [commitCompletedResourceCommand, showToast]);

  // Heavy CPU ops (seam-carve, inpaint, dehaze, CLAHE, …) block the main thread,
  // so a spinner shown right before them would never paint. deferHeavyWork sets the
  // busy label, yields two frames so the overlay actually renders, then runs the op.
  // A timeout fallback guarantees the op still runs if rAF is paused (backgrounded
  // tab), where the invisible spinner does not matter.
  const deferHeavyWorkRef = useRef(new Set<{
    firstFrame: number | null;
    label: string;
    reject: (reason?: unknown) => void;
    resolve: () => void;
    secondFrame: number | null;
    settled: boolean;
    timer: number | null;
  }>());
  const deferHeavyWork = useCallback((label: string, work: () => void): Promise<void> => new Promise((resolve, reject) => {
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

      try {
        work();
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        finishBusyState();
      }
    };

    deferHeavyWorkRef.current.add(pending);
    pending.firstFrame = window.requestAnimationFrame(() => {
      pending.firstFrame = null;
      pending.secondFrame = window.requestAnimationFrame(run);
    });
    pending.timer = window.setTimeout(run, 250);
  }), []);

  useEffect(() => () => {
    for (const pending of deferHeavyWorkRef.current) {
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
      pending.reject(new Error('Canvas work was cancelled because the editor view closed.'));
    }

    deferHeavyWorkRef.current.clear();
  }, []);

  const runSelectionFill = useCallback(
    async (
      config: RegionFillConfig,
      fill: RegionFillFn,
      label: string,
      messages: { noLayer: string; noSelection: string; success: string },
      options?: CanvasMutationOptions,
    ): Promise<CanvasActionOutcome> => {
      const compositor = compositorRef.current;
      const { document: currentDocument, resourceBridge } = useEditorStore.getState();
      const layer = activeRasterLayer(currentDocument);
      const revisionBefore = currentDocument?.revision ?? null;

      if (!compositor || !currentDocument || !resourceBridge || !layer) {
        showToast(messages.noLayer, 'error');
        return canvasActionNoOp(messages.noLayer, revisionBefore);
      }
      const selection = currentDocument.selection;
      if (!selection?.bounds) {
        showToast(messages.noSelection, 'info');
        return canvasActionNoOp(messages.noSelection, revisionBefore);
      }
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      const sourcePixels = compositor.readLayerPixelsSrgb(layer);
      if (!sourcePixels) {
        const reason = 'Could not read the active layer.';
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      let noOpReason: string | null = null;

      await deferHeavyWork(label, () => {
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        const result = fillSelectionRegion(layer, sourcePixels, selection, config, fill);
        if ('skip' in result) {
          showToast(result.skip.message, result.skip.tone);
          noOpReason = result.skip.message;
          return;
        }

        const backupId = createId('fill-backup');
        const finalId = createId('fill-final');
        resourceBridge.copyLayer(layer.id, backupId);
        compositor.uploadPixelsToLayer(layer.id, sourcePixels.width, sourcePixels.height, result.output);
        dirtyRef.current = true;
        resourceBridge.copyLayer(layer.id, finalId);
        commitCompletedResourceCommand(
          label,
          () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
          () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
          [finalId, backupId],
          sourcePixels.width * sourcePixels.height * 8 * 2,
          options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined,
        );
        showToast(messages.success, 'success');
      });

      return noOpReason
        ? canvasActionNoOp(noOpReason, revisionBefore)
        : canvasActionApplied(label, revisionBefore);
    },
    [commitCompletedResourceCommand, deferHeavyWork, showToast],
  );

  const contentAwareFill = useCallback((options?: CanvasMutationOptions) => {
    return runSelectionFill(
      // Source margin scales with the hole so PatchMatch has enough surrounding
      // texture; bounded since the region is capped to 384px before search.
      { margin: (w, h) => Math.min(256, Math.max(24, Math.round(0.6 * Math.max(w, h)))), cap: 384 },
      (region, holeMask) => inpaint(region, holeMask, { seed: 1, patchSize: 7, iterations: 6 }),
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
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId
    );
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      const reason = 'Select an unlocked raster layer to fill.';
      return canvasActionNoOp(reason, revisionBefore);
    }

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
        noOpReason = 'Could not read the active layer.';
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
              sourcePixels.width * sourcePixels.height * 8 * 2,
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
  }, [commitCompletedResourceCommand, deferHeavyWork]);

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
        noOpReason = 'Could not read the active layer.';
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
              sourcePixels.width * sourcePixels.height * 8 * 2,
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
  }, [commitCompletedResourceCommand, deferHeavyWork]);

  const regionalGaussianBlurReviewedMask = useCallback(async (
    request: SpatialRegionalGaussianBlurRequest,
    approvedMaskAuthority?: import('./spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedAuthorityV1,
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
    try { snapshot.lease.assertActive(); } catch { return canvasActionNoOp(driftReason, revisionBefore); }
    const reviewedMask = validateRegionalGaussianBlurMask(snapshot);
    if (!reviewedMask.ok) return canvasActionNoOp(reviewedMask.reason, revisionBefore);

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => strokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId || liquifyRef.current?.layerId === layerId;
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer
      || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      return canvasActionNoOp('Select an unlocked raster layer to blur.', revisionBefore);
    }
    if (approvedMaskAuthority) {
      const approved = approvedMaskAuthority;
      const consumed = await consumeApprovedMaskCapabilityV1(approved.capability, {
        ...approved.context,
        alpha8: snapshot.alpha8,
        width: snapshot.width,
        height: snapshot.height,
        family: 'regional-gaussian-blur',
        stdDev: 8,
        hashMask: approved.hashMask,
      });
      if (!consumed) return canvasActionNoOp('The approved Regional Blur mask is no longer current.', revisionBefore);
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
      if (!regionalGaussianBlurMaskOverlapsSource(currentLayer, currentLayer.sourceSize.w, currentLayer.sourceSize.h, snapshot)) {
        noOpReason = 'No reviewed pixels overlap the active layer.';
        return;
      }
      const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
      if (!sourcePixels) { noOpReason = 'Could not read the active layer.'; return; }
      // Retain the post-readback check as a defensive fence against a stale or
      // malformed compositor resource dimension.
      if (!regionalGaussianBlurSourceFitsBound(sourcePixels.width, sourcePixels.height)) {
        noOpReason = 'The active layer is too large for fixed Regional Blur.';
        return;
      }
      const expected = compositor.regionalGaussianBlurReviewedMask(currentLayer, snapshot.alpha8, snapshot.width, snapshot.height);
      if (!expected || !regionalGaussianBlurOutsideMaskBytesMatch(currentLayer, sourcePixels, expected, snapshot)) {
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
              [finalId, backupId], sourcePixels.width * sourcePixels.height * 8 * 2,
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
  }, [commitCompletedResourceCommand, deferHeavyWork]);

  const regionalGaussianBlurApprovedMask = useCallback(async (
    request: import('./spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedRequest,
  ): Promise<CanvasActionOutcome> => {
    const parsed = (await import('./spatialRegionalGaussianBlur')).parseSpatialRegionalGaussianBlurApprovedRequest(request);
    if (!parsed) {
      const revision = useEditorStore.getState().document?.revision ?? null;
      return canvasActionNoOp('An approved Regional Blur capability is required.', revision);
    }
    return regionalGaussianBlurReviewedMask(parsed.request, parsed.approvedMaskAuthority);
  }, [regionalGaussianBlurReviewedMask]);

  const smoothFill = useCallback(() => {
    return runSelectionFill(
      // Laplace only needs the immediate boundary, so a small margin suffices.
      { margin: () => 24, cap: 256 },
      (region, holeMask) => solveLaplaceFill(region, holeMask),
      'Smooth fill',
      {
        noLayer: 'Select an unlocked raster layer to fill.',
        noSelection: 'Make a selection to use Smooth Fill.',
        success: 'Smooth fill applied',
      },
    );
  }, [runSelectionFill]);

  const runWholeLayerPixelOp = useCallback(
    async (
      process: (img: CarveImage) => CarveImage,
      label: string,
      successMsg: string,
      noLayerMsg: string,
      options?: CanvasMutationOptions,
    ): Promise<CanvasActionOutcome> => {
      const compositor = compositorRef.current;
      const { document: currentDocument, resourceBridge } = useEditorStore.getState();
      const layer = activeRasterLayer(currentDocument);
      const revisionBefore = currentDocument?.revision ?? null;
      const copyLayerChecked = resourceBridge?.copyLayerChecked;
      const restoreLayerChecked = resourceBridge?.restoreLayerChecked;

      if (!compositor || !currentDocument || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer) {
        showToast(noLayerMsg, 'error');
        return canvasActionNoOp(noLayerMsg, revisionBefore);
      }
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      let noOpReason: string | null = null;
      const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };

      await deferHeavyWork(label, () => {
        // This is deliberately the first work after the two-frame yield. Do
        // not move a GPU readback, CPU process, or resource allocation above
        // this exact identity/revision fence.
        // First instruction after deferHeavyWork resolves: Stop must win
        // before identity checks, readback, allocation, or processing.
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        const liveState = useEditorStore.getState();
        const liveDocument = liveState.document;
        const liveLayer = activeRasterLayer(liveDocument);
        if (compositorRef.current !== compositor
          || liveState.resourceBridge !== resourceBridge
          || liveDocument !== currentDocument
          || liveDocument.revision !== currentDocument.revision
          || !liveLayer
          || liveLayer.id !== layer.id) {
          noOpReason = 'The active document changed before the operation could begin.';
          return;
        }

        // Re-check immediately before the first expensive GPU→CPU readback.
        assertCanvasMutationActive(options);
        const sourcePixels = compositor.readLayerPixelsSrgb(liveLayer);
        if (!sourcePixels) {
          noOpReason = 'Could not read the active layer.';
          return;
        }
        const result = process({
          width: sourcePixels.width,
          height: sourcePixels.height,
          data: new Uint8ClampedArray(sourcePixels.data.buffer.slice(0)),
        });
        if (result.width !== sourcePixels.width || result.height !== sourcePixels.height
          || result.data.byteLength !== sourcePixels.data.byteLength) {
          noOpReason = 'Could not verify the whole-layer operation output.';
          return;
        }
        const output = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);

        // Keep the final fence adjacent to the transactional mutation. The
        // helper is fully synchronous, so no event can interleave before the
        // upload, checked snapshots, and history witness are established.
        assertCanvasMutationActive(options);
        useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
        const mutationState = useEditorStore.getState();
        const mutationDocument = mutationState.document;
        const mutationLayer = activeRasterLayer(mutationDocument);
        if (compositorRef.current !== compositor
          || mutationState.resourceBridge !== resourceBridge
          || mutationDocument !== currentDocument
          || mutationDocument.revision !== currentDocument.revision
          || !mutationLayer
          || mutationLayer.id !== layer.id) {
          noOpReason = 'The active document changed before the operation could be applied.';
          return;
        }
        const backupId = createId('op-backup');
        const finalId = createId('op-final');
        try {
          commitResult.witness = commitWholeLayerPixelOpTransaction({
            backupId,
            finalId,
            layerId: layer.id,
            expectedDocumentId: currentDocument.id,
            expectedRevision: currentDocument.revision + 1,
            original: sourcePixels,
            expected: { width: sourcePixels.width, height: sourcePixels.height, data: output },
            copyLayer: copyLayerChecked,
            upload: () => compositor.uploadPixelsToLayer(layer.id, sourcePixels.width, sourcePixels.height, output),
            readback: () => compositor.readLayerPixelsSrgb(layer),
            restoreLayer: restoreLayerChecked,
            disposeBackup: resourceBridge.disposeBackup,
            commit: () => commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
              [finalId, backupId],
              sourcePixels.width * sourcePixels.height * 8 * 2,
              options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined,
            ),
          });
        } catch (error) {
          if (error instanceof WholeLayerPixelOpIntegrityError) throw error;
          noOpReason = 'Could not apply the whole-layer operation.';
          return;
        }
        showToast(successMsg, 'success');
      });

      if (noOpReason) {
        showToast(noOpReason, 'error');
        return canvasActionNoOp(noOpReason, revisionBefore);
      }
      const commitWitness = commitResult.witness;
      if (!commitWitness) {
        const reason = 'Could not confirm the whole-layer operation revision.';
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }
      dirtyRef.current = true;
      return canvasActionAppliedAtRevision(label, revisionBefore, commitWitness.revision);
    },
    [commitCompletedResourceCommand, deferHeavyWork, showToast],
  );

  const adaptiveEqualize = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.adaptiveEqualize;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const dehazeImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.dehazeImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const surfaceBlur = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.surfaceBlur;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const pixelSortImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.pixelSortImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const quantizeColors = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.quantizeColors;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const ditherImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.ditherImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const superpixelMosaic = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.superpixelMosaic;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const lowPolyImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.lowPolyImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const inkSketch = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.inkSketch;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const denoiseImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.denoiseImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const retinexImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.retinexImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const anisotropicSmooth = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.anisotropicSmooth;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const stippleImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.stippleImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const oilPaintImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.oilPaintImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const halftoneImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.halftoneImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const cannyEdges = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.cannyEdges;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const generateNormalMap = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.generateNormalMap;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const tvDenoise = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.tvDenoise;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const crosshatchImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.crosshatchImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const medianDenoise = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.medianDenoise;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const pixelArtImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.pixelArtImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const equalizeImage = useCallback((options?: CanvasMutationOptions) => {
    const { process, label, successMsg, noLayerMsg } = WHOLE_LAYER_FILTERS.equalizeImage;
    return runWholeLayerPixelOp(process, label, successMsg, noLayerMsg, options);
  }, [runWholeLayerPixelOp]);

  const matchColorToBelow = useCallback(async (options?: CanvasMutationOptions): Promise<CanvasActionOutcome> => {
    const compositor = compositorRef.current;
    const { document: currentDocument, resourceBridge } = useEditorStore.getState();
    const layer = activeRasterLayer(currentDocument);
    const revisionBefore = currentDocument?.revision ?? null;

    if (!compositor || !currentDocument || !resourceBridge || !layer) {
      const reason = 'Select an unlocked raster layer to match.';
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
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
      const reason = 'No raster layer below to match colour from.';
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }

    options?.mutationAuthority?.assertActive();
    useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
    const targetPixels = compositor.readLayerPixelsSrgb(layer);
    const refPixels = compositor.readLayerPixelsSrgb(reference);
    if (!targetPixels || !refPixels) {
      const reason = 'Could not read the layers.';
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const result = matchColor(
      { width: targetPixels.width, height: targetPixels.height, data: new Uint8ClampedArray(targetPixels.data.buffer.slice(0)) },
      // reference is only read, never mutated — a clamped view avoids a copy.
      { width: refPixels.width, height: refPixels.height, data: new Uint8ClampedArray(refPixels.data.buffer, refPixels.data.byteOffset, refPixels.data.length) },
    );
    const output = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);

    const backupId = createId('match-backup');
    const finalId = createId('match-final');
    options?.mutationAuthority?.assertActive();
    useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
    resourceBridge.copyLayer(layer.id, backupId);
    compositor.uploadPixelsToLayer(layer.id, targetPixels.width, targetPixels.height, output);
    dirtyRef.current = true;
    resourceBridge.copyLayer(layer.id, finalId);
    commitCompletedResourceCommand(
      'Match color',
      () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
      () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
      [finalId, backupId],
      targetPixels.width * targetPixels.height * 8 * 2,
      options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined,
    );
    showToast(`Matched colour to ${reference.name}`, 'success');
    return canvasActionApplied('Match color', revisionBefore);
  }, [commitCompletedResourceCommand, showToast]);

  const pasteImageFromClipboard = useCallback(async () => {
    try {
      const file = await readImageFileFromClipboard();

      if (!file) {
        showToast('Clipboard does not contain an image.', 'info');
        return;
      }

      await openImageInDocumentTab(file, useEditorStore.getState().document ? 'place' : 'open');
    } catch (error) {
      showToast(errorMessage(error, 'Paste from clipboard failed.'), 'error');
    }
  }, [openImageInDocumentTab, showToast]);

  const resizeCanvasAction = useCallback(
    ({ width, height, anchor }: SizeRequest, options?: CanvasMutationOptions) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!currentDocument || !compositor) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(`Canvas size exceeds this GPU's ${compositor.caps.maxTextureSize}px texture limit.`, 'error');
        return;
      }

      options?.mutationAuthority?.assertActive();
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      resizeCanvasInStore(safeWidth, safeHeight, anchor, options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined);
      showToast(`Canvas resized to ${safeWidth} x ${safeHeight}px`, 'success');
    },
    [resizeCanvasInStore, showToast],
  );

  const scaleImage = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const bridge = useEditorStore.getState().resourceBridge;
      const currentDocument = useEditorStore.getState().document;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!compositor || !bridge || !currentDocument) {
        return;
      }

      if (safeWidth === currentDocument.width && safeHeight === currentDocument.height) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(`Image size exceeds this GPU's ${compositor.caps.maxTextureSize}px texture limit.`, 'error');
        return;
      }

      const scaleX = safeWidth / currentDocument.width;
      const scaleY = safeHeight / currentDocument.height;
      const backups: Array<{ layer: Layer; layerBackup: string; maskBackup?: string }> = [];

      for (const layer of currentDocument.layers) {
        if (layer.type !== 'raster') {
          continue;
        }

        const layerBackup = createId('scale-layer-backup');
        bridge.copyLayer(layer.id, layerBackup);
        const entry: { layer: Layer; layerBackup: string; maskBackup?: string } = { layer, layerBackup };

        if (layer.hasMask) {
          const maskBackup = createId('scale-mask-backup');
          bridge.copyMask(layer.id, maskBackup);
          entry.maskBackup = maskBackup;
        }

        backups.push(entry);
      }

      const resample = () => {
        const currentBridge = useEditorStore.getState().resourceBridge;

        if (!currentBridge) {
          return;
        }

        for (const entry of backups) {
          const sourceSize = layerSourceSize(entry.layer);
          const nextWidth = Math.max(1, Math.round(sourceSize.w * scaleX));
          const nextHeight = Math.max(1, Math.round(sourceSize.h * scaleY));
          currentBridge.resampleDrawable(entry.layer.id, 'layer', { x: 0, y: 0, w: sourceSize.w, h: sourceSize.h }, nextWidth, nextHeight);

          if (entry.layer.hasMask) {
            currentBridge.resampleDrawable(entry.layer.id, 'mask', { x: 0, y: 0, w: sourceSize.w, h: sourceSize.h }, nextWidth, nextHeight);
          }
        }
      };
      const restore = () => {
        const currentBridge = useEditorStore.getState().resourceBridge;

        if (!currentBridge) {
          return;
        }

        for (const entry of backups) {
          currentBridge.replaceLayer(entry.layerBackup, entry.layer.id);

          if (entry.maskBackup) {
            currentBridge.replaceMask(entry.maskBackup, entry.layer.id);
          }
        }
      };

      resample();

      const afterLayers = currentDocument.layers.map((layer) => {
        const size = { w: Math.max(1, Math.round(layer.size.w * scaleX)), h: Math.max(1, Math.round(layer.size.h * scaleY)) };
        const source = layerSourceSize(layer);

        return {
          ...layer,
          offset: { x: Math.round(layer.offset.x * scaleX), y: Math.round(layer.offset.y * scaleY) },
          sourceSize: layer.type === 'raster'
            ? { w: Math.max(1, Math.round(source.w * scaleX)), h: Math.max(1, Math.round(source.h * scaleY)) }
            : { ...size },
          size,
        };
      });
      const after = {
        ...replaceLayers(currentDocument, afterLayers, currentDocument.activeLayerId),
        width: safeWidth,
        height: safeHeight,
        guides: scaleGuides(
          currentDocument.guides,
          { width: currentDocument.width, height: currentDocument.height },
          { width: safeWidth, height: safeHeight },
        ),
        selection: null,
      };

      const scaleBackupIds = backups.flatMap((entry) => [entry.layerBackup, entry.maskBackup].filter(Boolean) as string[]);
      const scaleBackupBytes = backups.reduce(
        (sum, entry) => {
          const sourceSize = layerSourceSize(entry.layer);
          return sum + sourceSize.w * sourceSize.h * 8 * (entry.maskBackup ? 2 : 1);
        },
        0,
      );
      commitCompletedDocumentResourceCommand('Scale image', currentDocument, after, resample, restore, scaleBackupIds, scaleBackupBytes);
      showToast(`Image scaled to ${safeWidth} x ${safeHeight}px`, 'success');
    },
    [commitCompletedDocumentResourceCommand, showToast],
  );

  const contentAwareScale = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!compositor || !currentDocument) {
        return;
      }

      if (safeWidth === currentDocument.width && safeHeight === currentDocument.height) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(`Image size exceeds this GPU's ${compositor.caps.maxTextureSize}px texture limit.`, 'error');
        return;
      }

      deferHeavyWork('Content-aware scale', () => {
        compositor.invalidate();
        const composite = compositor.readCompositePixelsSrgb(currentDocument);
        const source: CarveImage = {
          width: composite.width,
          height: composite.height,
          data: new Uint8ClampedArray(composite.data.buffer.slice(0)),
        };

        // Carve at a bounded working resolution for interactive speed, then
        // resample to the caller's exact requested dimensions (a 1:1 resample is a
        // crisp copy, so small images stay pixel-exact).
        const CARVE_CAP = 1000;
        const longEdge = Math.max(source.width, source.height);
        const workingScale = longEdge > CARVE_CAP ? CARVE_CAP / longEdge : 1;
        const working =
          workingScale < 1
            ? resampleBilinear(source, Math.round(source.width * workingScale), Math.round(source.height * workingScale))
            : source;

        const carved = seamCarve(
          working,
          Math.max(1, Math.round(safeWidth * workingScale)),
          Math.max(1, Math.round(safeHeight * workingScale)),
        );
        const finalImage =
          carved.width === safeWidth && carved.height === safeHeight ? carved : resampleBilinear(carved, safeWidth, safeHeight);

        const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight });
        const pixels = new Uint8Array(finalImage.data.buffer, finalImage.data.byteOffset, finalImage.data.byteLength);
        compositor.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels);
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

        commitCompletedDocumentResourceCommand(
          'Content-aware scale',
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels),
          () => compositorRef.current?.invalidate(),
        );
        showToast(`Content-aware scaled to ${safeWidth} x ${safeHeight}px`, 'success');
      });
    },
    [commitCompletedDocumentResourceCommand, deferHeavyWork, showToast],
  );

  const extractImagePalette = useCallback(async (): Promise<CanvasActionOutcome> => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const revisionBefore = currentDocument?.revision ?? null;

    if (!compositor || !currentDocument) {
      const reason = 'Open an image to extract a palette.';
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore, 'workspace');
    }

    let noOpReason: string | null = null;

    await deferHeavyWork('Extract palette', () => {
      compositor.invalidate();
      const composite = compositor.readCompositePixelsSrgb(currentDocument);
      const { palette } = medianCut(
        {
          width: composite.width,
          height: composite.height,
          data: new Uint8ClampedArray(composite.data.buffer.slice(0)),
        },
        { colors: 8 },
      );

      if (palette.length === 0) {
        noOpReason = 'This image has no opaque pixels to sample.';
        showToast(noOpReason, 'info');
        return;
      }

      const hexes = palette.map(
        ([r, g, b]) => '#' + [r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join(''),
      );
      useEditorStore.getState().addSavedColors(hexes);
      showToast('Extracted ' + hexes.length.toString() + ' colors to swatches', 'success');
    });

    return noOpReason
      ? canvasActionNoOp(noOpReason, revisionBefore, 'workspace')
      : canvasActionApplied('Extract palette', revisionBefore, 'workspace');
  }, [deferHeavyWork, showToast]);

  const cropToSelection = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const bounds = currentDocument?.selection?.bounds;

    if (!currentDocument || !bounds) {
      showToast('No active selection to crop.', 'error');
      return;
    }

    commitCropRef.current?.({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
    showToast('Cropped to selection', 'success');
  }, [showToast]);

  const flattenImage = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    compositor.invalidate();
    const pixels = compositor.readCompositePixelsSrgb(currentDocument);
    const layer = createRasterLayer({
      name: 'Background',
      width: currentDocument.width,
      height: currentDocument.height,
    });
    compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
    const after = replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id);

    commitCompletedDocumentResourceCommand(
      'Flatten image',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
    );
    showToast('Image flattened', 'success');
  }, [commitCompletedDocumentResourceCommand, showToast]);

  const stampVisible = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    const summary = stampVisibleSummary(currentDocument);

    if (!summary) {
      showToast('Show at least one layer before stamping visible.', 'error');
      return;
    }

    compositor.invalidate();
    const pixels = compositor.readCompositePixelsSrgb(currentDocument);
    const layer = createRasterLayer({
      name: summary.layerName,
      width: currentDocument.width,
      height: currentDocument.height,
    });
    compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);

    const afterLayers = [...currentDocument.layers];
    afterLayers.splice(summary.insertIndex, 0, layer);
    const after = replaceLayers(currentDocument, afterLayers, layer.id);

    commitCompletedDocumentResourceCommand(
      'Stamp visible',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
    );
    showToast('Stamped visible composite', 'success');
  }, [commitCompletedDocumentResourceCommand, showToast]);

  const mergeDown = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument?.activeLayerId) {
      return;
    }

    const activeIndex = currentDocument.layers.findIndex((layer) => layer.id === currentDocument.activeLayerId);
    const active = currentDocument.layers[activeIndex] ?? null;
    const lowerIndex = active
      ? currentDocument.layers
          .slice(0, activeIndex)
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .find((entry) => entry.layer.parentId === active.parentId)?.index ?? -1
      : -1;
    const lower = lowerIndex >= 0 ? currentDocument.layers[lowerIndex] ?? null : null;

    if (!active || !lower || active.type === 'group' || lower.type === 'group') {
      showToast('Merge Down is available for raster or adjustment layers above a non-group layer.', 'error');
      return;
    }

    compositor.invalidate();
    const previewDocument = {
      ...currentDocument,
      layers: [lower, active],
      activeLayerId: active.id,
      selection: null,
      revision: currentDocument.revision + 1000003,
    };
    const pixels = compositor.readCompositePixelsSrgb(previewDocument);
    const mergedLayer = createRasterLayer({
      name: lower.name + ' merged',
      width: currentDocument.width,
      height: currentDocument.height,
      parentId: lower.parentId,
    });
    compositor.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data);

    const afterLayers = currentDocument.layers.filter((_, index) => index !== lowerIndex && index !== activeIndex);
    afterLayers.splice(lowerIndex, 0, mergedLayer);
    const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);

    commitCompletedDocumentResourceCommand(
      'Merge down',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
    );
    showToast('Merged layer down', 'success');
  }, [commitCompletedDocumentResourceCommand, showToast]);

  // Route a `.gimpshoproj` portable project into the Library as a fresh Local
  // project — NEVER a document tab and NEVER the compositor. Parsing +
  // materialization live in the dynamic `projectArchive` chunk (design brief: the
  // archive codec is dynamic-import-only). The archive-bomb + manifest guards in
  // `parseProjectArchive` throw on junk/oversized files, and `importProjectArchive`
  // registers no project until its metadata persists, so a failure surfaces as a
  // single error toast with no half-imported project. A clean import jumps the hub
  // to the imported project's detail view.
  const importProjectArchiveFile = useCallback(async (file: File): Promise<void> => {
    try {
      const [{ parseProjectArchive, importProjectArchive }, { ingestFilesToProject }, { syncArchiveToSnapshot }] =
        await Promise.all([
          import('@/lib/project/projectArchive'),
          import('@/lib/library/bulkIngest'),
          import('@/lib/library/syncArchive'),
        ]);

      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseProjectArchive(bytes);

      const result = await importProjectArchive(parsed, {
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
        addDocumentToProject: (projectId, ref) => useLibraryStore.getState().addDocumentToProject(projectId, ref),
        archiveToSnapshot: (archiveBytes) => syncArchiveToSnapshot(archiveBytes),
        saveSnapshot: (snapshotInput) => saveProjectDocumentSnapshotDetailed(snapshotInput),
        ingestFiles: (sources, projectId) =>
          ingestFilesToProject(sources, projectId, {
            addDocumentToProject: (targetId, ref) => useLibraryStore.getState().addDocumentToProject(targetId, ref),
          }),
      });

      openProjectHub({ section: 'projects', projectId: result.projectId });

      const importedName =
        useLibraryStore.getState().projects.find((project) => project.id === result.projectId)?.name
        ?? parsed.manifest.project.name;
      setArchiveImportResult({
        added: result.added,
        projectId: result.projectId,
        projectName: importedName,
        addedDocuments: result.addedDocuments,
        skipped: result.skipped,
      });
      if (result.added > 0 && result.skipped.length === 0) {
        showToast(`Imported “${importedName}”.`, 'success');
      }
    } catch (error) {
      showToast(errorMessage(error, `Could not import ${file.name}.`), 'error');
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
    } catch (error) {
      showToast(errorMessage(error, 'Could not delete the empty imported project.'), 'error');
    }
  }, [archiveImportResult, showToast]);

  const openFileByMode = useCallback(
    async (file: File, mode: FilePickerMode, options: OpenImageFileOptions = {}) => {
      try {
        // `.gimpshoproj` is a portable PROJECT, not a document — dispatch it FIRST
        // (before `.gimpshop`) so it can never be shadowed by a lax sniff, and route
        // it to a Library import instead of a tab. `mode` is irrelevant here: a
        // project archive is never placeable or openable-as-tab.
        if (isProjectArchiveFileCandidate(file)) {
          await importProjectArchiveFile(file);
          return;
        }

        if (isGimpshopProjectFile(file)) {
          if (mode === 'place') {
            showToast('Project files cannot be placed as layers.', 'error');
            return;
          }

          await openProjectInDocumentTab(file, options);
          return;
        }

        if (isOpenRasterFile(file)) {
          if (mode === 'place') {
            showToast('OpenRaster documents cannot be placed as a single layer. Open the document instead.', 'error');
            return;
          }

          await openOpenRasterInDocumentTab(file, options);
          return;
        }

        if (isPhotoshopFileCandidate(file)) {
          if (mode === 'place') {
            showToast('Photoshop documents cannot be placed as a single layer. Open the document instead.', 'error');
            return;
          }

          await openPhotoshopInDocumentTab(file, options);
          return;
        }

        if (isSupportedImageFile(file)) {
          await openImageInDocumentTab(file, mode, options);
        }
      } catch (error) {
        showToast(errorMessage(error, `Could not open ${file.name}.`), 'error');
      }
    },
    [importProjectArchiveFile, openImageInDocumentTab, openOpenRasterInDocumentTab, openPhotoshopInDocumentTab, openProjectInDocumentTab, showToast],
  );

  // Open a batch of picked/imported files, each into its own document tab. Stops
  // opening once the residency cap is reached and reports the skipped count as a
  // single toast rather than one error per file. Shared by the folder picker and
  // (in wave 2) the Home dashboard and Project panel.
  const openFileList = useCallback(async (files: File[], options: OpenFileListOptions = {}): Promise<void> => {
    const openable = files.filter(isOpenableFile);

    if (openable.length === 0) {
      return;
    }

    let skipped = 0;

    for (const file of openable) {
      const tabs = documentTabsRef.current;
      const activeTab = tabs.find((tab) => tab.id === activeDocumentTabIdRef.current);
      const canReuseEmptyTab = !useEditorStore.getState().document && activeTab?.kind === 'empty';

      if (!canReuseEmptyTab && !hasDocumentTabCapacity(tabs)) {
        skipped += 1;
        continue;
      }

      await openFileByMode(file, 'open', options);
    }

    if (skipped > 0) {
      showToast(`${skipped.toString()} file${skipped === 1 ? '' : 's'} skipped — document tab limit`, 'info');
    }
  }, [openFileByMode, showToast]);

  // Import every supported image in a chosen folder. Uses the File System Access
  // directory picker where available; otherwise falls back to the multi-file
  // picker so Safari/Firefox still get a bulk-open flow.
  const openFolderPicker = useCallback(async (): Promise<void> => {
    if (!supportsDirectoryPicker()) {
      filePickerModeRef.current = 'open';
      fileInputRef.current?.click();
      return;
    }

    try {
      const directory = await pickDirectory();

      if (!directory) {
        return;
      }

      const entries = await listOpenableFilesInDirectory(directory, isOpenableFileName);

      if (entries.length === 0) {
        showToast('No supported images found in that folder.', 'info');
        return;
      }

      await openFileList(entries.map((entry) => entry.file));
    } catch (error) {
      showToast(errorMessage(error, 'Could not open the selected folder.'), 'error');
    }
  }, [openFileList, showToast]);

  // Open a single file. On Chromium the File System Access picker captures a
  // re-grantable handle (recorded against the file name so captureRecentAsset can
  // pair it with the recents card); elsewhere it falls back to the hidden
  // multi-file <input>, whose change handler routes through openPickedFiles.
  const openFilePicker = useCallback(async () => {
    if (supportsFileSystemAccess()) {
      try {
        const picked = await pickOpenFile();

        if (picked) {
          pendingHandlesRef.current.set(picked.file.name, picked.handle);
          await openFileByMode(picked.file, 'open');
        }
      } catch (error) {
        showToast(errorMessage(error, 'Could not open the file.'), 'error');
      }

      return;
    }

    filePickerModeRef.current = 'open';
    fileInputRef.current?.click();
  }, [openFileByMode, showToast]);

  // Reopen a recent entry. When a re-grantable handle was captured (Chromium),
  // re-request read permission and open it losslessly; otherwise fall back to the
  // generic picker so Safari/Firefox keep the existing "pick again" behavior.
  const openRecentEntry = useCallback(async (entry: RecentFileEntry): Promise<void> => {
    const asset = useLibraryStore.getState().getRecentAsset(entry.id);
    const handle = asset?.handle;

    if (handle) {
      try {
        if (await ensureReadPermission(handle)) {
          const file = await handle.getFile();
          pendingHandlesRef.current.set(file.name, handle);
          await openFileByMode(file, 'open');
          return;
        }
      } catch {
        // Handle went stale (moved/deleted/denied) — fall through to the picker.
      }
    }

    await openFilePicker();
  }, [openFilePicker, openFileByMode]);

  // Handle a canvas drop. `handlePromises` are started synchronously in the drop
  // event (DataTransferItems are neutered once it returns) and captured against
  // their file names for lossless reopen. A single dropped file preserves the
  // exact place-vs-open behavior; multiple files each open into their own tab.
  const handleCanvasDrop = useCallback(async (
    files: File[],
    handlePromises: Array<Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>>,
  ): Promise<void> => {
    if (handlePromises.length > 0) {
      const handles = await Promise.all(handlePromises);

      for (const handle of handles) {
        if (handle && handle.kind === 'file') {
          pendingHandlesRef.current.set(handle.name, handle);
        }
      }
    }

    const openable = files.filter(isOpenableFile);

    if (openable.length === 0) {
      if (files.length > 0) {
        showToast(
          'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.',
          'error',
        );
      }

      return;
    }

    if (openable.length === 1) {
      const file = openable[0];
      await openFileByMode(
        file,
        useEditorStore.getState().document
          && !isProjectArchiveFileCandidate(file)
          && !isGimpshopProjectFile(file)
          && !isOpenRasterFile(file)
          && !isPhotoshopFileCandidate(file)
          ? 'place'
          : 'open',
      );
      return;
    }

    await openFileList(openable);
  }, [openFileByMode, openFileList, showToast]);

  const captureLibrarySnapshot = useCallback(async (
    fidelity: SnapshotFidelity,
    requestOrDocumentId?: string | LibrarySnapshotCaptureRequest,
  ): Promise<AuthoritativeSavedProjectDocumentSnapshot> => {
    const compositor = compositorRef.current;
    // Capture one immutable document revision before any GPU readback. Editor
    // commands replace the Document value rather than mutating it in place.
    const currentDocument = useEditorStore.getState().document;
    const request: LibrarySnapshotCaptureRequest = typeof requestOrDocumentId === 'string'
      ? { documentId: requestOrDocumentId }
      : requestOrDocumentId ?? {};
    const capturedDocument = request.expectedDocument ?? currentDocument;

    if (!compositor || !capturedDocument) {
      throw new Error('Open or create a document before saving it to a Library project.');
    }
    if (!librarySnapshotIdentityMatches(currentDocument, capturedDocument, request)) {
      throw new Error('The active document changed before the Library snapshot could be captured. Review the document and try again.');
    }

    // The capacity gate deliberately comes before *any* readback. In particular,
    // an editable request must never silently become a flattened one just because
    // the exact capture would exceed this device's snapshot limits.
    const capacity = await assessProjectSnapshotCapacity(capturedDocument, fidelity);
    if (capacity.decision !== 'save-requested') {
      if (capacity.decision === 'offer-flattened') {
        throw new Error('This editable snapshot is too large for this device. Choose Save Flattened Snapshot to continue.');
      }
      if (capacity.decision === 'storage-unavailable') {
        throw new Error('Library snapshot storage is unavailable in this browser.');
      }
      throw new Error('This snapshot exceeds this device’s available Library storage budget.');
    }

    if (!librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request)) {
      throw new Error('The document changed while Library snapshot storage was being prepared. Save it again to capture the latest revision.');
    }

    // Fence every GPU readback and the durable write entry point. The storage
    // helper reads synchronously through these callbacks before its first await.
    const assertCaptureStillMatches = (): void => {
      if (!librarySnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, request)) {
        throw new Error('The document changed while the Library snapshot was being captured. Save it again to capture the latest revision.');
      }
    };

    assertCaptureStillMatches();
    const composite = compositor.readCompositePixelsSrgb(capturedDocument);
    assertCaptureStillMatches();
    const saved = await saveProjectDocumentSnapshotDetailed({
      document: capturedDocument,
      fidelity,
      composite,
      readLayerPixels: (layer) => {
        assertCaptureStillMatches();
        return compositor.readLayerPixelsSrgb(layer);
      },
      readMaskPixels: (layer) => {
        assertCaptureStillMatches();
        return compositor.readMaskPixelsSrgb(layer);
      },
    });

    assertCaptureStillMatches();

    // The storage boundary computes and persists the classification. Keep this
    // assertion at the Canvas boundary so a future storage regression cannot
    // turn an explicit editable capture into a misleading flattened reference.
    if (saved.fidelity !== fidelity) {
      throw new Error('Library snapshot storage did not preserve the requested fidelity.');
    }

    return saved as AuthoritativeSavedProjectDocumentSnapshot;
  }, []);

  const openLibrarySnapshotInTab = useCallback(async (
    tileDocumentId: string,
    title: string,
  ): Promise<OpenLibrarySnapshotResult> => {
    const compositor = compositorRef.current;
    if (!compositor) {
      return { opened: false, reason: 'The WebGL editor is not ready.' };
    }

    let header;
    try {
      // Header-first means corrupt editable inventory fails before we allocate a
      // single full-size raster buffer. Flattened legacy heads normalize here.
      header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
    } catch (error) {
      return { opened: false, reason: errorMessage(error, 'The Library snapshot is corrupt.') };
    }

    if (!header) {
      return { opened: false, reason: 'This Library snapshot is unavailable on this device.' };
    }

    try {
      assertDocumentFitsTextureLimit(header.document, compositor.caps.maxTextureSize);
    } catch (error) {
      return { opened: false, reason: errorMessage(error, 'This Library snapshot exceeds the GPU texture limit.') };
    }

    const runtimeProject = remapImportedProjectIds(header.document);
    const runtimeDocument = {
      ...runtimeProject.document,
      selection: runtimeProject.document.selection
        ? {
            ...runtimeProject.document.selection,
            data: new Float32Array(runtimeProject.document.selection.data),
          }
        : null,
    };
    const opened = await runAsNewDocumentTab(title || runtimeDocument.name || 'Library Snapshot', async (transitionToken) => {
      const createdResourceIds = new Set<string>();

      try {
        // Resource loading is intentionally serial. A large layered document
        // keeps only one tile-assembled RGBA buffer live while it is uploaded.
        for (const layer of runtimeDocument.layers) {
          const sourceLayerId = runtimeProject.sourceLayerIdByRuntimeId.get(layer.id);
          const sourceSize = layerSourceSize(layer);
          if (layer.type === 'raster') {
            const sourceResourceId = sourceLayerId ? header.layerSourceResourceIds.get(sourceLayerId) : undefined;
            if (!sourceResourceId) {
              throw new Error(`Library snapshot is corrupt: raster layer “${layer.name}” has no source resource.`);
            }
            const source = await loadProjectDocumentSnapshotResource(tileDocumentId, sourceResourceId);
            if (!source) {
              throw new Error(`Library snapshot is corrupt: source pixels for “${layer.name}” are unavailable.`);
            }
            assertSnapshotResourcePixels(source, sourceSize.w, sourceSize.h, `source for “${layer.name}”`);
            compositor.uploadPixelsToLayer(layer.id, source.width, source.height, source.data);
            createdResourceIds.add(layer.id);
          } else if (ensureSnapshotMaskLayerResource(compositor.resources, layer)) {
            // Masks belong to every layer kind, but groups and adjustments have
            // no raster source upload to allocate their ResourceManager entry.
            // Allocate the backing source texture before upload, exactly as
            // tiled crash recovery does for a mask-only layer.
            createdResourceIds.add(layer.id);
          }

          if (!layer.hasMask) continue;
          const maskResourceId = sourceLayerId ? header.layerMaskResourceIds.get(sourceLayerId) : undefined;
          if (!maskResourceId) {
            throw new Error(`Library snapshot is corrupt: layer mask for “${layer.name}” is unavailable.`);
          }
          const mask = await loadProjectDocumentSnapshotResource(tileDocumentId, maskResourceId);
          if (!mask) {
            throw new Error(`Library snapshot is corrupt: layer mask for “${layer.name}” is unavailable.`);
          }
          assertSnapshotResourcePixels(mask, sourceSize.w, sourceSize.h, `mask for “${layer.name}”`);
          compositor.resources.uploadMaskData(layer.id, mask.width, mask.height, snapshotRgbaToMask(mask.data, mask.width, mask.height));
        }

        if (runtimeDocument.selection) {
          if (
            runtimeDocument.selection.width !== runtimeDocument.width
            || runtimeDocument.selection.height !== runtimeDocument.height
          ) {
            throw new Error('Library snapshot is corrupt: selection dimensions do not match its document.');
          }
          compositor.resources.updateSelectionTexture(
            runtimeDocument.selection.width,
            runtimeDocument.selection.height,
            runtimeDocument.selection.data,
          );
        } else {
          compositor.resources.updateSelectionTexture(runtimeDocument.width, runtimeDocument.height, null);
        }
        setLoadedDocument(runtimeDocument, { dirty: false, savedProjectName: null, transitionToken });
        compositor.invalidate();
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      }
    });

    return opened
      ? { opened: true, fidelity: header.fidelity }
      : { opened: false, reason: 'The Library snapshot could not be opened into a document tab.' };
  }, [runAsNewDocumentTab, setLoadedDocument]);

  // Hydrate an already-constructed document (resources uploaded by the caller)
  // into a fresh tab. Wave-2 ProjectPanel uses this to reopen project documents.
  const openDocumentInTab = useCallback(async (document: EditorDocument, title: string): Promise<void> => {
    await runAsNewDocumentTab(title || document.name || 'Document', async (transitionToken) => {
      useEditorStore.getState().setDocument(document, { dirty: false, transitionToken });
    });
  }, [runAsNewDocumentTab]);

  // Handle the hidden multi-file input: the first openable file honors the
  // picker mode (open vs place-as-layer); any remaining images open as new tabs.
  const openPickedFiles = useCallback(async (files: File[], mode: FilePickerMode): Promise<void> => {
    const openable = files.filter(isOpenableFile);

    if (openable.length === 0) {
      return;
    }

    const [first, ...rest] = openable;
    await openFileByMode(first, mode);

    if (rest.length > 0) {
      await openFileList(rest);
    }
  }, [openFileByMode, openFileList]);

  const documentTabSummaries = documentTabs.map(toDocumentTabSummary);
  const activeDocumentTab = documentTabs.find((tab) => tab.id === activeDocumentTabId) ?? null;
  const canCreateDocumentTab = activeDocumentTab?.kind === 'empty' || hasDocumentTabCapacity(documentTabs);

  useEffect(() => {
    setCanvasActions({
      renderPrecision,
      documentTabs: documentTabSummaries,
      activeDocumentTabId,
      documentTabsBusy,
      canAddDocumentTab: canCreateDocumentTab,
      documentTabsMemoryLabel: formatDocumentTabsMemory(documentTabs),
      switchDocumentTab,
      closeDocumentTab,
      openFilePicker,
      placeFilePicker,
      openImageFile: openImageInDocumentTab,
      withTransientImageDocument,
      withRevertedDocumentState,
      openFileByMode,
      openFileList,
      openFolderPicker,
      openDocumentInTab,
      captureLibrarySnapshot,
      openLibrarySnapshotInTab,
      openProjectFile: openProjectInDocumentTab,
      openOpenRasterFile: openOpenRasterInDocumentTab,
      openPhotoshopFile: openPhotoshopInDocumentTab,
      createNewDocument: createNewDocumentInTab,
      createSample: createSampleInTab,
      saveProject,
      exportOpenRaster,
      exportFlattenedOpenRaster,
      exportPhotoshop,
      exportComposite,
      snapshotComposite,
      inspectImage,
      checkpointDiff,
      executeAgentRasterTransform,
      assessAgentCanvasCapability,
      quickExportPng,
      copyCompositeToClipboard,
      cutPixelsToClipboard,
      pasteImageFromClipboard,
      resizeCanvas: resizeCanvasAction,
      scaleImage,
      contentAwareScale,
      contentAwareFill,
      contentAwareFillReviewedMask,
      opaqueCoverReviewedMask,
      regionalGaussianBlurReviewedMask,
      regionalGaussianBlurApprovedMask,
      smoothFill,
      adaptiveEqualize,
      dehazeImage,
      surfaceBlur,
      pixelSortImage,
      quantizeColors,
      ditherImage,
      superpixelMosaic,
      lowPolyImage,
      inkSketch,
      denoiseImage,
      retinexImage,
      anisotropicSmooth,
      stippleImage,
      oilPaintImage,
      halftoneImage,
      cannyEdges,
      generateNormalMap,
      tvDenoise,
      crosshatchImage,
      medianDenoise,
      pixelArtImage,
      equalizeImage,
      matchColorToBelow,
      extractImagePalette,
      previewLayerBlendMode,
      previewLookPreset,
      previewEffectSolo,
      cropToSelection,
      stampVisible,
      flattenImage,
      mergeDown,
      showToast,
      fitToWindow,
      actualSize,
    });

    return () => setCanvasActions(null);
  }, [
    activeDocumentTabId,
    actualSize,
    canCreateDocumentTab,
    captureLibrarySnapshot,
    closeDocumentTab,
    copyCompositeToClipboard,
    contentAwareScale,
    contentAwareFill,
    contentAwareFillReviewedMask,
    opaqueCoverReviewedMask,
    regionalGaussianBlurReviewedMask,
    regionalGaussianBlurApprovedMask,
    smoothFill,
    adaptiveEqualize,
    dehazeImage,
    surfaceBlur,
    pixelSortImage,
    quantizeColors,
    ditherImage,
    superpixelMosaic,
    lowPolyImage,
    inkSketch,
    denoiseImage,
    retinexImage,
    anisotropicSmooth,
    stippleImage,
    oilPaintImage,
    halftoneImage,
    cannyEdges,
    generateNormalMap,
    tvDenoise,
    crosshatchImage,
    medianDenoise,
    pixelArtImage,
    equalizeImage,
    matchColorToBelow,
    extractImagePalette,
    cutPixelsToClipboard,
    createNewDocumentInTab,
    createSampleInTab,
    cropToSelection,
    documentTabs,
    documentTabsBusy,
    exportComposite,
    exportFlattenedOpenRaster,
    exportOpenRaster,
    exportPhotoshop,
    fitToWindow,
    flattenImage,
    stampVisible,
    mergeDown,
    openDocumentInTab,
    openFileByMode,
    openFileList,
    openFilePicker,
    openFolderPicker,
    openImageInDocumentTab,
    openLibrarySnapshotInTab,
    openOpenRasterInDocumentTab,
    openPhotoshopInDocumentTab,
    openProjectInDocumentTab,
    pasteImageFromClipboard,
    placeFilePicker,
    previewLayerBlendMode,
    previewLookPreset,
    previewEffectSolo,
    quickExportPng,
    renderPrecision,
    resizeCanvasAction,
    saveProject,
    scaleImage,
    setCanvasActions,
    showToast,
    inspectImage,
    checkpointDiff,
    executeAgentRasterTransform,
    assessAgentCanvasCapability,
    snapshotComposite,
    switchDocumentTab,
    withRevertedDocumentState,
    withTransientImageDocument,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isAutomationWorkspaceTarget(event.target)) {
        return;
      }

      const state = useEditorStore.getState();

      // The global view-mode handler owns the first Escape while Solo or
      // comparison is active. Guard here as well so listener registration order cannot
      // also cancel an in-progress crop, transform, lasso, or guide focus.
      if (
        effectSoloOwnsEscape(event.key, state.effectSoloTarget)
        || effectComparisonOwnsEscape(event.key, state.compareEffectsEnabled, state.compareEffectsPeek)
      ) {
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.code === 'Space') {
        spacePressedRef.current = true;
        setSpacePanning(true);
        event.preventDefault();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spacePressedRef.current = false;
        setSpacePanning(false);
      }
    };

    const onPaste = (event: ClipboardEvent) => {
      const clipboard = event.clipboardData;

      if (!clipboard) {
        return;
      }

      const fileFromFiles = firstImageFile(clipboard.files);
      const fileFromItems =
        fileFromFiles ??
        Array.from(clipboard.items)
          .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
          .map((item) => item.getAsFile())
          .find((file): file is File => file !== null) ??
        null;

      if (fileFromItems) {
        event.preventDefault();
        openImageInDocumentTab(fileFromItems, useEditorStore.getState().document ? 'place' : 'open').catch(
          (error) => {
            showToast(errorMessage(error, 'Paste from clipboard failed.'), 'error');
          },
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [openImageInDocumentTab, showToast]);

  const getLocalPoint = useCallback((clientX: number, clientY: number): LocalPoint => {
    const rect = containerRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }, []);

	  const updateCursor = useCallback(
	    (point: LocalPoint) => {
	      brushCursorRef.current = point;

	      if (!document) {
	        if (lastCursorRef.current !== null) {
	          lastCursorRef.current = null;
	          setCursor(null);
	        }
	        return;
	      }

      const x = (point.x - viewport.panX) / viewport.zoom;
      const y = (point.y - viewport.panY) / viewport.zoom;

	      if (x < 0 || y < 0 || x >= document.width || y >= document.height) {
	        if (lastCursorRef.current !== null) {
	          lastCursorRef.current = null;
	          setCursor(null);
	        }
	        return;
	      }

	      const next = { x: Math.floor(x), y: Math.floor(y) };

	      if (!lastCursorRef.current || lastCursorRef.current.x !== next.x || lastCursorRef.current.y !== next.y) {
	        lastCursorRef.current = next;
	        setCursor(next);
	      }
	    },
	    [document, setCursor, viewport.panX, viewport.panY, viewport.zoom],
	  );

  const screenToDocument = useCallback(
    (point: LocalPoint): LocalPoint => ({
      x: (point.x - viewport.panX) / viewport.zoom,
      y: (point.y - viewport.panY) / viewport.zoom,
    }),
    [viewport.panX, viewport.panY, viewport.zoom],
  );

  const getDrawableTarget = useCallback((): DrawableTarget | null => {
    const layer = activeRasterLayer(document);

    if (!document || !layer) {
      return null;
    }

    const kind = activeEditTarget?.layerId === layer.id && activeEditTarget.kind === 'mask' && layer.hasMask ? 'mask' : 'layer';
          const sourceSize = layerSourceSize(layer);
    return {
      layer,
      kind,
      width: sourceSize.w,
      height: sourceSize.h,
      offset: layer.offset,
    };
  }, [activeEditTarget, document]);

  const copyTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (target.kind === 'mask') {
        bridge?.copyMask(target.layer.id, backupId);
      } else {
        bridge?.copyLayer(target.layer.id, backupId);
      }
    },
    [],
  );

  const restoreTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (target.kind === 'mask') {
        bridge?.restoreMask(backupId, target.layer.id);
      } else {
        bridge?.restoreLayer(backupId, target.layer.id);
      }
    },
    [],
  );

  const applyCoverage = useCallback(
    (target: DrawableTarget, coverage: Uint8Array, erase: boolean, blendMode: BlendMode = 'normal', opacity = toolOptions.brushOpacity / 100) => {
      const fg = hexToRgba(foregroundColor);
      const maskValue = lumaSrgb(fg);
      const color = target.kind === 'mask'
        ? [maskValue, maskValue, maskValue, 1] as const
        : rgbaToLinearTuple(fg);
      useEditorStore.getState().resourceBridge?.applyCoverage(
        target.layer.id,
        target.kind,
        target.width,
        target.height,
        coverage,
        color,
        opacity,
        erase,
        blendMode,
      );
      dirtyRef.current = true;
    },
    [foregroundColor, toolOptions.brushOpacity],
  );

  const applyCoverageRegion = useCallback(
    (
      target: DrawableTarget,
      backupId: string,
      rect: { x: number; y: number; w: number; h: number },
      coverage: Uint8Array,
      erase: boolean,
      blendMode: BlendMode = 'normal',
      opacity = toolOptions.brushOpacity / 100,
    ) => {
      const fg = hexToRgba(foregroundColor);
      const maskValue = lumaSrgb(fg);
      const color = target.kind === 'mask'
        ? [maskValue, maskValue, maskValue, 1] as const
        : rgbaToLinearTuple(fg);
      useEditorStore.getState().resourceBridge?.applyCoverageRegion(
        target.layer.id,
        target.kind,
        backupId,
        target.width,
        target.height,
        rect,
        coverage,
        color,
        opacity,
        erase,
        blendMode,
      );
      dirtyRef.current = true;
    },
    [foregroundColor, toolOptions.brushOpacity],
  );

  // Push the current accumulated stroke coverage to the drawable. Prefers the dirty-rect path
  // (bounded encode + scissored composite straight from the backup); falls back to the
  // full-canvas restore+apply when the stroke has no valid bounds. `restoreForFallback`
  // controls whether the full path first restores the drawable (needed mid-stroke only).
  const applyStrokeCoverage = useCallback(
    (
      target: DrawableTarget,
      backupId: string,
      strokes: readonly BrushStroke[],
      erase: boolean,
      blendMode: BlendMode,
      restoreForFallback: boolean,
    ) => {
      // Every stroke (primary + symmetry mirrors) shares one coverage buffer; upload the
      // union of their dirty rects so mirrored dabs are always inside the refreshed region.
      const primary = strokes[0];

      if (!primary) {
        return;
      }

      const rect = combinedStrokeDirtyRect(strokes);

      if (rect) {
        applyCoverageRegion(
          target,
          backupId,
          rect,
          coverageToTextureBytesRegion(primary.coverage, primary.width, rect),
          erase,
          blendMode,
        );
        return;
      }

      if (restoreForFallback) {
        restoreTarget(target, backupId);
      }

      applyCoverage(target, coverageToTextureBytes(primary.coverage), erase, blendMode);
    },
    [applyCoverage, applyCoverageRegion, restoreTarget],
  );

  const applyImage = useCallback(
    (target: DrawableTarget, pixels: Uint8Array, opacity: number) => {
      useEditorStore.getState().resourceBridge?.applyImage(target.layer.id, target.kind, target.width, target.height, pixels, opacity);
      dirtyRef.current = true;
    },
    [],
  );

  const beginPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const target = getDrawableTarget();

      if (!target) {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);

      if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) {
        return false;
      }

      const backupId = createId('paint-backup');
      copyTarget(target, backupId);
      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
      };
      const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 };
      const stroke = beginBrushStroke(
        target.width,
        target.height,
        target.offset,
        initialSample,
        paintOptions,
        document?.selection ?? null,
        target.layer,
      );
      const symmetryMode = toolOptions.symmetryMode;
      const mirrorStrokes = mirrorSourceSamples(
        target.layer,
        document?.width ?? target.width,
        document?.height ?? target.height,
        initialSample,
        symmetryMode,
      ).map((mirrorSample) => forkBrushStroke(stroke, mirrorSample, paintOptions, document?.selection ?? null));
      strokeRef.current = {
        pointerId: event.pointerId,
        layerId: target.layer.id,
        targetKind: target.kind,
        width: target.width,
        height: target.height,
        backupId,
        stroke,
        symmetryMode,
        mirrorStrokes,
        smoother: createSmoother(initialSample),
        lastRaw: initialSample,
      };
      applyStrokeCoverage(
        target,
        backupId,
        [stroke, ...mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        false,
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, copyTarget, document, getDrawableTarget, toolOptions],
  );

  const continuePaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== event.pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const rawSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 };
      session.lastRaw = rawSample;
      const smoothed = smoothSample(session.smoother, rawSample, toolOptions.brushSmoothing);
      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
      };
      const selection = document?.selection ?? null;
      extendBrushStroke(session.stroke, smoothed, paintOptions, selection);

      // Mirror the smoothed sample about the document centre and drive each mirror image
      // through its own sibling stroke (shared coverage → one undo, union dirty-rect).
      const mirrorSamples = mirrorSourceSamples(
        target.layer,
        document?.width ?? session.width,
        document?.height ?? session.height,
        smoothed,
        session.symmetryMode,
      );
      for (let index = 0; index < session.mirrorStrokes.length; index += 1) {
        const mirrorStroke = session.mirrorStrokes[index];
        const mirrorSample = mirrorSamples[index];

        if (mirrorStroke && mirrorSample) {
          extendBrushStroke(mirrorStroke, mirrorSample, paintOptions, selection);
        }
      }

      applyStrokeCoverage(
        target,
        session.backupId,
        [session.stroke, ...session.mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        true,
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, document, getDrawableTarget, toolOptions],
  );

  const finishPaint = useCallback(
    (pointerId: number) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return;
      }

      // Flush the trailing gap: the stabilizer cursor lags behind the release
      // point, so stamp one last segment out to the final raw sample before the
      // stroke commits (otherwise smoothed strokes end short).
      const flushSample = flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        const paintOptions: BrushOptions = {
          size: toolOptions.brushSize,
          hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        };
        const selection = document?.selection ?? null;
        extendBrushStroke(session.stroke, flushSample, paintOptions, selection);

        const mirrorSamples = mirrorSourceSamples(
          target.layer,
          document?.width ?? session.width,
          document?.height ?? session.height,
          flushSample,
          session.symmetryMode,
        );
        for (let index = 0; index < session.mirrorStrokes.length; index += 1) {
          const mirrorStroke = session.mirrorStrokes[index];
          const mirrorSample = mirrorSamples[index];

          if (mirrorStroke && mirrorSample) {
            extendBrushStroke(mirrorStroke, mirrorSample, paintOptions, selection);
          }
        }

        applyStrokeCoverage(
          target,
          session.backupId,
          [session.stroke, ...session.mirrorStrokes],
          activeTool === 'eraser',
          activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
          true,
        );
      }

      if (toolOptions.brushOpacity <= 0 || !session.stroke.coverage.some((value) => value > 0)) {
        useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
        strokeRef.current = null;
        return;
      }

      const finalId = createId('paint-final');
      copyTarget(target, finalId);
      const backupId = session.backupId;
      const label = activeTool === 'eraser' ? 'Erase stroke' : activeTool === 'pencil' ? 'Pencil stroke' : 'Brush stroke';
      const eraserLeavesVisibleContent = activeTool !== 'eraser'
        || (useEditorStore.getState().resourceBridge?.captureHistogram(target.layer)?.sampleCount ?? 0) > 0;
      commitCompletedResourceCommand(
        label,
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
        { consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent },
      );
      strokeRef.current = null;
    },
    [activeTool, applyStrokeCoverage, commitCompletedResourceCommand, copyTarget, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const beginClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, mode: 'clone' | 'heal' = 'clone') => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();
      const sourcePoint = cloneSourceRef.current;

      if (!compositor || !currentDocument || !target || target.kind !== 'layer') {
        return false;
      }

      if (!sourcePoint) {
        showToast(
          mode === 'heal'
            ? 'Alt-click the Healing Brush to set a source point.'
            : 'Alt-click the Clone tool to set a source point.',
          'info',
        );
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);

      if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) {
        return false;
      }

      const sourcePixels = toolOptions.cloneSampleMerged
        ? compositor.readCompositePixelsSrgb(currentDocument)
        : compositor.readLayerPixelsSrgb(target.layer);

      if (!sourcePixels) {
        return false;
      }

      // Heal blends toward the active layer's own pre-stroke tone, so it always
      // needs the layer readback as the boundary destination (which equals the
      // source when sampling the layer rather than the merged composite).
      const destPixels = mode === 'heal'
        ? (toolOptions.cloneSampleMerged ? compositor.readLayerPixelsSrgb(target.layer) : sourcePixels)
        : null;

      if (mode === 'heal' && !destPixels) {
        return false;
      }

      const sourceBufferPoint = toolOptions.cloneSampleMerged
        ? sourcePoint
        : documentToSourcePoint(target.layer, sourcePoint);

      if (sourceBufferPoint.x < 0 || sourceBufferPoint.y < 0 || sourceBufferPoint.x >= sourcePixels.width || sourceBufferPoint.y >= sourcePixels.height) {
        showToast(toolOptions.cloneSampleMerged ? 'Clone source is outside the document.' : 'Clone source is outside the active layer.', 'info');
        return false;
      }

      const backupId = createId('clone-backup');
      copyTarget(target, backupId);
      const stroke = beginBrushStroke(
        target.width,
        target.height,
        target.offset,
        { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 },
        {
          size: toolOptions.brushSize,
          hardness: toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: 'brush',
        },
        currentDocument.selection,
        target.layer,
      );
      const destinationBufferPoint = toolOptions.cloneSampleMerged ? docPoint : layerPoint;
      const { offset: sampleOffset, nextAlignedOffset } = cloneSampleOffset(
        sourceBufferPoint,
        destinationBufferPoint,
        cloneAlignedOffsetRef.current,
        toolOptions.cloneAligned,
      );
      cloneAlignedOffsetRef.current = nextAlignedOffset;
      const sampleSpace = toolOptions.cloneSampleMerged ? 'document' as const : 'layer' as const;
      const layerGeometry = {
        offset: { ...target.layer.offset },
        rotation: target.layer.rotation,
        size: { ...target.layer.size },
        sourceSize: { ...target.layer.sourceSize },
      };
      const outputPixels = mode === 'heal' && destPixels
        ? healPixelsFromStroke(stroke, sourcePixels, destPixels, sampleOffset, sampleSpace, layerGeometry)
        : clonePixelsFromStroke(stroke, sourcePixels, sampleOffset, sampleSpace, layerGeometry);
      const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 };
      cloneRef.current = {
        pointerId: event.pointerId,
        layerId: target.layer.id,
        mode,
        width: target.width,
        height: target.height,
        backupId,
        stroke,
        sourcePixels,
        destPixels,
        outputPixels,
        sampleOffset,
        sampleSpace,
        layerGeometry,
        smoother: createSmoother(initialSample),
        lastRaw: initialSample,
      };
      applyImage(target, outputPixels, toolOptions.brushOpacity / 100);
      return true;
    },
    [applyImage, copyTarget, getDrawableTarget, showToast, toolOptions],
  );

  const continueClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = cloneRef.current;
      const target = getDrawableTarget();

      if (!session || !target || target.kind !== 'layer' || session.pointerId !== event.pointerId || session.layerId !== target.layer.id) {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const rawSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: event.pressure || 1 };
      session.lastRaw = rawSample;
      const smoothed = smoothSample(session.smoother, rawSample, toolOptions.brushSmoothing);
      extendBrushStroke(
        session.stroke,
        smoothed,
        {
          size: toolOptions.brushSize,
          hardness: toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: 'brush',
        },
        document?.selection ?? null,
      );
      restoreTarget(target, session.backupId);
      session.outputPixels = session.mode === 'heal' && session.destPixels
        ? healPixelsFromStroke(
            session.stroke,
            session.sourcePixels,
            session.destPixels,
            session.sampleOffset,
            session.sampleSpace,
            session.layerGeometry,
          )
        : clonePixelsFromStroke(
            session.stroke,
            session.sourcePixels,
            session.sampleOffset,
            session.sampleSpace,
            session.layerGeometry,
          );
      applyImage(target, session.outputPixels, toolOptions.brushOpacity / 100);
      return true;
    },
    [applyImage, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const finishClone = useCallback(
    (pointerId: number) => {
      const session = cloneRef.current;
      const target = getDrawableTarget();

      if (!session || !target || target.kind !== 'layer' || session.pointerId !== pointerId || session.layerId !== target.layer.id) {
        return;
      }

      // Flush the trailing gap so a smoothed clone/heal reaches the release point.
      const flushSample = flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        extendBrushStroke(
          session.stroke,
          flushSample,
          {
            size: toolOptions.brushSize,
            hardness: toolOptions.brushHardness,
            opacity: toolOptions.brushOpacity,
            flow: toolOptions.brushFlow,
            spacing: toolOptions.brushSpacing,
            kind: 'brush',
          },
          document?.selection ?? null,
        );
        restoreTarget(target, session.backupId);
        session.outputPixels = session.mode === 'heal' && session.destPixels
          ? healPixelsFromStroke(
              session.stroke,
              session.sourcePixels,
              session.destPixels,
              session.sampleOffset,
              session.sampleSpace,
              session.layerGeometry,
            )
          : clonePixelsFromStroke(
              session.stroke,
              session.sourcePixels,
              session.sampleOffset,
              session.sampleSpace,
              session.layerGeometry,
            );
        applyImage(target, session.outputPixels, toolOptions.brushOpacity / 100);
      }

      if (toolOptions.brushOpacity <= 0 || !hasVisibleAlpha(session.outputPixels)) {
        useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
        cloneRef.current = null;
        return;
      }

      const finalId = createId('clone-final');
      copyTarget(target, finalId);
      const backupId = session.backupId;
      commitCompletedResourceCommand(
        session.mode === 'heal' ? 'Healing brush' : 'Clone stamp',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
        { consumesFreshCanvas: true },
      );
      cloneRef.current = null;
    },
    [applyImage, commitCompletedResourceCommand, copyTarget, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const applyLiquifyPath = useCallback(
    (field: LiquifyField, from: LocalPoint, to: LocalPoint, gridScale: number) => {
      const { liquifyMode, liquifySize, liquifyStrength } = useEditorStore.getState().toolOptions;
      const radiusLayer = Math.max(1, liquifySize / 2);
      const strength = liquifyStrength / 100;
      const deltaX = to.x - from.x;
      const deltaY = to.y - from.y;
      const distance = Math.hypot(deltaX, deltaY);
      const steps = Math.max(1, Math.ceil(distance / Math.max(1, radiusLayer * 0.25)));

      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        applyLiquifyDab(field, {
          x: (from.x + deltaX * t) * gridScale,
          y: (from.y + deltaY * t) * gridScale,
          dx: (deltaX / steps) * gridScale,
          dy: (deltaY / steps) * gridScale,
          radius: radiusLayer * gridScale,
          strength,
          mode: liquifyMode,
        });
      }
    },
    [],
  );

  const beginLiquify = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const target = getDrawableTarget();
      const bridge = useEditorStore.getState().resourceBridge;

      if (!bridge || !target || target.kind !== 'layer') {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);

      if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) {
        return false;
      }

      // Free any backup left behind by a prior stroke that never committed (e.g. a
      // finishLiquify early-return) before this stroke overwrites the ref.
      if (liquifyRef.current?.backupId) {
        bridge.disposeBackup(liquifyRef.current.backupId);
        liquifyRef.current = null;
      }

      const grid = liquifyGridSize(target.width, target.height);
      const field = createLiquifyField(grid.width, grid.height);
      const gridScale = grid.width / target.width;
      const backupId = createId('liquify-backup');
      bridge.copyLayer(target.layer.id, backupId);
      applyLiquifyPath(field, layerPoint, layerPoint, gridScale);
      bridge.applyDisplacementWarp(target.layer.id, backupId, grid.width, grid.height, field.data);
      liquifyRef.current = {
        pointerId: event.pointerId,
        layerId: target.layer.id,
        width: target.width,
        height: target.height,
        backupId,
        field,
        gridScale,
        lastLayerPoint: layerPoint,
      };
      dirtyRef.current = true;
      return true;
    },
    [applyLiquifyPath, getDrawableTarget],
  );

  const continueLiquify = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = liquifyRef.current;
      const target = getDrawableTarget();

      if (
        !session ||
        !target ||
        target.kind !== 'layer' ||
        session.pointerId !== event.pointerId ||
        session.layerId !== target.layer.id ||
        target.width !== session.width ||
        target.height !== session.height
      ) {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      applyLiquifyPath(session.field, session.lastLayerPoint, layerPoint, session.gridScale);
      session.lastLayerPoint = layerPoint;
      useEditorStore
        .getState()
        .resourceBridge?.applyDisplacementWarp(session.layerId, session.backupId, session.field.width, session.field.height, session.field.data);
      dirtyRef.current = true;
      return true;
    },
    [applyLiquifyPath, getDrawableTarget],
  );

  const finishLiquify = useCallback(
    (pointerId: number) => {
      const session = liquifyRef.current;
      const target = getDrawableTarget();

      if (!session || !target || target.kind !== 'layer' || session.pointerId !== pointerId || session.layerId !== target.layer.id) {
        return;
      }

      const finalId = createId('liquify-final');
      copyTarget(target, finalId);
      const backupId = session.backupId;
      commitCompletedResourceCommand(
        'Liquify',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
      );
      liquifyRef.current = null;
    },
    [commitCompletedResourceCommand, copyTarget, getDrawableTarget, restoreTarget],
  );

  const runBucketFill = useCallback(
    (docPoint: LocalPoint) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!compositor || !currentDocument || !target) {
        return;
      }

      const sourceIsDocument = toolOptions.bucketSampleMerged;
      const sourcePixels = sourceIsDocument ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(target.layer);

      if (!sourcePixels) {
        return;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(layerPoint.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(layerPoint.y);

      if (sx < 0 || sy < 0 || sx >= sourcePixels.width || sy >= sourcePixels.height) {
        return;
      }

      const pixelBuffer: PixelBuffer = sourcePixels;
      const region = toolOptions.bucketContiguous
        ? fuzzySelect(pixelBuffer, sx, sy, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
            diagonal: toolOptions.bucketDiagonal,
          })
        : selectByColor(pixelBuffer, sy * sourcePixels.width + sx, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
          });
      const coverage = coverageFromSelection(target, region, currentDocument.selection, sourceIsDocument);

      if (toolOptions.fillOpacity <= 0 || !coverage.some((value) => value > 0)) {
        return;
      }

      const backupId = createId('bucket-backup');
      const finalId = createId('bucket-final');
      copyTarget(target, backupId);
      applyCoverage(target, coverage, false, 'normal', toolOptions.fillOpacity / 100);
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Bucket fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [applyCoverage, commitCompletedResourceCommand, copyTarget, getDrawableTarget, restoreTarget, toolOptions],
  );

  const runWandSelect = useCallback(
    (docPoint: LocalPoint) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!compositor || !currentDocument || !layer) {
        return;
      }

      const sourceIsDocument = toolOptions.wandSampleMerged;
      const sourcePixels = sourceIsDocument ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(layer);

      if (!sourcePixels) {
        return;
      }

      const layerPoint = documentToSourcePoint(layer, docPoint);
      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(layerPoint.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(layerPoint.y);

      if (sx < 0 || sy < 0 || sx >= sourcePixels.width || sy >= sourcePixels.height) {
        return;
      }

      const rawSelection = toolOptions.wandContiguous
        ? fuzzySelect(sourcePixels, sx, sy, {
            threshold: toolOptions.wandThreshold,
            criterion: toolOptions.wandCriterion,
            antialias: toolOptions.wandAntialias,
            diagonal: toolOptions.wandDiagonal,
          })
        : selectByColor(sourcePixels, sy * sourcePixels.width + sx, {
            threshold: toolOptions.wandThreshold,
            criterion: toolOptions.wandCriterion,
            antialias: toolOptions.wandAntialias,
          });
      const selection = sourceIsDocument ? rawSelection : layerSelectionToDocument(currentDocument, layer, rawSelection);
      applySelection(applyFeatherRadius(selection, toolOptions.wandFeather, true), toolOptions.selectionMode, 'Fuzzy select');
    },
    [applySelection, toolOptions],
  );

  const runPicker = useCallback(
    (docPoint: LocalPoint, background: boolean) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return;
      }

      let color: RgbaColor | null = null;

      try {
        if (toolOptions.pickerSampleMerged) {
          color = samplePixels(compositor.readCompositePixelsSrgb(currentDocument), docPoint.x, docPoint.y, toolOptions.pickerSampleSize);
        } else {
          const layer = activeRasterLayer(currentDocument);

          if (!layer) {
            showToast('No active raster layer to sample.', 'error');
            return;
          }

          const pixels = compositor.readLayerPixelsSrgb(layer);

          if (!pixels) {
            showToast('Could not sample the active layer.', 'error');
            return;
          }

          const layerPoint = documentToSourcePoint(layer, docPoint);
          color = samplePixels(pixels, layerPoint.x, layerPoint.y, toolOptions.pickerSampleSize);
        }
      } catch (error) {
        showToast(errorMessage(error, 'Could not sample that pixel.'), 'error');
        return;
      }

      if (!color) {
        return;
      }

      const hex = rgbaToHex(color);

      if (background) {
        setBackgroundColor(hex);
      } else {
        setForegroundColor(hex);
      }

      recordPickedColor({
        hex,
        target: background ? 'background' : 'foreground',
        source: toolOptions.pickerSampleMerged ? 'merged' : 'layer',
        sampleSize: toolOptions.pickerSampleSize,
        x: Math.floor(docPoint.x),
        y: Math.floor(docPoint.y),
      });
    },
    [recordPickedColor, setBackgroundColor, setForegroundColor, showToast, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  const commitGradient = useCallback(
    (line: GradientLine) => {
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!currentDocument || !target) {
        return;
      }

      if (toolOptions.fillOpacity <= 0) {
        return;
      }

      const layerLine = {
        start: documentToSourcePoint(target.layer, line.start),
        end: documentToSourcePoint(target.layer, line.end),
      };
      const pixels = createGradientPixels(
        target.width,
        target.height,
        target.offset,
        layerLine,
        foregroundColor,
        backgroundColor,
        {
          shape: toolOptions.gradientShape,
          colorMode: toolOptions.gradientColorMode,
          blendSpace: toolOptions.gradientBlendSpace,
          reverse: toolOptions.gradientReverse,
          dither: toolOptions.gradientDither,
          stops: toolOptions.gradientStops,
        },
        currentDocument.selection,
        target.layer,
      );

      if (!hasVisibleAlpha(pixels)) {
        return;
      }

      const backupId = createId('gradient-backup');
      const finalId = createId('gradient-final');
      copyTarget(target, backupId);
      applyImage(target, pixels, toolOptions.fillOpacity / 100);
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Gradient fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        target.width * target.height * 8 * 2,
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [
      applyImage,
      backgroundColor,
      commitCompletedResourceCommand,
      copyTarget,
      foregroundColor,
      getDrawableTarget,
      restoreTarget,
      toolOptions,
    ],
  );

  const commitCrop = useCallback(
    (rect: RectShape) => {
      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        return;
      }

      const crop = clampRectToDocument(rect, currentDocument);

      if (!rectHasArea(crop)) {
        return;
      }

      const cropWidth = Math.max(1, Math.round(crop.w));
      const cropHeight = Math.max(1, Math.round(crop.h));
      const cropIsUnchanged = Math.abs(crop.x) < 1e-6
        && Math.abs(crop.y) < 1e-6
        && Math.abs(crop.w - currentDocument.width) < 1e-6
        && Math.abs(crop.h - currentDocument.height) < 1e-6
        && currentDocument.selection === null;

      if (cropIsUnchanged) {
        setInteraction(null);
        return;
      }

      const afterLayers = currentDocument.layers.map((layer) => ({
        ...layer,
        offset: { x: layer.offset.x - crop.x, y: layer.offset.y - crop.y },
      }));
      const after = {
        ...replaceLayers(currentDocument, afterLayers, currentDocument.activeLayerId),
        width: cropWidth,
        height: cropHeight,
        guides: cropGuides(currentDocument.guides, {
          x: crop.x,
          y: crop.y,
          w: cropWidth,
          h: cropHeight,
        }),
        selection: null,
      };
      commitDocumentChange('Crop', currentDocument, after);
      setInteraction(null);
    },
    [commitDocumentChange],
  );
  commitCropRef.current = commitCrop;

  const commitTransform = useCallback(
    (rect: RectShape) => {
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!currentDocument || !layer || !rectHasArea(rect)) {
        return;
      }

      const nextX = Math.round(rect.x);
      const nextY = Math.round(rect.y);
      const nextWidth = Math.max(1, Math.round(rect.w));
      const nextHeight = Math.max(1, Math.round(rect.h));

      if (
        nextX === layer.offset.x
        && nextY === layer.offset.y
        && nextWidth === layer.size.w
        && nextHeight === layer.size.h
      ) {
        setInteraction(null);
        return;
      }

      const after = updateLayer(currentDocument, layer.id, (current) => ({
        ...current,
        offset: { x: nextX, y: nextY },
        size: { w: nextWidth, h: nextHeight },
      }));
      commitDocumentChange('Free transform', currentDocument, after);
      setInteraction(null);
    },
    [commitDocumentChange],
  );

  const commitRotation = useCallback(
    (draft: TransformInteraction) => {
      if (Math.abs(draft.rotation - draft.startRotation) < 1e-6) {
        previewDocument(draft.before);
        setInteraction(null);
        return;
      }

      const after = updateLayer(draft.before, draft.layerId, (layer) => ({
        ...layer,
        rotation: draft.rotation,
      }));

      commitDocumentChange('Free transform', draft.before, after);
      setInteraction(null);
    },
    [commitDocumentChange, previewDocument],
  );

  const startGuideDrag = (
    pointerId: number,
    orientation: GuideOrientation,
    point: LocalPoint,
    guideId: string | null,
  ) => {
    const draft: GuideDragSession = {
      guideId,
      orientation,
      pointerId,
      point,
      position: guideCoordinate(point, orientation),
    };
    guideDragRef.current = draft;
    setGuideDraft(draft);
    setSelectedGuideId(guideId);
  };

  const cancelActiveMutationForTouchGesture = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    const stroke = strokeRef.current;
    const clone = cloneRef.current;
    const liquify = liquifyRef.current;
    const move = moveRef.current;

    if (stroke) {
      if (stroke.targetKind === 'mask') {
        bridge?.restoreMask(stroke.backupId, stroke.layerId);
      } else {
        bridge?.restoreLayer(stroke.backupId, stroke.layerId);
      }
      bridge?.disposeBackup(stroke.backupId);
      strokeRef.current = null;
    }

    if (clone) {
      bridge?.restoreLayer(clone.backupId, clone.layerId);
      bridge?.disposeBackup(clone.backupId);
      cloneRef.current = null;
    }

    if (liquify) {
      bridge?.restoreLayer(liquify.backupId, liquify.layerId);
      bridge?.disposeBackup(liquify.backupId);
      liquifyRef.current = null;
    }

    if (move) {
      previewDocument(move.before);
      moveRef.current = null;
    }

    if (interaction?.type === 'transform') {
      previewDocument(interaction.before);
    }

    guideDragRef.current = null;
    setGuideDraft(null);
    setInteraction(null);
    panRef.current = null;
    setIsPanning(false);
    dirtyRef.current = true;
  };

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);

    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      return;
    }

    const layerIds = layersAtDocumentPoint(document, docPoint).map((layer) => layer.id);

    if (layerIds.length === 0) {
      return;
    }

    event.preventDefault();
    setInlineTextEdit(null);
    setLayerPicker({ x: point.x, y: point.y, layerIds });
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (!document || (activeTool !== 'move' && activeTool !== 'text')) {
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);
    const layer = textLayerAtDocumentPoint(document, docPoint);

    if (layer && beginInlineTextEdit(layer)) {
      moveRef.current = null;
      previewDocument(document);
      event.preventDefault();
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      event.preventDefault();
      return;
    }
    if (!document) {
      return;
    }

    if (event.button === 2) {
      return;
    }

    setLayerPicker(null);

    if (inlineTextEdit) {
      commitInlineTextEdit();
    }

    const shouldPan = event.button === 1 || activeTool === 'hand' || spacePressedRef.current;
    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);

    if (event.pointerType === 'touch') {
      touchPointersRef.current.set(event.pointerId, point);

      if (pinchRef.current) {
        touchGesturePointerIdsRef.current.add(event.pointerId);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      if (touchPointersRef.current.size >= 2) {
        const entries = Array.from(touchPointersRef.current.entries()).slice(0, 2);
        const first = entries[0];
        const second = entries[1];

        if (first && second) {
          cancelActiveMutationForTouchGesture();
          const center = {
            x: (first[1].x + second[1].x) * 0.5,
            y: (first[1].y + second[1].y) * 0.5,
          };
          const startDistance = Math.max(1, Math.hypot(second[1].x - first[1].x, second[1].y - first[1].y));
          pinchRef.current = {
            anchor: {
              x: (center.x - viewport.panX) / viewport.zoom,
              y: (center.y - viewport.panY) / viewport.zoom,
            },
            pointerIds: [first[0], second[0]],
            startDistance,
            startZoom: viewport.zoom,
          };
          touchGesturePointerIdsRef.current.add(first[0]);
          touchGesturePointerIdsRef.current.add(second[0]);
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }
      }
    }

    if (event.button === 0 && !spacePressedRef.current) {
      const rulerOrientation = showRulers && showGuides
        ? point.y >= 0 && point.y < RULER_TOP_HEIGHT && point.x >= RULER_LEFT_WIDTH
          ? 'horizontal'
          : point.x >= 0 && point.x < RULER_LEFT_WIDTH && point.y >= RULER_TOP_HEIGHT
            ? 'vertical'
            : null
        : null;

      if (rulerOrientation) {
        startGuideDrag(event.pointerId, rulerOrientation, docPoint, null);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      const pointerTarget = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-canvas-guide-id]')
        : null;
      const targetedGuide = pointerTarget?.dataset.canvasGuideId
        ? document.guides.find((guide) => guide.id === pointerTarget.dataset.canvasGuideId) ?? null
        : docPoint.x >= 0 && docPoint.y >= 0 && docPoint.x <= document.width && docPoint.y <= document.height
          ? nearestGuideAtPoint(document.guides, docPoint, viewport.zoom)
          : null;

      if (showGuides && targetedGuide && activeTool === 'move' && !shouldPan) {
        pointerTarget?.focus();
        startGuideDrag(
          event.pointerId,
          targetedGuide.orientation,
          docPoint,
          targetedGuide.id,
        );
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      setSelectedGuideId(null);
    }

    if (shouldPan) {
      panRef.current = {
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        panX: viewport.panX,
        panY: viewport.panY,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      event.preventDefault();
      return;
    }

    if (activeTool === 'crop' && interaction?.type === 'crop') {
      const cropRect = clampRectToDocument(interaction.rect, document);
      const target = rectHasArea(cropRect) ? hitCropTarget(cropRect, docPoint, viewport.zoom) : null;

      if (target && target !== 'draw') {
        setInteraction({
          ...interaction,
          current: docPoint,
          rect: cropRect,
          start: docPoint,
          drag: {
            pointerId: event.pointerId,
            kind: target,
            start: docPoint,
            baseRect: cropRect,
          },
        });
        setCropHoverTarget(target);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
    }

    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      return;
    }

    if (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser') {
      if (beginPaint(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'clone' || activeTool === 'heal') {
      if (event.altKey) {
        cloneSourceRef.current = docPoint;
        cloneAlignedOffsetRef.current = null;
        showToast(activeTool === 'heal' ? 'Heal source set' : 'Clone source set', 'success');
        event.preventDefault();
        return;
      }

      if (beginClone(event, docPoint, activeTool === 'heal' ? 'heal' : 'clone')) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'liquify') {
      if (beginLiquify(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'bucket') {
      runBucketFill(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'wand') {
      runWandSelect(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'picker') {
      const pickBackground = toolOptions.pickerTarget === 'background' ? !event.altKey : event.altKey;
      runPicker(docPoint, pickBackground);
      event.preventDefault();
      return;
    }

    if (activeTool === 'text') {
      const existingTextLayer = textLayerAtDocumentPoint(document, docPoint);

      if (existingTextLayer && beginInlineTextEdit(existingTextLayer)) {
        event.preventDefault();
        return;
      }

      useEditorStore.getState().addTextLayer({
        align: toolOptions.textAlign,
        bold: toolOptions.textBold,
        color: foregroundColor,
        content: toolOptions.textContent,
        fontFamily: toolOptions.textFontFamily,
        fontSize: toolOptions.textFontSize,
        italic: toolOptions.textItalic,
        letterSpacing: toolOptions.textLetterSpacing,
        lineHeight: toolOptions.textLineHeight,
        position: docPoint,
      });
      const createdLayerId = useEditorStore.getState().document?.activeLayerId ?? null;
      const createdLayer = useEditorStore.getState().document?.layers.find((layer) => layer.id === createdLayerId) ?? null;
      if (createdLayer?.text) {
        beginInlineTextEdit(createdLayer);
      }
      showToast('Text layer added · type on canvas, then commit', 'success');
      event.preventDefault();
      return;
    }

    if (activeTool === 'zoom') {
      const nextZoom = viewport.zoom * (event.altKey ? 1 / 1.25 : 1.25);
      zoomAtPoint(point.x, point.y, nextZoom);
      showZoomReadout(nextZoom);
      event.preventDefault();
      return;
    }

    if (activeTool === 'move') {
      const layer = moveTargetLayer(document, docPoint, toolOptions.moveAutoSelect);

      if (!layer || layer.locked) {
        return;
      }

      if (document.activeLayerId !== layer.id) {
        useEditorStore.getState().setActiveLayer(layer.id);
      }

      moveRef.current = {
        pointerId: event.pointerId,
        before: document,
        layerId: layer.id,
        start: docPoint,
        offset: layer.offset,
        offsets: moveTargetOffsets(document, layer),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'marquee' && toolOptions.marqueeStyle === 'fixed-size') {
      // Fixed Size: skip drag-resize math and drop an exact-size rect anchored at
      // the click point, clamped into the document. A 'move' drag lets the user
      // reposition the same-size rect before releasing; pointer-up rasterizes it
      // through the shared feather/selection-mode path below.
      const rect = fixedSizeRect(docPoint, toolOptions.marqueeFixedWidth, toolOptions.marqueeFixedHeight, {
        width: document.width,
        height: document.height,
      });
      setInteraction({
        type: 'marquee',
        start: docPoint,
        current: docPoint,
        rect,
        drag: {
          pointerId: event.pointerId,
          kind: 'move',
          start: docPoint,
          baseRect: rect,
        },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'marquee' || activeTool === 'crop') {
      const aspectRatio = activeTool === 'crop'
        ? aspectRatioPresetValue(toolOptions.cropAspectRatio)
        : aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      const rect = normalizedRect(docPoint, docPoint, event.shiftKey, event.altKey, aspectRatio);
      setInteraction({
        type: activeTool,
        start: docPoint,
        current: docPoint,
        rect,
        drag: {
          pointerId: event.pointerId,
          kind: 'draw',
          start: docPoint,
          baseRect: rect,
        },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'lasso') {
      if (toolOptions.lassoMode === 'polygon') {
        const existing = interaction?.type === 'lasso' && interaction.mode === 'polygon' ? interaction : null;
        const points = existing ? [...existing.points, docPoint] : [docPoint];

        if (event.detail >= 2 && points.length >= 3) {
          const selection = rasterizePolygon(points, { width: document.width, height: document.height, antialias: true });
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
          setInteraction(null);
        } else {
          setInteraction({ type: 'lasso', mode: 'polygon', points, preview: docPoint });
        }
      } else {
        setInteraction({ type: 'lasso', mode: 'freehand', points: [docPoint] });
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'gradient') {
      setInteraction({ type: 'gradient', start: docPoint, current: docPoint });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'transform') {
      const layer = activeRasterLayer(document);

      if (!layer) {
        return;
      }

      const rotate = shouldRotateTransform(layer, docPoint, viewport.zoom);
      const rect = layerRect(layer);
      const start = rotate ? docPoint : { x: layer.offset.x, y: layer.offset.y };

      setInteraction({
        type: 'transform',
        mode: rotate ? 'rotate' : 'scale',
        layerId: layer.id,
        before: document,
        start,
        current: docPoint,
        rect: rotate
          ? rect
          : {
              x: layer.offset.x,
              y: layer.offset.y,
              w: Math.max(1, docPoint.x - layer.offset.x),
              h: Math.max(1, docPoint.y - layer.offset.y),
            },
        startRotation: layer.rotation,
        rotation: layer.rotation,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    event.preventDefault();
  };

  const abandonPointerSessionsForBusyTab = (event: PointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    touchPointersRef.current.delete(event.pointerId);
    touchGesturePointerIdsRef.current.delete(event.pointerId);
    panRef.current = null;
    pinchRef.current = null;
    guideDragRef.current = null;
    setGuideDraft(null);
    setIsPanning(false);
    // Raster rollback ownership stays with its session; transitions reject
    // active sessions before switching, so a busy pointer event must never
    // discard a backup or replay a source preview into the transient document.
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      abandonPointerSessionsForBusyTab(event);
      event.preventDefault();
      return;
    }
    const point = getLocalPoint(event.clientX, event.clientY);

    if (event.pointerType === 'touch' && touchPointersRef.current.has(event.pointerId)) {
      touchPointersRef.current.set(event.pointerId, point);
      const pinch = pinchRef.current;

      if (pinch && touchGesturePointerIdsRef.current.has(event.pointerId)) {
        const first = touchPointersRef.current.get(pinch.pointerIds[0]);
        const second = touchPointersRef.current.get(pinch.pointerIds[1]);

        if (first && second) {
          setViewport(viewportForPinch(pinch, first, second));
        }

        event.preventDefault();
        return;
      }

      if (touchGesturePointerIdsRef.current.has(event.pointerId)) {
        event.preventDefault();
        return;
      }
    }

    const guideDrag = guideDragRef.current;

    if (guideDrag && guideDrag.pointerId === event.pointerId) {
      const docPoint = screenToDocument(point);
      const nextDraft = {
        ...guideDrag,
        point: docPoint,
        position: guideCoordinate(docPoint, guideDrag.orientation),
      };
      guideDragRef.current = nextDraft;
      setGuideDraft(nextDraft);
      event.preventDefault();
      return;
    }

    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      setViewport({
        panX: pan.panX + point.x - pan.startX,
        panY: pan.panY + point.y - pan.startY,
      });
      event.preventDefault();
      return;
    }

    updateCursor(point);
    const docPoint = screenToDocument(point);
    const cropTarget = activeTool === 'crop' && interaction?.type === 'crop' && document
      ? (() => {
          const cropRect = clampRectToDocument(interaction.rect, document);
          return rectHasArea(cropRect) ? hitCropTarget(cropRect, docPoint, viewport.zoom) : null;
        })()
      : null;

    setCropHoverTarget((current) => (current === cropTarget ? current : cropTarget));

    if (continuePaint(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueClone(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueLiquify(event, docPoint)) {
      event.preventDefault();
      return;
    }

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId && document) {
      let dx = docPoint.x - move.start.x;
      let dy = docPoint.y - move.start.y;
      let lockHorizontalPosition = false;
      let lockVerticalPosition = false;
      // Shift locks the drag to the dominant axis (Photoshop/GIMP muscle memory).
      if (event.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          dy = 0;
          lockVerticalPosition = true;
        } else {
          dx = 0;
          lockHorizontalPosition = true;
        }
      }

      const rawOffset = { x: move.offset.x + dx, y: move.offset.y + dy };
      const movingLayer = move.before.layers.find((layer) => layer.id === move.layerId) ?? null;
      let nextOffset = rawOffset;

      if (movingLayer?.type === 'raster' && showGuides && snapToGuides && !event.altKey) {
        const snapped = snapLayerOffsetToGuides(
          rawOffset,
          movingLayer.size,
          move.before.guides,
          viewport.zoom,
          DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
          movingLayer.rotation,
        ).offset;
        nextOffset = {
          x: lockHorizontalPosition ? rawOffset.x : snapped.x,
          y: lockVerticalPosition ? rawOffset.y : snapped.y,
        };
      }

      previewDocument(updateMovedLayerOffsets(
        move.before,
        move.offsets,
        nextOffset.x - move.offset.x,
        nextOffset.y - move.offset.y,
      ));
      event.preventDefault();
      return;
    }

    if ((interaction?.type === 'marquee' || interaction?.type === 'crop') && interaction.drag?.pointerId === event.pointerId) {
      const aspectRatio = interaction.type === 'crop'
        ? aspectRatioPresetValue(toolOptions.cropAspectRatio)
        : aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      const dx = docPoint.x - interaction.drag.start.x;
      const dy = docPoint.y - interaction.drag.start.y;
      const rect = interaction.drag.kind === 'draw'
        ? normalizedRect(interaction.start, docPoint, event.shiftKey, event.altKey, aspectRatio)
        : interaction.drag.kind === 'move' && document
          ? moveRectWithinBounds(interaction.drag.baseRect, dx, dy, { width: document.width, height: document.height })
          : interaction.type === 'crop' && document && isCropResizeHandle(interaction.drag.kind)
            ? resizeRectFromHandle(
                interaction.drag.baseRect,
                dx,
                dy,
                interaction.drag.kind,
                {
                  aspectRatio: event.shiftKey ? 1 : aspectRatio,
                  bounds: { width: document.width, height: document.height },
                },
              )
            : interaction.rect;
      setInteraction({
        ...interaction,
        current: docPoint,
        rect,
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'transform') {
      if (interaction.mode === 'rotate') {
        const center = rectCenter(interaction.rect);
        const startAngle = Math.atan2(interaction.start.y - center.y, interaction.start.x - center.x);
        const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        const rotation = snappedRotation(interaction.startRotation + currentAngle - startAngle, event.shiftKey);

        setInteraction({
          ...interaction,
          current: docPoint,
          rotation,
        });
        previewDocument(updateLayer(interaction.before, interaction.layerId, (layer) => ({
          ...layer,
          rotation,
        })));
        event.preventDefault();
        return;
      }

      setInteraction({
        ...interaction,
        current: docPoint,
        rect: normalizedRect(interaction.start, docPoint, event.shiftKey, false),
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'lasso') {
      if (interaction.mode === 'polygon') {
        setInteraction({ ...interaction, preview: docPoint });
        event.preventDefault();
        return;
      }

      const last = interaction.points[interaction.points.length - 1];

      if (!last || Math.hypot(docPoint.x - last.x, docPoint.y - last.y) >= 2) {
        setInteraction({ type: 'lasso', mode: 'freehand', points: [...interaction.points, docPoint] });
      }

      event.preventDefault();
      return;
    }

    if (interaction?.type === 'gradient') {
      setInteraction({ ...interaction, current: docPoint });
      event.preventDefault();
    }
  };

  const endPointer = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      abandonPointerSessionsForBusyTab(event);
      event.preventDefault();
      return;
    }
    if (event.pointerType === 'touch') {
      const wasGesturePointer = touchGesturePointerIdsRef.current.has(event.pointerId);
      touchPointersRef.current.delete(event.pointerId);
      touchGesturePointerIdsRef.current.delete(event.pointerId);

      if (wasGesturePointer) {
        const pinch = pinchRef.current;
        if (pinch?.pointerIds.includes(event.pointerId)) {
          pinchRef.current = null;
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }

        event.preventDefault();
        return;
      }
    }

    const guideDrag = guideDragRef.current;

    if (guideDrag && guideDrag.pointerId === event.pointerId) {
      guideDragRef.current = null;
      setGuideDraft(null);

      const currentDocument = useEditorStore.getState().document;
      const cancelled = event.type === 'pointercancel';
      const insideDocument = Boolean(
        currentDocument &&
        guideDrag.point.x >= 0 &&
        guideDrag.point.y >= 0 &&
        guideDrag.point.x <= currentDocument.width &&
        guideDrag.point.y <= currentDocument.height &&
        guidePositionInBounds(guideDrag.orientation, guideDrag.position, currentDocument),
      );

      if (!cancelled && currentDocument) {
        if (guideDrag.guideId === null) {
          setSelectedGuideId(insideDocument ? addGuide(guideDrag.orientation, guideDrag.position) : null);
        } else if (!insideDocument) {
          deleteGuide(guideDrag.guideId);
          setSelectedGuideId(null);
        } else {
          moveGuide(guideDrag.guideId, guideDrag.position);
          setSelectedGuideId(guideDrag.guideId);
        }
      }

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      event.preventDefault();
      return;
    }

    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      panRef.current = null;
      setIsPanning(false);

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      return;
    }

    const cancelled = event.type === 'pointercancel';

    if (cancelled) {
      const bridge = useEditorStore.getState().resourceBridge;
      const stroke = strokeRef.current;
      const clone = cloneRef.current;
      const liquify = liquifyRef.current;

      if (stroke?.pointerId === event.pointerId) {
        if (stroke.targetKind === 'mask') {
          bridge?.restoreMask(stroke.backupId, stroke.layerId);
        } else {
          bridge?.restoreLayer(stroke.backupId, stroke.layerId);
        }
        bridge?.disposeBackup(stroke.backupId);
        strokeRef.current = null;
      }

      if (clone?.pointerId === event.pointerId) {
        bridge?.restoreLayer(clone.backupId, clone.layerId);
        bridge?.disposeBackup(clone.backupId);
        cloneRef.current = null;
      }

      if (liquify?.pointerId === event.pointerId) {
        bridge?.restoreLayer(liquify.backupId, liquify.layerId);
        bridge?.disposeBackup(liquify.backupId);
        liquifyRef.current = null;
      }

      dirtyRef.current = true;
    } else {
      finishPaint(event.pointerId);
      finishClone(event.pointerId);
      finishLiquify(event.pointerId);
    }

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId) {
      const after = useEditorStore.getState().document;
      moveRef.current = null;

      if (cancelled) {
        previewDocument(move.before);
      } else if (after && after !== move.before) {
        const movedLayer = move.before.layers.find((layer) => layer.id === move.layerId);
        commitDocumentChange(movedLayer?.type === 'group' ? 'Move group' : 'Move layer', move.before, after);
      }
    }

    if (cancelled && interaction) {
      if (interaction.type === 'transform') {
        previewDocument(interaction.before);
      }
      setInteraction(null);
    } else if (interaction?.type === 'transform' && interaction.mode === 'rotate') {
      commitRotation(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'scale') {
      if (rectHasArea(interaction.rect)) {
        commitTransform(interaction.rect);
      } else {
        setInteraction(null);
      }
    } else if (document && interaction?.type === 'marquee') {
      const rect = clampRectToDocument(interaction.rect, document);

      if (rectHasArea(rect)) {
        const selection = toolOptions.marqueeShape === 'ellipse'
          ? rasterizeEllipse(rect, { width: document.width, height: document.height, antialias: true })
          : rasterizeRectangle(rect, { width: document.width, height: document.height, antialias: true });
        applySelection(
          applyFeatherRadius(selection, toolOptions.featherRadius, true),
          toolOptions.selectionMode,
          'Marquee select',
        );
      }

      setInteraction(null);
    } else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {
      if (interaction.points.length >= 3) {
        const selection = rasterizePolygon(interaction.points, { width: document.width, height: document.height, antialias: true });
        applySelection(
          applyFeatherRadius(selection, toolOptions.featherRadius, true),
          toolOptions.selectionMode,
          'Lasso select',
        );
      }

      setInteraction(null);
    } else if (interaction?.type === 'gradient') {
      commitGradient({ start: interaction.start, end: interaction.current });
      setInteraction(null);
    } else if (interaction?.type === 'crop') {
      const rect = document ? clampRectToDocument(interaction.rect, document) : interaction.rect;

      if (!rectHasArea(rect)) {
        setInteraction(null);
      } else if (interaction.drag?.pointerId === event.pointerId) {
        setInteraction({
          ...interaction,
          current: rectCenter(rect),
          rect,
          drag: undefined,
        });
      }
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isAutomationWorkspaceTarget(event.target) || isEditableTarget(event.target)) {
        return;
      }

      if (event.key === 'Escape' && layerPicker) {
        setLayerPicker(null);
        event.preventDefault();
        return;
      }

      if (selectedGuideId) {
        const currentDocument = useEditorStore.getState().document;
        const guide = currentDocument?.guides.find((candidate) => candidate.id === selectedGuideId) ?? null;

        if (!currentDocument || !guide) {
          setSelectedGuideId(null);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          deleteGuide(guide.id);
          setSelectedGuideId(null);
          event.preventDefault();
          return;
        } else if (event.key === 'Escape') {
          setSelectedGuideId(null);
          event.preventDefault();
          return;
        } else {
          const direction = guide.orientation === 'vertical'
            ? event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
            : event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;

          if (direction !== 0) {
            const nextPosition = guide.position + direction * (event.shiftKey ? 10 : 1);

            if (guidePositionInBounds(guide.orientation, nextPosition, currentDocument)) {
              moveGuide(guide.id, nextPosition);
            }

            event.preventDefault();
            return;
          }
        }
      }

      if (event.key === 'Escape' && (interaction?.type === 'crop' || interaction?.type === 'transform' || interaction?.type === 'lasso')) {
        if (interaction.type === 'transform' && interaction.mode === 'rotate') {
          previewDocument(interaction.before);
        }

        setInteraction(null);
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'crop') {
        commitCrop(interaction.rect);
        event.preventDefault();
        return;
      }

      if (interaction?.type === 'crop' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const currentDocument = useEditorStore.getState().document;

        if (!currentDocument) {
          return;
        }

        const rect = clampRectToDocument(interaction.rect, currentDocument);

        if (!rectHasArea(rect)) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const nextRect = moveRectWithinBounds(rect, dx, dy, { width: currentDocument.width, height: currentDocument.height });
        setInteraction({
          ...interaction,
          current: rectCenter(nextRect),
          rect: nextRect,
          drag: undefined,
        });
        setCropHoverTarget('move');
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'transform') {
        if (interaction.mode === 'rotate') {
          commitRotation(interaction);
        } else {
          commitTransform(interaction.rect);
        }

        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'lasso' && interaction.mode === 'polygon') {
        const currentDocument = useEditorStore.getState().document;

        if (currentDocument && interaction.points.length >= 3) {
          const selection = rasterizePolygon(interaction.points, { width: currentDocument.width, height: currentDocument.height, antialias: true });
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
        }

        setInteraction(null);
        event.preventDefault();
        return;
      }

      if (activeTool === 'move' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const currentDocument = useEditorStore.getState().document;
        const layer = currentDocument?.layers.find((candidate) => candidate.id === currentDocument.activeLayerId) ?? null;

        if (!currentDocument || !layer || layer.locked || layer.type === 'adjustment') {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const after = updateMovedLayerOffsets(currentDocument, moveTargetOffsets(currentDocument, layer), dx, dy);
        commitDocumentChange(layer.type === 'group' ? 'Nudge group' : 'Nudge layer', currentDocument, after);
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, applySelection, commitCrop, commitDocumentChange, commitRotation, commitTransform, deleteGuide, interaction, layerPicker, moveGuide, previewDocument, selectedGuideId, toolOptions.featherRadius, toolOptions.selectionMode]);

  const onWheel = (event: WheelEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    event.preventDefault();
    const point = getLocalPoint(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    const nextZoom = viewport.zoom * factor;
    zoomAtPoint(point.x, point.y, nextZoom);
    showZoomReadout(nextZoom);
  };

  const activeCropCursorTarget = interaction?.type === 'crop' ? interaction.drag?.kind ?? cropHoverTarget : null;
  const activeCropCursorClass = cropCursorClass(activeCropCursorTarget);
  const cursorClass = guideDraft
    ? guideDraft.orientation === 'vertical' ? 'cursor-ew-resize' : 'cursor-ns-resize'
    : isPanning
      ? 'cursor-grabbing'
      : activeTool === 'hand' || spacePanning
        ? 'cursor-grab'
        : activeCropCursorClass
          ? activeCropCursorClass
          : activeTool === 'move' || activeTool === 'transform'
            ? 'cursor-move'
            : activeTool === 'zoom'
              ? 'cursor-zoom-tool'
              : activeTool === 'picker'
                ? 'cursor-picker-tool'
                : activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'liquify' || activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'wand' || activeTool === 'crop' || activeTool === 'gradient' || activeTool === 'bucket'
                  ? 'cursor-crosshair'
                  : 'cursor-default';
  const horizontalRulerTicks = document && showRulers
    ? buildRulerTicks({
        documentLength: document.width,
        viewportLength: canvasSize.width,
        viewportStart: viewport.panX,
        zoom: viewport.zoom,
      })
    : [];
  const verticalRulerTicks = document && showRulers
    ? buildRulerTicks({
        documentLength: document.height,
        viewportLength: canvasSize.height,
        viewportStart: viewport.panY,
        zoom: viewport.zoom,
      })
    : [];
  const selectionBounds = document?.selection?.bounds ?? null;
  const selectedGuide = document?.guides.find((guide) => guide.id === selectedGuideId) ?? null;
  const hasDocument = Boolean(document);
  const comparisonSummary = effectComparisonSummary(document);
  const comparisonMeta = effectComparisonControlMeta(document, compareEffectsEnabled, SHORTCUTS.compareEffects);
  const comparisonActive = compareEffectsEnabled || compareEffectsPeek;
  const comparisonMode = compareEffectsPeek ? 'peek' : compareEffectsEnabled ? 'split' : 'off';
  const lookPresetPreviewVisible = lookPresetPreviewState !== null && !compareEffectsPeek;
  const lookPresetPreviewNodeLabel = lookPresetPreviewState
    ? lookPresetPreviewState.nodeCount.toString() + ' editable ' + (lookPresetPreviewState.nodeCount === 1 ? 'node' : 'nodes')
    : '';
  const effectSoloPreviewVisible = effectSoloPreviewState !== null
    && !compareEffectsPeek
    && canvasSize.width >= 220;
  const effectSoloPreviewHudCopy = effectSoloPreviewState
    ? 'Soloing ' + effectSoloPreviewState.nodeLabel
      + (effectSoloPreviewState.targetWasEnabled ? '' : ' · temporarily enabled')
      + (compareEffectsEnabled ? ' · After side' : '')
      + ' · 1 of ' + effectSoloPreviewState.totalNodeCount.toString() + ' effects'
    : '';
  const comparisonGeometry = comparisonActive
    ? effectComparisonVisibleGeometry(document, viewport, canvasSize, compareEffectsPeek ? 1 : compareEffectsSplit)
    : null;
  const comparisonValueText = effectComparisonSliderValueText(compareEffectsSplit);
  const recentPreview = recentFiles.slice(0, 12);
  const emptyNewMeta = emptyCanvasActionMeta('new');
  const emptyOpenMeta = emptyCanvasActionMeta('open');
  const emptyPasteMeta = emptyCanvasActionMeta('paste');
  const emptySampleMeta = emptyCanvasActionMeta('sample');
  const sampleTourItems = emptyCanvasSampleTourItems();
  const dropOverlayMeta = emptyCanvasDropOverlayMeta(hasDocument);
  const inlineTextLayer = inlineTextEdit
    ? document?.layers.find((layer) => layer.id === inlineTextEdit.layerId && layer.text) ?? null
    : null;
  const inlineTextOrigin = inlineTextLayer && inlineTextEdit
    ? sourceToDocumentPoint(inlineTextLayer, { x: inlineTextEdit.bounds.x, y: inlineTextEdit.bounds.y })
    : null;
  const inlineTextSourceSize = inlineTextLayer ? layerSourceSize(inlineTextLayer) : null;
  const inlineTextScaleX = inlineTextLayer && inlineTextSourceSize ? inlineTextLayer.size.w / inlineTextSourceSize.w : 1;
  const inlineTextScaleY = inlineTextLayer && inlineTextSourceSize ? inlineTextLayer.size.h / inlineTextSourceSize.h : 1;
  const inlineTextScreenOrigin = inlineTextOrigin
    ? {
        x: viewport.panX + inlineTextOrigin.x * viewport.zoom,
        y: viewport.panY + inlineTextOrigin.y * viewport.zoom,
      }
    : null;
  const zoomOutMeta = {
    label: canvasHudZoomActionLabel('zoom-out', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-out', hasDocument, SHORTCUTS.zoomOut),
  };
  const zoomInMeta = {
    label: canvasHudZoomActionLabel('zoom-in', hasDocument),
    tooltip: canvasHudZoomActionTooltip('zoom-in', hasDocument, SHORTCUTS.zoomIn),
  };
  const fitMeta = {
    label: canvasHudZoomActionLabel('fit', hasDocument),
    tooltip: canvasHudZoomActionTooltip('fit', hasDocument, SHORTCUTS.fit),
  };
  const actualSizeMeta = {
    label: canvasHudZoomActionLabel('actual-size', hasDocument),
    tooltip: canvasHudZoomActionTooltip('actual-size', hasDocument, SHORTCUTS.actualSize),
  };
  const zoomInputMeta = canvasHudZoomInputMeta(hasDocument);
  const rulersMeta = {
    label: canvasHudToggleLabel('rulers', showRulers, hasDocument),
    tooltip: canvasHudToggleTooltip('rulers', showRulers, SHORTCUTS.showRulers, hasDocument),
  };
  const pixelGridMeta = {
    label: canvasHudToggleLabel('pixel-grid', showPixelGrid, hasDocument),
    tooltip: canvasHudToggleTooltip('pixel-grid', showPixelGrid, SHORTCUTS.showPixelGrid, hasDocument),
  };
  const cropPreview = interaction?.type === 'crop' && document
    ? (() => {
        const rect = clampRectToDocument(interaction.rect, document);
        return rectHasArea(rect) ? { rect } : null;
      })()
    : null;
  const cropActionPosition = cropPreview
    ? (() => {
        const rect = cropPreview.rect;
        const boxWidth = 420;
        const boxHeight = 38;
        const right = viewport.panX + (rect.x + rect.w) * viewport.zoom;
        const bottom = viewport.panY + (rect.y + rect.h) * viewport.zoom;

        return {
          x: clampNumber(right - boxWidth, 6, Math.max(6, canvasSize.width - boxWidth - 6)),
          y: clampNumber(bottom + 10, 6, Math.max(6, canvasSize.height - boxHeight - 6)),
        };
      })()
    : null;
  const updateCropPreviewRect = (rect: RectShape) => {
    if (!document) {
      return;
    }

    const nextRect = clampSizedRectWithinBounds(
      {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
      },
      { width: document.width, height: document.height },
    );

    setInteraction((current) => current?.type === 'crop'
      ? {
          ...current,
          current: rectCenter(nextRect),
          rect: nextRect,
          drag: undefined,
        }
      : current);
  };

  return (
    <section
      aria-describedby="canvas-guide-instructions"
      aria-label="Canvas workspace"
      className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-canvas ${cursorClass}`}
      data-effect-comparison-active={comparisonActive ? 'true' : 'false'}
      data-effect-comparison-mode={comparisonMode}
      data-effect-comparison-split={compareEffectsSplit.toFixed(2)}
      data-look-preview-active={lookPresetPreviewState ? 'true' : 'false'}
      data-look-preview-preset={lookPresetPreviewState?.presetId}
      data-effect-solo-active={effectSoloPreviewState ? 'true' : 'false'}
      data-effect-solo-layer={effectSoloPreviewState?.layerId}
      data-effect-solo-node={effectSoloPreviewState?.nodeId}
      id="canvas-workspace"
      tabIndex={-1}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onContextMenu={onCanvasContextMenu}
      onDoubleClick={onCanvasDoubleClick}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) {
          setDragActive(false);
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragActive(false);
        // Read files and start getAsFileSystemHandle() synchronously — the
        // DataTransfer and its items are invalidated once this handler returns.
        const files = Array.from(event.dataTransfer.files ?? []);
        const handlePromises = Array.from(event.dataTransfer.items ?? [])
          .filter((item) => item.kind === 'file')
          .map((item) => getHandleFromDataTransferItem(item));

        void handleCanvasDrop(files, handlePromises);
      }}
      onPointerCancel={endPointer}
      onPointerDown={onPointerDown}
      onPointerLeave={() => {
        brushCursorRef.current = null;
        lastCursorRef.current = null;
        setCropHoverTarget(null);
        setCursor(null);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onWheel={onWheel}
      ref={containerRef}
    >
      <p className="sr-only" id="canvas-guide-instructions">
        When rulers and guides are visible, drag from the top ruler for a horizontal guide or the left ruler for a vertical guide. Use the Move tool to drag an existing guide. Focus a guide to nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold Alt while moving a layer to bypass guide snapping.
      </p>
      <div aria-live="polite" className="sr-only">
        {selectedGuide ? guideAccessibleLabel(selectedGuide) : ''}
      </div>
      <div aria-live="polite" className="sr-only">
        {comparisonActive
          ? compareEffectsPeek
            ? 'Showing Before effects. Release Backslash to return to After. ' + comparisonSummary.scope
            : 'Before effects and After comparison active. ' + comparisonSummary.scope
          : ''}
      </div>
      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {lookPresetPreviewVisible && lookPresetPreviewState
          ? 'Previewing ' + lookPresetPreviewState.presetLabel + '. '
            + lookPresetPreviewNodeLabel + '. Press Enter or Space to apply, or Escape to restore.'
          : ''}
      </div>
      <div aria-atomic="true" aria-live="polite" className="sr-only">
        {effectSoloAnnouncement}
      </div>
      <canvas
        className="absolute inset-0 h-full w-full"
        data-effect-comparison-active={comparisonActive ? 'true' : 'false'}
        data-effect-solo-active={effectSoloPreviewState ? 'true' : 'false'}
        key={`webgl-canvas-${canvasGeneration.toString()}`}
        ref={canvasRef}
      />
      <canvas className="pointer-events-none absolute inset-0 z-[5] h-full w-full" ref={overlayRef} />
      {inlineTextLayer?.text && inlineTextEdit && inlineTextScreenOrigin ? (
        <div
          className="absolute z-[26] min-w-[180px]"
          data-inline-text-editor="true"
          onPointerDown={(event) => event.stopPropagation()}
          style={{
            left: inlineTextScreenOrigin.x,
            top: inlineTextScreenOrigin.y,
            transform: 'rotate(' + inlineTextLayer.rotation.toString() + 'rad) scale(' + inlineTextScaleX.toString() + ', ' + inlineTextScaleY.toString() + ')',
            transformOrigin: '0 0',
            width: Math.max(180, inlineTextEdit.bounds.w * viewport.zoom + 24),
          }}
        >
          <textarea
            aria-label={'Edit text on canvas for ' + inlineTextLayer.name}
            className="focus-ring block min-h-16 w-full resize-y rounded-t border border-accent bg-input/95 px-2 py-1.5 text-primary shadow-xl shadow-black/40"
            onChange={(event) => setInlineTextEdit((current) => current ? { ...current, draft: event.currentTarget.value } : current)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancelInlineTextEdit();
              } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                commitInlineTextEdit();
              }
            }}
            ref={inlineTextAreaRef}
            spellCheck
            style={{
              color: inlineTextLayer.text.color,
              fontFamily: inlineTextLayer.text.fontFamily,
              fontSize: Math.max(12, inlineTextLayer.text.fontSize * viewport.zoom),
              fontStyle: inlineTextLayer.text.italic ? 'italic' : 'normal',
              fontWeight: inlineTextLayer.text.fontWeight ?? (inlineTextLayer.text.bold ? 700 : 400),
              fontStretch: (inlineTextLayer.text.fontStretch ?? 100).toString() + '%',
              letterSpacing: inlineTextLayer.text.letterSpacing * viewport.zoom,
              lineHeight: inlineTextLayer.text.lineHeight,
              minHeight: Math.max(64, inlineTextEdit.bounds.h * viewport.zoom + 20),
              textAlign: inlineTextLayer.text.align,
            }}
            value={inlineTextEdit.draft}
          />
          <div className="flex items-center justify-between gap-2 rounded-b border-x border-b border-accent-muted bg-panel/95 px-2 py-1 shadow-xl shadow-black/40">
            <span className="text-[10px] text-muted">Esc cancels · ⌘Enter commits</span>
            <span className="flex gap-1">
              <button
                className="focus-ring h-6 rounded border border-border bg-input px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary"
                onClick={cancelInlineTextEdit}
                type="button"
              >
                Cancel
              </button>
              <button
                className="focus-ring h-6 rounded border border-accent bg-accent px-2 text-[10px] font-medium text-white hover:brightness-110"
                onClick={commitInlineTextEdit}
                type="button"
              >
                Commit
              </button>
            </span>
          </div>
        </div>
      ) : null}
      {layerPicker && document ? (
        <div
          aria-label="Layers under pointer"
          className="absolute z-[35] w-56 overflow-hidden rounded border border-border bg-panel/98 p-1 shadow-xl shadow-black/50"
          onPointerDown={(event) => event.stopPropagation()}
          role="menu"
          style={{
            left: Math.min(layerPicker.x, Math.max(8, canvasSize.width - 232)),
            top: Math.min(layerPicker.y, Math.max(8, canvasSize.height - Math.min(280, layerPicker.layerIds.length * 38 + 12))),
          }}
        >
          <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-normal text-muted">Layers under pointer</div>
          {layerPicker.layerIds.map((layerId) => {
            const layer = document.layers.find((candidate) => candidate.id === layerId);

            if (!layer) {
              return null;
            }

            return (
              <button
                className="focus-ring flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[11px] text-secondary hover:bg-hover hover:text-primary"
                key={layer.id}
                onClick={() => {
                  useEditorStore.getState().setActiveLayer(layer.id);
                  setLayerPicker(null);
                }}
                role="menuitem"
                type="button"
              >
                <span className="truncate">{layer.name}</span>
                <span className="shrink-0 text-[9px] uppercase text-muted">{layer.text ? 'Text' : 'Layer'}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {lookPresetPreviewVisible && lookPresetPreviewState ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100%_-_24px)] -translate-x-1/2 items-center gap-1.5 rounded-md border border-accent-muted bg-panel/95 px-2.5 py-1.5 text-[11px] text-primary shadow-sm"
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
          className="pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100%_-_24px)] -translate-x-1/2 items-center gap-1.5 rounded-md border border-accent-muted bg-panel/95 px-2.5 py-1.5 text-[11px] text-primary shadow-sm"
          data-effect-solo-hud="true"
        >
          <Scan className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
          <span className="min-w-0 truncate">{effectSoloPreviewHudCopy}</span>
        </div>
      ) : null}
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
            className={vertical
              ? 'absolute z-[8] cursor-ew-resize border-0 bg-transparent p-0 outline-none'
              : 'absolute z-[8] cursor-ns-resize border-0 bg-transparent p-0 outline-none'}
            data-canvas-guide-id={guide.id}
            key={guide.id}
            onBlur={() => setSelectedGuideId((current) => (current === guide.id ? null : current))}
            onFocus={() => setSelectedGuideId(guide.id)}
            style={vertical
              ? { height: crossEnd - crossStart, left: screenPosition - DEFAULT_GUIDE_SNAP_THRESHOLD_PX, pointerEvents: activeTool === 'move' ? 'auto' : 'none', top: crossStart, width: DEFAULT_GUIDE_SNAP_THRESHOLD_PX * 2 }
              : { height: DEFAULT_GUIDE_SNAP_THRESHOLD_PX * 2, left: crossStart, pointerEvents: activeTool === 'move' ? 'auto' : 'none', top: screenPosition - DEFAULT_GUIDE_SNAP_THRESHOLD_PX, width: crossEnd - crossStart }}
            title={guideAccessibleLabel({ ...guide, position })}
            type="button"
          />
        );
      }) : null}
      {compareEffectsPeek && comparisonGeometry ? (
        <div
          className="pointer-events-none absolute z-[12] max-w-[calc(100%-24px)] -translate-x-1/2 truncate rounded border border-border bg-panel/90 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-primary shadow-lg shadow-black/30 backdrop-blur-sm"
          data-effect-comparison-label="before"
          style={{
            left: (comparisonGeometry.visibleDocumentRect.left + comparisonGeometry.visibleDocumentRect.right) * 0.5,
            top: comparisonGeometry.visibleDocumentRect.top + 8,
          }}
        >
          Before effects · release \ to return
        </div>
      ) : null}
      {compareEffectsEnabled && !compareEffectsPeek && comparisonGeometry ? (
        <>
          {comparisonGeometry.beforeRect.width >= 104 ? (
            <div
              className="pointer-events-none absolute z-[12] max-w-[180px] truncate rounded border border-border bg-panel/85 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-primary shadow-md shadow-black/25 backdrop-blur-sm"
              data-effect-comparison-label="before"
              style={{
                left: comparisonGeometry.beforeRect.left + 8,
                top: comparisonGeometry.visibleDocumentRect.top + 8,
              }}
            >
              Before effects
            </div>
          ) : null}
          {comparisonGeometry.afterRect.width >= 72 ? (
            <div
              className="pointer-events-none absolute z-[12] max-w-[120px] truncate rounded border border-border bg-panel/85 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-primary shadow-md shadow-black/25 backdrop-blur-sm"
              data-effect-comparison-label="after"
              style={{
                right: canvasSize.width - comparisonGeometry.afterRect.right + 8,
                top: comparisonGeometry.visibleDocumentRect.top + 8,
              }}
            >
              After
            </div>
          ) : null}
          <div
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Home End Escape"
              aria-label={comparisonGeometry.divider.visible
                ? 'Before effects and After comparison divider'
                : 'Before effects and After comparison divider, outside the visible document'}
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

                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                updateEffectComparisonSplitFromClientX(event.clientX);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.stopPropagation();
                  updateEffectComparisonSplitFromClientX(event.clientX);
                }
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                updateEffectComparisonSplitFromClientX(event.clientX);

                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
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
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-black/50" />
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/90" />
                </>
              ) : null}
              <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 flex h-8 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded border border-white/60 bg-panel text-primary shadow-lg shadow-black/40 transition-[border-color,box-shadow] duration-150 ease-pro group-focus-visible:border-accent-hover group-focus-visible:ring-2 group-focus-visible:ring-accent-hover group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-canvas">
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            </div>
        </>
      ) : null}
      <PerfHud />
      {cropPreview && cropActionPosition ? (
        <div
          className="absolute z-20 flex max-w-[calc(100%-12px)] items-center gap-2 overflow-x-auto rounded border border-border bg-panel/95 p-1 shadow-xl shadow-black/30"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          style={{ left: cropActionPosition.x, top: cropActionPosition.y }}
        >
          <div className="flex items-center gap-2 border-r border-border pr-2">
            <CropGeometryInput
              label="X"
              max={Math.max(0, (document?.width ?? 0) - cropPreview.rect.w)}
              onValue={(x) => updateCropPreviewRect({ ...cropPreview.rect, x })}
              value={Math.round(cropPreview.rect.x)}
            />
            <CropGeometryInput
              label="Y"
              max={Math.max(0, (document?.height ?? 0) - cropPreview.rect.h)}
              onValue={(y) => updateCropPreviewRect({ ...cropPreview.rect, y })}
              value={Math.round(cropPreview.rect.y)}
            />
            <CropGeometryInput
              label="W"
              max={document?.width ?? 0}
              onValue={(w) => updateCropPreviewRect({ ...cropPreview.rect, w })}
              value={Math.round(cropPreview.rect.w)}
            />
            <CropGeometryInput
              label="H"
              max={document?.height ?? 0}
              onValue={(h) => updateCropPreviewRect({ ...cropPreview.rect, h })}
              value={Math.round(cropPreview.rect.h)}
            />
          </div>
          <Tooltip content="Apply crop (Enter)" side="top">
            <IconButton label="Apply crop" onClick={() => commitCrop(cropPreview.rect)} size="sm">
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content="Cancel crop (Esc)" side="top">
            <IconButton label="Cancel crop" onClick={() => setInteraction(null)} size="sm">
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        </div>
      ) : null}
      <input
        accept=".gimpshoproj,.gimpshop,.ora,.psd,.psb,application/x-gimpshop-project,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,image/*"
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
      {document && showRulers ? <RulerOverlay horizontalTicks={horizontalRulerTicks} verticalTicks={verticalRulerTicks} /> : null}
      {hubOpen ? (
        <ProjectHub
          continueTabs={documentTabSummaries}
          experienceMode={experienceMode}
          hasLiveDocument={document !== null}
          newMeta={emptyNewMeta}
          onActivateTab={(tabId) => void switchDocumentTab(tabId)}
          onCreateNewDocument={(request) => void createNewDocumentInTab(request)}
          onCreateSample={() => void createSampleInTab()}
          onImportFolder={() => void openFolderPicker()}
          onOpenFilePicker={openFilePicker}
          onOpenNewDocumentSetup={openNewDocumentSetup}
          onOpenRecent={(entry) => void openRecentEntry(entry)}
          onOpenSampleTour={(item) => void openSampleTour(item)}
          onPasteImage={() => void pasteImageFromClipboard()}
          onToggleMoreStartOptions={() => setShowMoreStartOptions((visible) => !visible)}
          openMeta={emptyOpenMeta}
          pasteMeta={emptyPasteMeta}
          projectsSlot={<ProjectsSection />}
          quickCanvasRequest={QUICK_CANVAS_REQUEST}
          recentAssets={recentAssets}
          recentPreview={recentPreview}
          sampleMeta={emptySampleMeta}
          sampleTourItems={sampleTourItems}
          showMoreStartOptions={showMoreStartOptions}
        />
      ) : null}
      {/* Immersive cull lightbox — a full-bleed sibling of ProjectHub inside the
          always-mounted #canvas-workspace, gated on the same hub-open tier so it
          fully covers the workspace. Propless; reads its target off the store. */}
      {hubOpen && cullRequest ? (
        <Suspense fallback={null}>
          <CullModeLazy />
        </Suspense>
      ) : null}
      {dragActive ? (
        <div
          aria-label={dropOverlayMeta.ariaLabel}
          className="pointer-events-none absolute inset-4 z-30 grid place-items-center rounded border border-dashed border-accent bg-accent-muted/20 text-center text-[13px] font-medium text-primary"
          role="status"
        >
          {dropOverlayMeta.label}
        </div>
      ) : null}
      {archiveImportResult && archiveImportResult.added > 0 ? (
        <ProjectArchiveResultDialog
          actionLabel="Open Local Project"
          excluded={archiveImportResult.skipped}
          included={archiveImportResult.addedDocuments}
          includedCount={archiveImportResult.added}
          onAction={() => setArchiveImportResult(null)}
          onOpenChange={(open) => {
            if (!open) {
              setArchiveImportResult(null);
            }
          }}
          open
          title={archiveImportResult.skipped.length > 0 ? 'Import Completed With Skips' : 'Import Complete'}
        />
      ) : null}
      {archiveImportResult && archiveImportResult.added === 0 ? (
        <Dialog
          description="No documents could be added. The empty Local project was preserved so you can inspect its metadata or recover the source files."
          descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
          onOpenChange={(open) => {
            if (!open) {
              setArchiveImportResult(null);
            }
          }}
          open
          role="alertdialog"
          title="Import Added No Documents"
        >
          <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded border border-border bg-panel p-2" aria-label="Skipped documents">
            {archiveImportResult.skipped.map((item, index) => (
              <li className="rounded bg-input px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
                <p className="truncate font-medium text-primary">{item.title}</p>
                <p className="mt-0.5 text-secondary">{item.reason}</p>
              </li>
            ))}
          </ul>
          <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
            <button className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" onClick={() => setArchiveImportResult(null)} type="button">
              Open Empty Project
            </button>
            <button className="focus-ring-danger h-8 rounded border border-danger bg-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:brightness-110" onClick={() => setConfirmDeleteEmptyImport(true)} type="button">
              Delete Empty Project
            </button>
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
      {recoverySessions.length > 0 && recoverySessions[0] && !document ? (
        <Dialog
          onOpenChange={(next) => {
            if (!next) {
              discardRecoverySessions();
            }
          }}
          open
          title="Restore previous tabs?"
        >
          <div className="space-y-4">
            <div className="rounded border border-border bg-input px-3 py-2.5 text-[12px] leading-5 text-secondary">
              {recoverySessions.length.toString()} dirty {recoverySessions.length === 1 ? 'tab was' : 'tabs were'} recovered from the last session. Recovery checkpoints preserve visible 8-bit pixels, masks, and selection, but not undo history or full float precision.
              <div className="numeric mt-1.5 text-primary">{recoverySummary(recoverySessions[0])}</div>
              <div className="mt-0.5 text-[11px] text-muted">Newest autosave {recoveryAgeLabel(recoverySessions[0].savedAt, Date.now())}</div>
            </div>
            <div className={DIALOG_FOOTER_CLASS}>
              <button
                className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={discardRecoverySessions}
                type="button"
              >
                Discard
              </button>
              <button
                className="focus-ring h-8 rounded border border-accent bg-accent px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:brightness-110"
                onClick={() => void restoreSessions(recoverySessions)}
                type="button"
              >
                Restore {recoverySessions.length === 1 ? 'Tab' : 'All Tabs'}
              </button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {busyLabel ? (
        <div aria-live="polite" className="pointer-events-none absolute inset-0 z-40 grid place-items-center" role="status">
          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-panel/95 px-4 py-2.5 text-[12px] font-medium text-primary shadow-xl shadow-black/40 backdrop-blur-sm">
            <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent/30 border-t-accent" />
            {busyLabel + '…'}
          </div>
        </div>
      ) : null}
      {/*
        Corner ownership (keep new widgets a deliberate choice):
        - bottom-right: the zoom/view bar lives at bottom-3; the notification bell
          stacks above it at bottom-14 (NotificationCenter) — the same offset idiom
          the selection HUD uses so the two never collide at any width.
        - bottom-left: the contextual suggestion strip / selection HUD.
      */}
      <NotificationCenter
        active={toasts}
        history={notificationHistory}
        onClearHistory={clearNotificationHistory}
        onDismiss={dismissNotification}
      />
      {engineError ? (
        <div
          role="alert"
          className="absolute left-1/2 top-1/2 z-40 w-[360px] -translate-x-1/2 -translate-y-1/2 rounded border border-danger bg-panel p-4 text-[12px] text-primary"
        >
          <p className="whitespace-pre-line">{engineError}</p>
          <div className="mt-4 flex items-center justify-end">
            <button
              className="focus-ring h-8 rounded border border-accent-muted bg-accent px-3 text-[12px] font-semibold text-white transition-colors duration-150 ease-pro hover:bg-accent-hover"
              onClick={() => window.location.reload()}
              type="button"
            >
              Reload
            </button>
          </div>
        </div>
      ) : null}
      {zoomReadout !== null ? (
        <div className="pointer-events-none absolute left-1/2 top-12 z-30 -translate-x-1/2 rounded border border-border bg-panel/90 px-3 py-1.5 text-[12px] text-primary shadow-xl shadow-black/30">
          {Math.round(zoomReadout * 100)}%
        </div>
      ) : null}
      {document && selectionBounds ? (
        <div
          className={experienceMode === 'essentials'
            ? 'absolute left-3 top-14 z-20 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded border border-border bg-panel/90 p-1 shadow-xl shadow-black/20'
            : 'absolute bottom-14 left-3 z-20 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded border border-border bg-panel/90 p-1 shadow-xl shadow-black/20'}
        >
          <div className="flex h-7 min-w-0 items-center gap-2 rounded border border-border bg-input px-2 text-[11px]">
            <span className="text-muted">Selection</span>
            <span className="numeric truncate text-secondary">
              {selectionHudSummary(selectionBounds, document.selection?.feather ?? 0, {
                height: document.height,
                width: document.width,
              })}
            </span>
          </div>
          <Tooltip content={selectionHudActionTooltip('fit')} side="top">
            <IconButton label={selectionHudActionLabel('fit')} onClick={fitSelectionFromHud} size="sm">
              <Scan aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content={selectionHudActionTooltip('deselect', SHORTCUTS.selectNone)} side="top">
            <IconButton label={selectionHudActionLabel('deselect')} onClick={selectNone} size="sm">
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content={selectionHudActionTooltip('invert', SHORTCUTS.selectInvert)} side="top">
            <IconButton label={selectionHudActionLabel('invert')} onClick={invertSelection} size="sm">
              <Blend aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content={selectionHudActionTooltip('copy')} side="top">
            <IconButton label={selectionHudActionLabel('copy')} onClick={() => void copySelectionStatusFromHud()} size="sm">
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        </div>
      ) : null}
      <div
        className="absolute bottom-3 right-3 z-20 flex max-w-[calc(100%-24px)] flex-wrap items-center justify-end gap-1 rounded border border-border bg-panel/90 p-1 shadow-xl shadow-black/20"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <TooltipIconButton disabled={!document} label={zoomOutMeta.label} onClick={() => stepViewportZoom('out')} side="top" size="sm" tooltip={zoomOutMeta.tooltip}>
          <ZoomOut aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <Tooltip content={zoomInputMeta.tooltip} side="top">
          <div
            aria-disabled={!document || undefined}
            aria-label={!document ? zoomInputMeta.ariaLabel : undefined}
            aria-valuetext={!document ? '--' : undefined}
            className="focus-ring relative h-7 w-[58px] shrink-0 rounded border border-border bg-input"
            role={!document ? 'spinbutton' : undefined}
            tabIndex={!document ? 0 : undefined}
          >
            <input
              aria-label={zoomInputMeta.ariaLabel}
              className="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              disabled={!document}
              inputMode="decimal"
              onBlur={commitZoomDraft}
              onChange={(event) => setZoomDraft(event.currentTarget.value)}
              onFocus={(event) => {
                setZoomDraft(currentZoomPercent);
                event.currentTarget.select();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.currentTarget.blur();
                }

                if (event.key === 'Escape') {
                  event.preventDefault();
                  skipZoomCommitRef.current = true;
                  setZoomDraft(null);
                  event.currentTarget.blur();
                }
              }}
              placeholder="--"
              type="text"
              value={document ? zoomInputValue : ''}
            />
            <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted">
              %
            </span>
          </div>
        </Tooltip>
        <TooltipIconButton disabled={!document} label={zoomInMeta.label} onClick={() => stepViewportZoom('in')} side="top" size="sm" tooltip={zoomInMeta.tooltip}>
          <ZoomIn aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
        <TooltipIconButton disabled={!document} label={fitMeta.label} onClick={fitToWindow} side="top" size="sm" tooltip={fitMeta.tooltip}>
          <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton
          disabled={!document}
          label={actualSizeMeta.label}
          onClick={() => {
            actualSize();
            showZoomReadout(1);
          }}
          side="top"
          size="sm"
          tooltip={actualSizeMeta.tooltip}
        >
          <Scan aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
        <TooltipIconButton
          active={comparisonActive}
          aria-keyshortcuts={compareEffectsPeek ? undefined : SHORTCUTS.compareEffects}
          disabled={comparisonMeta.disabled}
          label={compareEffectsPeek ? 'Release Before-effects peek' : comparisonMeta.hudLabel}
          onClick={() => {
            if (compareEffectsPeek) {
              setCompareEffectsPeek(false);
            } else {
              toggleCompareEffects();
            }
          }}
          side="top"
          size="sm"
          tooltip={compareEffectsPeek
            ? 'Showing Before effects. Release \\ to return to After.'
            : comparisonMeta.hudTooltip}
        >
          <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton active={showRulers} disabled={!document} label={rulersMeta.label} onClick={toggleRulers} side="top" size="sm" tooltip={rulersMeta.tooltip}>
          <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton active={showPixelGrid} disabled={!document} label={pixelGridMeta.label} onClick={togglePixelGrid} side="top" size="sm" tooltip={pixelGridMeta.tooltip}>
          <Grid3X3 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      <CloseDocumentDialog request={closeDocumentRequest} />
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
              className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => {
                confirmDiscard?.resolve(false);
                setConfirmDiscard(null);
              }}
              type="button"
            >
              Cancel
            </button>
            <button
              className="focus-ring h-8 rounded border border-danger bg-danger/20 px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-danger hover:text-white"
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
    </section>
  );
}
