import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type WheelEvent } from 'react';

import { Blend, Check, ClipboardPaste, Code2, Columns2, Copy, FilePlus2, FolderOpen, Grid3X3, GripVertical, Layers3, Maximize2, Ruler, Scan, Sparkles, Type, X, ZoomIn, ZoomOut } from 'lucide-react';

import { Compositor, type ReadbackPixels } from '@/engine/Compositor';
import type { ResourceManagerSnapshot } from '@/engine/ResourceManager';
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
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer, isSupportedImageFile } from '@/lib/image/open';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit, textureLimitError } from '@/lib/gpuTextureLimits';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboardText';
import { DOCUMENT_SIZE_PRESETS } from '@/lib/documentPresets';
import {
  emptyCanvasActionMeta,
  emptyCanvasDropOverlayMeta,
  emptyCanvasPresetMeta,
  emptyCanvasSampleTourItems,
  type EmptyCanvasSampleTourId,
  type EmptyCanvasSampleTourItem,
} from '@/lib/emptyCanvas';
import type { RecentFileEntry } from '@/lib/recent';
import { useEditorStore, type AspectRatioPreset, type CursorPosition, type LayerThumbnail, type PickedColorReadout } from '@/state/editorStore';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { Dialog, IconButton, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { byteRgbaToHex, hexToRgba, lumaSrgb, rgbaToHex, rgbaToLinearTuple, type RgbaColor } from '@/lib/color';
import { clampSizedRectWithinBounds, constrainedRectFromPoints, fixedSizeRect, moveRectWithinBounds, resizeRectFromHandle, type RectResizeHandle } from '@/lib/rect';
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
import { isEditableTarget, SHORTCUTS } from '@/lib/keymap';
import {
  appendNotificationHistory,
  notificationAutoDismissDelay,
  type EditorNotification,
} from '@/lib/notifications';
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
import { clahe } from '@/lib/clahe';
import { solveLaplaceFill } from '@/lib/poisson';
import { dehaze } from '@/lib/dehaze';
import { matchColor } from '@/lib/matchColor';
import { bilateral } from '@/lib/bilateral';
import { pixelSort } from '@/lib/pixelSort';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from '@/lib/floydSteinberg';
import { slicMosaic } from '@/lib/slic';
import { lowPoly } from '@/lib/lowPoly';
import { xdog } from '@/lib/xdog';
import { nonLocalMeans } from '@/lib/nlm';
import { multiScaleRetinex } from '@/lib/retinex';
import { anisotropicDiffusion } from '@/lib/anisotropic';
import { stipple } from '@/lib/stipple';
import { anisotropicKuwahara } from '@/lib/kuwahara';
import { halftoneCmyk } from '@/lib/halftoneCmyk';
import { canny } from '@/lib/canny';
import { normalMap } from '@/lib/normalMap';
import { totalVariationDenoise } from '@/lib/totalVariation';
import { crosshatch } from '@/lib/crosshatch';
import { medianFilter } from '@/lib/median';
import { pixelArt } from '@/lib/pixelArt';
import { equalize } from '@/lib/equalize';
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
import { useCanvasActionsRegistry, type CanvasActionOutcome, type CompositeSnapshot, type CompositeSnapshotRequest, type ExportRequest, type ExportScope, type NewDocumentRequest, type OpenImageFileOptions, type SizeRequest, type ToastAction, type ToastTone } from './CanvasActionsContext';
import { NotificationCenter } from './NotificationCenter';
import { PerfHud } from './PerfHud';

const NEW_DOCUMENT_COMMAND_ID = 'editor.file.new';
const QUICK_CANVAS_REQUEST: NewDocumentRequest = {
  width: 1600,
  height: 1000,
  dpi: 72,
  fill: 'transparent',
};

interface LocalPoint {
  x: number;
  y: number;
}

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

type RectDragKind = 'draw' | 'move' | RectResizeHandle;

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
}

interface DrawableTarget {
  layer: Layer;
  kind: 'layer' | 'mask';
  width: number;
  height: number;
  offset: LocalPoint;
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
  return {
    documentRevisionAfter: revision,
    documentRevisionBefore: revision,
    reason,
    sideEffect,
    status: 'no-op',
  };
}

function canvasActionApplied(
  historyLabel: string,
  revisionBefore: number | null,
  sideEffect: CanvasActionOutcome['sideEffect'] = 'document',
): CanvasActionOutcome {
  return {
    documentRevisionAfter: useEditorStore.getState().document?.revision ?? null,
    documentRevisionBefore: revisionBefore,
    historyLabel,
    sideEffect,
    status: 'applied',
  };
}

function firstImageFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find((file) => !isPhotoshopFileCandidate(file) && isSupportedImageFile(file)) ?? null;
}

function firstOpenableFile(fileList: FileList | File[]): File | null {
  return Array.from(fileList).find((file) => (
    isGimpshopProjectFile(file)
    || isOpenRasterFile(file)
    || isPhotoshopFileCandidate(file)
    || isSupportedImageFile(file)
  )) ?? null;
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

function recentKindLabel(kind: RecentFileEntry['kind']): string {
  if (kind === 'project') {
    return 'Project';
  }

  if (kind === 'export') {
    return 'Export';
  }

  return 'Image';
}

function formatRecentTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) {
    return '-';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

const sampleTourIcons: Record<EmptyCanvasSampleTourId, typeof Type> = {
  'editable-type': Type,
  'live-stack': Layers3,
  handoff: Code2,
};

function normalizedRect(a: LocalPoint, b: LocalPoint, shiftKey: boolean, altKey: boolean, aspectRatio: number | null = null): RectShape {
  return constrainedRectFromPoints(a, b, { aspectRatio, fromCenter: altKey, square: shiftKey });
}

function layerRect(layer: Layer): RectShape {
  return {
    x: layer.offset.x,
    y: layer.offset.y,
    w: layer.size.w,
    h: layer.size.h,
  };
}

function rectCenter(rect: RectShape): LocalPoint {
  return {
    x: rect.x + rect.w * 0.5,
    y: rect.y + rect.h * 0.5,
  };
}

function rotateAround(point: LocalPoint, center: LocalPoint, angle: number): LocalPoint {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const x = point.x - center.x;
  const y = point.y - center.y;

  return {
    x: center.x + c * x - s * y,
    y: center.y + s * x + c * y,
  };
}

function rotatedRectCorners(rect: RectShape, rotation: number): LocalPoint[] {
  const center = rectCenter(rect);
  return [
    rotateAround({ x: rect.x, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y + rect.h }, center, rotation),
    rotateAround({ x: rect.x, y: rect.y + rect.h }, center, rotation),
  ];
}

function pointInTransformedRect(point: LocalPoint, rect: RectShape, rotation: number): boolean {
  const center = rectCenter(rect);
  const local = rotateAround(point, center, -rotation);
  return local.x >= rect.x && local.y >= rect.y && local.x <= rect.x + rect.w && local.y <= rect.y + rect.h;
}

function rotateHandlePoints(rect: RectShape, rotation: number, zoom: number): LocalPoint[] {
  const center = rectCenter(rect);
  const distance = 24 / Math.max(zoom, 0.001);

  return rotatedRectCorners(rect, rotation).map((corner) => {
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.max(1e-6, Math.hypot(dx, dy));

    return {
      x: corner.x + (dx / length) * distance,
      y: corner.y + (dy / length) * distance,
    };
  });
}

function shouldRotateTransform(layer: Layer, point: LocalPoint, zoom: number): boolean {
  const rect = layerRect(layer);
  const rotation = layer.rotation;
  const hitRadius = 12 / Math.max(zoom, 0.001);
  const cornerRadius = 44 / Math.max(zoom, 0.001);

  if (rotateHandlePoints(rect, rotation, zoom).some((handle) => Math.hypot(point.x - handle.x, point.y - handle.y) <= hitRadius)) {
    return true;
  }

  return !pointInTransformedRect(point, rect, rotation) &&
    rotatedRectCorners(rect, rotation).some((corner) => Math.hypot(point.x - corner.x, point.y - corner.y) <= cornerRadius);
}

function snappedRotation(angle: number, shiftKey: boolean): number {
  if (!shiftKey) {
    return angle;
  }

  const step = Math.PI / 12;
  return Math.round(angle / step) * step;
}

function clampRectToDocument(rect: RectShape, document: EditorDocument): RectShape {
  const x0 = Math.max(0, Math.min(document.width, rect.x));
  const y0 = Math.max(0, Math.min(document.height, rect.y));
  const x1 = Math.max(0, Math.min(document.width, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(document.height, rect.y + rect.h));

  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

function rectHasArea(rect: RectShape): boolean {
  return rect.w >= 1 && rect.h >= 1;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const CROP_RESIZE_HANDLES: RectResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function cropHandlePoint(rect: RectShape, handle: RectResizeHandle): LocalPoint {
  const centerX = rect.x + rect.w * 0.5;
  const centerY = rect.y + rect.h * 0.5;

  switch (handle) {
    case 'nw':
      return { x: rect.x, y: rect.y };
    case 'n':
      return { x: centerX, y: rect.y };
    case 'ne':
      return { x: rect.x + rect.w, y: rect.y };
    case 'e':
      return { x: rect.x + rect.w, y: centerY };
    case 'se':
      return { x: rect.x + rect.w, y: rect.y + rect.h };
    case 's':
      return { x: centerX, y: rect.y + rect.h };
    case 'sw':
      return { x: rect.x, y: rect.y + rect.h };
    case 'w':
      return { x: rect.x, y: centerY };
  }
}

function hitCropTarget(rect: RectShape, point: LocalPoint, zoom: number): RectDragKind | null {
  const handleRadius = 8 / Math.max(zoom, 0.001);

  for (const handle of CROP_RESIZE_HANDLES) {
    const handlePoint = cropHandlePoint(rect, handle);

    if (Math.abs(point.x - handlePoint.x) <= handleRadius && Math.abs(point.y - handlePoint.y) <= handleRadius) {
      return handle;
    }
  }

  if (point.x >= rect.x && point.y >= rect.y && point.x <= rect.x + rect.w && point.y <= rect.y + rect.h) {
    return 'move';
  }

  return null;
}

function isCropResizeHandle(kind: RectDragKind): kind is RectResizeHandle {
  return kind !== 'draw' && kind !== 'move';
}

function cropCursorClass(target: RectDragKind | null): string | null {
  switch (target) {
    case 'move':
      return 'cursor-crop-move';
    case 'n':
    case 's':
      return 'cursor-crop-ns';
    case 'e':
    case 'w':
      return 'cursor-crop-ew';
    case 'ne':
    case 'sw':
      return 'cursor-crop-nesw';
    case 'nw':
    case 'se':
      return 'cursor-crop-nwse';
    case 'draw':
      return 'cursor-crosshair';
    default:
      return null;
  }
}

function CropGeometryInput({
  label,
  max,
  onValue,
  value,
}: {
  label: string;
  max: number;
  onValue: (value: number) => void;
  value: number;
}) {
  return (
    <label className="flex items-center gap-1 text-[10px] text-muted">
      <span>{label}</span>
      <input
        className="focus-ring numeric h-7 w-14 rounded border border-border bg-input px-1.5 text-right text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        max={max}
        min={0}
        onChange={(event) => {
          const nextValue = event.currentTarget.valueAsNumber;

          if (Number.isFinite(nextValue)) {
            onValue(nextValue);
          }
        }}
        step={1}
        type="number"
        value={value}
      />
    </label>
  );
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

function selectionValue(selection: Selection | null, x: number, y: number): number {
  if (!selection) {
    return 1;
  }

  const ix = Math.floor(x);
  const iy = Math.floor(y);

  if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) {
    return 0;
  }

  return selection.data[iy * selection.width + ix] ?? 0;
}

function coverageFromSelection(
  target: DrawableTarget,
  region: Selection,
  documentSelection: Selection | null,
  regionIsDocumentSized: boolean,
): Uint8Array {
  const data = new Float32Array(target.width * target.height);

  for (let y = 0; y < target.height; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const documentPoint = sourceToDocumentPoint(target.layer, { x: x + 0.5, y: y + 0.5 });
      const docX = documentPoint.x;
      const docY = documentPoint.y;
      const regionValue = regionIsDocumentSized
        ? selectionValue(region, docX, docY)
        : selectionValue(region, x, y);
      data[y * target.width + x] = regionValue * selectionValue(documentSelection, docX, docY);
    }
  }

  return coverageToTextureBytes(data);
}

/** Fills a region's hole pixels in place at a (possibly downscaled) resolution. */
type RegionFillFn = (region: CarveImage, holeMask: Uint8Array) => CarveImage;

interface RegionFillConfig {
  /** Source margin (px) added around the selection's bounding box, from the hole size. */
  margin: (holeW: number, holeH: number) => number;
  /** Working-resolution cap (long edge) the fill runs at; results upscale to exact. */
  cap: number;
}

type RegionFillResult = { output: Uint8Array } | { skip: { message: string; tone: ToastTone } };

/**
 * Shared selection-fill core for Content-Aware Fill (PatchMatch) and Smooth Fill
 * (Poisson). Pure (no GPU): crops the layer to the selection's bounding box plus
 * a source margin, builds the hole mask (mapping the document selection into
 * layer-local coords exactly like the cut path), runs `fill` at a bounded working
 * resolution (OR-downsampling the mask so no original hole content survives an
 * upscale), and returns a new full-layer pixel buffer with only the hole pixels
 * replaced (alpha preserved).
 */
function fillSelectionRegion(
  layer: Layer,
  sourcePixels: ReadbackPixels,
  selection: Selection,
  config: RegionFillConfig,
  fill: RegionFillFn,
): RegionFillResult {
  if (!selection.bounds) {
    return { skip: { message: 'Make a selection first.', tone: 'info' } };
  }
  const sourceSize = layerSourceSize(layer);
  const layerW = sourceSize.w;
  const layerH = sourceSize.h;

  const displayedBounds = layerDocumentBounds(layer);
  const hit = intersectRects(displayedBounds, selection.bounds);
  if (!hit || hit.w < 1 || hit.h < 1) {
    return { skip: { message: 'The selection does not overlap the active layer.', tone: 'info' } };
  }

  let selectedX0 = layerW;
  let selectedY0 = layerH;
  let selectedX1 = -1;
  let selectedY1 = -1;

  for (let y = 0; y < layerH; y += 1) {
    for (let x = 0; x < layerW; x += 1) {
      const documentPoint = sourceToDocumentPoint(layer, { x: x + 0.5, y: y + 0.5 });

      if (selectionValue(selection, documentPoint.x, documentPoint.y) > 0.5) {
        selectedX0 = Math.min(selectedX0, x);
        selectedY0 = Math.min(selectedY0, y);
        selectedX1 = Math.max(selectedX1, x);
        selectedY1 = Math.max(selectedY1, y);
      }
    }
  }

  if (selectedX1 < selectedX0 || selectedY1 < selectedY0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }

  const selectedWidth = selectedX1 - selectedX0 + 1;
  const selectedHeight = selectedY1 - selectedY0 + 1;
  const margin = config.margin(selectedWidth, selectedHeight);
  const rx0 = Math.max(0, selectedX0 - margin);
  const ry0 = Math.max(0, selectedY0 - margin);
  const rx1 = Math.min(layerW, selectedX1 + 1 + margin);
  const ry1 = Math.min(layerH, selectedY1 + 1 + margin);
  const regionW = rx1 - rx0;
  const regionH = ry1 - ry0;
  if (regionW < 3 || regionH < 3) {
    return { skip: { message: 'Selection is too small for this fill.', tone: 'info' } };
  }

  const region: CarveImage = { width: regionW, height: regionH, data: new Uint8ClampedArray(regionW * regionH * 4) };
  const holeMask = new Uint8Array(regionW * regionH);
  let holeCount = 0;
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      const lx = rx0 + x;
      const ly = ry0 + y;
      const si = (ly * layerW + lx) * 4;
      const di = (y * regionW + x) * 4;
      region.data[di] = sourcePixels.data[si];
      region.data[di + 1] = sourcePixels.data[si + 1];
      region.data[di + 2] = sourcePixels.data[si + 2];
      region.data[di + 3] = sourcePixels.data[si + 3];
      const documentPoint = sourceToDocumentPoint(layer, { x: lx + 0.5, y: ly + 0.5 });
      if (selectionValue(selection, documentPoint.x, documentPoint.y) > 0.5) {
        holeMask[y * regionW + x] = 1;
        holeCount += 1;
      }
    }
  }

  if (holeCount === 0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }
  if (holeCount >= regionW * regionH) {
    return { skip: { message: 'This fill needs surrounding pixels to sample from.', tone: 'info' } };
  }

  const regionLongEdge = Math.max(regionW, regionH);
  const fillScale = regionLongEdge > config.cap ? config.cap / regionLongEdge : 1;

  let filledRegion: CarveImage;
  if (fillScale < 1) {
    const workW = Math.max(3, Math.round(regionW * fillScale));
    const workH = Math.max(3, Math.round(regionH * fillScale));
    const workImg = resampleBilinear(region, workW, workH);
    const workMask = new Uint8Array(workW * workH);
    let workHole = 0;
    for (let y = 0; y < regionH; y += 1) {
      const wy = Math.min(workH - 1, Math.floor(y * fillScale));
      for (let x = 0; x < regionW; x += 1) {
        if (holeMask[y * regionW + x]) {
          const wi = wy * workW + Math.min(workW - 1, Math.floor(x * fillScale));
          if (!workMask[wi]) workHole += 1;
          workMask[wi] = 1;
        }
      }
    }
    if (workHole >= workW * workH) {
      // OR-downsampling grew the hole until no boundary survived (only reachable
      // for a near-full selection on a very large canvas). Fall back to a full-res
      // fill, which the full-res hole<region guard guarantees has a boundary.
      filledRegion = fill(region, holeMask);
    } else {
      filledRegion = resampleBilinear(fill(workImg, workMask), regionW, regionH);
    }
  } else {
    filledRegion = fill(region, holeMask);
  }

  const output = new Uint8Array(sourcePixels.data);
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      if (!holeMask[y * regionW + x]) continue;
      const di = ((ry0 + y) * layerW + (rx0 + x)) * 4;
      const si = (y * regionW + x) * 4;
      output[di] = filledRegion.data[si];
      output[di + 1] = filledRegion.data[si + 1];
      output[di + 2] = filledRegion.data[si + 2];
    }
  }
  return { output };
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

function samplePixels(pixels: ReadbackPixels, x: number, y: number, sampleSize: number): RgbaColor | null {
  const centerX = Math.floor(x);
  const centerY = Math.floor(y);

  if (centerX < 0 || centerY < 0 || centerX >= pixels.width || centerY >= pixels.height) {
    return null;
  }

  const radius = Math.floor(Math.max(1, sampleSize) / 2);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let count = 0;

  for (let sampleY = centerY - radius; sampleY <= centerY + radius; sampleY += 1) {
    if (sampleY < 0 || sampleY >= pixels.height) {
      continue;
    }

    for (let sampleX = centerX - radius; sampleX <= centerX + radius; sampleX += 1) {
      if (sampleX < 0 || sampleX >= pixels.width) {
        continue;
      }

      const offset = (sampleY * pixels.width + sampleX) * 4;
      r += pixels.data[offset] ?? 0;
      g += pixels.data[offset + 1] ?? 0;
      b += pixels.data[offset + 2] ?? 0;
      a += pixels.data[offset + 3] ?? 255;
      count += 1;
    }
  }

  if (count === 0) {
    return null;
  }

  return {
    r: r / count / 255,
    g: g / count / 255,
    b: b / count / 255,
    a: a / count / 255,
  };
}

function hasVisibleAlpha(pixels: Uint8Array): boolean {
  for (let index = 3; index < pixels.length; index += 4) {
    if ((pixels[index] ?? 0) > 0) {
      return true;
    }
  }

  return false;
}

function intersectRects(a: RectShape, b: RectShape): RectShape | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);

  if (x1 <= x0 || y1 <= y0) {
    return null;
  }

  return {
    x: x0,
    y: y0,
    w: x1 - x0,
    h: y1 - y0,
  };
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

export function CanvasView() {
  const containerRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const comparisonDividerRef = useRef<HTMLDivElement | null>(null);
  const inlineTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const restoreComparisonDividerFocusRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerModeRef = useRef<FilePickerMode>('open');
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
  const [documentTabs, setDocumentTabs] = useState<DocumentTabSession[]>(documentTabsRef.current);
  const [activeDocumentTabId, setActiveDocumentTabId] = useState(activeDocumentTabIdRef.current);
  const [documentTabsBusy, setDocumentTabsBusy] = useState(false);
  const [recoverySessions, setRecoverySessions] = useState<StoredSession[]>([]);
  const [showMoreStartOptions, setShowMoreStartOptions] = useState(false);
  const [layerPicker, setLayerPicker] = useState<LayerPickerState | null>(null);
  const [inlineTextEdit, setInlineTextEdit] = useState<InlineTextEditState | null>(null);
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
            contextRestoreFailure = error instanceof Error ? error.message : 'The raw GPU checkpoint could not be restored.';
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
      setEngineError(error instanceof Error ? error.message : 'Unable to initialize WebGL2.');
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
      setCanvasSize({ width, height, dpr });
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
          setEngineError(error instanceof Error ? error.message : 'Rendering failed.');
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
          showToast(error instanceof Error ? error.message : 'Could not open New Document setup.', 'error', {
            label: 'Try again',
            run,
          });
        });
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not open New Document setup.', 'error', {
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
      options?: { dirty?: boolean; savedProjectName?: string | null; startContext?: 'blank-canvas' | null },
    ) => {
      setDocument(nextDocument, options);
      dirtyRef.current = true;
    },
    [setDocument],
  );

  const openImage = useCallback(
    async (file: File, mode: FilePickerMode = 'open', options: OpenImageFileOptions = {}) => {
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
          setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null });
        } catch (error) {
          for (const layer of nextDocument.layers) {
            compositor.disposeLayerResource(layer.id);
          }
          throw error;
        }
        rememberRecentFile(file.name, 'image');

        if (warning) {
          showToast(warning, 'info');
        }

        return;
      }

      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        await openImage(file, 'open', options);
        return;
      }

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
      rememberRecentFile(file.name, 'image');

      if (warning) {
        showToast(warning, 'info');
      }
    },
    [commitDocumentChange, confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast],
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
          },
        );
        setViewport(project.viewport);

        if (runtimeOptions.rememberRecent !== false) {
          rememberRecentFile(file.name, 'project');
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
    async (file: File) => {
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

        setLoadedDocument(runtimeProject.document, { dirty: false, savedProjectName: null });
        rememberRecentFile(file.name, 'project');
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
    async (file: File) => {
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

        setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null });
      } catch (error) {
        for (const resourceId of createdResourceIds) {
          compositor.disposeLayerResource(resourceId);
        }
        throw error;
      }
      rememberRecentFile(file.name, 'project');
      const warningSummary = photoshop.photoshopWarningSummary(project.warnings);
      showToast(
        warningSummary ? `Opened ${file.name} · ${warningSummary}` : `Opened ${file.name}`,
        warningSummary ? 'info' : 'success',
      );
    },
    [confirmDiscardIfNeeded, rememberRecentFile, setLoadedDocument, showToast],
  );

  const createNewDocument = useCallback(
    async ({ width, height, dpi, fill }: NewDocumentRequest) => {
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
      });
      showToast('Created new document', 'success');
    },
    [confirmDiscardIfNeeded, setLoadedDocument, showToast],
  );

  const createSample = useCallback(async () => {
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
    setLoadedDocument(nextDocument, { dirty: false, savedProjectName: null });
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

  const restoreLiveDocumentTab = useCallback((tab: DocumentTabSession) => {
    if (!tab.session) {
      setDocument(null);
      return;
    }

    useEditorStore.getState().restoreDocumentSession(tab.session);
    compositorRef.current?.invalidate();
    dirtyRef.current = true;
  }, [setDocument]);

  const runAsNewDocumentTab = useCallback(async (
    suggestedTitle: string,
    operation: () => Promise<unknown>,
  ): Promise<boolean> => {
    if (tabOperationBusyRef.current) {
      showToast('Another document tab is still loading.', 'info');
      return false;
    }

    const previousTabId = activeDocumentTabIdRef.current;
    const previousTab = documentTabsRef.current.find((tab) => tab.id === previousTabId);
    const documentBefore = useEditorStore.getState().document;
    const reuseEmptyTab = !documentBefore && previousTab?.kind === 'empty';

    if (!previousTab) {
      showToast('The current document tab is unavailable.', 'error');
      return false;
    }

    if (!reuseEmptyTab && !hasDocumentTabCapacity(documentTabsRef.current)) {
      showToast(documentTabLimitMessage(), 'error');
      return false;
    }

    tabOperationBusyRef.current = true;
    tabTransitionRef.current = true;
    setDocumentTabsBusy(true);
    let nextTabId = previousTabId;
    let addedTab = false;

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

      await operation();
      const documentAfter = useEditorStore.getState().document;

      if (!documentAfter || documentAfter === documentBefore) {
        throw new Error('The new document was not created or opened.');
      }

      captureLiveDocumentTab(nextTabId);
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

        if (previousLiveTab) restoreLiveDocumentTab(previousLiveTab);
      } else if (!documentBefore) {
        compositorRef.current?.resources.disposeAll();
        setDocument(null);
        commitDocumentTabState([createEmptyDocumentTab(previousTabId)], previousTabId);
      }

      showToast(error instanceof Error ? error.message : 'The document tab could not be opened.', 'error');
      return false;
    } finally {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      setDocumentTabsBusy(false);
    }
  }, [captureLiveDocumentTab, commitDocumentTabState, restoreLiveDocumentTab, setDocument, showToast]);

  const openImageInDocumentTab = useCallback(async (
    file: File,
    mode: FilePickerMode = 'open',
    options: OpenImageFileOptions = {},
  ) => {
    if (mode === 'place') {
      await openImage(file, mode, options);
      return;
    }

    await runAsNewDocumentTab(file.name.replace(/\.[^.]+$/, '') || 'Image', async () => {
      await openImage(file, 'open', { ...options, confirmDiscard: false });
    });
  }, [openImage, runAsNewDocumentTab]);

  const openProjectInDocumentTab = useCallback(async (file: File) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.gimpshop)+$/i, '') || 'Project', async () => {
      await openProject(file);
    });
  }, [openProject, runAsNewDocumentTab]);

  const openOpenRasterInDocumentTab = useCallback(async (file: File) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.ora)+$/i, '') || 'OpenRaster', async () => {
      await openOpenRaster(file);
    });
  }, [openOpenRaster, runAsNewDocumentTab]);

  const openPhotoshopInDocumentTab = useCallback(async (file: File) => {
    await runAsNewDocumentTab(file.name.replace(/(?:\.ps[db])+$/i, '') || 'Photoshop', async () => {
      await openPhotoshop(file);
    });
  }, [openPhotoshop, runAsNewDocumentTab]);

  const createNewDocumentInTab = useCallback(async (request: NewDocumentRequest) => {
    await runAsNewDocumentTab('Untitled', async () => {
      await createNewDocument(request);
    });
  }, [createNewDocument, runAsNewDocumentTab]);

  const createSampleInTab = useCallback(async (): Promise<boolean> => (
    runAsNewDocumentTab('Layered sample', async () => {
      await createSample();
    })
  ), [createSample, runAsNewDocumentTab]);

  const switchDocumentTab = useCallback(async (targetTabId: string) => {
    const currentTabId = activeDocumentTabIdRef.current;

    if (targetTabId === currentTabId || tabOperationBusyRef.current) {
      return;
    }

    const targetTab = documentTabsRef.current.find((tab) => tab.id === targetTabId);

    if (!targetTab) {
      showToast('That document tab is no longer open.', 'error');
      return;
    }

    tabOperationBusyRef.current = true;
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

      showToast(error instanceof Error ? error.message : 'The document tab could not be switched.', 'error');
    } finally {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      setDocumentTabsBusy(false);
    }
  }, [captureLiveDocumentTab, commitDocumentTabState, restoreLiveDocumentTab, showToast, syncLiveDocumentTab]);

  const confirmCloseDocumentTab = useCallback(async (tab: DocumentTabSession): Promise<boolean> => {
    if (!tab.dirty) {
      return true;
    }

    return window.confirm(`“${tab.title}” has unsaved changes. Close this tab and discard those changes?`);
  }, []);

  const closeDocumentTab = useCallback(async (tabId: string) => {
    if (tabOperationBusyRef.current) {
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
      showToast(error instanceof Error ? error.message : 'The document tab could not be closed.', 'error');
    } finally {
      tabTransitionRef.current = false;
      tabOperationBusyRef.current = false;
      setDocumentTabsBusy(false);
    }
  }, [commitDocumentTabState, confirmCloseDocumentTab, restoreLiveDocumentTab, setDocument, showToast, syncLiveDocumentTab]);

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

  const openFilePicker = useCallback(async () => {
    filePickerModeRef.current = 'open';
    fileInputRef.current?.click();
  }, []);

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
      showToast(error instanceof Error ? error.message : 'Save failed.', 'error');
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
      showToast(error instanceof Error ? error.message : 'OpenRaster export failed.', 'error');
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
      showToast(error instanceof Error ? error.message : 'Flattened OpenRaster export failed.', 'error');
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
      showToast(error instanceof Error ? error.message : 'Photoshop export failed.', 'error');
    }
  }, [rememberRecentFile, showToast]);

  // Crash recovery is intentionally separate from ordinary live tab switching.
  // Every dirty tab gets one structured metadata record plus fingerprinted
  // RGBA8 tiles; clean tabs remove only their own record/tile document. This is
  // a last-resort 8-bit checkpoint, not the transport used by tab switches.
  const autosaveRecovery = useCallback(async () => {
    const compositor = compositorRef.current;

    if (!compositor || compositor.isContextLost()) {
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
      } catch {
        /* best-effort per tab; one failure must not block the other dirty tabs */
      }
    }
  }, [syncLiveDocumentTab]);

  const restoreTiledSession = useCallback(async (session: StoredTiledSession) => {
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
      setLoadedDocument(runtimeProject.document, { dirty: true, savedProjectName: null });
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
      const opened = await runAsNewDocumentTab(session.name, async () => {
        if (isTiledRecoverySession(session)) {
          await restoreTiledSession(session);
        } else {
          const fileName = (session.name.trim() || 'Recovered session') + '.gimpshop';
          const file = new File([uint8ArrayToArrayBuffer(session.archive)], fileName, { type: 'application/x-gimpshop' });
          await openProject(file, {
            announce: false,
            dirty: true,
            rememberRecent: false,
            savedProjectName: null,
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
    async ({ fileName: requestedFileName, format, quality, scale, background, scope = 'document' }: ExportRequest) => {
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
    async ({ background, maxEdge, scope = 'document' }: CompositeSnapshotRequest = {}): Promise<CompositeSnapshot | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return null;
      }

      try {
        const pixels = scopedExportPixels(compositor, currentDocument, scope);
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
        const largestEdge = Math.max(pixels.width, pixels.height);
        const safeMaxEdge = Math.max(64, Math.floor(maxEdge ?? 768));
        const scale = Math.min(1, safeMaxEdge / largestEdge);
        const width = Math.max(1, Math.round(pixels.width * scale));
        const height = Math.max(1, Math.round(pixels.height * scale));
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        const blob = await encodePixelsToBlob(pixels, { format: 'png', scale, matte, flattenAlpha });
        const dataUrl = await blobToDataUrl(blob);

        return {
          blob,
          dataUrl,
          height,
          sourceHeight: pixels.height,
          sourceWidth: pixels.width,
          width,
        };
      } catch {
        return null;
      }
    },
    [],
  );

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
      showToast(error instanceof Error ? error.message : 'Copy to clipboard failed.', 'error');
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
      showToast(error instanceof Error ? error.message : 'Cut failed.', 'error');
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
      const sourcePixels = compositor.readLayerPixelsSrgb(layer);
      if (!sourcePixels) {
        const reason = 'Could not read the active layer.';
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      let noOpReason: string | null = null;

      await deferHeavyWork(label, () => {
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
        );
        showToast(messages.success, 'success');
      });

      return noOpReason
        ? canvasActionNoOp(noOpReason, revisionBefore)
        : canvasActionApplied(label, revisionBefore);
    },
    [commitCompletedResourceCommand, deferHeavyWork, showToast],
  );

  const contentAwareFill = useCallback(() => {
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
      },
    );
  }, [runSelectionFill]);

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
    ): Promise<CanvasActionOutcome> => {
      const compositor = compositorRef.current;
      const { document: currentDocument, resourceBridge } = useEditorStore.getState();
      const layer = activeRasterLayer(currentDocument);
      const revisionBefore = currentDocument?.revision ?? null;

      if (!compositor || !currentDocument || !resourceBridge || !layer) {
        showToast(noLayerMsg, 'error');
        return canvasActionNoOp(noLayerMsg, revisionBefore);
      }
      const sourcePixels = compositor.readLayerPixelsSrgb(layer);
      if (!sourcePixels) {
        const reason = 'Could not read the active layer.';
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      await deferHeavyWork(label, () => {
        const result = process({
          width: sourcePixels.width,
          height: sourcePixels.height,
          data: new Uint8ClampedArray(sourcePixels.data.buffer.slice(0)),
        });
        const output = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);

        const backupId = createId('op-backup');
        const finalId = createId('op-final');
        resourceBridge.copyLayer(layer.id, backupId);
        compositor.uploadPixelsToLayer(layer.id, sourcePixels.width, sourcePixels.height, output);
        dirtyRef.current = true;
        resourceBridge.copyLayer(layer.id, finalId);
        commitCompletedResourceCommand(
          label,
          () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
          () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
          [finalId, backupId],
          sourcePixels.width * sourcePixels.height * 8 * 2,
        );
        showToast(successMsg, 'success');
      });

      return canvasActionApplied(label, revisionBefore);
    },
    [commitCompletedResourceCommand, deferHeavyWork, showToast],
  );

  const adaptiveEqualize = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => clahe(img, { tilesX: 8, tilesY: 8, clipLimit: 2.5 }),
      'Adaptive equalize',
      'Adaptive contrast applied',
      'Select an unlocked raster layer to equalize.',
    );
  }, [runWholeLayerPixelOp]);

  const dehazeImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => dehaze(img, { patchRadius: 7, omega: 0.95, smoothRadius: 12 }),
      'Dehaze',
      'Dehaze applied',
      'Select an unlocked raster layer to dehaze.',
    );
  }, [runWholeLayerPixelOp]);

  const surfaceBlur = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => bilateral(img, { radius: 4, rangeSigma: 30 }),
      'Surface blur',
      'Surface blur applied',
      'Select an unlocked raster layer to blur.',
    );
  }, [runWholeLayerPixelOp]);

  const pixelSortImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => pixelSort(img, { direction: 'horizontal', low: 60, high: 200, ascending: true }),
      'Pixel sort',
      'Pixel sort applied',
      'Select an unlocked raster layer to sort.',
    );
  }, [runWholeLayerPixelOp]);

  const quantizeColors = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => medianCut(img, { colors: 16 }).image,
      'Quantize colors',
      'Quantized to a 16-color palette',
      'Select an unlocked raster layer to quantize.',
    );
  }, [runWholeLayerPixelOp]);

  const ditherImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => floydSteinbergDither(img, { colors: 16 }),
      'Floyd–Steinberg dither',
      'Floyd–Steinberg dither applied',
      'Select an unlocked raster layer to dither.',
    );
  }, [runWholeLayerPixelOp]);

  const superpixelMosaic = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => slicMosaic(img, { regionSize: 28, compactness: 12, iterations: 10 }),
      'Superpixel mosaic',
      'Superpixel mosaic applied',
      'Select an unlocked raster layer to abstract.',
    );
  }, [runWholeLayerPixelOp]);

  const lowPolyImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => lowPoly(img, { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 }),
      'Low poly',
      'Low poly applied',
      'Select an unlocked raster layer for low poly.',
    );
  }, [runWholeLayerPixelOp]);

  const inkSketch = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => xdog(img, { sigma: 1.2, k: 1.6, sharpen: 18, epsilon: 0.5, phi: 12 }),
      'Ink sketch',
      'Ink sketch (XDoG) applied',
      'Select an unlocked raster layer to ink.',
    );
  }, [runWholeLayerPixelOp]);

  const denoiseImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => nonLocalMeans(img, { patchRadius: 2, searchRadius: 5, h: 32 }),
      'Non-local means denoise',
      'Denoise applied',
      'Select an unlocked raster layer to denoise.',
    );
  }, [runWholeLayerPixelOp]);

  const retinexImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => multiScaleRetinex(img, { scales: [15, 80, 250], alpha: 125, beta: 46, clip: 1 }),
      'Retinex',
      'Retinex (MSRCR) applied',
      'Select an unlocked raster layer for Retinex.',
    );
  }, [runWholeLayerPixelOp]);

  const anisotropicSmooth = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => anisotropicDiffusion(img, { iterations: 15, kappa: 20, lambda: 0.2 }),
      'Anisotropic diffusion',
      'Edge-preserving smoothing applied',
      'Select an unlocked raster layer to smooth.',
    );
  }, [runWholeLayerPixelOp]);

  const stippleImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => stipple(img, { workingEdge: 360, density: 0.05, iterations: 6, dotRadius: 1.4, seed: 1 }),
      'Stipple',
      'Stipple (weighted Voronoi) applied',
      'Select an unlocked raster layer to stipple.',
    );
  }, [runWholeLayerPixelOp]);

  const oilPaintImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => anisotropicKuwahara(img, { radius: 6, tensorRadius: 2, anisotropy: 2 }),
      'Anisotropic Kuwahara',
      'Painterly (anisotropic Kuwahara) applied',
      'Select an unlocked raster layer to paint.',
    );
  }, [runWholeLayerPixelOp]);

  const halftoneImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => halftoneCmyk(img, { cellSize: 6 }),
      'CMYK halftone',
      'CMYK halftone applied',
      'Select an unlocked raster layer to halftone.',
    );
  }, [runWholeLayerPixelOp]);

  const cannyEdges = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => canny(img, { sigma: 1.2, highPercentile: 0.7, lowRatio: 0.4 }),
      'Canny edges',
      'Canny edge detection applied',
      'Select an unlocked raster layer for edge detection.',
    );
  }, [runWholeLayerPixelOp]);

  const generateNormalMap = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => normalMap(img, { strength: 2 }),
      'Normal map',
      'Normal map generated',
      'Select an unlocked raster layer for the normal map.',
    );
  }, [runWholeLayerPixelOp]);

  const tvDenoise = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => totalVariationDenoise(img, { lambda: 14, iterations: 40 }),
      'Total variation denoise',
      'Total-variation denoise applied',
      'Select an unlocked raster layer to denoise.',
    );
  }, [runWholeLayerPixelOp]);

  const crosshatchImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => crosshatch(img, { spacing: 5, lineWidth: 1.2 }),
      'Crosshatch',
      'Crosshatch sketch applied',
      'Select an unlocked raster layer to sketch.',
    );
  }, [runWholeLayerPixelOp]);

  const medianDenoise = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => medianFilter(img, { radius: 1 }),
      'Median filter',
      'Median filter applied',
      'Select an unlocked raster layer to filter.',
    );
  }, [runWholeLayerPixelOp]);

  const pixelArtImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => pixelArt(img, { targetSize: 128, colors: 24 }),
      'Pixel art',
      'Pixel art applied',
      'Select an unlocked raster layer for pixel art.',
    );
  }, [runWholeLayerPixelOp]);

  const equalizeImage = useCallback(() => {
    return runWholeLayerPixelOp(
      (img) => equalize(img),
      'Equalize',
      'Histogram equalization applied',
      'Select an unlocked raster layer to equalize.',
    );
  }, [runWholeLayerPixelOp]);

  const matchColorToBelow = useCallback(async (): Promise<CanvasActionOutcome> => {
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
      showToast(error instanceof Error ? error.message : 'Paste from clipboard failed.', 'error');
    }
  }, [openImageInDocumentTab, showToast]);

  const resizeCanvasAction = useCallback(
    ({ width, height, anchor }: SizeRequest) => {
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

      resizeCanvasInStore(safeWidth, safeHeight, anchor);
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

  const openFileByMode = useCallback(
    async (file: File, mode: FilePickerMode) => {
      try {
        if (isGimpshopProjectFile(file)) {
          if (mode === 'place') {
            showToast('Project files cannot be placed as layers.', 'error');
            return;
          }

          await openProjectInDocumentTab(file);
          return;
        }

        if (isOpenRasterFile(file)) {
          if (mode === 'place') {
            showToast('OpenRaster documents cannot be placed as a single layer. Open the document instead.', 'error');
            return;
          }

          await openOpenRasterInDocumentTab(file);
          return;
        }

        if (isPhotoshopFileCandidate(file)) {
          if (mode === 'place') {
            showToast('Photoshop documents cannot be placed as a single layer. Open the document instead.', 'error');
            return;
          }

          await openPhotoshopInDocumentTab(file);
          return;
        }

        if (isSupportedImageFile(file)) {
          await openImageInDocumentTab(file, mode);
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : `Could not open ${file.name}.`, 'error');
      }
    },
    [openImageInDocumentTab, openOpenRasterInDocumentTab, openPhotoshopInDocumentTab, openProjectInDocumentTab, showToast],
  );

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
      openFileByMode,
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
      quickExportPng,
      copyCompositeToClipboard,
      cutPixelsToClipboard,
      pasteImageFromClipboard,
      resizeCanvas: resizeCanvasAction,
      scaleImage,
      contentAwareScale,
      contentAwareFill,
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
    closeDocumentTab,
    copyCompositeToClipboard,
    contentAwareScale,
    contentAwareFill,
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
    openFileByMode,
    openFilePicker,
    openImageInDocumentTab,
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
    snapshotComposite,
    switchDocumentTab,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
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
            showToast(error instanceof Error ? error.message : 'Paste from clipboard failed.', 'error');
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
        showToast(error instanceof Error ? error.message : 'Could not sample that pixel.', 'error');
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

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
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
      if (isEditableTarget(event.target)) {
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
  const recentPreview = recentFiles.slice(0, 3);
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
        const file = firstOpenableFile(event.dataTransfer.files);

        if (file) {
          void openFileByMode(
            file,
            useEditorStore.getState().document
              && !isGimpshopProjectFile(file)
              && !isOpenRasterFile(file)
              && !isPhotoshopFileCandidate(file)
              ? 'place'
              : 'open',
          );
        } else if (event.dataTransfer.files.length > 0) {
          showToast(
            'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.',
            'error',
          );
        }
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
        accept=".gimpshop,.ora,.psd,.psb,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,image/*"
        className="hidden"
        onChange={(event) => {
          const mode = filePickerModeRef.current;
          const file = firstOpenableFile(event.currentTarget.files ?? []);
          event.currentTarget.value = '';

          if (file) {
            void openFileByMode(file, mode);
          }
        }}
        ref={fileInputRef}
        type="file"
      />
      {document && showRulers ? <RulerOverlay horizontalTicks={horizontalRulerTicks} verticalTicks={verticalRulerTicks} /> : null}
      {!document ? (
        <div className="relative z-20 flex h-full items-center justify-start p-4 sm:justify-center sm:p-8">
          <div
            className="max-h-full w-full max-w-[500px] animate-slide-up-fade overflow-y-auto rounded border border-border bg-panel/95 shadow-2xl shadow-black/35"
            style={{ maxWidth: 'min(500px, calc(100vw - var(--toolbar-w) - 44px))' }}
          >
            <div className="flex items-center justify-between border-b border-border bg-panel-raised px-4 py-2.5">
              <div>
                <h1 className="text-[15px] font-semibold text-primary">Open an image to start</h1>
                <p className="mt-1 text-[12px] text-muted">Create a blank document, open an image, or restore a layered .gimpshop / .ora / .psd document.</p>
              </div>
              <Maximize2 aria-hidden="true" className="h-4 w-4 text-muted" />
            </div>
            <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
              <Tooltip content={emptyNewMeta.tooltip} side="top">
                <button
                  aria-label={emptyNewMeta.ariaLabel}
                  className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                  onClick={openNewDocumentSetup}
                  type="button"
                >
                  <FilePlus2 aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                  <span className="block text-[13px] font-medium text-primary">{emptyNewMeta.label}</span>
                  <span className="numeric mt-1 block text-[11px] text-muted">{emptyNewMeta.subtitle}</span>
                </button>
              </Tooltip>
              <Tooltip content={emptyOpenMeta.tooltip} side="top">
                <button
                  aria-label={emptyOpenMeta.ariaLabel}
                  className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                  onClick={openFilePicker}
                  type="button"
                >
                  <FolderOpen aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                  <span className="block text-[13px] font-medium text-primary">{emptyOpenMeta.label}</span>
                  <span className="mt-1 block text-[11px] text-muted">{emptyOpenMeta.subtitle}</span>
                </button>
              </Tooltip>
              {experienceMode === 'pro' ? (
                <>
                  <Tooltip content={emptyPasteMeta.tooltip} side="top">
                    <button
                      aria-label={emptyPasteMeta.ariaLabel}
                      className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                      onClick={() => void pasteImageFromClipboard()}
                      type="button"
                    >
                      <ClipboardPaste aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                      <span className="block text-[13px] font-medium text-primary">{emptyPasteMeta.label}</span>
                      <span className="mt-1 block text-[11px] text-muted">{emptyPasteMeta.subtitle}</span>
                    </button>
                  </Tooltip>
                  <Tooltip content={emptySampleMeta.tooltip} side="top">
                    <button
                      aria-label={emptySampleMeta.ariaLabel}
                      className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                      onClick={() => void createSampleInTab()}
                      type="button"
                    >
                      <Sparkles aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                      <span className="block text-[13px] font-medium text-primary">{emptySampleMeta.label}</span>
                      <span className="mt-1 block text-[11px] text-muted">{emptySampleMeta.subtitle}</span>
                    </button>
                  </Tooltip>
                </>
              ) : null}
            </div>
            {experienceMode === 'essentials' ? (
              <div className="grid grid-cols-1 gap-2 border-t border-border px-4 py-2.5 min-[420px]:grid-cols-3">
                <button
                  aria-label={emptyPasteMeta.ariaLabel}
                  className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => void pasteImageFromClipboard()}
                  type="button"
                >
                  <ClipboardPaste aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
                  <span className="truncate">Paste from clipboard</span>
                </button>
                <button
                  aria-label={emptySampleMeta.ariaLabel}
                  className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => void createSampleInTab()}
                  type="button"
                >
                  <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
                  <span className="truncate">Explore the guided sample</span>
                </button>
                <button
                  aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
                  className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => void createNewDocumentInTab(QUICK_CANVAS_REQUEST)}
                  type="button"
                >
                  <FilePlus2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
                  <span className="min-w-0">
                    <span className="block truncate">Quick canvas</span>
                    <span className="numeric block truncate text-[9px] text-muted">1600 x 1000 transparent</span>
                  </span>
                </button>
              </div>
            ) : (
              <div className="border-t border-border px-4 py-2.5">
                <button
                  aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
                  className="focus-ring flex w-full min-w-0 items-center justify-between gap-3 rounded border border-border bg-input px-3 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => void createNewDocumentInTab(QUICK_CANVAS_REQUEST)}
                  type="button"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FilePlus2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
                    <span className="font-medium text-primary">Quick canvas</span>
                  </span>
                  <span className="numeric truncate text-[10px] text-muted">1600 x 1000 · 72 DPI · transparent</span>
                </button>
              </div>
            )}
            {experienceMode === 'essentials' ? (
              <button
                aria-controls="empty-start-more-options"
                aria-expanded={showMoreStartOptions}
                className="focus-ring flex w-full items-center justify-between border-t border-border px-4 py-2.5 text-left text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => setShowMoreStartOptions((visible) => !visible)}
                type="button"
              >
                <span>More starting options</span>
                <span className="text-[10px] text-muted">{showMoreStartOptions ? 'Hide' : 'Presets and sample tours'}</span>
              </button>
            ) : null}
            <div
              className={experienceMode === 'essentials' && !showMoreStartOptions ? 'hidden' : undefined}
              id="empty-start-more-options"
            >
                <div className="border-t border-border px-4 py-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Sample tour</div>
                <div className="text-[10px] text-muted">Opens editable</div>
              </div>
              <div aria-label="Sample tour" className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="list">
                {sampleTourItems.map((item) => (
                  <div key={item.id} role="listitem">
                    <Tooltip content={item.tooltip} side="top">
                      <button
                        aria-label={item.actionLabel}
                        className="focus-ring h-full min-h-[76px] w-full rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                        onClick={() => void openSampleTour(item)}
                        type="button"
                      >
                        <span className="mb-1.5 flex items-center justify-between gap-2">
                          {(() => {
                            const SampleTourIcon = sampleTourIcons[item.id];

                            return (
                              <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-border bg-panel-raised text-accent">
                                <SampleTourIcon aria-hidden="true" className="h-3 w-3" />
                              </span>
                            );
                          })()}
                          <span className="truncate text-[10px] text-muted">
                            {item.targetPanel === 'layers' ? 'Layers' : 'Inspector'}
                          </span>
                        </span>
                        <span aria-hidden="true" className="block truncate text-[11px] font-medium text-primary">{item.label}</span>
                        <span className="mt-1 line-clamp-2 block text-[10px] leading-3 text-muted">{item.body}</span>
                      </button>
                    </Tooltip>
                  </div>
                ))}
              </div>
                </div>
                <div className="border-t border-border px-4 py-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Canvas presets</div>
                <div className="text-[10px] text-muted">Transparent, 72 DPI</div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {DOCUMENT_SIZE_PRESETS.map((preset) => {
                  const presetMeta = emptyCanvasPresetMeta(preset);

                  return (
                    <Tooltip content={presetMeta.tooltip} key={preset.label} side="top">
                      <button
                        aria-label={presetMeta.ariaLabel}
                        className="focus-ring rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                        onClick={() => void createNewDocumentInTab({ width: preset.width, height: preset.height, dpi: 72, fill: 'transparent' })}
                        type="button"
                      >
                        <span className="block text-[12px] font-medium text-primary">{presetMeta.label}</span>
                        <span className="numeric mt-0.5 block text-[10px] text-muted">{presetMeta.subtitle}</span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
                </div>
            </div>
            {recentPreview.length > 0 ? (
              <div className="border-t border-border px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Recent activity</div>
                    <div className="mt-0.5 text-[11px] text-secondary">Pick the file again to reopen it.</div>
                  </div>
                  <button
                    className="focus-ring h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                    onClick={openFilePicker}
                    type="button"
                  >
                    Pick file...
                  </button>
                </div>
                <div className="mt-2 divide-y divide-border rounded border border-border bg-input">
                  {recentPreview.map((entry) => (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-2 py-1.5" key={entry.kind + '-' + entry.name + '-' + entry.timestamp.toString()}>
                      <div className="min-w-0">
                        <div className="truncate text-[12px] text-primary">{entry.name}</div>
                        <div className="mt-0.5 text-[10px] uppercase tracking-normal text-muted">{recentKindLabel(entry.kind)}</div>
                      </div>
                      <div className="numeric text-right text-[10px] text-muted">{formatRecentTime(entry.timestamp)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex flex-col items-center gap-1.5 border-t border-border bg-canvas/70 px-4 py-2.5 text-center text-[12px] text-secondary">
              <span>Drop an image, .gimpshop, .ora, or .psd document anywhere on the canvas</span>
              <span className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted">
                <kbd className="numeric rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">⌘K</kbd>
                <span>command palette</span>
                <span aria-hidden="true">·</span>
                <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">?</kbd>
                <span>keyboard shortcuts</span>
              </span>
            </div>
          </div>
        </div>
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
          {engineError}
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
      <div className="absolute bottom-3 right-3 z-20 flex max-w-[calc(100%-24px)] flex-wrap items-center justify-end gap-1 rounded border border-border bg-panel/90 p-1 shadow-xl shadow-black/20">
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
