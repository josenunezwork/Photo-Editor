import { create } from 'zustand';
import { consumeHistoryRecipeMintWitnessV1, type HistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { createWorkspaceSlice } from './slices/workspaceSlice';
import { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice } from './slices/presetSlices';
import { createBrushTipLibrarySlice, type BrushTipLibrarySlice } from './slices/brushTipSlice';
import {
  createAlphaSelectionSlice,
  createSavedSelectionSlice,
  type AlphaSelectionSlice,
  type SavedSelectionSlice,
} from './slices/selectionSlices';
import { CHANNELS_SLICE_RESET, createChannelsSlice, type ChannelsSlice } from './slices/channelsSlice';
import { createQuickMaskSlice, type QuickMaskSlice } from './slices/quickMaskSlice';
import { createColorSamplerSlice, type ColorSamplerSlice } from './slices/colorSamplerSlice';
import { createRecentFilesSlice, type RecentFilesSlice } from './slices/recentFilesSlice';
import { createGuideSlice, type GuideSlice } from './slices/guideSlice';
import { createAnnotationSlice, type AnnotationSlice } from './slices/annotationSlice';
import { createViewportSlice, fitViewport, hasMeasuredCanvas, type ViewportSlice } from './slices/viewportSlice';
import { createLayerThumbnailSlice, type LayerThumbnail, type LayerThumbnailSlice } from './slices/layerThumbnailSlice';
import type { DocumentSaveDestination } from '@/lib/documentTabs';

import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import { bumpResizedCanvasDocumentV1 } from '@/lib/automation/agent/agentRecipeDocumentBuilders';
import {
  getLayerStylePreset,
  instantiateStylePreset,
  loadCustomLayerStylePresets,
  persistCustomLayerStylePresets,
  type LayerStylePreset,
} from '@/engine/layerStylePresets';
import {
  getPreset,
  instantiateOpPresetNodes,
  loadCustomPresets,
  opPresetInstanceKey,
  persistCustomPresets,
  type OpPreset,
} from '@/engine/ops/presets';
import { createAdjustmentNode, getOpDefinition } from '@/engine/ops/registry';
import { duplicateLayerNameDraft } from '@/lib/layerNames';
import { effectComparisonSummary, normalizeEffectComparisonSplit } from '@/lib/effectComparison';
import { effectSoloTargetAvailable, type EffectSoloTarget } from '@/lib/effectSoloPreview';
import {
  INITIAL_TRANSIENT_RENDER_REVISION,
  isTransientRenderRevision,
  nextTransientRenderRevision,
} from '@/lib/layerBlendPreview';
import { flipGuides, rotateGuides90 } from '@/lib/guides';
import { LAYER_STYLE_LABELS } from '@/lib/layerStyleMeta';
import {
  DEFAULT_ACTIVE_ESSENTIAL_PANEL,
  DEFAULT_PANEL_DOCK_LAYOUT,
  PANEL_DOCK_DEFAULT_WIDTH,
  clampPanelDockWidth,
  isEssentialPanelDockPanelId,
  loadPanelDockLayoutPrefs,
  loadPanelDockWidth,
  persistPanelDockLayoutPrefs,
  persistPanelDockWidth,
  resetPanelDockAuxiliaryPrefs,
  visiblePanelDockPanelIds,
  type EssentialPanelDockPanelId,
  type PanelDockPanelId,
} from '@/lib/panelDock';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { flipLayoutFrames, normalizeLayoutFrames, rotateLayoutFrames90, type LayoutFrame } from '@/model/LayoutFrame';
import {
  bumpRevision,
  createBlankDocument,
  getLayerAndDescendantIds,
  pruneUnreferencedLutAssets,
  replaceLayers,
  setDocumentActiveLayer,
  setDocumentSelection,
  updateLayer,
  withLutAsset,
  type Document,
} from '@/model/Document';
import { lutAssetByteLength, lutAssetForDigest, type LutAsset } from '@/model/LutAsset';
import { createAdjustmentLayer, createGroupLayer, createId, createLayerStyle, createRasterLayer, createSmartObjectContent, createTextContent, isDefaultBlendIf, layerSourceSize, layerStyleDefaultParams, normalizeBlendIf, normalizeTextParagraphs, parseTextAlign, parseTextTypographyDefaults, TEXT_TYPOGRAPHY_DEFAULT_FIELDS, type AdjustmentScope, type BlendIf, type Layer, type LayerColorLabel, type LayerStyle, type LayerStyleType, type TextContent } from '@/model/Layer';
import { canLayerClipToBelow, clippingBaseForLayer } from '@/model/LayerClipping';
import { renderTextToPixels } from '@/lib/text';
import { srgbToLinearChannel } from '@/lib/color';
import { decimatePolyline, flattenVectorPath, renderVectorToPixels } from '@/lib/vector';
import { reconcileAnchorRef, type VectorAnchorRef } from '@/lib/vectorPathEdit';
import {
  shapePathFromRect,
  validateVectorContent,
  type VectorContent,
  type VectorFill,
  type VectorPath,
  type VectorShapeKind,
  type VectorStroke,
} from '@/model/VectorContent';
import { centeredTextPosition, fittedTextFontSize, fittedTextFontSizeForBounds, textPositionForBoundsCenter, textToSelection, type TextCenterAxis } from '@/lib/textSelection';
import { documentSelectionToSource, layerDocumentCorners, sourceSelectionToDocument } from '@/lib/layerTransform';
import { layerMovedToOffset } from '@/lib/layerQuad';
import {
  alignedLayerOffset,
  anchoredLayerOffset,
  centeredLayerOffset,
  croppedLayerRect,
  filledLayerRect,
  fittedLayerRect,
  layerAlignTargetBounds,
  layerAnchorLabel,
  LAYER_ALIGN_LABELS,
  LAYER_CENTER_LABELS,
  LAYER_CROP_LABELS,
  LAYER_FILL_LABELS,
  LAYER_FIT_LABELS,
  SELECTION_LAYER_ALIGN_LABELS,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
  type LayerFitTarget,
} from '@/lib/layerAlign';
import { DEFAULT_TEXT_FONT_FAMILY } from '@/lib/textOptions';
import {
  TEXT_STYLE_PRESETS,
  getTextStylePreset,
  loadCustomTextStylePresets,
  persistCustomTextStylePresets,
  type TextStylePreset,
} from '@/lib/textStylePresets';
import { hexToRgba, normalizeHexColor, rgbaToLinearTuple } from '@/lib/color';
import { applyAppearance, loadAppearance, resolveThemeMode, saveAppearance, type AppearanceState, type ThemeMode } from '@/lib/appearance';
import {
  applyExperienceMode,
  loadExperienceMode,
  saveExperienceMode,
  toggleExperienceMode as nextExperienceMode,
  type ExperienceMode,
} from '@/lib/experienceMode';
import type { HistogramData } from '@/model/Histogram';
import type { BenchmarkResult, PerfStats } from '@/lib/perfStats';
import type { BlendMode, Point } from '@/model/types';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import {
  borderSelection,
  combineSelections,
  createFullSelection,
  createSelectionFromMask,
  featherSelection,
  growSelection,
  invertSelection as invertSelectionMask,
  rasterizePolygon,
  rasterizeRectangle,
  shrinkSelection,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import type { DrawableKind } from '@/engine/Compositor';
import { DEFAULT_GRADIENT_STOPS } from '@/tools/paint/gradient';
import { MAX_RECENT_COLORS } from '@/lib/recentColors';
import {
  loadSavedColors,
  persistSavedColors,
  savedColorsWith,
  savedColorsWithMany,
  savedColorsWithout,
  sortSavedColorsByHue as sortSavedColorsByHueList,
} from '@/lib/savedColors';
import type { ColorSamplerDocumentContext } from '@/lib/colorSamplers';
import { admitDocumentByteGrowth } from '@/lib/documentByteAdmission';

import {
  clearHistory as clearHistoryState,
  createHistoryState,
  detachHistory,
  disposeHistoryCommands,
  disposeHistoryResources,
  planPushCommand,
  redoCommand,
  undoCommand,
  type Command,
  type HistoryPushPlan,
  type HistoryState,
} from './history';
import { HistoryThumbnailCache, historyThumbnailKey } from '@/lib/historyVisuals';

import type {
  ToolId,
  Viewport,
  CanvasSize,
  CursorPosition,
  NewDocumentFill,
  LayerFill,
  CanvasAnchor,
  MaskFill,
  LayerDropPosition,
  EffectDropPosition,
  MarqueeShape,
  MarqueeStyle,
  SymmetryMode,
  LassoMode,
  AspectRatioPreset,
  PickerTarget,
  MoveAutoSelect,
  PickerSampleSource,
  PickerSampleSize,
  NewLayerOptions,
  NewGroupOptions,
  TextLayerOptions,
  DuplicateLayerOptions,
  PickedColorReadout,
  PaintCoverageEffect,
  ToolOptionsState,
} from '@/model/EditorValueTypes';

export type { LayerAlignKind, LayerAlignTarget, LayerAnchor, LayerFitTarget } from '@/lib/layerAlign';

export type PanelId = PanelDockPanelId;

const PANEL_IDS: PanelId[] = ['layers', 'properties', 'history', 'color', 'scopes', 'navigator', 'project'];

export interface ActiveEditTarget {
  kind: DrawableKind;
  layerId: string;
}

export type { LayerThumbnail } from './slices/layerThumbnailSlice';

export interface LayerResourceBridge {
  createLayer: (layer: Layer, fill?: readonly [number, number, number, number]) => void;
  /** Atomically allocate, upload, and attest exact Agent text pixels. */
  installLayerPixelsChecked?: (layer: Layer, width: number, height: number, pixels: Uint8Array) => boolean;
  /** Duplicate a raster source and/or a non-raster layer's mask backing entry. */
  duplicateLayer: (sourceId: string, target: Layer) => void;
  disposeLayer: (layerId: string) => void;
  /** Free an ephemeral snapshot texture (undo/redo backup) by id, with no compositor invalidation. */
  disposeBackup: (backupId: string) => void;
  /** Exact CPU-native retained raster history tiles. */
  captureDrawableTiles?: (layerId: string, kind: DrawableKind, sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => RawTextureTileSnapshot[];
  restoreDrawableTiles?: (layerId: string, kind: DrawableKind, tiles: readonly RawTextureTileSnapshot[]) => void;
  restoreDrawableTilesChecked?: (layerId: string, kind: DrawableKind, desired: readonly RawTextureTileSnapshot[], expectedCurrent: readonly RawTextureTileSnapshot[]) => void;
  flipLayer: (layerId: string, horizontal: boolean, vertical: boolean) => void;
  rotateLayer: (layerId: string, clockwise: boolean) => void;
  clearLayer: (layerId: string) => void;
  createMask: (layer: Layer, fill: number) => void;
  deleteMask: (layerId: string) => void;
  copyLayer: (sourceId: string, targetId: string) => void;
  restoreLayer: (sourceId: string, targetId: string) => void;
  /** Checked copy/restore used by transactional raster mutations. */
  copyLayerChecked?: (sourceId: string, targetId: string) => boolean;
  restoreLayerChecked?: (sourceId: string, targetId: string) => boolean;
  replaceLayer: (sourceId: string, targetId: string) => void;
  copyMask: (layerId: string, targetId: string) => void;
  restoreMask: (sourceId: string, layerId: string) => void;
  replaceMask: (sourceId: string, layerId: string) => void;
  uploadMask: (layerId: string, width: number, height: number, data: Float32Array) => void;
  /** Canonical top-left source-grid readback for explicit local mask/selection workflows. */
  readMaskPixels?: (layer: Layer) => { width: number; height: number; data: Uint8Array } | null;
  /** Canonical top-left source-grid color readback for explicit local selection workflows. */
  readLayerPixels?: (layer: Layer) => { width: number; height: number; data: Uint8Array } | null;
  applyMask: (layerId: string) => void;
  applyCoverage: (
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase?: boolean,
    blendMode?: BlendMode,
    effect?: PaintCoverageEffect,
  ) => void;
  /**
   * Dirty-rect brush composite: recomposite only `rect` (source pixel space) from the
   * pre-stroke `backupId` snapshot. `coverage` holds only the rect sub-region bytes. The
   * drawable must NOT be restored first — the backup is read as the paint source.
   */
  applyCoverageRegion: (
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase?: boolean,
    blendMode?: BlendMode,
    effect?: PaintCoverageEffect,
  ) => void;
  applyImage: (layerId: string, kind: DrawableKind, width: number, height: number, pixels: Uint8Array, opacity: number, replace?: boolean) => void;
  /**
   * Dirty-rect image composite: writes only `rect` (drawable pixel space) while
   * sampling the pre-gesture `sourceId` snapshot, so texels outside the rect are
   * never rewritten from an 8-bit buffer. `pixels` holds only the rect
   * sub-region bytes. Returns false when the seam is unavailable (missing or
   * mismatched resources), in which case the caller keeps `applyImage`.
   */
  applyImageRegion?: (
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array,
    opacity: number,
    replace?: boolean,
  ) => boolean;
  applyDisplacementWarp: (layerId: string, backupId: string, gridWidth: number, gridHeight: number, displacement: Float32Array) => void;
  resampleDrawable: (
    layerId: string,
    kind: DrawableKind,
    sourceRect: { x: number; y: number; w: number; h: number },
    nextWidth: number,
    nextHeight: number,
  ) => void;
  invalidateEffectCache: (nodeId: string) => void;
  invalidateEffectCaches: (nodeIds: Iterable<string>) => void;
  captureHistogram: (layer: Layer) => HistogramData | null;
  captureCompositeSample: (maxEdge?: number) => ScopeSourceData | null;
  getPerfStats: () => PerfStats | null;
  runBenchmark: (iterations?: number) => BenchmarkResult | null;
}

/** Allocate transparent GPU resources for the raster layers in a newly created blank document. */
export function initializeBlankDocumentResources(
  document: Document,
  bridge: LayerResourceBridge | null,
): void {
  if (!bridge) {
    return;
  }

  for (const layer of document.layers) {
    if (layer.type === 'raster') {
      bridge.createLayer(layer, [0, 0, 0, 0]);
    }
  }
}

/** A downscaled sRGB readback of the full composite, consumed by the scopes panel. */
export interface ScopeSourceData {
  width: number;
  height: number;
  data: Uint8Array;
}

interface OpacityDraft {
  requestedLayerId: string;
  layerIds: string[];
  before: Document;
  beforeSelectedLayerIds: string[];
}

type EffectDraftKind = 'param' | 'opacity';

interface EffectDraft {
  layerId: string;
  nodeId: string;
  kind: EffectDraftKind;
  before: Document;
}

/** Exact in-memory state owned by one open document tab. GPU resources remain
 * in the shared compositor and history commands keep their live closures. */
export interface EditorDocumentSession {
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  savedProjectDestination?: DocumentSaveDestination | null;
  viewport: Viewport;
  activeLayerId: string | null;
  selectedLayerIds: string[];
  history: HistoryState;
  layerThumbnails: Record<string, LayerThumbnail>;
  pendingInitialFit: boolean;
  opacityDraft: OpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  documentStartContext: 'blank-canvas' | null;
}

/** Exact post-push state that CanvasView may capture only after rendering and idle. */
export interface HistoryThumbnailCaptureTarget {
  readonly document: Document;
  readonly entryIndex: number;
  readonly key: string;
  readonly revision: number;
}

/** Exact identity check used before declaring an isolated session restored. */
export function editorDocumentSessionsEqual(left: EditorDocumentSession, right: EditorDocumentSession): boolean {
  return left.document === right.document
    && left.dirty === right.dirty
    && left.savedProjectName === right.savedProjectName
    && left.savedProjectDestination === right.savedProjectDestination
    && left.viewport === right.viewport
    && left.activeLayerId === right.activeLayerId
    && stringListsEqual(left.selectedLayerIds, right.selectedLayerIds)
    && left.history === right.history
    && left.layerThumbnails === right.layerThumbnails
    && left.pendingInitialFit === right.pendingInitialFit
    && left.opacityDraft === right.opacityDraft
    && left.effectDraft === right.effectDraft
    && left.selectedEffectId === right.selectedEffectId
    && left.activeEditTarget === right.activeEditTarget
    && left.lastPickedColor === right.lastPickedColor
    && left.lastPickedColorContext === right.lastPickedColorContext
    && left.compareEffectsEnabled === right.compareEffectsEnabled
    && left.compareEffectsSplit === right.compareEffectsSplit
    && left.compareEffectsPeek === right.compareEffectsPeek
    && left.effectSoloTarget === right.effectSoloTarget
    && left.documentStartContext === right.documentStartContext;
}

export const DEFAULT_FOREGROUND_COLOR = '#f2f2f4';
export const DEFAULT_BACKGROUND_COLOR = '#17171a';
const MIN_TEXT_FONT_SIZE = 6;
const MAX_TEXT_FONT_SIZE = 400;
const MIN_TEXT_LETTER_SPACING = -20;
const MAX_TEXT_LETTER_SPACING = 80;
const MIN_TEXT_LINE_HEIGHT = 0.5;
const MAX_TEXT_LINE_HEIGHT = 3;
const TEXT_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add text to selection',
  intersect: 'Intersect text with selection',
  replace: 'Text to selection',
  subtract: 'Subtract text from selection',
};


const LAYER_BOUNDS_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add layer bounds to selection',
  intersect: 'Intersect layer bounds with selection',
  replace: 'Layer bounds to selection',
  subtract: 'Subtract layer bounds from selection',
};
export type LayerFlipAxis = 'horizontal' | 'vertical';
const DEG_TO_RAD = Math.PI / 180;

function layerRotateCommandLabel(degrees: number): string {
  if (Math.abs(degrees - 90) < 1e-6) {
    return 'Rotate layer 90° CW';
  }

  if (Math.abs(degrees + 90) < 1e-6) {
    return 'Rotate layer 90° CCW';
  }

  return 'Rotate layer';
}
const TEXT_CENTER_LABELS: Record<TextCenterAxis, string> = {
  both: 'Center text in canvas',
  horizontal: 'Center text horizontally',
  vertical: 'Center text vertically',
};
type TextFitTarget = 'canvas' | 'selection';
const TEXT_FIT_LABELS: Record<TextFitTarget, string> = {
  canvas: 'Fit text to canvas width',
  selection: 'Fit text to selection width',
};
const TEXT_BOX_FIT_LABELS: Record<TextFitTarget, string> = {
  canvas: 'Fit text to canvas',
  selection: 'Fit text to selection',
};
const DEFAULT_COLLAPSED_PANELS: Record<PanelId, boolean> = {
  ...DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels,
};

function panelsCollapsedState(
  current: Record<PanelId, boolean>,
  mode: ExperienceMode,
  collapsed: boolean,
): Record<PanelId, boolean> {
  const next = { ...current };

  for (const panel of visiblePanelDockPanelIds(mode)) {
    next[panel] = collapsed;
  }

  return next;
}

function focusedPanelState(
  current: Record<PanelId, boolean>,
  mode: ExperienceMode,
  panel: PanelId,
): Record<PanelId, boolean> {
  const visiblePanels = visiblePanelDockPanelIds(mode);

  if (!visiblePanels.includes(panel)) {
    return current;
  }

  const next = { ...current };

  for (const visiblePanel of visiblePanels) {
    next[visiblePanel] = visiblePanel !== panel;
  }

  return next;
}

function persistPanelLayout(
  activeEssentialPanel: EssentialPanelDockPanelId,
  collapsedPanels: Record<PanelId, boolean>,
  showPanels: boolean,
): void {
  persistPanelDockLayoutPrefs({ activeEssentialPanel, collapsedPanels, showPanels });
}

const DEFAULT_TOOL_OPTIONS: ToolOptionsState = {
  moveAutoSelect: 'layer',
  selectionMode: 'replace',
  marqueeShape: 'rectangle',
  marqueeAspectRatio: 'free',
  marqueeStyle: 'normal',
  marqueeFixedWidth: 200,
  marqueeFixedHeight: 200,
  lassoMode: 'freehand',
  magneticContrast: 50,
  magneticSampleMerged: true,
  featherRadius: 0,
  wandThreshold: 15,
  wandCriterion: 'composite',
  wandContiguous: true,
  wandDiagonal: false,
  wandSampleMerged: false,
  wandAntialias: true,
  wandFeather: 0,
  wandPreview: true,
  brushSize: 48,
  brushHardness: 80,
  brushOpacity: 100,
  brushFlow: 35,
  brushSpacing: 10,
  brushSmoothing: 0,
  brushTipId: null,
  brushTipAngle: 0,
  brushTipFollowDirection: false,
  eraserTipId: null,
  eraserTipAngle: 0,
  eraserTipFollowDirection: false,
  symmetryMode: 'off',
  symmetrySegments: 6,
  symmetryMirror: false,
  cloneAligned: false,
  cloneSampleMerged: false,
  dodgeBurnMode: 'dodge',
  dodgeBurnRange: 'midtones',
  dodgeBurnExposure: 50,
  spongeMode: 'saturate',
  spongeRate: 50,
  blurSharpenMode: 'blur',
  blurSharpenRate: 50,
  smudgeRate: 50,
  liquifyMode: 'push',
  liquifySize: 120,
  liquifyStrength: 50,
  paintBlendMode: 'normal',
  bucketThreshold: 15,
  bucketCriterion: 'composite',
  bucketContiguous: true,
  bucketDiagonal: false,
  bucketSampleMerged: false,
  bucketAntialias: true,
  fillOpacity: 100,
  gradientShape: 'linear',
  gradientColorMode: 'fg-bg',
  gradientBlendSpace: 'perceptual',
  gradientDither: true,
  gradientReverse: false,
  gradientStops: DEFAULT_GRADIENT_STOPS.map((stop) => ({ ...stop })),
  pickerTarget: 'foreground',
  pickerSampleMerged: true,
  pickerSampleSize: 1,
  textAlign: 'left',
  textBold: true,
  textContent: 'New text',
  textFontFamily: DEFAULT_TEXT_FONT_FAMILY,
  textFontSize: 48,
  textItalic: false,
  textLetterSpacing: 0,
  textLineHeight: 1.25,
  shapeKind: 'rect',
  shapeSides: 5,
  shapeCornerRadius: 0,
  vectorFillEnabled: true,
  vectorStrokeEnabled: false,
  vectorStrokeWidth: 4,
  cropAspectRatio: 'free',
};

function activeLayer(document: Document): Layer | null {
  return document.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
}

function documentWithActiveLayerInvariant(document: Document | null): Document | null {
  if (!document || activeLayer(document)) {
    return document;
  }

  if (document.layers.length === 0) {
    return document.activeLayerId === null ? document : { ...document, activeLayerId: null };
  }

  const fallbackLayerId = document.layers[document.layers.length - 1]?.id;
  return fallbackLayerId ? setDocumentActiveLayer(document, fallbackLayerId) : document;
}

function colorSamplerContext(
  document: Document | null,
  readout: PickedColorReadout,
): ColorSamplerDocumentContext {
  const layer = document && readout.source === 'layer' ? activeLayer(document) : null;

  return {
    documentId: document?.id ?? null,
    documentName: document?.name ?? null,
    documentRevision: document?.revision ?? null,
    layerId: layer?.id ?? null,
    layerName: layer?.name ?? null,
  };
}

function recentColorsWith(colors: string[], color: string): string[] {
  const normalized = normalizeHexColor(color);

  if (!normalized) {
    return colors;
  }

  return [normalized, ...colors.filter((entry) => entry !== normalized)].slice(0, MAX_RECENT_COLORS);
}

function stringListsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function layerName(document: Document, base: string): string {
  const names = new Set(document.layers.map((layer) => layer.name));
  let index = document.layers.length + 1;
  let name = `${base} ${index}`;

  while (names.has(name)) {
    index += 1;
    name = `${base} ${index}`;
  }

  return name;
}

function customPresetLabel(requestedLabel: string | undefined, existingPresets: readonly { label: string }[]): string {
  const fallback = 'Custom ' + String(existingPresets.length + 1);
  const base = (requestedLabel?.trim() || fallback).replace(/\s+/g, ' ');
  const existingLabels = new Set(existingPresets.map((preset) => preset.label));

  if (!existingLabels.has(base)) {
    return base;
  }

  let index = 2;
  let label = base + ' ' + index.toString();

  while (existingLabels.has(label)) {
    index += 1;
    label = base + ' ' + index.toString();
  }

  return label;
}

function textLayerRequest(request: Point | TextLayerOptions | undefined): TextLayerOptions {
  if (!request) {
    return {};
  }

  if ('x' in request && 'y' in request) {
    return { position: request };
  }

  return request;
}

function clampFiniteNumber(value: number | undefined, fallback: number, min: number, max: number, precision = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * precision) / precision;
}

/**
 * Drops `paragraphs` and every DT6a typography default from a text record, so
 * the caller can re-admit them through the model's parsers instead of letting an
 * unvalidated value ride a spread into the store.
 */
function omitTextTypographyKeys<T extends Partial<TextContent>>(value: T): Omit<T, 'paragraphs' | typeof TEXT_TYPOGRAPHY_DEFAULT_FIELDS[number]> {
  const rest = { ...value };

  delete rest.paragraphs;

  for (const field of TEXT_TYPOGRAPHY_DEFAULT_FIELDS) {
    delete rest[field];
  }

  return rest;
}

function normalizeTextUpdate(current: TextContent, partial: Partial<TextContent>, width: number, height: number): TextContent {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  const content = partial.content ?? current.content;
  // DT6a defaults go through the model's single admitter. A refused value keeps
  // the CURRENT one rather than being clamped into range or dropped: this is an
  // edit path, and an empty number input must not silently erase a stated
  // indent. Every value is reachable — `caps: 'none'`, `underline: false`,
  // `spaceBefore: 0` all survive admission — so nothing becomes unclearable.
  //
  // The raw keys are stripped from BOTH records below, so `typography` is the
  // only way a DT6a default can reach the result. Spreading the patch first and
  // letting this override it would leave a refused value in place whenever the
  // current document did not already state that field — a cleared number input
  // sends `NaN`, and `NaN` in the store makes the inspector's own input
  // uncontrolled while every layout number still reads plausibly.
  const typography = { ...parseTextTypographyDefaults(current), ...parseTextTypographyDefaults(partial) };
  // Paragraph ordinals are content-relative, so a content edit that removes a
  // line must drop the entries that no longer address a paragraph. Leaving them
  // would silently move an author's spacing onto a paragraph they never touched.
  const paragraphs = normalizeTextParagraphs(content, partial.paragraphs ?? current.paragraphs);
  const base = omitTextTypographyKeys(current);
  const patch = omitTextTypographyKeys(partial);

  return {
    ...base,
    ...patch,
    ...typography,
    ...(paragraphs ? { paragraphs } : {}),
    align: parseTextAlign(partial.align) ?? current.align,
    color: partial.color === undefined ? current.color : normalizeHexColor(partial.color) ?? current.color,
    fontFamily: partial.fontFamily === undefined ? current.fontFamily : partial.fontFamily.trim() || current.fontFamily,
    fontSize: clampFiniteNumber(partial.fontSize, current.fontSize, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE),
    fontWeight: clampFiniteNumber(
      partial.fontWeight ?? (partial.bold === undefined ? undefined : partial.bold ? 700 : 400),
      current.fontWeight ?? (current.bold ? 700 : 400),
      1,
      1000,
    ),
    fontStretch: clampFiniteNumber(partial.fontStretch, current.fontStretch ?? 100, 50, 200),
    bold: partial.bold ?? (partial.fontWeight === undefined ? current.bold : partial.fontWeight >= 600),
    letterSpacing: clampFiniteNumber(partial.letterSpacing, current.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10),
    lineHeight: clampFiniteNumber(partial.lineHeight, current.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100),
    x: clampFiniteNumber(partial.x, current.x, 0, maxX),
    y: clampFiniteNumber(partial.y, current.y, 0, maxY),
    // `undefined` is a meaningful explicit request from the inspector: it
    // returns a bounded box to legacy point text. Test property presence rather
    // than value equality so ordinary partial edits retain the box.
    ...Object.prototype.hasOwnProperty.call(partial, 'boxWidth')
      ? (partial.boxWidth === undefined ? { boxWidth: undefined } : { boxWidth: clampFiniteNumber(partial.boxWidth, current.boxWidth ?? width, 1, width) })
      : (current.boxWidth === undefined ? {} : { boxWidth: current.boxWidth }),
    ...Object.prototype.hasOwnProperty.call(partial, 'boxHeight')
      ? (partial.boxHeight === undefined ? { boxHeight: undefined } : { boxHeight: clampFiniteNumber(partial.boxHeight, current.boxHeight ?? height, 1, height) })
      : (current.boxHeight === undefined ? {} : { boxHeight: current.boxHeight }),
    overflow: partial.overflow === 'clip' || partial.overflow === 'auto-fit' || partial.overflow === 'visible'
      ? partial.overflow
      : current.overflow ?? 'visible',
  };
}

function insertLayer(document: Document, layer: Layer, index: number): Document {
  const layers = [...document.layers];
  const boundedIndex = Math.min(Math.max(index, 0), layers.length);
  layers.splice(boundedIndex, 0, layer);
  return replaceLayers(document, layers, layer.id);
}

function layerFillColor(fill: LayerFill, foregroundColor: string, backgroundColor: string): readonly [number, number, number, number] {
  if (fill === 'white') {
    return [1, 1, 1, 1];
  }

  if (fill === 'foreground') {
    return rgbaToLinearTuple(hexToRgba(foregroundColor));
  }

  if (fill === 'background') {
    return rgbaToLinearTuple(hexToRgba(backgroundColor));
  }

  return [0, 0, 0, 0];
}

function setDocumentForLayerMutation(
  document: Document,
  state: Pick<
    EditorState,
    | 'activeEditTarget'
    | 'activeLayerId'
    | 'compareEffectsEnabled'
    | 'compareEffectsPeek'
    | 'effectSoloTarget'
    | 'selectedLayerIds'
    | 'selectedEffectId'
  >,
  selectedLayerIds: readonly string[] = state.selectedLayerIds,
): Pick<
  EditorState,
  | 'document'
  | 'activeLayerId'
  | 'activeEditTarget'
  | 'compareEffectsEnabled'
  | 'compareEffectsPeek'
  | 'effectSoloTarget'
  | 'pendingInitialFit'
  | 'selectedLayerIds'
  | 'selectedEffectId'
> {
  const targetLayer = state.activeEditTarget
    ? document.layers.find((layer) => layer.id === state.activeEditTarget?.layerId) ?? null
    : null;
  const activeEditTarget = targetLayer && (state.activeEditTarget?.kind === 'layer' || targetLayer.hasMask)
    ? state.activeEditTarget
    : document.activeLayerId
      ? { kind: 'layer' as const, layerId: document.activeLayerId }
      : null;
  const comparisonAvailable = effectComparisonSummary(document).available;
  const activeLayerChanged = document.activeLayerId !== state.activeLayerId;
  const selectedEffectId = !activeLayerChanged
    && state.selectedEffectId
    && document.layers
      .find((layer) => layer.id === document.activeLayerId)
      ?.effects.some((effect) => effect.id === state.selectedEffectId)
    ? state.selectedEffectId
    : null;
  const effectSoloTarget = !activeLayerChanged
    && selectedEffectId === state.effectSoloTarget?.nodeId
    && effectSoloTargetAvailable(document, state.effectSoloTarget)
    ? state.effectSoloTarget
    : null;

  return {
    document,
    activeLayerId: document.activeLayerId,
    activeEditTarget,
    compareEffectsEnabled: comparisonAvailable && state.compareEffectsEnabled,
    compareEffectsPeek: comparisonAvailable && state.compareEffectsPeek,
    effectSoloTarget,
    pendingInitialFit: false,
    selectedLayerIds: normalizeSelectedLayerIds(document, selectedLayerIds),
    selectedEffectId,
  };
}

function parentForNewLayer(document: Document): string | null {
  const active = activeLayer(document);

  if (!active) {
    return null;
  }

  return active.type === 'group' ? active.id : active.parentId;
}

function insertionIndexAboveActive(document: Document): number {
  const activeIndex = document.layers.findIndex((layer) => layer.id === document.activeLayerId);
  return activeIndex >= 0 ? activeIndex + 1 : document.layers.length;
}

function cloneLayerForest(
  document: Document,
  rootIds: readonly string[],
  renamedLayerId?: string,
  requestedName?: string,
): {
  clones: Layer[];
  idMap: Map<string, string>;
  resourcePairs: Array<{ sourceId: string; target: Layer }>;
} {
  const rootIdSet = new Set(rootIds);
  const sourceIds = expandedLayerTreeIds(document, rootIds);
  const sourceLayers = document.layers.filter((layer) => sourceIds.has(layer.id));
  const idMap = new Map<string, string>();
  const rootNames = new Map<string, string>();
  const nameLayers = [...document.layers];

  for (const layer of sourceLayers) {
    idMap.set(layer.id, createId(layer.type === 'group' ? 'group' : 'layer'));

    if (rootIdSet.has(layer.id)) {
      const duplicateName = layer.id === renamedLayerId && requestedName?.trim()
        ? requestedName.trim()
        : duplicateLayerNameDraft(nameLayers, layer);
      rootNames.set(layer.id, duplicateName);
      nameLayers.push({ ...layer, name: duplicateName });
    }
  }

  const clones = sourceLayers.map((layer) => {
    const clonedId = idMap.get(layer.id);

    if (!clonedId) {
      throw new Error('Missing cloned layer id.');
    }

    const parentId = layer.parentId && idMap.has(layer.parentId) ? idMap.get(layer.parentId) ?? null : layer.parentId;

    return {
      ...layer,
      id: clonedId,
      parentId,
      name: layer.id === renamedLayerId && requestedName?.trim()
        ? requestedName.trim()
        : rootNames.get(layer.id) ?? layer.name,
    };
  });

  return {
    clones,
    idMap,
    resourcePairs: sourceLayers
      .map((layer, index) => ({ source: layer, target: clones[index] }))
      .filter((pair): pair is { source: Layer; target: Layer } => (
        pair.target !== undefined
        && (pair.source.type === 'raster' || pair.source.hasMask)
      ))
      .map((pair) => ({ sourceId: pair.source.id, target: pair.target })),
  };
}

function insertClonesAfterSourceAnchors(
  document: Document,
  rootIds: readonly string[],
  clones: readonly Layer[],
  idMap: ReadonlyMap<string, string>,
): Layer[] {
  const cloneById = new Map(clones.map((clone) => [clone.id, clone]));
  const insertionsByAnchor = new Map<number, Layer[]>();

  for (const rootId of rootIds) {
    const forestIds = expandedLayerTreeIds(document, [rootId]);
    const anchorIds = new Set(forestIds);

    for (const runId of clippingRunIdsForLayer(document, rootId)) {
      anchorIds.add(runId);
    }

    const anchorIndex = document.layers.reduce(
      (lastIndex, layer, index) => (anchorIds.has(layer.id) ? index : lastIndex),
      -1,
    );
    if (anchorIndex < 0) {
      continue;
    }

    const rootClones = document.layers.flatMap((layer) => {
      if (!forestIds.has(layer.id)) {
        return [];
      }

      const cloneId = idMap.get(layer.id);
      const clone = cloneId ? cloneById.get(cloneId) : undefined;
      return clone ? [clone] : [];
    });
    const existing = insertionsByAnchor.get(anchorIndex);

    if (existing) {
      existing.push(...rootClones);
    } else {
      insertionsByAnchor.set(anchorIndex, rootClones);
    }
  }

  return document.layers.flatMap((layer, index) => [
    layer,
    ...(insertionsByAnchor.get(index) ?? []),
  ]);
}

function getLayerAncestorIds(document: Document, layerId: string): Set<string> {
  const ancestorIds = new Set<string>();
  let parentId = document.layers.find((layer) => layer.id === layerId)?.parentId ?? null;

  while (parentId) {
    ancestorIds.add(parentId);
    parentId = document.layers.find((layer) => layer.id === parentId)?.parentId ?? null;
  }

  return ancestorIds;
}

/**
 * Canonicalizes the editor's layer selection without changing its meaning.
 * IDs are stored in document order so session equality and history snapshots
 * remain deterministic. A non-empty document always retains one selected
 * layer, and the document's active layer is always part of that selection.
 */
export function normalizeSelectedLayerIds(
  document: Document,
  selectedLayerIds: readonly string[],
  activeLayerId: string | null = document.activeLayerId,
): string[] {
  if (document.layers.length === 0) {
    return [];
  }

  const validIds = new Set(document.layers.map((layer) => layer.id));
  const activeId = activeLayerId && validIds.has(activeLayerId)
    ? activeLayerId
    : document.activeLayerId && validIds.has(document.activeLayerId)
      ? document.activeLayerId
      : document.layers[document.layers.length - 1]?.id ?? null;
  const requestedIds = new Set(selectedLayerIds.filter((layerId) => validIds.has(layerId)));

  if (activeId) {
    requestedIds.add(activeId);
  }

  return document.layers
    .filter((layer) => requestedIds.has(layer.id))
    .map((layer) => layer.id);
}

export type LayerSelectionOperationKind = 'property' | 'structural';

function clippingRunIdsForLayer(document: Document, layerId: string): string[] {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer) {
    return [];
  }

  const base = layer.clipToBelow ? clippingBaseForLayer(document.layers, layer.id) : layer;

  if (!base) {
    return [layer.id];
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === base.parentId);
  const baseIndex = siblings.findIndex((candidate) => candidate.id === base.id);

  if (baseIndex < 0) {
    return [layer.id];
  }

  const runIds = [base.id];

  for (let index = baseIndex + 1; siblings[index]?.clipToBelow; index += 1) {
    const clipped = siblings[index];

    if (clipped) {
      runIds.push(clipped.id);
    }
  }

  return runIds.includes(layer.id) ? runIds : [layer.id];
}

/**
 * Derives the non-overlapping targets for one set-aware command.
 *
 * - Property commands assign one absolute value to every explicitly selected
 *   layer. Each valid id appears once, so the active member can never be
 *   normalized out from underneath the Layers-panel control that describes it.
 * - For structural commands, a selected ancestor group owns its descendants,
 *   so descendants are removed from the operation set.
 * - Structural commands preserve the explicitly selected same-parent clipping
 *   members as one ordered block. Unselected dependents are never silently
 *   added to the operation.
 */
export function normalizeLayerOperationIds(
  document: Document,
  selectedLayerIds: readonly string[],
  kind: LayerSelectionOperationKind,
): string[] {
  const requestedIds = new Set(selectedLayerIds);
  const selected = document.layers
    .filter((layer) => requestedIds.has(layer.id))
    .map((layer) => layer.id);

  if (kind === 'property') {
    return selected;
  }

  const selectedSet = new Set(selected);
  const roots = selected.filter((layerId) => {
    const ancestors = getLayerAncestorIds(document, layerId);
    return ![...ancestors].some((ancestorId) => selectedSet.has(ancestorId));
  });

  return roots;
}

function operationLayerIdsForRequestedLayer(
  document: Document,
  selectedLayerIds: readonly string[],
  requestedLayerId: string,
  kind: LayerSelectionOperationKind,
  includeSelection = true,
): string[] {
  return normalizeLayerOperationIds(
    document,
    includeSelection && selectedLayerIds.includes(requestedLayerId) ? selectedLayerIds : [requestedLayerId],
    kind,
  );
}

function updateLayerSet(
  document: Document,
  layerIds: readonly string[],
  updater: (layer: Layer) => Layer,
): Document {
  const targetIds = new Set(layerIds);
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (!targetIds.has(layer.id)) {
      return layer;
    }

    const updated = updater(layer);
    changed ||= updated !== layer;
    return updated;
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

function expandedLayerTreeIds(document: Document, rootIds: readonly string[]): Set<string> {
  const expanded = new Set<string>();

  for (const rootId of rootIds) {
    for (const layerId of getLayerAndDescendantIds(document, rootId)) {
      expanded.add(layerId);
    }
  }

  return expanded;
}

function isolateLayerVisibilityInDocument(document: Document, layerId: string): Document {
  if (!document.layers.some((layer) => layer.id === layerId)) {
    return document;
  }

  const targetTreeIds = getLayerAndDescendantIds(document, layerId);
  const ancestorIds = getLayerAncestorIds(document, layerId);
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (targetTreeIds.has(layer.id)) {
      changed ||= layer.id === layerId && !layer.visible;
      return layer.id === layerId ? { ...layer, visible: true } : layer;
    }

    const visible = ancestorIds.has(layer.id);
    changed ||= layer.visible !== visible;

    return {
      ...layer,
      visible,
    };
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

function removeLayerForest(document: Document, rootIds: readonly string[]): Document {
  const ids = expandedLayerTreeIds(document, rootIds);
  const layers = document.layers.filter((layer) => !ids.has(layer.id));
  const firstRemovedIndex = document.layers.findIndex((layer) => ids.has(layer.id));
  const preferredIndex = Math.min(Math.max(0, firstRemovedIndex), layers.length - 1);
  const activeLayerId = layers[preferredIndex]?.id ?? layers[layers.length - 1]?.id ?? null;
  return replaceLayers(document, layers, activeLayerId);
}

function reorderLayerSet(
  document: Document,
  layerIds: readonly string[],
  targetId: string,
  position: LayerDropPosition,
): Document {
  const movingIds = normalizeLayerOperationIds(document, layerIds, 'structural');
  const movingSet = new Set(movingIds);

  if (movingSet.size === 0 || movingSet.has(targetId)) {
    return document;
  }

  const target = document.layers.find((layer) => layer.id === targetId);

  if (!target || (position === 'inside' && target.type !== 'group')) {
    return document;
  }

  for (const movingId of movingIds) {
    if (getLayerAndDescendantIds(document, movingId).has(targetId)) {
      return document;
    }
  }

  const nextParentId = position === 'inside' && target.type === 'group' ? target.id : target.parentId;
  const movingLayers = document.layers
    .filter((layer) => movingSet.has(layer.id))
    .map((layer) => (layer.parentId === nextParentId ? layer : { ...layer, parentId: nextParentId }));
  const withoutMoving = document.layers.filter((layer) => !movingSet.has(layer.id));
  const targetIndex = withoutMoving.findIndex((layer) => layer.id === targetId);

  if (targetIndex < 0) {
    return document;
  }

  const insertIndex = position === 'below' ? targetIndex : targetIndex + 1;
  withoutMoving.splice(Math.max(0, insertIndex), 0, ...movingLayers);
  const unchanged = withoutMoving.every((layer, index) => layer === document.layers[index]);
  return unchanged ? document : replaceLayers(document, withoutMoving, document.activeLayerId);
}

function moveLayerOneStep(document: Document, layerId: string, direction: -1 | 1): Document {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer) {
    return document;
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === layer.parentId);
  const siblingIndex = siblings.findIndex((candidate) => candidate.id === layerId);
  const targetSibling = siblings[siblingIndex + direction];

  if (!targetSibling) {
    return document;
  }

  const nextLayers = [...document.layers];
  const fromIndex = nextLayers.findIndex((candidate) => candidate.id === layerId);
  const toIndex = nextLayers.findIndex((candidate) => candidate.id === targetSibling.id);
  const [removed] = nextLayers.splice(fromIndex, 1);

  if (!removed) {
    return document;
  }

  nextLayers.splice(toIndex, 0, removed);
  return replaceLayers(document, nextLayers, layerId);
}

function moveLayerToSiblingBoundary(document: Document, layerId: string, direction: -1 | 1): Document {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer) {
    return document;
  }

  const siblings = document.layers.filter((candidate) => candidate.parentId === layer.parentId);
  const targetSibling = direction > 0 ? siblings[siblings.length - 1] : siblings[0];

  if (!targetSibling || targetSibling.id === layerId) {
    return document;
  }

  const nextLayers = document.layers.filter((candidate) => candidate.id !== layerId);
  const targetIndex = nextLayers.findIndex((candidate) => candidate.id === targetSibling.id);

  if (targetIndex < 0) {
    return document;
  }

  nextLayers.splice(direction > 0 ? targetIndex + 1 : targetIndex, 0, layer);
  return replaceLayers(document, nextLayers, layerId);
}

function updateEffect(
  document: Document,
  layerId: string,
  nodeId: string,
  updater: (node: Layer['effects'][number]) => Layer['effects'][number],
): Document {
  return updateLayer(document, layerId, (layer) => {
    let changed = false;
    const effects = layer.effects.map((effect) => {
      if (effect.id !== nodeId) {
        return effect;
      }

      changed = true;
      return updater(effect);
    });

    return changed ? { ...layer, effects } : layer;
  });
}

/**
 * Monotonically decreasing cursor of transient (negative) render revisions.
 * Live-preview ticks (slider/scrub drags) stamp one of these onto the document
 * so the compositor still re-renders each frame (unique revision) while UI that
 * only cares about committed state — e.g. the layer-thumbnail readback — can cheaply
 * detect the transient revision and skip its synchronous GPU work until commit.
 */
let transientRevisionCursor = INITIAL_TRANSIENT_RENDER_REVISION;

function withTransientRevision(document: Document): Document {
  transientRevisionCursor = nextTransientRenderRevision(transientRevisionCursor);
  return { ...document, revision: transientRevisionCursor };
}

/** Restore a real (positive, monotonic) revision after transient preview ticks. */
function committedRevisionAfterPreview(after: Document, before: Document): Document {
  return isTransientRenderRevision(after.revision)
    ? { ...after, revision: before.revision + 1 }
    : after;
}

function setEffectParamValue(
  document: Document,
  layerId: string,
  nodeId: string,
  paramName: string,
  value: AdjustmentParamValue,
): Document {
  return pruneUnreferencedLutAssets(updateEffect(document, layerId, nodeId, (node) => ({
    ...node,
    params: {
      ...node.params,
      [paramName]: value,
    },
  })));
}

function setEffectOpacityValue(
  document: Document,
  layerId: string,
  nodeId: string,
  value: number,
): Document {
  const clamped = Math.min(1, Math.max(0, value));
  return updateEffect(document, layerId, nodeId, (node) => ({
    ...node,
    opacity: clamped,
  }));
}

function removeEffect(document: Document, layerId: string, nodeId: string): Document {
  return pruneUnreferencedLutAssets(updateLayer(document, layerId, (layer) => ({ ...layer, effects: layer.effects.filter((effect) => effect.id !== nodeId) })));
}

function resetEffectParamsValue(document: Document, layerId: string, nodeId: string): Document {
  const node = findLayerEffect(document, layerId, nodeId);

  if (!node) {
    return document;
  }

  const definition = getOpDefinition(node.type);
  const params: AdjustmentNode['params'] = {};

  for (const spec of definition.params) {
    params[spec.name] = spec.defaultValue;
  }

  const opacityAtDefault = (node.opacity ?? 1) === 1;
  const paramsAtDefault =
    Object.keys(node.params).length === definition.params.length &&
    definition.params.every((spec) => node.params[spec.name] === spec.defaultValue);

  if (paramsAtDefault && opacityAtDefault) {
    return document;
  }

  return pruneUnreferencedLutAssets(updateEffect(document, layerId, nodeId, (effect) => ({ ...effect, opacity: 1, params })));
}

function resetLayerStyleParamsValue(document: Document, layerId: string, styleId: string): Document {
  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const style = layer?.styles.find((candidate) => candidate.id === styleId);

  if (!layer || !style) {
    return document;
  }

  const defaults = layerStyleDefaultParams(style.type);
  const defaultKeys = Object.keys(defaults);
  const paramsAtDefault =
    Object.keys(style.params).length === defaultKeys.length &&
    defaultKeys.every((key) => style.params[key] === defaults[key]);

  if (paramsAtDefault) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    styles: current.styles.map((candidate) => (candidate.id === styleId ? { ...candidate, params: defaults } : candidate)),
  }));
}

function cloneEffectNode(node: AdjustmentNode): AdjustmentNode {
  return {
    ...node,
    id: createId('node'),
    params: JSON.parse(JSON.stringify(node.params)) as AdjustmentNode['params'],
  };
}

function duplicateEffectNode(document: Document, layerId: string, nodeId: string): { document: Document; node: AdjustmentNode } | null {
  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const nodeIndex = layer?.effects.findIndex((effect) => effect.id === nodeId) ?? -1;

  if (!layer || nodeIndex < 0) {
    return null;
  }

  const sourceNode = layer.effects[nodeIndex];

  if (!sourceNode) {
    return null;
  }

  const duplicate = cloneEffectNode(sourceNode);
  const nextDocument = updateLayer(document, layerId, (current) => {
    const effects = [...current.effects];
    effects.splice(nodeIndex + 1, 0, duplicate);
    return { ...current, effects };
  });

  return { document: nextDocument, node: duplicate };
}

function setEffectStackEnabledValue(document: Document, layerId: string, enabled: boolean): Document {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer || layer.effects.length === 0 || layer.effects.every((effect) => effect.enabled === enabled)) {
    return document;
  }
  if (enabled && layer.effects.every((effect) => effect.disabledReason === 'missing-lut-asset' && !effect.enabled)) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    effects: current.effects.map((effect) => (
      effect.enabled === enabled || (enabled && effect.disabledReason === 'missing-lut-asset')
        ? effect
        : { ...effect, enabled }
    )),
  }));
}

function cloneLayerStyle(style: LayerStyle): LayerStyle {
  return {
    ...style,
    id: createId('style'),
    params: JSON.parse(JSON.stringify(style.params)) as LayerStyle['params'],
  };
}

function duplicateLayerStyleInActiveLayer(document: Document, styleId: string): { document: Document; style: LayerStyle } | null {
  const layer = activeLayer(document);
  const styleIndex = layer?.styles.findIndex((style) => style.id === styleId) ?? -1;

  if (!layer || layer.type === 'group' || styleIndex < 0) {
    return null;
  }

  const sourceStyle = layer.styles[styleIndex];

  if (!sourceStyle) {
    return null;
  }

  const duplicate = cloneLayerStyle(sourceStyle);
  const nextDocument = updateLayer(document, layer.id, (current) => {
    const styles = [...current.styles];
    styles.splice(styleIndex + 1, 0, duplicate);
    return { ...current, styles };
  });

  return { document: nextDocument, style: duplicate };
}

function setLayerStylesEnabledValue(document: Document, layerId: string, enabled: boolean): Document {
  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer || layer.styles.length === 0 || layer.styles.every((style) => style.enabled === enabled)) {
    return document;
  }

  return updateLayer(document, layerId, (current) => ({
    ...current,
    styles: current.styles.map((style) => style.enabled === enabled ? style : { ...style, enabled }),
  }));
}

function reorderInsertIndex(fromIndex: number, toIndex: number, position: EffectDropPosition | undefined): number {
  if (!position) {
    return toIndex;
  }

  const insertIndex = position === 'below' ? toIndex + 1 : toIndex;
  return fromIndex < insertIndex ? insertIndex - 1 : insertIndex;
}

function reorderLayerStyle(
  document: Document,
  layerId: string,
  styleId: string,
  targetStyleId: string,
  position?: EffectDropPosition,
): Document {
  if (styleId === targetStyleId) {
    return document;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const fromIndex = layer?.styles.findIndex((style) => style.id === styleId) ?? -1;
  const toIndex = layer?.styles.findIndex((style) => style.id === targetStyleId) ?? -1;

  if (!layer || fromIndex < 0 || toIndex < 0) {
    return document;
  }

  const insertIndex = reorderInsertIndex(fromIndex, toIndex, position);

  if (insertIndex === fromIndex) {
    return document;
  }

  const styles = [...layer.styles];
  const [style] = styles.splice(fromIndex, 1);

  if (!style) {
    return document;
  }

  styles.splice(insertIndex, 0, style);
  return updateLayer(document, layerId, (current) => ({ ...current, styles }));
}

function reorderEffect(
  document: Document,
  layerId: string,
  nodeId: string,
  targetNodeId: string,
  position?: EffectDropPosition,
): Document {
  if (nodeId === targetNodeId) {
    return document;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const fromIndex = layer?.effects.findIndex((effect) => effect.id === nodeId) ?? -1;
  const toIndex = layer?.effects.findIndex((effect) => effect.id === targetNodeId) ?? -1;

  if (!layer || fromIndex < 0 || toIndex < 0) {
    return document;
  }

  const insertIndex = reorderInsertIndex(fromIndex, toIndex, position);

  if (insertIndex === fromIndex) {
    return document;
  }

  const effects = [...layer.effects];
  const [effect] = effects.splice(fromIndex, 1);

  if (!effect) {
    return document;
  }

  effects.splice(insertIndex, 0, effect);
  return updateLayer(document, layerId, (current) => ({ ...current, effects }));
}

function findLayerEffect(document: Document, layerId: string, nodeId: string) {
  return document.layers.find((layer) => layer.id === layerId)?.effects.find((effect) => effect.id === nodeId) ?? null;
}

type DocumentStartContext = 'blank-canvas' | null;

export interface DocumentMutationOptions {
  readonly consumesFreshCanvas?: boolean;
  /** Groups only commands whose undo/resource contract is explicitly compatible. */
  readonly coalesceKey?: string;
  /**
   * Model-only coalescing may retain an earlier document for the merged undo.
   * Resource-backed edits that retain snapshots must leave this absent because
   * those snapshots are retired when a prior command is replaced.
   * `updateVectorContent` is the vetted exception: it is resource-backed (it
   * re-rasterizes) but retains no snapshots — do and undo both re-derive the
   * pixels from the document's vector sidecar, so a coalesced anchor-nudge run
   * can safely undo to a retained pre-run document.
   */
  readonly undoDocument?: Document;
  /**
   * Explicit authority for a mutation performed while a transient automation
   * document is isolated. Normal editor work deliberately does not need one.
   */
  readonly isolationToken?: DocumentIsolationToken;
  /** Trusted local metadata for the History → recipe recorder; never provider input. */
  readonly recipeMintWitness?: HistoryRecipeMintWitnessV1;
}

/**
 * Lifecycle hooks for a completed document resource command. They own only
 * retained command data (for example, byte-exact CPU snapshots), not live
 * document resources. Hooks run after the command has permanently left
 * history; ordinary undo and redo keep that data available.
 */
export interface CompletedDocumentResourceCommandOptions extends DocumentMutationOptions {
  /** Preferred explicit name for releasing retained Agent/raw-CPU snapshots. */
  readonly disposeRetainedSnapshots?: () => void;
  /** Compatibility alias for a retained-command retirement hook. */
  readonly onRetire?: () => void;
  /** Exact layer selection published with the completed document and restored by Redo. */
  readonly selectedLayerIdsAfter?: readonly string[];
}

/** Retained CPU data for resource-only commands (for example raster tile pairs). */
export interface CompletedResourceCommandOptions extends DocumentMutationOptions {
  readonly disposeRetainedSnapshots?: () => void;
  readonly onRetire?: () => void;
}

/**
 * Strict isolation is for reviewed transient documents: every document mutation
 * must carry the live capability.  The permissive mode is deliberately narrower
 * than "no isolation": it keeps the UI/replacement fence, but preserves the
 * long-standing generic variant runner whose ordinary Canvas/store commands
 * cannot propagate a capability yet.  Do not use permissive isolation for a
 * reviewed export or other operation that needs an exact commit witness.
 */
export interface DocumentIsolationOptions {
  readonly mode?: 'strict' | 'permissive';
}

/** The exact document state produced by one completed history command. */
export interface DocumentCommitWitness {
  readonly documentId: string;
  readonly revision: number;
}

declare const documentIsolationTokenBrand: unique symbol;

/**
 * Opaque capability for the currently isolated transient document. Consumers
 * can pass a token back to the store, but cannot manufacture an accepted one.
 */
export interface DocumentIsolationToken {
  readonly [documentIsolationTokenBrand]: 'DocumentIsolationToken';
}

declare const documentTransitionTokenBrand: unique symbol;

/** Opaque capability for the one document-tab transition currently in flight. */
export interface DocumentTransitionToken {
  readonly [documentTransitionTokenBrand]: 'DocumentTransitionToken';
}

/** The only mutation stages a Studio publication may truthfully quarantine. */
export type StudioPublicationMutationPhase = 'publishing' | 'restoring';

/**
 * Fail-closed reasons for a Studio publication transition. This is deliberately
 * not the automation-isolation vocabulary: publication owns a document-tab
 * transition, never a general automation execution lease.
 */
export type StudioPublicationQuarantineReason =
  | 'publication-integrity-failed'
  | 'restore-integrity-failed'
  | 'subscriber-notification-failed';

/** Read-only operator state for a token-bound Studio publication failure. */
export interface StudioPublicationTransitionQuarantine {
  readonly kind: 'studio-publication';
  readonly phase: StudioPublicationMutationPhase;
  readonly reason: StudioPublicationQuarantineReason;
  readonly documentId: string | null;
  readonly documentReplacementEpoch: number;
}

export interface AutomationIsolationQuarantine {
  readonly documentId: string;
  readonly reason: 'inverse-rollback-failed' | 'restore-integrity-failed';
}

/**
 * Transient signal that the last edit was too large for the undo memory budget. The edit is still
 * applied and remains undoable (history keeps the newest entry rather than silently dropping it), but
 * every earlier undo step had to be cleared to make room. The UI consumes this to surface a one-time
 * toast and then clears it via {@link EditorState.dismissHistoryMemoryWarning}.
 */
export interface HistoryMemoryWarning {
  id: number;
  message: string;
}

export const HISTORY_MEMORY_WARNING_MESSAGE =
  'This edit is too large to keep earlier undo history — only this step can be undone.';

/**
 * Transient signal that a geometry/creation gesture was refused by the byte-admission seam
 * (`src/lib/documentByteAdmission.ts`): applying it would have grown the document's retained GPU
 * bytes past the in-session ceiling. The gesture performed no work — no texture, no history entry,
 * no document change. The UI consumes this exactly like {@link HistoryMemoryWarning}: a one-time
 * toast keyed by a monotonic id, cleared via {@link EditorState.dismissDocumentByteAdmissionWarning}.
 */
export interface DocumentByteAdmissionWarning {
  id: number;
  message: string;
}

class CleanupAggregateError extends Error {
  readonly errors: readonly unknown[];

  constructor(errors: readonly unknown[], message: string) {
    super(message);
    this.name = 'AggregateError';
    this.errors = errors;
  }
}

interface EditorState extends AlphaSelectionSlice, AnnotationSlice, BrushTipLibrarySlice, ChannelsSlice, ColorSamplerSlice, GuideSlice, LayerThumbnailSlice, QuickMaskSlice, RecentFilesSlice, SavedSelectionSlice, ViewportSlice {
  /**
   * True while an automation variant owns a disposable document/history branch.
   * The app shell uses this as a global UI mutation lease: automation may keep
   * executing through the store, while interactive controls are held inert until
   * the source session is restored.
   */
  automationDocumentIsolationActive: boolean;
  /** Fatal, truthful guard: this branch was not proven restored and needs operator recovery. */
  automationIsolationQuarantine: AutomationIsolationQuarantine | null;
  /** Monotonic identity witness for document replacement, never persisted in a session. */
  readonly documentReplacementEpoch: number;
  /** A publication-only transition failure. It does not confer automation authority. */
  studioPublicationTransitionQuarantine: StudioPublicationTransitionQuarantine | null;
  activeTool: ToolId;
  appearance: AppearanceState;
  experienceMode: ExperienceMode;
  foregroundColor: string;
  backgroundColor: string;
  recentColors: string[];
  savedColors: string[];
  toolOptions: ToolOptionsState;
  activeEssentialPanel: EssentialPanelDockPanelId;
  collapsedPanels: Record<PanelId, boolean>;
  panelWidth: number;
  showRulers: boolean;
  showGuides: boolean;
  showAnnotations: boolean;
  snapToGuides: boolean;
  showPixelGrid: boolean;
  showPanels: boolean;
  showPerfHud: boolean;
  zenMode: boolean;
  /**
   * IMP8 PM-first shell: when true the full-bleed Project Hub covers the editor
   * (an orthogonal UI-mode flag, sibling to {@link zenMode}). Initial state is
   * true so every boot lands on the hub. Invariant: `document === null` ⇒
   * `hubOpen === true`; see {@link EditorState.setHubOpen}.
   */
  hubOpen: boolean;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  documentStartContext: DocumentStartContext;
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  savedProjectDestination: DocumentSaveDestination | null;
  activeLayerId: string | null;
  selectedLayerIds: string[];
  cursor: CursorPosition | null;
  history: HistoryState;
  /** Encoded composite previews for the active document; never part of command history. */
  historyThumbnailCache: HistoryThumbnailCache;
  /** Increments whenever the document-scoped thumbnail cache changes. */
  historyThumbnailVersion: number;
  /** Latest pushed state awaiting CanvasView's post-render idle capture. */
  historyThumbnailCaptureTarget: HistoryThumbnailCaptureTarget | null;
  historyMemoryWarning: HistoryMemoryWarning | null;
  documentByteAdmissionWarning: DocumentByteAdmissionWarning | null;
  opacityDraft: OpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  resourceBridge: LayerResourceBridge | null;
  setActiveTool: (tool: ToolId) => void;
  setAppearanceTheme: (theme: ThemeMode) => void;
  toggleAppearanceTheme: () => void;
  setAppearanceAccent: (accent: string) => void;
  setExperienceMode: (mode: ExperienceMode) => void;
  toggleExperienceMode: () => void;
  setForegroundColor: (color: string) => void;
  setBackgroundColor: (color: string) => void;
  clearRecentColors: () => void;
  addSavedColor: (color: string) => void;
  addSavedColors: (colors: readonly string[]) => void;
  clearSavedColors: () => void;
  deleteSavedColor: (color: string) => void;
  sortSavedColorsByHue: () => void;
  swapColors: () => void;
  resetColors: () => void;
  updateToolOptions: (options: Partial<ToolOptionsState>) => void;
  setActiveEssentialPanel: (panel: EssentialPanelDockPanelId) => void;
  setAllPanelsCollapsed: (collapsed: boolean) => void;
  focusPanel: (panel: PanelId) => void;
  setPanelWidth: (width: number) => void;
  togglePanel: (panel: PanelId) => void;
  toggleRulers: () => void;
  toggleGuides: () => void;
  toggleAnnotations: () => void;
  toggleGuideSnapping: () => void;
  togglePixelGrid: () => void;
  togglePanels: () => void;
  togglePerfHud: () => void;
  toggleZenMode: () => void;
  setZenMode: (zenMode: boolean) => void;
  /**
   * Opens ({@code true}) or leaves ({@code false}) the Project Hub. Leaving is a
   * guarded no-op when no live document exists, upholding the invariant that the
   * hub is always open with no document to return to.
   */
  setHubOpen: (open: boolean) => void;
  setCompareEffectsEnabled: (enabled: boolean) => void;
  toggleCompareEffects: () => void;
  setCompareEffectsSplit: (split: number) => void;
  setCompareEffectsPeek: (peek: boolean) => void;
  setEffectSoloTarget: (target: EffectSoloTarget | null) => void;
  resetWorkspace: () => void;
  /** Acquire the mutation barrier covering an asynchronous document-tab transition. */
  acquireDocumentTransition: () => DocumentTransitionToken;
  /** Release the exact transition capability after isolation or failure cleanup. */
  releaseDocumentTransition: (token: DocumentTransitionToken) => void;
  /** Fail closed while retaining the exact active publication transition token. */
  quarantineStudioPublicationTransition: (
    token: DocumentTransitionToken,
    phase: StudioPublicationMutationPhase,
    reason: StudioPublicationQuarantineReason,
  ) => void;
  /**
   * The sole programmatic quarantine exit: restores the exact session captured
   * before this token was issued. A browser reload is the other recovery path,
   * because it drops this in-memory capability altogether.
   */
  recoverStudioPublicationTransition: (token: DocumentTransitionToken) => void;
  /** Reject supported programmatic mutations while a transition capability is live. */
  assertDocumentTransitionIdle: () => void;
  /** Acquire exclusive mutation authority for the current transient document. */
  acquireDocumentIsolation: (documentId: string, options?: DocumentIsolationOptions) => DocumentIsolationToken;
  /** Release a previously acquired document-isolation capability after proving restoration. */
  releaseDocumentIsolation: (token: DocumentIsolationToken, postcondition: () => boolean, finalize?: () => void) => void;
  /** Throws unless {@link token} is the currently active capability. */
  /** Preflight a document/GPU mutation before it can touch transient pixels. */
  assertDocumentMutationAuthority: (token?: DocumentIsolationToken) => void;
  assertDocumentIsolation: (token: DocumentIsolationToken) => void;
  /** True only for an exact document object published through this capability. */
  isolationOwnsDocument: (token: DocumentIsolationToken, document: Document) => boolean;
  /** Marks a failed automation restore as operator-recovery-required without releasing it. */
  quarantineDocumentIsolation: (token: DocumentIsolationToken, reason: AutomationIsolationQuarantine['reason']) => void;
  captureDocumentSession: () => EditorDocumentSession;
  restoreDocumentSession: (
    session: EditorDocumentSession,
    isolationToken?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ) => void;
  /**
   * Runs work on a disposable history branch, then restores the complete
   * document session even when the work throws. Used by automation variants so
   * one variant cannot leak pixels, history, or UI state into the next.
   */
  withRevertedDocumentState: <T>(work: () => Promise<T> | T) => Promise<T>;
  /**
   * Dispose a detached session. During a running tab transition, callers must
   * prove ownership with its exact token; the captured rollback session is
   * never disposable through this escape hatch.
   */
  disposeDocumentSession: (session: EditorDocumentSession, transitionToken?: DocumentTransitionToken) => void;
  setDocument: (
    document: Document | null,
    options?: {
      dirty?: boolean;
      savedProjectName?: string | null;
      savedProjectDestination?: DocumentSaveDestination | null;
      startContext?: DocumentStartContext;
      isolationToken?: DocumentIsolationToken;
      transitionToken?: DocumentTransitionToken;
    },
  ) => void;
  previewDocument: (document: Document) => void;
  commitDocumentChange: (
    label: string,
    before: Document,
    after: Document,
    options?: DocumentMutationOptions,
  ) => DocumentCommitWitness | null;
  commitCompletedDocumentResourceCommand: (
    label: string,
    before: Document,
    after: Document,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedDocumentResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  commitCompletedResourceCommand: (
    label: string,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  markDocumentDirty: () => void;
  markDocumentSaved: (projectName?: string | null, destination?: DocumentSaveDestination) => void;
  newDocument: (width: number, height: number, fill: NewDocumentFill) => void;
  resizeCanvas: (width: number, height: number, anchor?: CanvasAnchor, options?: DocumentMutationOptions) => void;
  setActiveLayer: (layerId: string) => void;
  setLayerSelection: (layerIds: readonly string[], activeLayerId?: string) => void;
  setCursor: (cursor: CursorPosition | null) => void;
  setResourceBridge: (bridge: LayerResourceBridge | null) => void;
  setActiveEditTarget: (target: ActiveEditTarget | null) => void;
  applySelection: (selection: Selection, mode?: SelectionCombineMode, label?: string) => void;
  setSelectionDirect: (selection: Selection | null, label?: string) => void;
  selectAll: () => void;
  selectNone: () => void;
  invertSelection: () => void;
  featherActiveSelection: (radius: number) => void;
  growActiveSelection: (radius: number) => void;
  shrinkActiveSelection: (radius: number) => void;
  borderActiveSelection: (radius: number) => void;
  undo: () => void;
  redo: () => void;
  jumpToHistory: (entryIndex: number) => void;
  clearHistory: () => void;
  dismissHistoryMemoryWarning: () => void;
  dismissDocumentByteAdmissionWarning: () => void;
  addLayer: (options?: NewLayerOptions) => void;
  addGroup: (options?: NewGroupOptions) => void;
  duplicateActiveLayer: (options?: DuplicateLayerOptions, includeSelection?: boolean) => void;
  deleteActiveLayer: (includeSelection?: boolean) => void;
  moveActiveLayer: (direction: -1 | 1) => void;
  moveActiveLayerToBoundary: (direction: -1 | 1) => void;
  reorderLayer: (layerId: string, targetId: string, position: LayerDropPosition) => void;
  setLayerVisibility: (layerId: string, visible: boolean, includeSelection?: boolean) => void;
  isolateLayerVisibility: (layerId: string) => void;
  showAllLayers: () => void;
  setLayerLocked: (layerId: string, locked: boolean, includeSelection?: boolean) => void;
  setLayerName: (layerId: string, name: string) => void;
  setLayerColorLabel: (layerId: string, colorLabel: LayerColorLabel) => void;
  setLayerOffset: (layerId: string, offset: Point) => void;
  alignLayer: (layerId: string | undefined, kind: LayerAlignKind, target?: LayerAlignTarget) => void;
  snapLayerToAnchor: (layerId: string | undefined, anchor: LayerAnchor, target?: LayerAlignTarget) => void;
  centerLayer: (layerId?: string, target?: LayerAlignTarget) => void;
  resetLayerTransform: (layerId?: string) => void;
  flipLayer: (layerId: string | undefined, axis: LayerFlipAxis) => void;
  fitLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  fillLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  cropLayerToBounds: (layerId?: string, target?: LayerFitTarget) => void;
  rotateLayerByDegrees: (layerId: string | undefined, degrees: number) => void;
  setLayerRotation: (layerId: string, rotation: number) => void;
  setLayerOpacity: (layerId: string, opacity: number) => void;
  beginLayerOpacityChange: (layerId: string) => void;
  previewLayerOpacity: (layerId: string, opacity: number) => void;
  commitLayerOpacityChange: (layerId: string) => void;
  setLayerBlendMode: (layerId: string, blendMode: BlendMode, includeSelection?: boolean) => void;
  setLayerClipToBelow: (layerId: string, clipToBelow: boolean) => void;
  /**
   * Mark a raster layer as a Smart Object, so destructive pixel tools refuse it. Model-only: the
   * pixels are untouched, which is why this needs no resource hooks and no byte admission.
   */
  convertToSmartObject: (layerId?: string) => void;
  /** Drop the marker. The pixels already ARE the contents, so nothing is re-rendered. */
  rasterizeSmartObject: (layerId?: string) => void;
  /**
   * Blend If is model-only — no pixels, no GPU resources — so a live slider drag coalesces through
   * `coalesceKey` + `undoDocument` rather than needing its own draft state. Pass a key stable for
   * the whole gesture and the document captured at pointer-down, and the run collapses to one
   * history entry whose undo returns to the pre-drag state.
   */
  setLayerBlendIf: (
    layerId: string,
    blendIf: BlendIf,
    options?: { coalesceKey?: string; undoDocument?: Document },
  ) => void;
  setAdjustmentScope: (layerId: string, scope: AdjustmentScope) => void;
  selectEffect: (nodeId: string | null) => void;
  addEffectToActiveLayer: (type: AdjustmentOpType) => void;
  applyPreset: (presetId: string, options?: DocumentMutationOptions) => void;
  /** Applies a caller-owned immutable preset definition without resolving mutable preset storage. */
  applyPresetDefinition: (preset: OpPreset, options?: DocumentMutationOptions) => void;
  customPresets: OpPreset[];
  saveCurrentLayerAsPreset: (label?: string) => void;
  deleteCustomPreset: (presetId: string) => void;
  applyAutoLevels: () => void;
  applyAutoColor: () => void;
  applyAutoContrast: () => void;
  applyAutoWhiteBalance: () => void;
  flipDocument: (axis: 'horizontal' | 'vertical') => void;
  rotateDocument: (clockwise: boolean) => void;
  addLayerStyle: (type: LayerStyleType) => void;
  toggleLayerStyle: (styleId: string) => void;
  duplicateLayerStyle: (styleId: string) => void;
  setLayerStylesEnabled: (layerId: string, enabled: boolean) => void;
  reorderLayerStyle: (layerId: string, styleId: string, targetStyleId: string, position?: EffectDropPosition) => void;
  setLayerStyleParam: (styleId: string, param: string, value: number | string | boolean) => void;
  resetLayerStyleParams: (layerId: string, styleId: string) => void;
  deleteLayerStyle: (styleId: string) => void;
  applyLayerStylePreset: (presetId: string, options?: DocumentMutationOptions) => void;
  customLayerStylePresets: LayerStylePreset[];
  saveCurrentLayerStylesAsPreset: (label?: string) => void;
  deleteCustomLayerStylePreset: (presetId: string) => void;
  addTextLayer: (request?: Point | TextLayerOptions, options?: DocumentMutationOptions) => void;
  applyTextStylePreset: (presetId: string, options?: DocumentMutationOptions) => void;
  customTextStylePresets: TextStylePreset[];
  saveCurrentTextStyleAsPreset: (label?: string) => void;
  deleteCustomTextStylePreset: (presetId: string) => void;
  rasterizeTextLayer: (layerId?: string) => void;
  textLayerToSelection: (layerId?: string, mode?: SelectionCombineMode) => void;
  layerBoundsToSelection: (layerId?: string, mode?: SelectionCombineMode) => void;
  centerTextLayer: (layerId?: string, axis?: TextCenterAxis) => void;
  fitTextLayerToWidth: (layerId?: string, target?: TextFitTarget) => void;
  fitTextLayerToBounds: (layerId?: string, target?: TextFitTarget) => void;
  setTextContent: (layerId: string, partial: Partial<TextContent>) => void;
  setLayoutFrames: (frames: readonly LayoutFrame[]) => void;
  addShapeLayer: (
    kind: VectorShapeKind,
    rect: { x: number; y: number; w: number; h: number },
    options: { sides?: number; cornerRadius?: number; fill: VectorFill; stroke: VectorStroke },
  ) => void;
  addPathLayer: (path: VectorPath, style: { fill: VectorFill; stroke: VectorStroke }) => void;
  /**
   * The one anchor the Direct Selection (A) tool has selected on the ACTIVE
   * vector layer, or null. Indices are positional, so the owner of this field
   * (the canvas interaction layer) clears it on layer/document/tool change and
   * `updateVectorContent` reconciles it after every committed edit.
   */
  vectorSelection: VectorAnchorRef | null;
  setVectorSelection: (ref: VectorAnchorRef | null) => void;
  updateVectorContent: (
    layerId: string,
    content: VectorContent,
    label: string,
    options?: Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>,
  ) => void;
  rasterizeVectorLayer: (layerId?: string) => void;
  vectorLayerToSelection: (layerId?: string) => void;
  addAdjustmentLayer: (type: AdjustmentOpType) => void;
  /** Local-file-picker LUT import. Deliberately not exposed to automation. */
  addLutEffect: (asset: LutAsset, expected: { documentId: string; revision: number; layerId: string }) => boolean;
  toggleEffect: (layerId: string, nodeId: string) => void;
  duplicateEffect: (layerId: string, nodeId: string) => void;
  setEffectStackEnabled: (layerId: string, enabled: boolean) => void;
  deleteEffect: (layerId: string, nodeId: string) => void;
  reorderEffect: (layerId: string, nodeId: string, targetNodeId: string, position?: EffectDropPosition) => void;
  setEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  resetEffectParams: (layerId: string, nodeId: string) => void;
  setEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  previewEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  beginEffectParamChange: (layerId: string, nodeId: string, kind?: EffectDraftKind) => void;
  previewEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  commitEffectParamChange: (layerId: string, nodeId: string) => void;
  /** Restore an effect preview exactly, without creating a history command. */
  cancelEffectParamChange: (layerId: string, nodeId: string) => void;
  toggleGroupCollapsed: (layerId: string) => void;
  setAllGroupsCollapsed: (collapsed: boolean) => void;
  addLayerMask: (fill: MaskFill) => void;
  deleteLayerMask: (layerId: string) => void;
  toggleLayerMaskEnabled: (layerId: string) => void;
  applyLayerMask: (layerId: string) => void;
  selectFromActiveLayerMask: () => void;
  selectLuminosity: () => void;
  groupActiveLayer: (includeSelection?: boolean) => void;
  ungroupLayer: (layerId: string) => void;
}

// Only completed-document commands have an exact immutable document witness.
// This lets undo/redo recover the narrow Zustand subscriber-throw case without
// broadly swallowing command/resource failures.
const completedDocumentCommandWitnesses = new WeakMap<Command, { before: Document; after: Document }>();

interface CompletedResourceCommandWitness {
  predecessor: Document | null;
  undoDocument: Document | null;
  redoDocument: Document | null;
}

// Resource commands mutate backing pixels first and publish only a revision
// bump. Keep the exact document objects produced by their later undo/redo
// bumps so subscriber-throw recovery can distinguish publication from a
// pre-publication resource failure.
const completedResourceCommandWitnesses = new WeakMap<Command, CompletedResourceCommandWitness>();

// This deliberately keys by object identity, not document id/revision. Agent
// receipts need to prove which command published the exact reviewed document;
// a subscriber may otherwise replace it with an indistinguishable clone.
const publishedCommandsByDocument = new WeakMap<Document, Command>();
/** Opaque lineage labels are weakly associated with exact published documents. */
const publishedDocumentLineage = new WeakMap<Document, object>();

function linkPublishedDocuments(command: Command, published: Document): void {
  const documentWitness = completedDocumentCommandWitnesses.get(command);
  const predecessor = documentWitness?.before ?? completedResourceCommandWitnesses.get(command)?.predecessor ?? null;
  if (!predecessor) return;
  linkPublishedDocumentPair(predecessor, published);
}

function linkPublishedDocumentPair(predecessor: Document, published: Document): void {
  const token = publishedDocumentLineage.get(predecessor) ?? Object.freeze({});
  publishedDocumentLineage.set(predecessor, token);
  publishedDocumentLineage.set(published, token);
}

/**
 * Attempt-local evidence for the narrow window where a command publishes its
 * document before Zustand synchronously notifies subscribers. A notification
 * may throw after that publication, so `executeCommand` cannot infer success
 * merely from a thrown `do()`. Only `setDocumentFromCommand` may populate this
 * record; a subscriber's direct `setState` substitution therefore never earns
 * command ownership.
 */
interface CommandDocumentPublicationAttempt {
  readonly command: Command;
  readonly sourceDocument: Document | null;
  readonly sourceHistory: HistoryState;
  publishedDocument: Document | null;
  phase: 'executing' | 'recovering-from-notification' | 'history-published';
}

export const useEditorStore = create<EditorState>((set, get) => {
  // A command whose do/undo closure is currently publishing its document
  // revision. Reentrant subscribers must not dispose it if their follow-up
  // temporarily clears its redo branch before the outer history transition
  // has been reconciled.
  const historyCommandsInFlight = new Set<Command>();
  const tombstonedHistoryCommands = new WeakSet<Command>();
  let activeHistoryTransaction: Command | null = null;
  let activeCommandDocumentPublication: CommandDocumentPublicationAttempt | null = null;
  const historyTransactionSentinel: Command = { label: 'History transition', do: () => undefined, undo: () => undefined };
  let documentReplacementEpoch = 0;
  let activeDocumentTransition: {
    readonly token: DocumentTransitionToken;
    /** Captured before any token-authorized replacement can occur. */
    readonly rollbackSession: EditorDocumentSession;
    phase: 'running' | 'quarantined' | 'recovering';
    quarantine: StudioPublicationTransitionQuarantine | null;
  } | null = null;
  const createHistoryThumbnailCache = (): HistoryThumbnailCache => new HistoryThumbnailCache(() => {
    set((state) => ({ historyThumbnailVersion: state.historyThumbnailVersion + 1 }));
  });
  const historyThumbnailTarget = (
    document: Document | null,
    history: HistoryState,
    command: Command,
  ): HistoryThumbnailCaptureTarget | null => {
    if (!document || history.undoStack[history.undoStack.length - 1] !== command) {
      return null;
    }

    const entryIndex = history.undoStack.length - 1;
    return Object.freeze({
      document,
      entryIndex,
      key: historyThumbnailKey(document.id, command, entryIndex),
      revision: document.revision,
    });
  };
  const assertHistoryTransactionIdle = (): void => {
    if (activeHistoryTransaction !== null) {
      throw new Error('An undo or redo transition is already running.');
    }
  };
  const isRejectedNestedHistoryTransition = (error: unknown): boolean => {
    if (activeHistoryTransaction === null) {
      return false;
    }
    if (error instanceof Error && error.message === 'An undo or redo transition is already running.') {
      return true;
    }
    // history.ts intentionally owns its own aggregate-error type. Recognize
    // only an aggregate made entirely of the same rejected no-op.
    if (typeof error === 'object' && error !== null && 'errors' in error) {
      const errors = (error as { errors?: unknown }).errors;
      return Array.isArray(errors) && errors.length > 0 && errors.every(isRejectedNestedHistoryTransition);
    }
    return false;
  };
  let activeDocumentIsolation: {
    readonly token: DocumentIsolationToken;
    readonly documentId: string;
    readonly mode: 'strict' | 'permissive';
    phase: 'running' | 'releasing' | 'quarantined';
    readonly ownedDocuments: Set<Document>;
  } | null = null;

  const isActiveIsolationToken = (token: DocumentIsolationToken | undefined): boolean =>
    activeDocumentIsolation !== null && token === activeDocumentIsolation.token;

  const assertDocumentTransitionAllowed = (token?: DocumentTransitionToken): void => {
    if (token !== undefined && token !== activeDocumentTransition?.token) {
      throw new Error('The document-transition capability is not active.');
    }
    if (activeDocumentTransition?.phase === 'quarantined') {
      throw new Error('Studio publication recovery is required before editing can continue.');
    }
    if (activeDocumentTransition !== null && token !== activeDocumentTransition.token) {
      throw new Error('A document tab is still loading; wait before changing the editor document.');
    }
  };

  const restoreHeldStudioPublicationQuarantine = (
    transition: NonNullable<typeof activeDocumentTransition>,
  ): void => {
    const quarantine = transition.quarantine;
    if (!quarantine) {
      throw new Error('Studio publication quarantine state is missing.');
    }
    transition.phase = 'quarantined';
    try {
      set({ studioPublicationTransitionQuarantine: quarantine });
    } catch (error) {
      if (get().studioPublicationTransitionQuarantine !== quarantine) {
        throw error;
      }
    }
    if (get().studioPublicationTransitionQuarantine !== quarantine) {
      throw new Error('Studio publication quarantine was not published by the host.');
    }
  };

  const recordIsolationDocument = (state: EditorState, token: DocumentIsolationToken | undefined, document: Document | null): void => {
    const isolation = activeDocumentIsolation;
    if (!isolation || !document) return;
    if (isolation.phase !== 'running' || !state.automationDocumentIsolationActive) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (!isActiveIsolationToken(token) && (token !== undefined || isolation.mode !== 'permissive')) return;
    if (!state.document || !isolation.ownedDocuments.has(state.document) || document.id !== isolation.documentId) {
      throw new Error('Automation lost ownership of the active document.');
    }
    isolation.ownedDocuments.add(document);
  };

  const assertDocumentMutationAllowed = (
    token?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentTransitionAllowed(transitionToken);
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (token !== undefined && !isActiveIsolationToken(token)) {
      throw new Error('The document-isolation capability is not active.');
    }

    if (activeDocumentIsolation) {
      const current = get().document;
      if (
        !current
        || current.id !== activeDocumentIsolation.documentId
        || !activeDocumentIsolation.ownedDocuments.has(current)
      ) {
        throw new Error('Automation lost ownership of the active document.');
      }
    }

    if (activeDocumentIsolation?.mode === 'strict' && !isActiveIsolationToken(token)) {
      throw new Error('Automation owns the active document until the variant is restored.');
    }
  };

  const assertIsolationWorkspaceAllowed = (): void => {
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
  };

  const assertDocumentReplacementAllowed = (
    token?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentTransitionAllowed(transitionToken);
    if (activeDocumentIsolation && (activeDocumentIsolation.phase !== 'running' || !get().automationDocumentIsolationActive)) {
      throw new Error('Automation recovery is required before editing can continue.');
    }
    if (token !== undefined && !isActiveIsolationToken(token)) {
      throw new Error('The document-isolation capability is not active.');
    }

    if (activeDocumentIsolation !== null) {
      // Replacing an isolated document is reserved for restoreDocumentSession;
      // accepting the token here would let an arbitrary callback replace the
      // transient document underneath a reviewed operation.
      void token;
      throw new Error('Automation owns the active document until the variant is restored.');
    }
  };

  // The public restore action opens its own transaction. Variant cleanup is
  // already inside one, so it uses this shared body to avoid a reentrancy gap.
  const restoreDocumentSessionWithinTransaction = (
    session: EditorDocumentSession,
    isolationToken?: DocumentIsolationToken,
    transitionToken?: DocumentTransitionToken,
  ): void => {
    assertDocumentMutationAllowed(isolationToken, transitionToken);
    documentReplacementEpoch += 1;
    get().historyThumbnailCache.clear();
    const historyThumbnailCache = createHistoryThumbnailCache();
    const document = documentWithActiveLayerInvariant(session.document);
    const normalizedLayerState = document
      ? setDocumentForLayerMutation(document, session, session.selectedLayerIds)
      : null;
    set({
      documentReplacementEpoch,
      document,
      dirty: session.dirty,
      savedProjectName: session.savedProjectName,
      savedProjectDestination: session.savedProjectDestination ?? null,
      viewport: session.viewport,
      activeLayerId: normalizedLayerState?.activeLayerId ?? null,
      selectedLayerIds: normalizedLayerState?.selectedLayerIds ?? [],
      history: session.history,
      layerThumbnails: session.layerThumbnails,
      pendingInitialFit: session.pendingInitialFit,
      opacityDraft: session.opacityDraft,
      effectDraft: session.effectDraft,
      selectedEffectId: normalizedLayerState?.selectedEffectId ?? null,
      activeEditTarget: normalizedLayerState?.activeEditTarget ?? null,
      lastPickedColor: session.lastPickedColor,
      lastPickedColorContext: session.lastPickedColorContext,
      // Channel view and target are per-document view state that the session does not carry, so a
      // tab switch resets them rather than letting the previous document's channel selection
      // silently keep restricting the brush. (`quickMaskActive` predates this and is NOT reset
      // here, which is why it survives a tab switch — deliberately not copied.)
      ...CHANNELS_SLICE_RESET,
      compareEffectsEnabled: normalizedLayerState?.compareEffectsEnabled ?? false,
      compareEffectsSplit: session.compareEffectsSplit,
      compareEffectsPeek: normalizedLayerState?.compareEffectsPeek ?? false,
      effectSoloTarget: normalizedLayerState?.effectSoloTarget ?? null,
      documentStartContext: session.documentStartContext,
      cursor: null,
      historyThumbnailCache,
      historyThumbnailVersion: 0,
      historyThumbnailCaptureTarget: null,
    });
  };

  const setDocumentFromCommand = (
    document: Document,
    isolationToken?: DocumentIsolationToken,
    selectedLayerIds?: readonly string[],
  ) => {
    assertDocumentMutationAllowed(isolationToken);
    try {
      set((state) => {
        recordIsolationDocument(state, isolationToken, document);
        return setDocumentForLayerMutation(document, state, selectedLayerIds);
      });
    } finally {
      // Zustand applies state before notifying subscribers. Run this in finally
      // so a subscriber throw still leaves evidence, but only for the exact
      // document object that this command publisher installed.
      const attempt = activeCommandDocumentPublication;
      if (attempt?.command === activeHistoryTransaction
        && attempt.phase === 'executing'
        && get().document === document) {
        attempt.publishedDocument = document;
      }
    }
  };
  const renderTextLayerPixels = (layer: Layer): void => {
    if (!layer.text) {
      return;
    }

    const sourceSize = layerSourceSize(layer);
    get().resourceBridge?.clearLayer(layer.id);
    get().resourceBridge?.applyImage(
      layer.id,
      'layer',
      sourceSize.w,
      sourceSize.h,
      renderTextToPixels(layer.text, sourceSize.w, sourceSize.h),
      1,
    );
  };
  // Rasterize-on-every-edit is the correctness anchor for vector layers: the
  // sidecar and the layer texture may never disagree in a committed document,
  // so every action that writes `layer.vector` re-runs this in its resource do
  // *and* undo phase (mirrors renderTextLayerPixels).
  const renderVectorLayerPixels = (layer: Layer): void => {
    if (!layer.vector) {
      return;
    }

    const bridge = get().resourceBridge;

    if (!bridge) {
      return;
    }

    const sourceSize = layerSourceSize(layer);
    const pixels = renderVectorToPixels(layer.vector, sourceSize.w, sourceSize.h);
    bridge.clearLayer(layer.id);
    bridge.applyImage(
      layer.id,
      'layer',
      sourceSize.w,
      sourceSize.h,
      new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
      1,
    );
  };

  const commandWithFreshCanvasLifecycle = (
    command: Command,
    options: DocumentMutationOptions | undefined,
  ): { command: Command; consumesFreshCanvas: boolean } => {
    const startContext = get().documentStartContext;
    const consumesFreshCanvas = options?.consumesFreshCanvas === true && startContext === 'blank-canvas';

    const withCoalesceKey = options?.coalesceKey && command.coalesceKey !== options.coalesceKey
      ? { ...command, coalesceKey: options.coalesceKey }
      : command;
    if (!consumesFreshCanvas) {
      return { command: withCoalesceKey, consumesFreshCanvas: false };
    }

    return {
      consumesFreshCanvas: true,
      command: {
        ...withCoalesceKey,
        do: () => {
          command.do();
          set({ documentStartContext: null });
        },
        undo: () => {
          command.undo();
          set({ documentStartContext: startContext });
        },
      },
    };
  };

  // Turns history.ts's pure trim signal into a store-level warning. history.ts never touches UI; the
  // store records a one-time warning that CanvasView renders as a toast (see dismissHistoryMemoryWarning).
  let nextHistoryWarningId = 0;
  const buildHistoryTrimSignalHandler = (
    warningRef: { warning: HistoryMemoryWarning | null },
  ): (() => void) => {
    return () => {
      nextHistoryWarningId += 1;
      warningRef.warning = { id: nextHistoryWarningId, message: HISTORY_MEMORY_WARNING_MESSAGE };
    };
  };

  const publishHistoryCleanupWarning = (): void => {
    // Cleanup is deliberately non-fatal after publication. Do not surface a
    // driver/browser exception outside this local UI channel (or to a provider).
    nextHistoryWarningId += 1;
    try {
      set({
        historyMemoryWarning: {
          id: nextHistoryWarningId,
          message: 'An older undo snapshot could not be fully released. Your latest edit is still saved.',
        },
      });
    } catch {
      // A throwing subscriber cannot make an already-published edit fail.
    }
  };

  // Byte-admission guard for the store-shaped geometry/creation gestures (IMP19 lane C): asks the
  // documentTabs byte policy whether the pure after-model still fits before any resource-bridge
  // call or history entry exists. A refusal is never a silent early-return — it publishes a
  // one-time warning on the HistoryMemoryWarning toast channel and reports `false` to the caller.
  let nextDocumentByteAdmissionWarningId = 0;
  const admitDocumentGrowthOrWarn = (beforeDocument: Document, afterDocument: Document): boolean => {
    const verdict = admitDocumentByteGrowth({
      beforeDocument,
      afterDocument,
      historyBytes: get().history.estimatedMemoryBytes,
    });

    if (verdict.admitted) {
      return true;
    }

    nextDocumentByteAdmissionWarningId += 1;
    set({
      documentByteAdmissionWarning: {
        id: nextDocumentByteAdmissionWarningId,
        message: verdict.refusal.message,
      },
    });
    return false;
  };

  const disposeCommandsThatRemainDetached = (candidates: readonly Command[]): void => {
    // Disposal releases retained resource/history closures and is therefore a
    // document mutation for transition purposes. A publication quarantine must
    // never be able to tear down its live rollback/session evidence.
    assertDocumentTransitionAllowed();
    const errors: unknown[] = [];
    const seen = new Set<Command>();
    const disposed = new Set<Command>();

    for (const command of candidates) {
      if (seen.has(command)) {
        continue;
      }
      seen.add(command);

      // Check immediately before each disposer. A prior disposer is arbitrary
      // code and can reattach a later command through a synchronous store call.
      const current = get().history;
      if (historyCommandsInFlight.has(command)
        || current.undoStack.includes(command)
        || current.redoStack.includes(command)) {
        continue;
      }
      try {
        tombstonedHistoryCommands.add(command);
        disposed.add(command);
        disposeHistoryCommands([command]);
      } catch (error) {
        // A retired-resource disposer can synchronously try Undo. The active
        // rollback/undo transaction has already made that a harmless no-op;
        // do not turn its rejected reentry into a false resource leak.
        if (!isRejectedNestedHistoryTransition(error)) {
          errors.push(error);
        }
      } finally {
        // A disposer is arbitrary code. If it reattaches its own command after
        // freeing its backing resource, remove that now-invalid timeline entry
        // before another user action can invoke it.
        const afterDispose = get().history;
        if (afterDispose.undoStack.includes(command) || afterDispose.redoStack.includes(command)) {
          const undoStack = afterDispose.undoStack.filter((entry) => entry !== command);
          const redoStack = afterDispose.redoStack.filter((entry) => entry !== command);
          const detachedHistory = {
            ...afterDispose,
            undoStack,
            redoStack,
            estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, entry) => total + (entry.memoryBytes ?? 0), 0),
          };
          try {
            set({ history: detachedHistory });
          } catch (error) {
            if (get().history !== detachedHistory) {
              errors.push(error);
            }
          }
        }
      }
    }

    // A later disposer can reattach an earlier command after that earlier
    // command's local post-dispose check. Sweep every command whose disposer
    // ran before returning so no freed closure remains reachable.
    if (disposed.size > 0) {
      const current = get().history;
      if (current.undoStack.some((command) => disposed.has(command))
        || current.redoStack.some((command) => disposed.has(command))) {
        const undoStack = current.undoStack.filter((command) => !disposed.has(command));
        const redoStack = current.redoStack.filter((command) => !disposed.has(command));
        const detachedHistory = {
          ...current,
          undoStack,
          redoStack,
          estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, entry) => total + (entry.memoryBytes ?? 0), 0),
        };
        try {
          set({ history: detachedHistory });
        } catch (error) {
          if (get().history !== detachedHistory) {
            errors.push(error);
          }
        }
      }
    }

    if (errors.length > 0) {
      throw new CleanupAggregateError(errors, 'Could not dispose every detached history resource.');
    }
  };

  const disposeRetiredHistoryAfterPublish = (plan: HistoryPushPlan): void => {
    assertDocumentTransitionAllowed();
    try {
      disposeCommandsThatRemainDetached(plan.retiredCommands);
    } catch {
      publishHistoryCleanupWarning();
    }
  };

  const historyContainsFollowUp = (
    current: HistoryState,
    before: HistoryState,
    documentReplacementEpochBefore: number,
  ): boolean => {
    // Document-tab replacement owns a fresh timeline. A new command from that
    // replacement must never be mistaken for a follow-up to this command.
    if (documentReplacementEpoch !== documentReplacementEpochBefore) {
      return false;
    }
    const priorCommands = new Set<Command>([...before.undoStack, ...before.redoStack]);
    return [...current.undoStack, ...current.redoStack].some((command) => !priorCommands.has(command));
  };

  const sanitizeTombstonedHistory = (): void => {
    const history = get().history;
    const undoStack = history.undoStack.filter((command) => !tombstonedHistoryCommands.has(command));
    const redoStack = history.redoStack.filter((command) => !tombstonedHistoryCommands.has(command));
    if (undoStack.length === history.undoStack.length && redoStack.length === history.redoStack.length) {
      return;
    }
    set({
      history: {
        ...history,
        undoStack,
        redoStack,
        estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, command) => total + (command.memoryBytes ?? 0), 0),
      },
    });
  };

  const executeCommand = (command: Command, options?: DocumentMutationOptions) => {
    assertHistoryTransactionIdle();
    assertDocumentMutationAllowed(options?.isolationToken);
    const contextualCommand = commandWithFreshCanvasLifecycle(command, options).command;
    const source = get();
    const publicationAttempt: CommandDocumentPublicationAttempt = {
      command: contextualCommand,
      sourceDocument: source.document,
      sourceHistory: source.history,
      publishedDocument: null,
      phase: 'executing',
    };
    try {
      activeHistoryTransaction = contextualCommand;
      activeCommandDocumentPublication = publicationAttempt;
      try {
        contextualCommand.do();
      } catch (error) {
        // A command publisher records only the exact object it installed.
        // Recover solely from the post-publication subscriber-throw shape:
        // no later document or history mutation may have intervened. In
        // particular, do not convert a resource/preflight failure, a nested
        // command attempt, or a direct state substitution into a history entry.
        const publishedDocument = publicationAttempt.publishedDocument;
        const publishedExactlyOnce = publishedDocument !== null
          && publishedDocument !== publicationAttempt.sourceDocument
          && get().document === publishedDocument
          && get().history === publicationAttempt.sourceHistory;
        if (!publishedExactlyOnce) {
          throw error;
        }
        publicationAttempt.phase = 'recovering-from-notification';
      }
      const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };
      const planRef: { value: HistoryPushPlan | null } = { value: null };
      try {
        set((state) => {
          const plan = planPushCommand(state.history, contextualCommand);
          planRef.value = plan;
          if (plan.trimSignal) {
            buildHistoryTrimSignalHandler(warningRef)();
          }
          return {
            history: plan.history,
            historyThumbnailCaptureTarget: historyThumbnailTarget(state.document, plan.history, contextualCommand),
            historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
            dirty: state.document !== null,
          };
        });
      } catch (error) {
        const published = get();
        const plan = planRef.value;
        const commandRemainsReachable = plan !== null
          && (published.history.undoStack.includes(contextualCommand) || published.history.redoStack.includes(contextualCommand));
        if (!commandRemainsReachable) {
          throw error;
        }
      }
      if (planRef.value) {
        const published = get();
        const publishedDocument = publicationAttempt.publishedDocument;
        if (publishedDocument
          && published.document === publishedDocument
          && (published.history.undoStack.includes(contextualCommand) || published.history.redoStack.includes(contextualCommand))) {
          // Associate the exact published object before retired-resource
          // cleanup. A cleanup subscriber must not be able to make a copied or
          // substituted document inherit this command's witness.
          publishedCommandsByDocument.set(publishedDocument, contextualCommand);
          linkPublishedDocuments(contextualCommand, publishedDocument);
        }
        publicationAttempt.phase = 'history-published';
        disposeRetiredHistoryAfterPublish(planRef.value);
      }
    } finally {
      activeCommandDocumentPublication = null;
      activeHistoryTransaction = null;
    }
  };

  const pushCompletedCommand = (
    command: Command,
    options?: DocumentMutationOptions,
    completedDocument?: Document,
    expectedPredecessor?: Document,
    completedSelectedLayerIds?: readonly string[],
  ): DocumentCommitWitness | null => {
    assertHistoryTransactionIdle();
    assertDocumentMutationAllowed(options?.isolationToken);
    const contextual = commandWithFreshCanvasLifecycle(command, options);
    // The fresh-canvas wrapper is the command ultimately published in history.
    // Preserve exact immutable lineage metadata on it; otherwise an
    // authoritative successor cannot be distinguished from a same-id clone by
    // consumers such as the opened-file save binding.
    const completedDocumentWitness = completedDocumentCommandWitnesses.get(command);
    if (completedDocumentWitness) completedDocumentCommandWitnesses.set(contextual.command, completedDocumentWitness);
    const completedResourceWitness = completedResourceCommandWitnesses.get(command);
    if (completedResourceWitness) completedResourceCommandWitnesses.set(contextual.command, completedResourceWitness);
    const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };
    const witnessRef: { value: DocumentCommitWitness | null } = { value: null };
    const planRef: { value: HistoryPushPlan | null } = { value: null };
    const publishedDocumentRef: { value: Document | null } = { value: null };
    let predecessorMismatch = false;

    activeHistoryTransaction = contextual.command;
    try {
      try {
        set((state) => {
        // The completed command was planned from this exact model object. A
        // same-id/revision replacement is still a different editor state and
        // must never be overwritten by an old undoable command.
        if (expectedPredecessor !== undefined && state.document !== expectedPredecessor) {
          predecessorMismatch = true;
          return state;
        }
        const completed = completedDocument ?? state.document;
        const document = completed ? bumpRevision(completed) : completed;
        const requestedSelection = completedSelectedLayerIds
          ?? (document?.activeLayerId === state.document?.activeLayerId
            ? state.selectedLayerIds
            : document?.activeLayerId ? [document.activeLayerId] : []);
        const layerMutationState = document
          ? setDocumentForLayerMutation(document, state, requestedSelection)
          : null;
        publishedDocumentRef.value = document;

        recordIsolationDocument(state, options?.isolationToken, document);

        if (document) {
          // This must be constructed in the updater. Zustand subscribers run
          // synchronously after set(), so reading get().document afterwards can
          // observe a re-entrant N+1 mutation rather than this commit's N.
          witnessRef.value = Object.freeze({ documentId: document.id, revision: document.revision });
        }

        return {
          document,
          activeLayerId: layerMutationState?.activeLayerId ?? null,
          selectedLayerIds: layerMutationState?.selectedLayerIds ?? [],
          activeEditTarget: layerMutationState?.activeEditTarget ?? null,
          compareEffectsEnabled: layerMutationState?.compareEffectsEnabled ?? false,
          compareEffectsPeek: layerMutationState?.compareEffectsPeek ?? false,
          effectSoloTarget: layerMutationState?.effectSoloTarget ?? null,
          selectedEffectId: layerMutationState?.selectedEffectId ?? null,
          documentStartContext: contextual.consumesFreshCanvas ? null : state.documentStartContext,
          history: (() => {
            const plan = planPushCommand(state.history, contextual.command);
            planRef.value = plan;
            if (plan.trimSignal) {
              buildHistoryTrimSignalHandler(warningRef)();
            }
            return plan.history;
          })(),
          historyThumbnailCaptureTarget: planRef.value
            ? historyThumbnailTarget(document, planRef.value.history, contextual.command)
            : null,
          historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
          pendingInitialFit: false,
          dirty: document !== null,
        };
        });
        if (predecessorMismatch) return null;
      } catch (error) {
        const published = get();
        const plan = planRef.value;
        const commandRemainsReachable = plan !== null
          && (published.history.undoStack.includes(contextual.command) || published.history.redoStack.includes(contextual.command));

      // Zustand applies the next state before synchronously notifying
      // subscribers. A subscriber may also publish a follow-up command before
      // it throws, so current-state equality with the outer plan is too strict:
      // the exact outer command remaining anywhere in the live timeline proves
      // history ownership. Its plan's retired commands are already detached and
      // must still be released below; the exact-document resolver intentionally
      // remains unset unless the outer document is still current.
        if (!commandRemainsReachable) {
          throw error;
        }
      }

      if (planRef.value) {
        const plan = planRef.value;
        const published = get();
        if (published.document === publishedDocumentRef.value
          && published.history === plan.history
          && published.history.undoStack[published.history.undoStack.length - 1] === contextual.command
          && publishedDocumentRef.value) {
          publishedCommandsByDocument.set(publishedDocumentRef.value, contextual.command);
          linkPublishedDocuments(contextual.command, publishedDocumentRef.value);
        }
        disposeRetiredHistoryAfterPublish(plan);
      }

      return witnessRef.value;
    } finally {
      activeHistoryTransaction = null;
    }
  };

  const bumpCurrentDocument = (
    isolationToken?: DocumentIsolationToken,
    onPublished?: (document: Document | null) => void,
  ) => {
    assertDocumentMutationAllowed(isolationToken);
    set((state) => {
      const document = state.document ? bumpRevision(state.document) : state.document;
      recordIsolationDocument(state, isolationToken, document);
      onPublished?.(document);
      return { document, pendingInitialFit: false, dirty: state.document !== null };
    });
  };

  // Build a history-command dispose() that frees the given ephemeral GPU snapshot textures when the command
  // leaves history permanently. Returns undefined when there is nothing to free.
  const disposeBackups = (backupIds?: string[]): (() => void) | undefined => {
    if (!backupIds || backupIds.length === 0) {
      return undefined;
    }

    const ids = [...backupIds];
    return () => {
      const bridge = get().resourceBridge;

      if (!bridge) {
        return;
      }

      const errors: unknown[] = [];
      for (const id of ids) {
        try {
          bridge.disposeBackup(id);
        } catch (error) {
          errors.push(error);
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose every document backup.');
      }
    };
  };

  // History may reach a command through several legitimate retirement paths
  // (trim, divergent redo cleanup, clear, or detached-session cleanup). Keep
  // the retained snapshot lifecycle idempotent even if an external cleanup
  // caller presents the same command more than once.
  const disposeCompletedDocumentResourceCommandRetainedData = (
    backupIds: string[] | undefined,
    options: CompletedDocumentResourceCommandOptions | undefined,
  ): (() => void) | undefined => {
    const disposers = [
      disposeBackups(backupIds),
      options?.disposeRetainedSnapshots,
      options?.onRetire,
    ].filter((disposer): disposer is () => void => disposer !== undefined);
    const uniqueDisposers = [...new Set(disposers)];

    if (uniqueDisposers.length === 0) {
      return undefined;
    }

    let disposed = false;
    return () => {
      if (disposed) {
        return;
      }
      disposed = true;

      const errors: unknown[] = [];
      for (const dispose of uniqueDisposers) {
        try {
          dispose();
        } catch (error) {
          errors.push(error);
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose every retained completed command resource.');
      }
    };
  };

  const runDocumentCommand = (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: DocumentMutationOptions,
    selectAfter?: (
      before: Document,
      after: Document,
      beforeSelectedLayerIds: readonly string[],
    ) => readonly string[],
  ) => {
    const beforeState = get();
    const before = beforeState.document;

    if (!before) {
      return;
    }

    const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, beforeState.selectedLayerIds);
    const undoDocument = options?.undoDocument ?? before;
    const undoSelectedLayerIds = undoDocument === before
      ? beforeSelectedLayerIds
      : normalizeSelectedLayerIds(undoDocument, beforeSelectedLayerIds);

    const after = buildNext(before);

    if (after === before) {
      return;
    }

    const requestedAfterSelection = selectAfter?.(before, after, beforeSelectedLayerIds)
      ?? (after.activeLayerId === before.activeLayerId
        ? beforeSelectedLayerIds
        : after.activeLayerId ? [after.activeLayerId] : []);
    const afterSelectedLayerIds = normalizeSelectedLayerIds(after, requestedAfterSelection);

    executeCommand(
      {
        label,
        do: () => {
          resourceDo?.(before, after);
          setDocumentFromCommand(after, options?.isolationToken, afterSelectedLayerIds);
        },
        undo: () => {
          resourceUndo?.(undoDocument, after);
          setDocumentFromCommand(undoDocument, options?.isolationToken, undoSelectedLayerIds);
        },
        memoryBytes,
        dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
      },
      options,
    );
  };

  /**
   * Shared body for addShapeLayer/addPathLayer: a document-sized raster layer
   * carrying a vector sidecar, rasterized once inside the same history
   * transaction (mirrors addTextLayer's two-stage allocation guard).
   */
  const insertVectorLayer = (content: VectorContent, baseName: string, label: string) => {
    const before = get().document;

    if (!before) {
      return;
    }

    const layer = createRasterLayer({
      name: layerName(before, baseName),
      width: before.width,
      height: before.height,
      parentId: parentForNewLayer(before),
    });
    layer.vector = content;
    const index = insertionIndexAboveActive(before);

    runDocumentCommand(
      label,
      (document) => insertLayer(document, layer, index),
      () => {
        const bridge = get().resourceBridge;

        try {
          bridge?.createLayer(layer);
          renderVectorLayerPixels(layer);
        } catch (error) {
          // Texture creation and the initial rasterized upload are two
          // allocations; either can fail after the layer id is resident. Keep
          // the document/history transaction all-or-nothing, like Add Layer.
          bridge?.disposeLayer(layer.id);
          throw error;
        }
      },
      () => get().resourceBridge?.disposeLayer(layer.id),
      undefined,
      undefined,
      { consumesFreshCanvas: true },
    );

    set({
      activeLayerId: layer.id,
      selectedLayerIds: [layer.id],
      effectSoloTarget: null,
      selectedEffectId: null,
    });
  };

  const appendConfiguredNode = (node: AdjustmentNode, label: string) => {
    const before = get().document;
    const layer = before ? activeLayer(before) : null;

    if (!before || !layer || layer.type === 'group') {
      return;
    }

    const after = updateLayer(before, layer.id, (current) => ({
      ...current,
      effects: [...current.effects, node],
    }));

    executeCommand({
      label,
      do: () => {
        setDocumentFromCommand(after);
        set({ effectSoloTarget: null, selectedEffectId: node.id });
      },
      undo: () => {
        setDocumentFromCommand(before);
        set({ effectSoloTarget: null, selectedEffectId: null });
      },
    });
  };

  const buildAutoNode = (label: string, build: (histogram: import('@/model/Histogram').HistogramData) => AdjustmentNode) => {
    const document = get().document;
    const layer = document ? activeLayer(document) : null;

    if (!document || !layer || layer.type === 'group') {
      return;
    }

    const histogram = get().resourceBridge?.captureHistogram(layer);

    if (!histogram || histogram.sampleCount === 0) {
      return;
    }

    appendConfiguredNode(build(histogram), label);
  };

  const applyLayerStylePresetDefinition = (preset: LayerStylePreset, options?: DocumentMutationOptions) => {
    if (preset.styles.length === 0) return;
    const styles = instantiateStylePreset(preset);
    runDocumentCommand('Apply ' + preset.label, (document) => {
      const layer = activeLayer(document);
      return !layer || layer.type === 'group'
        ? document
        : updateLayer(document, layer.id, (current) => ({ ...current, styles: [...current.styles, ...styles] }));
    }, undefined, undefined, undefined, undefined, options);
  };

  const applyTextStylePresetDefinition = (preset: TextStylePreset, options?: DocumentMutationOptions) => {
    const renderTextLayer = (document: Document) => {
      const layer = activeLayer(document);
      if (layer?.text) renderTextLayerPixels(layer);
    };
    runDocumentCommand(
      'Apply ' + preset.label + ' text style',
      (document) => {
        const layer = activeLayer(document);
        if (!layer?.text) return document;
        return updateLayer(document, layer.id, (current) => current.text
          ? (() => { const sourceSize = layerSourceSize(current); return { ...current, text: normalizeTextUpdate(current.text, preset.patch, sourceSize.w, sourceSize.h) }; })()
          : current);
      },
      (_before, after) => renderTextLayer(after),
      (before) => renderTextLayer(before),
      undefined,
      undefined,
      options,
    );
  };
  const panelDockLayout = loadPanelDockLayoutPrefs();

  const state: Partial<EditorState> = {
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    documentReplacementEpoch: 0,
    studioPublicationTransitionQuarantine: null,
    documentStartContext: null,
    document: null,
    dirty: false,
    savedProjectName: null,
    savedProjectDestination: null,
    activeLayerId: null,
    selectedLayerIds: [],
    cursor: null,
    history: createHistoryState(),
    historyThumbnailCache: createHistoryThumbnailCache(),
    historyThumbnailVersion: 0,
    historyThumbnailCaptureTarget: null,
    historyMemoryWarning: null,
    documentByteAdmissionWarning: null,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    vectorSelection: null,
    resourceBridge: null,
    acquireDocumentTransition: () => {
      // A transition baseline must be a settled, complete session rather than
      // a subscriber-observed midpoint of an undo/redo or command publish.
      assertHistoryTransactionIdle();
      if (activeDocumentIsolation !== null || get().automationDocumentIsolationActive) {
        throw new Error('An automation variant is still restoring the active document.');
      }
      if (activeDocumentTransition !== null) {
        throw new Error('Another document tab is still loading.');
      }
      const token = Object.freeze({}) as DocumentTransitionToken;
      activeDocumentTransition = {
        token,
        rollbackSession: get().captureDocumentSession(),
        phase: 'running',
        quarantine: null,
      };
      return token;
    },
    releaseDocumentTransition: (token) => {
      if (token !== activeDocumentTransition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (activeDocumentTransition.phase !== 'running') {
        throw new Error('Studio publication recovery is required before editing can continue.');
      }
      activeDocumentTransition = null;
    },
    quarantineStudioPublicationTransition: (token, phase, reason) => {
      if (token !== activeDocumentTransition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (activeDocumentTransition.phase !== 'running') {
        throw new Error('Studio publication recovery is required before editing can continue.');
      }
      activeDocumentTransition.phase = 'quarantined';
      const quarantine: StudioPublicationTransitionQuarantine = Object.freeze({
        kind: 'studio-publication',
        phase,
        reason,
        documentId: get().document?.id ?? null,
        documentReplacementEpoch,
      });
      activeDocumentTransition.quarantine = quarantine;
      try {
        set({ studioPublicationTransitionQuarantine: quarantine });
      } catch (error) {
        // Zustand may publish before a subscriber throws. The closure-held
        // transition remains quarantined either way, so no thrown observer can
        // reopen document mutation authority.
        if (get().studioPublicationTransitionQuarantine !== quarantine) {
          throw error;
        }
      }
      if (get().studioPublicationTransitionQuarantine !== quarantine) {
        throw new Error('Studio publication quarantine was not published by the host.');
      }
    },
    recoverStudioPublicationTransition: (token) => {
      const transition = activeDocumentTransition;
      if (token !== transition?.token) {
        throw new Error('The document-transition capability is not active.');
      }
      if (transition.phase !== 'quarantined' || transition.quarantine === null) {
        throw new Error('Studio publication recovery is not required.');
      }

      transition.phase = 'recovering';
      try {
        assertHistoryTransactionIdle();
        activeHistoryTransaction = historyTransactionSentinel;
        try {
          restoreDocumentSessionWithinTransaction(transition.rollbackSession, undefined, token);
        } finally {
          activeHistoryTransaction = null;
        }
        if (!editorDocumentSessionsEqual(get().captureDocumentSession(), transition.rollbackSession)) {
          throw new Error('Studio publication recovery did not restore the exact document session.');
        }
        try {
          set({ studioPublicationTransitionQuarantine: null });
        } catch (error) {
          if (get().studioPublicationTransitionQuarantine !== null) {
            throw error;
          }
        }
        // `set` synchronously notifies subscribers. Audit after the clear so a
        // subscriber cannot swap the restored session, reintroduce a stale
        // quarantine, or replace the held transition underneath this release.
        if (activeDocumentTransition !== transition
          || transition.phase !== 'recovering'
          || get().studioPublicationTransitionQuarantine !== null
          || !editorDocumentSessionsEqual(get().captureDocumentSession(), transition.rollbackSession)) {
          throw new Error('Studio publication recovery changed while its release was being published.');
        }
        activeDocumentTransition = null;
      } catch (error) {
        // Recovering is a mutation phase too. Return to the held quarantine on
        // every failure, including a subscriber exception after publication.
        if (activeDocumentTransition === transition) {
          restoreHeldStudioPublicationQuarantine(transition);
        }
        throw error;
      }
    },
    assertDocumentTransitionIdle: () => {
      assertDocumentTransitionAllowed();
    },
    captureDocumentSession: () => {
      const state = get();

      return {
        document: state.document,
        dirty: state.dirty,
        savedProjectName: state.savedProjectName,
        savedProjectDestination: state.savedProjectDestination,
        viewport: state.viewport,
        activeLayerId: state.activeLayerId,
        selectedLayerIds: state.selectedLayerIds,
        history: state.history,
        layerThumbnails: state.layerThumbnails,
        pendingInitialFit: state.pendingInitialFit,
        opacityDraft: state.opacityDraft,
        effectDraft: state.effectDraft,
        selectedEffectId: state.selectedEffectId,
        activeEditTarget: state.activeEditTarget,
        lastPickedColor: state.lastPickedColor,
        lastPickedColorContext: state.lastPickedColorContext,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsSplit: state.compareEffectsSplit,
        compareEffectsPeek: state.compareEffectsPeek,
        effectSoloTarget: state.effectSoloTarget,
        documentStartContext: state.documentStartContext,
      };
    },
    acquireDocumentIsolation: (documentId, options = {}) => {
      // A tab transition has its own exact capability and rollback witness.
      // Never overlap it with the permissive/strict automation authority.
      assertDocumentTransitionAllowed();
      const document = get().document;

      if (!document || document.id !== documentId) {
        throw new Error('The requested automation document is no longer active.');
      }

      if (activeDocumentIsolation !== null) {
        throw new Error('Another automation variant is still restoring the active document.');
      }

      const token = Object.freeze({}) as DocumentIsolationToken;
      activeDocumentIsolation = {
        token,
        documentId,
        mode: options.mode ?? 'strict',
        phase: 'running',
        ownedDocuments: new Set([document]),
      };

      try {
        set({ automationDocumentIsolationActive: true, automationIsolationQuarantine: null });
        if (!get().automationDocumentIsolationActive) {
          throw new Error('Document-isolation acquisition was not published by the host.');
        }
      } catch (error) {
        // Opening a transient tab happened before this capability could be
        // installed. A subscriber failure therefore fails closed: keep the
        // capability quarantined and restore the public guard instead of
        // leaving an editable, unowned transient document behind.
        activeDocumentIsolation.phase = 'quarantined';
        try {
          set({
            automationDocumentIsolationActive: true,
            automationIsolationQuarantine: { documentId, reason: 'restore-integrity-failed' },
          });
        } catch (quarantineError) {
          throw new CleanupAggregateError([error, quarantineError], 'Could not acquire document isolation safely.');
        }
        throw error;
      }

      return token;
    },
    releaseDocumentIsolation: (token, postcondition, finalize) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
      if (activeDocumentIsolation?.phase !== 'running') {
        throw new Error('Automation recovery is required before editing can continue.');
      }
      if (typeof postcondition !== 'function') {
        throw new Error('A document-isolation release postcondition is required.');
      }
      activeDocumentIsolation.phase = 'releasing';
      try {
        set({ automationDocumentIsolationActive: false, automationIsolationQuarantine: null });
        if (get().automationDocumentIsolationActive !== false) {
          throw new Error('Automation isolation release did not publish its public guard.');
        }
        if (!postcondition()) {
          throw new Error('Automation isolation release postcondition failed.');
        }
        finalize?.();
      } catch (error) {
        // Best effort retry: a subscriber can throw after Zustand has applied
        // the state, but host adapters may also throw before publication.
        try {
          activeDocumentIsolation.phase = 'quarantined';
          set({
            automationDocumentIsolationActive: true,
            automationIsolationQuarantine: { documentId: activeDocumentIsolation.documentId, reason: 'restore-integrity-failed' },
          });
        } catch (retryError) {
          throw new CleanupAggregateError([error, retryError], 'Could not release document isolation.');
        }
        throw error;
      }
      activeDocumentIsolation = null;
    },
    assertDocumentIsolation: (token) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
    },
    assertDocumentMutationAuthority: (token) => {
      assertDocumentMutationAllowed(token);
    },
    isolationOwnsDocument: (token, document) =>
      isActiveIsolationToken(token)
      && activeDocumentIsolation?.phase === 'running'
      && activeDocumentIsolation.ownedDocuments.has(document),
    quarantineDocumentIsolation: (token, reason) => {
      if (!isActiveIsolationToken(token)) {
        throw new Error('The document-isolation capability is not active.');
      }
      const isolation = activeDocumentIsolation;
      if (!isolation) {
        throw new Error('The document-isolation capability is not active.');
      }
      isolation.phase = 'quarantined';
      set({
        automationDocumentIsolationActive: true,
        automationIsolationQuarantine: { documentId: isolation.documentId, reason },
      });
    },
    restoreDocumentSession: (session, isolationToken, transitionToken) => {
      assertHistoryTransactionIdle();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
        restoreDocumentSessionWithinTransaction(session, isolationToken, transitionToken);
      } finally {
        activeHistoryTransaction = null;
      }
    },
    withRevertedDocumentState: async <T,>(work: () => Promise<T> | T): Promise<T> => {
      const source = get().captureDocumentSession();

      if (!source.document) {
        throw new Error('Open or create a document before running an automation variant.');
      }

      const sourceWorkspace = {
        backgroundColor: get().backgroundColor,
        foregroundColor: get().foregroundColor,
        historyMemoryWarning: get().historyMemoryWarning,
        documentByteAdmissionWarning: get().documentByteAdmissionWarning,
        recentColors: get().recentColors,
      };
      // Resource command closures intentionally read the live bridge so normal
      // undo/redo follows a recovered canvas. A disposable variant cannot make
      // that tradeoff: its inverse and retirement must prove they still own the
      // exact runtime that produced the branch, or leave it quarantined.
      const sourceResourceBridge = get().resourceBridge;
      const isolationToken = get().acquireDocumentIsolation(source.document.id, { mode: 'permissive' });
      let result: T | undefined;
      let workError: unknown;
      const cleanupErrors: unknown[] = [];

      // This boundary starts immediately after acquisition.  In particular, a
      // subscriber that throws while we install the disposable history must not
      // strand the capability or replace the caller's source history.
      try {
        // The source history must remain completely untouched: variant commands
        // may coalesce, clear redo, and trim by memory/depth. An unbounded,
        // disposable branch isolates those effects and is cleared after undo.
        set({
          history: createHistoryState(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
        });
        result = await work();
      } catch (error) {
        workError = error;
      } finally {
        let inverseRollbackFailed = false;
        let branchIntegrityFailed = false;
        const variantResourceBridgeIsIntact = (): boolean => get().resourceBridge === sourceResourceBridge;
        let branch = get().history;
        const publicBranch = branch;

        // Inverse publication, branch disposal, and source restoration are one
        // non-reentrant history transition. A revision subscriber must never be
        // able to insert a completed command into this stale rollback branch.
        activeHistoryTransaction = historyTransactionSentinel;
        try {
        if (!variantResourceBridgeIsIntact()) {
          inverseRollbackFailed = true;
          branchIntegrityFailed = true;
          cleanupErrors.push(new Error('Automation isolation lost its resource runtime while reverting the variant branch.'));
        }
        while (!inverseRollbackFailed && branch.undoStack.length > 0) {
          const command = branch.undoStack[branch.undoStack.length - 1];

          if (!command) {
            break;
          }

          try {
            // Do not move a command to redo until its inverse completed. If a
            // GPU inverse fails, older commands depend on its still-applied
            // state and must remain untouched in undo order.
            historyCommandsInFlight.add(command);
            command.undo();
          } catch (error) {
            inverseRollbackFailed = true;
            cleanupErrors.push(error);
            break;
          } finally {
            historyCommandsInFlight.delete(command);
          }

          const documentWitness = completedDocumentCommandWitnesses.get(command);
          const resourceWitness = completedResourceCommandWitnesses.get(command);
          const expectedDocument = documentWitness?.before ?? resourceWitness?.undoDocument;
          if (get().history !== publicBranch
            || !variantResourceBridgeIsIntact()
            || (resourceWitness && (!resourceWitness.undoDocument || get().document !== resourceWitness.undoDocument))
            || (documentWitness && get().document !== expectedDocument)) {
            inverseRollbackFailed = true;
            branchIntegrityFailed = true;
            cleanupErrors.push(new Error('Automation isolation integrity check failed while reverting the variant branch.'));
            break;
          }

          const undo = undoCommand(branch);
          branch = undo.history;
        }

        if (!inverseRollbackFailed) {
          // The local `branch` has moved every command to redo, but the public
          // store still points at the pre-undo branch. Detach it before any
          // disposer runs: cleanup hooks are arbitrary code and may otherwise
          // call undo against already-inverted variant commands.
          let detachError: unknown = null;
          let detachedHistory: HistoryState | null = null;
          try {
            detachedHistory = detachHistory(publicBranch);
            set({ history: detachedHistory });
          } catch (error) {
            detachError = error;
          }

          if (detachedHistory === null || get().history !== detachedHistory) {
            inverseRollbackFailed = true;
            branchIntegrityFailed = true;
            cleanupErrors.push(new Error('Automation isolation integrity check failed while detaching the variant branch.'));
          } else {
            try {
              disposeCommandsThatRemainDetached([...branch.undoStack, ...branch.redoStack]);
            } catch (error) {
              // Resource disposal is best effort. It is reported, but successful
              // inverse operations still permit exact source restoration.
              cleanupErrors.push(error);
            }
            if (!variantResourceBridgeIsIntact()) {
              inverseRollbackFailed = true;
              branchIntegrityFailed = true;
              cleanupErrors.push(new Error('Automation isolation lost its resource runtime while retiring the variant branch.'));
            }
          }
          if (detachError) {
            cleanupErrors.push(detachError);
          }
        } else if (!branchIntegrityFailed) {
          try {
            // Keep the branch and its backing resources quarantined in state.
            // Publishing the source model or releasing the capability here
            // would falsely claim exact rollback after a failed GPU inverse.
            set({ history: branch });
          } catch (error) {
            cleanupErrors.push(error);
          }
        }

        if (!inverseRollbackFailed) {
          try {
            restoreDocumentSessionWithinTransaction(source, isolationToken);
          } catch (error) {
            cleanupErrors.push(error);
          }
          const restored = get();
          const sourceSessionPublished =
            restored.document !== source.document
              ? false
              : restored.dirty === source.dirty
                && restored.savedProjectName === source.savedProjectName
                && restored.viewport === source.viewport
                && restored.activeLayerId === source.activeLayerId
                && stringListsEqual(restored.selectedLayerIds, source.selectedLayerIds)
                && restored.history === source.history
                && restored.layerThumbnails === source.layerThumbnails
                && restored.pendingInitialFit === source.pendingInitialFit
                && restored.opacityDraft === source.opacityDraft
                && restored.effectDraft === source.effectDraft
                && restored.selectedEffectId === source.selectedEffectId
                && restored.activeEditTarget === source.activeEditTarget
                && restored.lastPickedColor === source.lastPickedColor
                && restored.lastPickedColorContext === source.lastPickedColorContext
                && restored.compareEffectsEnabled === source.compareEffectsEnabled
                && restored.compareEffectsSplit === source.compareEffectsSplit
                && restored.compareEffectsPeek === source.compareEffectsPeek
                && restored.effectSoloTarget === source.effectSoloTarget
                && restored.documentStartContext === source.documentStartContext;
          if (!sourceSessionPublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source session.'));
          }
          try {
            set(sourceWorkspace);
          } catch (error) {
            cleanupErrors.push(error);
          }
          const restoredWorkspace = get();
          const sourceWorkspacePublished =
            restoredWorkspace.backgroundColor !== sourceWorkspace.backgroundColor
              ? false
              : restoredWorkspace.foregroundColor === sourceWorkspace.foregroundColor
                && restoredWorkspace.historyMemoryWarning === sourceWorkspace.historyMemoryWarning
                && restoredWorkspace.documentByteAdmissionWarning === sourceWorkspace.documentByteAdmissionWarning
                && restoredWorkspace.recentColors === sourceWorkspace.recentColors;
          const sourceResourceRuntimePublished = variantResourceBridgeIsIntact();
          if (!sourceWorkspacePublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source workspace.'));
          }
          if (!sourceResourceRuntimePublished) {
            cleanupErrors.push(new Error('Automation isolation integrity check failed while restoring the source resource runtime.'));
          }
          if (sourceSessionPublished && sourceWorkspacePublished && sourceResourceRuntimePublished) {
            try {
              get().releaseDocumentIsolation(isolationToken, () => {
                const current = get();
                return editorDocumentSessionsEqual(current.captureDocumentSession(), source)
                  && current.backgroundColor === sourceWorkspace.backgroundColor
                  && current.foregroundColor === sourceWorkspace.foregroundColor
                  && current.historyMemoryWarning === sourceWorkspace.historyMemoryWarning
                  && current.documentByteAdmissionWarning === sourceWorkspace.documentByteAdmissionWarning
                  && current.recentColors === sourceWorkspace.recentColors;
              });
            } catch (error) {
              cleanupErrors.push(error);
            }
          } else {
            try {
              get().quarantineDocumentIsolation(isolationToken, 'restore-integrity-failed');
            } catch (error) {
              cleanupErrors.push(error);
            }
          }
        } else {
          try {
            get().quarantineDocumentIsolation(isolationToken, branchIntegrityFailed ? 'restore-integrity-failed' : 'inverse-rollback-failed');
          } catch (error) {
            cleanupErrors.push(error);
          }
          cleanupErrors.push(new Error('Automation rollback did not complete; the isolated branch remains quarantined for recovery.'));
        }
        } finally {
          activeHistoryTransaction = null;
        }
      }

      if (workError && cleanupErrors.length > 0) {
        throw new CleanupAggregateError([workError, ...cleanupErrors], 'Automation variant failed and cleanup was incomplete.');
      }
      if (workError) throw workError;
      if (cleanupErrors.length > 0) {
        throw new CleanupAggregateError(cleanupErrors, 'Automation variant cleanup was incomplete.');
      }

      return result as T;
    },
    disposeDocumentSession: (session, transitionToken) => {
      const transition = activeDocumentTransition;
      if (transition === null) {
        if (transitionToken !== undefined) {
          throw new Error('The document-transition capability is not active.');
        }
      } else {
        if (transitionToken !== transition.token) {
          throw new Error(transition.phase === 'running'
            ? 'A document tab is still loading; wait before changing the editor document.'
            : 'Studio publication recovery is required before editing can continue.');
        }
        if (transition.phase !== 'running') {
          throw new Error('Studio publication recovery is required before editing can continue.');
        }
        // Captured sessions retain the exact source document/history/resource
        // identities needed to recover this transition. Reject both the
        // object and any snapshot that aliases those disposable resources.
        const rollback = transition.rollbackSession;
        if (session === rollback
          || (session.document !== null && session.document === rollback.document)
          || session.history === rollback.history
          || session.layerThumbnails === rollback.layerThumbnails) {
          throw new Error('The document-transition rollback session cannot be disposed.');
        }
      }
      const errors: unknown[] = [];
      try {
        clearHistoryState(session.history);
      } catch (error) {
        errors.push(error);
      }
      const bridge = get().resourceBridge;

      if (bridge && session.document) {
        for (const layer of session.document.layers) {
          // disposeLayer is intentionally idempotent. Raster layers own a source
          // texture, while masked groups/adjustments own a dummy source plus the
          // mask in the same resource entry. Visiting every model id also cleans
          // up a non-raster backing texture left by an older document version.
          try {
            bridge.disposeLayer(layer.id);
          } catch (error) {
            errors.push(error);
          }
        }
      }

      if (errors.length > 0) {
        throw new CleanupAggregateError(errors, 'Could not dispose the document session completely.');
      }
    },
    setDocument: (document, options) => {
      assertHistoryTransactionIdle();
      assertDocumentReplacementAllowed(options?.isolationToken, options?.transitionToken);
      documentReplacementEpoch += 1;
      const installedDocument = documentWithActiveLayerInvariant(document);
      get().historyThumbnailCache.clear();
      const historyThumbnailCache = createHistoryThumbnailCache();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      set((state) => {
        const canFit = installedDocument !== null && hasMeasuredCanvas(state.canvasSize);

        return {
          documentReplacementEpoch,
          document: installedDocument,
          dirty: options?.dirty ?? false,
          savedProjectName: options?.savedProjectName ?? null,
          savedProjectDestination: options?.savedProjectDestination ?? null,
          activeLayerId: installedDocument?.activeLayerId ?? null,
          selectedLayerIds: installedDocument?.activeLayerId ? [installedDocument.activeLayerId] : [],
          cursor: null,
          history: createHistoryState(),
          historyThumbnailCache,
          historyThumbnailVersion: 0,
          historyThumbnailCaptureTarget: null,
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: installedDocument?.activeLayerId ? { kind: 'layer', layerId: installedDocument.activeLayerId } : null,
          quickMaskActive: false,
          ...CHANNELS_SLICE_RESET,
          lastPickedColor: null,
          lastPickedColorContext: null,
          compareEffectsEnabled: false,
          compareEffectsSplit: 0.5,
          compareEffectsPeek: false,
          effectSoloTarget: null,
          documentStartContext: installedDocument ? (options?.startContext ?? null) : null,
          pendingInitialFit: installedDocument !== null && !canFit,
          viewport: canFit ? fitViewport(installedDocument, state.canvasSize) : state.viewport,
        };
      });
      } finally {
        activeHistoryTransaction = null;
      }
    },
    previewDocument: (document) => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      set((state) => {
        recordIsolationDocument(state, undefined, document);
        return setDocumentForLayerMutation(document, state);
      });
    },
    commitDocumentChange: (label, before, after, options) => {
      if (before === after) {
        return null;
      }

      // `pushCompletedCommand` publishes the unbumped completed document once.
      // Later redo must publish the corresponding committed revision rather than
      // the pre-commit draft captured by the Agent transaction.
      const committedAfter = bumpRevision(after);
      const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);
      const afterSelectedLayerIds = normalizeSelectedLayerIds(
        committedAfter,
        committedAfter.activeLayerId === before.activeLayerId
          ? beforeSelectedLayerIds
          : committedAfter.activeLayerId ? [committedAfter.activeLayerId] : [],
      );
      const command: Command = {
        label,
        do: () => setDocumentFromCommand(committedAfter, options?.isolationToken, afterSelectedLayerIds),
        undo: () => setDocumentFromCommand(before, options?.isolationToken, beforeSelectedLayerIds),
        ...(options?.recipeMintWitness ? { recipeMintWitness: undefined } : {}),
      };
      if (options?.recipeMintWitness) command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(options.recipeMintWitness, before, committedAfter, command) ?? undefined;
      completedDocumentCommandWitnesses.set(command, { before, after: committedAfter });
      return pushCompletedCommand(command, options, after, before, afterSelectedLayerIds);
    },
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
      const committedAfter = bumpRevision(after);
      const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);
      const afterSelectedLayerIds = normalizeSelectedLayerIds(
        committedAfter,
        options?.selectedLayerIdsAfter
          ?? (committedAfter.activeLayerId === before.activeLayerId
            ? beforeSelectedLayerIds
            : committedAfter.activeLayerId ? [committedAfter.activeLayerId] : []),
      );
      const command: Command =
        {
          label,
          do: () => {
            redo();
            setDocumentFromCommand(committedAfter, options?.isolationToken, afterSelectedLayerIds);
          },
          undo: () => {
            undo();
            setDocumentFromCommand(before, options?.isolationToken, beforeSelectedLayerIds);
          },
          memoryBytes,
          dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
          coalesceKey: options?.coalesceKey,
          ...(options?.recipeMintWitness ? { recipeMintWitness: undefined } : {}),
        };
      if (options?.recipeMintWitness) command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(options.recipeMintWitness, before, committedAfter, command) ?? undefined;
      completedDocumentCommandWitnesses.set(command, { before, after: committedAfter });
      // Resource callers may already have performed a GPU mutation before
      // publication. Their established recovery/retirement path owns that
      // case, so the model-only exact-predecessor fence is not applicable.
      const witness = pushCompletedCommand(command, options, after, undefined, afterSelectedLayerIds);
      return witness;
    },
    commitCompletedResourceCommand: (label, redo, undo, backupIds, memoryBytes, options) => {
      const publication: CompletedResourceCommandWitness = {
        predecessor: get().document,
        undoDocument: null,
        redoDocument: null,
      };
      const command: Command = {
        label,
        do: () => {
          publication.redoDocument = null;
          const predecessor = get().document;
          redo();
          bumpCurrentDocument(options?.isolationToken, (document) => {
            publication.redoDocument = document;
            if (predecessor && document) linkPublishedDocumentPair(predecessor, document);
          });
        },
        undo: () => {
          publication.undoDocument = null;
          const predecessor = get().document;
          undo();
          bumpCurrentDocument(options?.isolationToken, (document) => {
            publication.undoDocument = document;
            if (predecessor && document) linkPublishedDocumentPair(predecessor, document);
          });
        },
        memoryBytes,
        dispose: disposeCompletedDocumentResourceCommandRetainedData(backupIds, options),
        coalesceKey: options?.coalesceKey,
      };
      completedResourceCommandWitnesses.set(command, publication);
      return pushCompletedCommand(command, options);
    },
    markDocumentDirty: () => {
      assertHistoryTransactionIdle();
      bumpCurrentDocument();
    },
    markDocumentSaved: (projectName, destination) => {
      assertDocumentMutationAllowed();
      set((state) => ({
        dirty: false,
        savedProjectName: projectName === undefined ? state.savedProjectName : projectName,
        savedProjectDestination: destination === undefined ? state.savedProjectDestination : destination,
      }));
    },
    newDocument: (width, height) => {
      assertHistoryTransactionIdle();
      assertDocumentReplacementAllowed();
      documentReplacementEpoch += 1;
      const document = createBlankDocument(width, height);
      get().historyThumbnailCache.clear();
      const historyThumbnailCache = createHistoryThumbnailCache();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      set((state) => {
        const canFit = hasMeasuredCanvas(state.canvasSize);

        return {
          documentReplacementEpoch,
          document,
          dirty: true,
          savedProjectName: null,
          savedProjectDestination: null,
          activeLayerId: document.activeLayerId,
          selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
          cursor: null,
          history: createHistoryState(),
          historyThumbnailCache,
          historyThumbnailVersion: 0,
          historyThumbnailCaptureTarget: null,
          historyMemoryWarning: null,
          documentByteAdmissionWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
          quickMaskActive: false,
          ...CHANNELS_SLICE_RESET,
          lastPickedColor: null,
          lastPickedColorContext: null,
          compareEffectsEnabled: false,
          compareEffectsSplit: 0.5,
          compareEffectsPeek: false,
          effectSoloTarget: null,
          documentStartContext: 'blank-canvas',
          pendingInitialFit: !canFit,
          viewport: canFit ? fitViewport(document, state.canvasSize) : state.viewport,
        };
      });
      } finally {
        activeHistoryTransaction = null;
      }
    },
    resizeCanvas: (width, height, anchor = 'top-left', options) => {
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      const before = get().document;

      // Growth admission before any command or resource work. The resize
      // builder is a pure model map, so previewing the after-state here is
      // side-effect free; shrinks always admit.
      if (before && !admitDocumentGrowthOrWarn(before, bumpResizedCanvasDocumentV1(before, safeWidth, safeHeight, anchor))) {
        return;
      }

      runDocumentCommand('Canvas size', (document) => bumpResizedCanvasDocumentV1(document, safeWidth, safeHeight, anchor), undefined, undefined, undefined, undefined, options);
    },
    setActiveLayer: (layerId) => {
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) {
          return { activeLayerId: null, selectedLayerIds: [] };
        }

        const document = setDocumentActiveLayer(state.document, layerId);
        const activeLayerChanged = document.activeLayerId !== state.document.activeLayerId;
        recordIsolationDocument(state, undefined, document);

        return {
          document,
          activeLayerId: document.activeLayerId,
          selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
          activeEditTarget: document.activeLayerId ? { kind: 'layer' as const, layerId: document.activeLayerId } : null,
          effectSoloTarget: activeLayerChanged ? null : state.effectSoloTarget,
          selectedEffectId: activeLayerChanged ? null : state.selectedEffectId,
        };
      });
    },
    setLayerSelection: (layerIds, requestedActiveLayerId) => {
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) {
          return { activeLayerId: null, selectedLayerIds: [] };
        }

        const validIds = new Set(state.document.layers.map((layer) => layer.id));
        const requestedIds = layerIds.filter((layerId) => validIds.has(layerId));
        const activeLayerId = requestedActiveLayerId && validIds.has(requestedActiveLayerId)
          ? requestedActiveLayerId
          : state.activeLayerId && requestedIds.includes(state.activeLayerId)
            ? state.activeLayerId
            : requestedIds[requestedIds.length - 1]
              ?? state.document.activeLayerId
              ?? state.document.layers[state.document.layers.length - 1]?.id
              ?? null;
        const document = activeLayerId
          ? setDocumentActiveLayer(state.document, activeLayerId)
          : state.document;
        const activeLayerChanged = document.activeLayerId !== state.document.activeLayerId;
        const selectedLayerIds = normalizeSelectedLayerIds(document, requestedIds, document.activeLayerId);
        recordIsolationDocument(state, undefined, document);

        return {
          document,
          activeLayerId: document.activeLayerId,
          selectedLayerIds,
          activeEditTarget: document.activeLayerId
            ? { kind: 'layer' as const, layerId: document.activeLayerId }
            : null,
          effectSoloTarget: activeLayerChanged ? null : state.effectSoloTarget,
          selectedEffectId: activeLayerChanged ? null : state.selectedEffectId,
        };
      });
    },
    setCursor: (cursor) => set({ cursor }),
    setResourceBridge: (bridge) => set({ resourceBridge: bridge }),
    setActiveEditTarget: (target) => {
      assertDocumentMutationAllowed();
      set({ activeEditTarget: target });
    },
    applySelection: (selection, mode, label = 'Change selection') => {
      const before = get().document;

      if (!before) {
        return;
      }

      const combined = combineSelections(before.selection, selection, mode ?? get().toolOptions.selectionMode, before.width, before.height);
      const after = setDocumentSelection(before, combined);

      executeCommand({
        label,
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(before),
      });
    },
    setSelectionDirect: (selection, label = 'Change selection') => {
      const before = get().document;

      if (!before || before.selection === selection) {
        return;
      }

      const after = setDocumentSelection(before, selection);

      executeCommand({
        label,
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(before),
      });
    },
    selectAll: () => {
      const document = get().document;

      if (!document) {
        return;
      }

      get().setSelectionDirect(createFullSelection(document.width, document.height), 'Select all');
    },
    selectNone: () => {
      get().setSelectionDirect(null, 'Select none');
    },
    invertSelection: () => {
      const document = get().document;

      if (!document) {
        return;
      }

      get().setSelectionDirect(invertSelectionMask(document.selection, document.width, document.height), 'Invert selection');
    },
    featherActiveSelection: (radius) => {
      const selection = get().document?.selection;

      if (selection) {
        get().setSelectionDirect(featherSelection(selection, radius, true), 'Feather selection');
      }
    },
    growActiveSelection: (radius) => {
      const selection = get().document?.selection;

      if (selection) {
        get().setSelectionDirect(growSelection(selection, radius), 'Grow selection');
      }
    },
    shrinkActiveSelection: (radius) => {
      const selection = get().document?.selection;

      if (selection) {
        get().setSelectionDirect(shrinkSelection(selection, radius, true), 'Shrink selection');
      }
    },
    borderActiveSelection: (radius) => {
      const selection = get().document?.selection;

      if (selection) {
        get().setSelectionDirect(borderSelection(selection, radius, true), 'Border selection');
      }
    },
    undo: () => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      sanitizeTombstonedHistory();
      const historyBefore = get().history;
      const documentReplacementEpochBefore = documentReplacementEpoch;
      const result = undoCommand(historyBefore);

      if (!result.command) {
        return;
      }
      if (tombstonedHistoryCommands.has(result.command)) {
        // A hostile synchronous subscriber can reinsert a tombstoned command
        // during the observable sanitization publish. Selection itself is the
        // authority boundary: never invoke a freed closure.
        sanitizeTombstonedHistory();
        return;
      }

      const witness = completedDocumentCommandWitnesses.get(result.command);
      const resourceWitness = completedResourceCommandWitnesses.get(result.command);
      activeHistoryTransaction = result.command;
      historyCommandsInFlight.add(result.command);
      let reconciled = false;
      try {
        try {
          result.command.undo();
        } catch (error) {
          // A subscriber can throw after publication and may synchronously add
          // a follow-up command. The inverse is already applied: move this
          // command out of every live undo stack without replaying it.
          const expectedDocument = witness?.before ?? resourceWitness?.undoDocument;
          const current = get().history;
          const resourcePublicationObserved = resourceWitness?.undoDocument !== null;
          if (!expectedDocument || (!resourcePublicationObserved && get().document !== expectedDocument)) throw error;
          if (current !== historyBefore && historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const undoStack = current.undoStack.filter((command) => command !== result.command);
            const redoStack = [...current.redoStack.filter((command) => command !== result.command), result.command];
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, command) => total + (command.memoryBytes ?? 0), 0),
            };
            try {
              set({ history: reconciledHistory, dirty: get().document !== null });
            } catch (publicationError) {
              if (get().history !== reconciledHistory
                || (!resourcePublicationObserved && get().document !== expectedDocument)) throw publicationError;
            }
            reconciled = true;
          } else if (current !== historyBefore) {
            // An explicit Clear History detached the timeline; never recreate
            // the just-inverted command from stale history.
            reconciled = true;
          } else {
            // Same-history subscriber failure: ordinary result publication below
            // completes the single undo transition.
          }
        }
        if (!reconciled && get().history !== historyBefore) {
          // A subscriber is allowed to return normally after publishing a
          // follow-up. The same reconciliation is required; otherwise the
          // stale `result.history` below silently erases that follow-up.
          const current = get().history;
          if (historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const undoStack = current.undoStack.filter((command) => command !== result.command);
            const redoStack = [...current.redoStack.filter((command) => command !== result.command), result.command];
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, command) => total + (command.memoryBytes ?? 0), 0),
            };
            set({ history: reconciledHistory, dirty: get().document !== null });
          }
          reconciled = true;
        }
        if (!reconciled) {
          try {
            set({ history: result.history, dirty: get().document !== null });
          } catch (error) {
            const expectedDocument = witness?.before ?? resourceWitness?.undoDocument;
            if (!expectedDocument || get().history !== result.history || get().document !== expectedDocument) throw error;
          }
        }
      } finally {
        historyCommandsInFlight.delete(result.command);
        const current = get().history;
        if (!current.undoStack.includes(result.command) && !current.redoStack.includes(result.command)) {
          try {
            disposeCommandsThatRemainDetached([result.command]);
          } catch {
            publishHistoryCleanupWarning();
          }
        }
        activeHistoryTransaction = null;
      }
    },
    redo: () => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      sanitizeTombstonedHistory();
      const historyBefore = get().history;
      const documentReplacementEpochBefore = documentReplacementEpoch;
      const result = redoCommand(historyBefore);

      if (!result.command) {
        return;
      }
      if (tombstonedHistoryCommands.has(result.command)) {
        sanitizeTombstonedHistory();
        return;
      }

      const witness = completedDocumentCommandWitnesses.get(result.command);
      const resourceWitness = completedResourceCommandWitnesses.get(result.command);
      activeHistoryTransaction = result.command;
      historyCommandsInFlight.add(result.command);
      let reconciled = false;
      try {
        try {
          result.command.do();
        } catch (error) {
          const expectedDocument = witness?.after ?? resourceWitness?.redoDocument;
          const current = get().history;
          const resourcePublicationObserved = resourceWitness?.redoDocument !== null;
          if (!expectedDocument || (!resourcePublicationObserved && get().document !== expectedDocument)) throw error;
          if (current !== historyBefore && historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            // Reinsert the already-reapplied command immediately after the
            // pre-redo past, so a subscriber follow-up remains the latest undo.
            const suffix = current.undoStack.filter((command) => !historyBefore.undoStack.includes(command) && command !== result.command);
            const undoStack = [...historyBefore.undoStack, result.command, ...suffix];
            const redoStack = current.redoStack.filter((command) => command !== result.command);
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, command) => total + (command.memoryBytes ?? 0), 0),
            };
            try {
              set({ history: reconciledHistory, dirty: get().document !== null });
            } catch (publicationError) {
              if (get().history !== reconciledHistory
                || (!resourcePublicationObserved && get().document !== expectedDocument)) throw publicationError;
            }
            reconciled = true;
          } else if (current !== historyBefore) {
            reconciled = true;
          }
        }
        if (!reconciled && get().history !== historyBefore) {
          const current = get().history;
          if (historyContainsFollowUp(current, historyBefore, documentReplacementEpochBefore)) {
            const suffix = current.undoStack.filter((command) => !historyBefore.undoStack.includes(command) && command !== result.command);
            const undoStack = [...historyBefore.undoStack, result.command, ...suffix];
            const redoStack = current.redoStack.filter((command) => command !== result.command);
            const reconciledHistory = {
              ...current,
              undoStack,
              redoStack,
              estimatedMemoryBytes: [...undoStack, ...redoStack].reduce((total, command) => total + (command.memoryBytes ?? 0), 0),
            };
            set({ history: reconciledHistory, dirty: get().document !== null });
          }
          reconciled = true;
        }
        if (!reconciled) {
          try {
            set({ history: result.history, dirty: get().document !== null });
          } catch (error) {
            const expectedDocument = witness?.after ?? resourceWitness?.redoDocument;
            if (!expectedDocument || get().history !== result.history || get().document !== expectedDocument) throw error;
          }
        }
      } finally {
        historyCommandsInFlight.delete(result.command);
        const current = get().history;
        if (!current.undoStack.includes(result.command) && !current.redoStack.includes(result.command)) {
          try {
            disposeCommandsThatRemainDetached([result.command]);
          } catch {
            publishHistoryCleanupWarning();
          }
        }
        // Redo can push the far end of the undo stack past the depth/memory
        // bound. Those commands were previously discarded without their
        // disposers running; release them here, after publication, so the
        // helper's re-check sees the timeline they were detached from.
        if (result.retiredCommands.length > 0) {
          try {
            disposeCommandsThatRemainDetached(result.retiredCommands);
          } catch {
            publishHistoryCleanupWarning();
          }
        }
        activeHistoryTransaction = null;
      }
    },
    jumpToHistory: (entryIndex) => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      sanitizeTombstonedHistory();
      const targetUndoLength = Math.max(0, entryIndex + 1);
      // Route every step through the same publication/reconciliation boundary
      // as ordinary Undo/Redo. Holding a stale local history while command
      // closures notify subscribers can otherwise double-apply an inverse or
      // overwrite a subscriber's follow-up command at the final set().
      while (get().history.undoStack.length > targetUndoLength) {
        const before = get().history;
        get().undo();
        if (get().history === before) {
          break;
        }
      }

      while (get().history.undoStack.length < targetUndoLength) {
        const before = get().history;
        get().redo();
        if (get().history === before) {
          break;
        }
      }
    },
    clearHistory: () => {
      assertHistoryTransactionIdle();
      assertDocumentMutationAllowed();
      activeHistoryTransaction = historyTransactionSentinel;
      try {
      const history = get().history;
      get().historyThumbnailCache.clear();
      // Detach first. A throwing GPU disposer must never leave timeline entries
      // installed after their resources have been released.
      const detached = detachHistory(history);
      let publicationError: unknown = null;
      try {
        set({ history: detached, historyThumbnailCaptureTarget: null });
      } catch (error) {
        publicationError = error;
      }

      // Zustand publishes before notifying subscribers. A subscriber can throw
      // after detachment (or publish a later command). Dispose only commands
      // that are still detached from the current timeline, so that an unusual
      // reentrant restoration cannot free a command it made reachable again.
      let cleanupError: unknown = null;
      try {
        disposeCommandsThatRemainDetached([...history.undoStack, ...history.redoStack]);
      } catch (error) {
        cleanupError = error;
      }

      if (publicationError && cleanupError) {
        throw new CleanupAggregateError([publicationError, cleanupError], 'History was cleared, but notification and cleanup both failed.');
      }
      if (publicationError) {
        throw publicationError;
      }
      if (cleanupError) {
        throw cleanupError;
      }
      } finally {
        activeHistoryTransaction = null;
      }
    },
    dismissHistoryMemoryWarning: () => {
      assertIsolationWorkspaceAllowed();
      set((state) => (state.historyMemoryWarning ? { historyMemoryWarning: null } : {}));
    },
    dismissDocumentByteAdmissionWarning: () => {
      assertIsolationWorkspaceAllowed();
      set((state) => (state.documentByteAdmissionWarning ? { documentByteAdmissionWarning: null } : {}));
    },
    addLayer: (options = {}) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const parentId = parentForNewLayer(before);
      const name = options.name?.trim() || layerName(before, 'Layer');
      const fill = options.fill ?? 'transparent';
      const layer = createRasterLayer({
        name,
        width: before.width,
        height: before.height,
        parentId,
      });
      const index = insertionIndexAboveActive(before);
      const fillColor = layerFillColor(fill, get().foregroundColor, get().backgroundColor);

      // A new layer retains a document-sized RGBA16F texture; admit that growth
      // before the bridge allocates anything or history records the command.
      if (!admitDocumentGrowthOrWarn(before, insertLayer(before, layer, index))) {
        return;
      }

      runDocumentCommand(
        'Add layer',
        (document) => insertLayer(document, layer, index),
        () => {
          const bridge = get().resourceBridge;

          try {
            bridge?.createLayer(layer, fillColor);
          } catch (error) {
            // createLayer may fail after allocating the texture. Keep the
            // model/history transaction all-or-nothing by releasing its id.
            bridge?.disposeLayer(layer.id);
            throw error;
          }
        },
        () => get().resourceBridge?.disposeLayer(layer.id),
        undefined,
        undefined,
        { consumesFreshCanvas: fill !== 'transparent' },
      );
    },
    addGroup: (options = {}) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const parentId = activeLayer(before)?.parentId ?? null;
      const group = createGroupLayer({
        name: options.name?.trim() || layerName(before, 'Group'),
        width: before.width,
        height: before.height,
        parentId,
      });
      const index = insertionIndexAboveActive(before);

      runDocumentCommand('Add group', (document) => insertLayer(document, group, index));
    },
    duplicateActiveLayer: (options = {}, includeSelection = true) => {
      const beforeState = get();
      const before = beforeState.document;
      const active = before ? activeLayer(before) : null;

      if (!before || !active) {
        return;
      }

      const rootIds = operationLayerIdsForRequestedLayer(
        before,
        beforeState.selectedLayerIds,
        active.id,
        'structural',
        includeSelection,
      );
      const { clones, idMap, resourcePairs } = cloneLayerForest(
        before,
        rootIds,
        active.id,
        options.name,
      );
      const layersWithClones = insertClonesAfterSourceAnchors(before, rootIds, clones, idMap);
      const activeCloneId = idMap.get(active.id) ?? clones[0]?.id ?? null;
      const selectedCloneIds = normalizeSelectedLayerIds(
        {
          ...before,
          layers: clones,
          activeLayerId: activeCloneId,
        },
        beforeState.selectedLayerIds
          .map((layerId) => idMap.get(layerId))
          .filter((layerId): layerId is string => layerId !== undefined),
        activeCloneId,
      );

      // Every cloned raster source (and mask) is a durable GPU copy; admit the
      // whole cloned forest before the first duplicateLayer bridge call.
      if (!admitDocumentGrowthOrWarn(before, replaceLayers(before, layersWithClones, activeCloneId ?? before.activeLayerId))) {
        return;
      }

      runDocumentCommand(
        'Duplicate layer',
        (document) => {
          return replaceLayers(document, layersWithClones, activeCloneId ?? document.activeLayerId);
        },
        () => {
          const bridge = get().resourceBridge;
          const allocatedIds: string[] = [];

          try {
            for (const pair of resourcePairs) {
              // Track before the call: a WebGL upload can throw after the
              // destination texture has already been inserted into the map.
              allocatedIds.push(pair.target.id);
              bridge?.duplicateLayer(pair.sourceId, pair.target);
            }
          } catch (error) {
            for (const id of allocatedIds) {
              bridge?.disposeLayer(id);
            }

            throw error;
          }
        },
        () => {
          for (const pair of resourcePairs) {
            get().resourceBridge?.disposeLayer(pair.target.id);
          }
        },
        undefined,
        undefined,
        undefined,
        () => selectedCloneIds,
      );
    },
    deleteActiveLayer: (includeSelection = true) => {
      const beforeState = get();
      const document = beforeState.document;

      if (!document || !document.activeLayerId) {
        return;
      }

      const rootIds = operationLayerIdsForRequestedLayer(
        document,
        beforeState.selectedLayerIds,
        document.activeLayerId,
        'structural',
        includeSelection,
      );
      const deletedIds = expandedLayerTreeIds(document, rootIds);
      const deletedLayers = document.layers.filter((layer) => deletedIds.has(layer.id));
      const effectIds = deletedLayers.flatMap((layer) => layer.effects.map((effect) => effect.id));
      const resourceBackups = deletedLayers
        .filter((layer) => layer.type === 'raster' || layer.hasMask)
        .map((layer) => ({
          layer,
          layerBackup: layer.type === 'raster' ? createId('delete-layer-backup') : null,
          maskBackup: layer.hasMask ? createId('delete-mask-backup') : null,
        }));
      let backupsCaptured = false;

      runDocumentCommand(
        'Delete layer',
        (current) => removeLayerForest(current, rootIds),
        () => {
          if (!backupsCaptured) {
            for (const backup of resourceBackups) {
              if (backup.layerBackup) {
                get().resourceBridge?.copyLayer(backup.layer.id, backup.layerBackup);
              }

              if (backup.maskBackup) {
                get().resourceBridge?.copyMask(backup.layer.id, backup.maskBackup);
              }
            }

            backupsCaptured = true;
          }

          for (const layerId of deletedIds) {
            get().resourceBridge?.disposeLayer(layerId);
          }

          get().resourceBridge?.invalidateEffectCaches(effectIds);
        },
        () => {
          for (const backup of resourceBackups) {
            if (backup.layerBackup) {
              get().resourceBridge?.replaceLayer(backup.layerBackup, backup.layer.id);
            } else if (backup.maskBackup) {
              // Non-raster masks live beside a dummy source texture. Recreate
              // that owner entry before copying the retained mask back.
              get().resourceBridge?.createMask(backup.layer, 1);
            }

            if (backup.maskBackup) {
              get().resourceBridge?.replaceMask(backup.maskBackup, backup.layer.id);
            }
          }
        },
        resourceBackups.flatMap((backup) => [backup.layerBackup, backup.maskBackup].filter(Boolean) as string[]),
        resourceBackups.reduce((sum, backup) => {
          const sourceSize = layerSourceSize(backup.layer);
          const retainedTextures = Number(backup.layerBackup !== null) + Number(backup.maskBackup !== null);
          return sum + sourceSize.w * sourceSize.h * 8 * retainedTextures;
        }, 0),
        undefined,
        (_before, _after, selectedLayerIds) => selectedLayerIds.filter((layerId) => !deletedIds.has(layerId)),
      );
    },
    moveActiveLayer: (direction) => {
      const document = get().document;

      if (!document || !document.activeLayerId) {
        return;
      }

      runDocumentCommand(direction > 0 ? 'Move layer up' : 'Move layer down', (current) =>
        moveLayerOneStep(current, document.activeLayerId ?? '', direction),
      );
    },
    moveActiveLayerToBoundary: (direction) => {
      const document = get().document;

      if (!document || !document.activeLayerId) {
        return;
      }

      runDocumentCommand(direction > 0 ? 'Move layer to top' : 'Move layer to bottom', (current) =>
        moveLayerToSiblingBoundary(current, document.activeLayerId ?? '', direction),
      );
    },
    reorderLayer: (layerId, targetId, position) => {
      runDocumentCommand('Reorder layer', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'structural',
        );
        return reorderLayerSet(document, layerIds, targetId, position);
      });
    },
    setLayerVisibility: (layerId, visible, includeSelection = true) => {
      runDocumentCommand(visible ? 'Show layer' : 'Hide layer', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        );
        return updateLayerSet(document, layerIds, (layer) => (
          layer.visible === visible ? layer : { ...layer, visible }
        ));
      });
    },
    isolateLayerVisibility: (layerId) => {
      runDocumentCommand('Show only layer', (document) => isolateLayerVisibilityInDocument(document, layerId));
    },
    showAllLayers: () => {
      runDocumentCommand('Show all layers', (document) =>
        document.layers.every((layer) => layer.visible)
          ? document
          : replaceLayers(
            document,
            document.layers.map((layer) => ({ ...layer, visible: true })),
            document.activeLayerId,
          ),
      );
    },
    setLayerLocked: (layerId, locked, includeSelection = true) => {
      runDocumentCommand(locked ? 'Lock layer' : 'Unlock layer', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        );
        return updateLayerSet(document, layerIds, (layer) => (
          layer.locked === locked ? layer : { ...layer, locked }
        ));
      });
    },
    setLayerName: (layerId, name) => {
      const trimmed = name.trim();
      const document = get().document;
      const layer = document?.layers.find((candidate) => candidate.id === layerId);

      if (!trimmed || !layer || layer.name === trimmed) {
        return;
      }

      runDocumentCommand('Rename layer', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, name: trimmed })),
      );
    },
    setLayerColorLabel: (layerId, colorLabel) => {
      runDocumentCommand('Set layer color label', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.colorLabel === colorLabel) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, colorLabel }));
      });
    },
    setLayerOffset: (layerId, offset) => {
      if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
        return;
      }

      const nextOffset = {
        x: Math.round(offset.x),
        y: Math.round(offset.y),
      };

      runDocumentCommand('Move layer', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.type !== 'raster' || layer.locked || layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layerId, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    alignLayer: (layerId, kind, target = 'canvas') => {
      const label = target === 'selection' ? SELECTION_LAYER_ALIGN_LABELS[kind] : LAYER_ALIGN_LABELS[kind];

      runDocumentCommand(label, (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = alignedLayerOffset(layer, bounds, kind);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    snapLayerToAnchor: (layerId, anchor, target = 'canvas') => {
      runDocumentCommand(layerAnchorLabel(anchor, target), (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = anchoredLayerOffset(layer, bounds, anchor);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    centerLayer: (layerId, target = 'canvas') => {
      runDocumentCommand(LAYER_CENTER_LABELS[target], (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
        const bounds = layerAlignTargetBounds(document, target);

        if (!layer || layer.type !== 'raster' || layer.locked || !bounds || layer.size.w <= 0 || layer.size.h <= 0) {
          return document;
        }

        const nextOffset = centeredLayerOffset(layer, bounds);
        if (layer.offset.x === nextOffset.x && layer.offset.y === nextOffset.y) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => layerMovedToOffset(current, nextOffset));
      });
    },
    resetLayerTransform: (layerId) => {
      runDocumentCommand('Reset layer transform', (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;

        if (!layer || layer.type !== 'raster' || layer.locked) {
          return document;
        }

        const sourceSize = layerSourceSize(layer);

        if (
          layer.quad === undefined &&
          layer.offset.x === 0 &&
          layer.offset.y === 0 &&
          Math.abs(layer.rotation) < 1e-6 &&
          layer.size.w === sourceSize.w &&
          layer.size.h === sourceSize.h
        ) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => {
          // Reset clears the perspective quad too (ADR 0012): it is part of the
          // layer's transform, and leaving it would make Reset a partial no-op.
          const { quad: _quad, ...rest } = current;

          return {
            ...rest,
            offset: { x: 0, y: 0 },
            rotation: 0,
            size: { ...layerSourceSize(current) },
          };
        });
      });
    },
    flipLayer: (layerId, axis) => {
      const document = get().document;
      const bridge = get().resourceBridge;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = document && targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;

      if (!document || !bridge || !layer || layer.type !== 'raster' || layer.locked) {
        return;
      }

      const horizontal = axis === 'horizontal';
      const vertical = axis === 'vertical';
      const label = horizontal ? 'Flip Layer Horizontal' : 'Flip Layer Vertical';
      const runFlip = () => get().resourceBridge?.flipLayer(layer.id, horizontal, vertical);

      bridge.flipLayer(layer.id, horizontal, vertical);
      pushCompletedCommand({
        label,
        do: () => {
          runFlip();
          bumpCurrentDocument();
        },
        undo: () => {
          runFlip();
          bumpCurrentDocument();
        },
      });
    },
    fitLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = document && targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !layer || layer.type !== 'raster' || layer.text || layer.locked || !bounds) {
        return;
      }

      const fitted = fittedLayerRect(layer, bounds);

      if (!fitted) {
        return;
      }

      if (
        layer.offset.x === fitted.offset.x &&
        layer.offset.y === fitted.offset.y &&
        layer.size.w === fitted.size.w &&
        layer.size.h === fitted.size.h
      ) {
        return;
      }

      runDocumentCommand(LAYER_FIT_LABELS[target], (current) => updateLayer(current, layer.id, (candidate) => ({
        ...layerMovedToOffset(candidate, fitted.offset),
        size: fitted.size,
      })));
    },
    fillLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = document && targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !layer || layer.type !== 'raster' || layer.text || layer.locked || !bounds) {
        return;
      }

      const filled = filledLayerRect(layer, bounds);

      if (!filled) {
        return;
      }

      if (
        layer.offset.x === filled.offset.x &&
        layer.offset.y === filled.offset.y &&
        layer.size.w === filled.size.w &&
        layer.size.h === filled.size.h
      ) {
        return;
      }

      runDocumentCommand(LAYER_FILL_LABELS[target], (current) => updateLayer(current, layer.id, (candidate) => ({
        ...layerMovedToOffset(candidate, filled.offset),
        size: filled.size,
      })));
    },
    cropLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const bridge = get().resourceBridge;
      const targetId = layerId ?? document?.activeLayerId ?? undefined;
      const layer = document && targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;
      const bounds = document ? layerAlignTargetBounds(document, target) : null;

      if (!document || !bridge || !layer || layer.type !== 'raster' || layer.text || layer.locked || !bounds) {
        return;
      }

      const cropped = croppedLayerRect(layer, bounds);

      if (!cropped) {
        return;
      }

      if (
        layer.offset.x === cropped.offset.x &&
        layer.offset.y === cropped.offset.y &&
        layer.size.w === cropped.size.w &&
        layer.size.h === cropped.size.h &&
        layer.sourceSize.w === cropped.sourceSize.w &&
        layer.sourceSize.h === cropped.sourceSize.h &&
        Math.abs(cropped.sourceRect.x) < 1e-6 &&
        Math.abs(cropped.sourceRect.y) < 1e-6 &&
        Math.abs(cropped.sourceRect.w - layer.sourceSize.w) < 1e-6 &&
        Math.abs(cropped.sourceRect.h - layer.sourceSize.h) < 1e-6
      ) {
        return;
      }

      const layerBackup = createId('crop-layer-backup');
      const maskBackup = layer.hasMask ? createId('crop-mask-backup') : null;
      bridge.copyLayer(layer.id, layerBackup);

      if (maskBackup) {
        bridge.copyMask(layer.id, maskBackup);
      }

      const before = document;
      const after = updateLayer(document, layer.id, (current) => ({
        ...current,
        offset: cropped.offset,
        sourceSize: cropped.sourceSize,
        size: cropped.size,
      }));
      const redo = () => {
        const currentBridge = get().resourceBridge;

        if (!currentBridge) {
          return;
        }

        currentBridge.replaceLayer(layerBackup, layer.id);
        currentBridge.resampleDrawable(layer.id, 'layer', cropped.sourceRect, cropped.sourceSize.w, cropped.sourceSize.h);

        if (maskBackup) {
          currentBridge.replaceMask(maskBackup, layer.id);
          currentBridge.resampleDrawable(layer.id, 'mask', cropped.sourceRect, cropped.sourceSize.w, cropped.sourceSize.h);
        }
      };
      const undo = () => {
        const currentBridge = get().resourceBridge;

        if (!currentBridge) {
          return;
        }

        currentBridge.replaceLayer(layerBackup, layer.id);

        if (maskBackup) {
          currentBridge.replaceMask(maskBackup, layer.id);
        }
      };

      executeCommand({
        label: LAYER_CROP_LABELS[target],
        do: () => {
          redo();
          setDocumentFromCommand(after);
        },
        undo: () => {
          undo();
          setDocumentFromCommand(before);
        },
        dispose: disposeBackups(maskBackup ? [layerBackup, maskBackup] : [layerBackup]),
        memoryBytes: layer.sourceSize.w * layer.sourceSize.h * 8 * (maskBackup ? 2 : 1),
      });
    },
    rotateLayerByDegrees: (layerId, degrees) => {
      if (!Number.isFinite(degrees) || Math.abs(degrees) < 1e-6) {
        return;
      }

      const delta = degrees * DEG_TO_RAD;
      runDocumentCommand(layerRotateCommandLabel(degrees), (document) => {
        const targetId = layerId ?? document.activeLayerId ?? undefined;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;

        if (!layer || layer.type !== 'raster' || layer.locked) {
          return document;
        }

        const currentRotation = Number.isFinite(layer.rotation) ? layer.rotation : 0;
        return updateLayer(document, layer.id, (current) => ({ ...current, rotation: currentRotation + delta }));
      });
    },
    setLayerRotation: (layerId, rotation) => {
      if (!Number.isFinite(rotation)) {
        return;
      }

      runDocumentCommand('Rotate layer', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.type !== 'raster' || layer.locked || Math.abs(layer.rotation - rotation) < 1e-6) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, rotation }));
      });
    },
    setLayerOpacity: (layerId, opacity) => {
      const nextOpacity = Math.min(1, Math.max(0, opacity));
      runDocumentCommand('Change layer opacity', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
        );
        return updateLayerSet(document, layerIds, (layer) => (
          layer.opacity === nextOpacity ? layer : { ...layer, opacity: nextOpacity }
        ));
      });
    },
    beginLayerOpacityChange: (layerId) => {
      assertDocumentMutationAllowed();
      const state = get();
      const document = state.document;

      if (!document) {
        return;
      }

      const layerIds = operationLayerIdsForRequestedLayer(
        document,
        state.selectedLayerIds,
        layerId,
        'property',
      );
      set({
        opacityDraft: {
          requestedLayerId: layerId,
          layerIds,
          before: document,
          beforeSelectedLayerIds: normalizeSelectedLayerIds(document, state.selectedLayerIds),
        },
      });
    },
    previewLayerOpacity: (layerId, opacity) => {
      assertDocumentMutationAllowed();
      const nextOpacity = Math.min(1, Math.max(0, opacity));
      set((state) => {
        if (!state.document) return state;
        const matchingDraft = state.opacityDraft?.requestedLayerId === layerId
          ? state.opacityDraft
          : null;
        const layerIds = matchingDraft?.layerIds
          ?? operationLayerIdsForRequestedLayer(
            state.document,
            state.selectedLayerIds,
            layerId,
            'property',
          );
        const opacityDraft = matchingDraft ?? {
          requestedLayerId: layerId,
          layerIds,
          before: state.document,
          beforeSelectedLayerIds: normalizeSelectedLayerIds(state.document, state.selectedLayerIds),
        };
        const preview = updateLayerSet(state.document, layerIds, (layer) => (
          layer.opacity === nextOpacity ? layer : { ...layer, opacity: nextOpacity }
        ));
        recordIsolationDocument(state, undefined, preview);
        return {
          ...setDocumentForLayerMutation(preview, state),
          opacityDraft,
        };
      });
    },
    commitLayerOpacityChange: (layerId) => {
      assertDocumentMutationAllowed();
      const draft = get().opacityDraft;
      const after = get().document;

      if (!draft || draft.requestedLayerId !== layerId || !after) {
        set({ opacityDraft: null });
        return;
      }

      const changed = draft.layerIds.some((targetId) => (
        draft.before.layers.find((layer) => layer.id === targetId)?.opacity
        !== after.layers.find((layer) => layer.id === targetId)?.opacity
      ));
      const afterSelectedLayerIds = normalizeSelectedLayerIds(after, get().selectedLayerIds);
      set((state) => {
        recordIsolationDocument(state, undefined, state.document);
        return { opacityDraft: null };
      });

      if (!changed) {
        return;
      }

      executeCommand({
        label: 'Change layer opacity',
        do: () => setDocumentFromCommand(after, undefined, afterSelectedLayerIds),
        undo: () => setDocumentFromCommand(draft.before, undefined, draft.beforeSelectedLayerIds),
      });
    },
    setLayerBlendMode: (layerId, blendMode, includeSelection = true) => {
      runDocumentCommand('Change blend mode', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        );
        const targets = document.layers.filter((layer) => layerIds.includes(layer.id));

        if (
          targets.length === 0
          || targets.some((layer) => layer.type === 'adjustment')
          || (blendMode === 'pass-through' && targets.some((layer) => layer.type !== 'group'))
        ) {
          return document;
        }

        return updateLayerSet(document, layerIds, (layer) => (
          layer.blendMode === blendMode
            ? layer
            : { ...layer, blendMode }
        ));
      });
    },
    setLayerBlendIf: (layerId, blendIf, options) => {
      const next = normalizeBlendIf(blendIf);
      runDocumentCommand(
        'Change Blend If',
        (document) => {
          const layerIds = operationLayerIdsForRequestedLayer(
            document,
            get().selectedLayerIds,
            layerId,
            'property',
          );
          return updateLayerSet(document, layerIds, (layer) => {
            // A fully open Blend If is the absence of the property, not a value: dropping the key
            // keeps an untouched layer byte-identical to one that never carried it.
            if (isDefaultBlendIf(next)) {
              if (!layer.blendIf) {
                return layer;
              }

              const { blendIf: _blendIf, ...rest } = layer;
              return rest;
            }

            return { ...layer, blendIf: next };
          });
        },
        undefined,
        undefined,
        undefined,
        undefined,
        options?.coalesceKey
          ? { coalesceKey: options.coalesceKey, undoDocument: options.undoDocument }
          : undefined,
      );
    },
    convertToSmartObject: (layerId) => {
      runDocumentCommand('Convert to Smart Object', (document) => {
        const targetId = layerId ?? document.activeLayerId;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;

        if (!layer || layer.type !== 'raster' || layer.locked || layer.smartObject) {
          return document;
        }

        if (layer.text || layer.vector) {
          // Those layers already re-rasterize from a sidecar on every edit, so they are protected
          // from destructive paint by a different mechanism. Two markers would fight.
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          smartObject: createSmartObjectContent(current.sourceProvenance?.original.name ?? current.name),
        }));
      });
    },
    rasterizeSmartObject: (layerId) => {
      runDocumentCommand('Rasterize Smart Object', (document) => {
        const targetId = layerId ?? document.activeLayerId;
        const layer = targetId ? document.layers.find((candidate) => candidate.id === targetId) ?? null : null;

        if (!layer || !layer.smartObject || layer.locked) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => {
          // Detach the marker only. The pixels on the texture already are the contents, so undo
          // restoring the marker needs no re-render — the same argument `rasterizeVectorLayer` makes.
          const { smartObject: _smartObject, ...rest } = current;
          return rest;
        });
      });
    },
    setLayerClipToBelow: (layerId, clipToBelow) => {
      runDocumentCommand(clipToBelow ? 'Create clipping mask' : 'Release clipping mask', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (
          !layer
          || layer.clipToBelow === clipToBelow
          || (clipToBelow && !canLayerClipToBelow(document.layers, layerId))
        ) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({
          ...current,
          adjustmentScope: current.type === 'adjustment'
            ? clipToBelow ? 'clipping-base' : 'backdrop'
            : 'backdrop',
          clipToBelow,
        }));
      });
    },
    setAdjustmentScope: (layerId, scope) => {
      runDocumentCommand('Set adjustment scope', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.type !== 'adjustment') {
          return document;
        }

        const parentIsGroup = Boolean(
          layer.parentId
          && document.layers.some((candidate) => candidate.id === layer.parentId && candidate.type === 'group'),
        );
        const scopeAvailable = scope === 'backdrop'
          || (scope === 'group' && parentIsGroup)
          || (scope === 'clipping-base' && canLayerClipToBelow(document.layers, layerId));
        const clipToBelow = scope === 'clipping-base';

        if (!scopeAvailable || (layer.adjustmentScope === scope && layer.clipToBelow === clipToBelow)) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({
          ...current,
          adjustmentScope: scope,
          clipToBelow,
        }));
      });
    },
    selectEffect: (nodeId) => {
      assertDocumentMutationAllowed();
      set((state) => ({
        effectSoloTarget: state.effectSoloTarget?.nodeId === nodeId ? state.effectSoloTarget : null,
        selectedEffectId: nodeId,
      }));
    },
    addEffectToActiveLayer: (type) => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;

      if (!before || !layer || layer.type === 'group') {
        return;
      }

      const node = createAdjustmentNode(type);
      const label = getOpDefinition(type).label;
      const after = updateLayer(before, layer.id, (current) => ({
        ...current,
        effects: [...current.effects, node],
      }));

      executeCommand({
        label: 'Add ' + label,
        do: () => {
          setDocumentFromCommand(after);
          set({ effectSoloTarget: null, selectedEffectId: node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      });
    },
    addLutEffect: (asset, expected) => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;
      if (!before || before.id !== expected.documentId || before.revision !== expected.revision || !layer || layer.id !== expected.layerId || layer.type === 'group') return false;
      const canonical = lutAssetForDigest(before.lutAssets, asset.digest) ?? asset;
      const node = createAdjustmentNode('3d-lut');
      node.params.assetId = canonical.id;
      node.params.digest = canonical.digest;
      const withAsset = withLutAsset(before, asset);
      const after = updateLayer(withAsset, layer.id, (current) => ({ ...current, effects: [...current.effects, node] }));
      executeCommand({
        label: 'Import 3D LUT',
        do: () => { setDocumentFromCommand(after); set({ selectedEffectId: node.id, effectSoloTarget: null }); },
        undo: () => { setDocumentFromCommand(before); set({ selectedEffectId: null, effectSoloTarget: null }); },
        memoryBytes: canonical === asset ? lutAssetByteLength(asset) : 0,
      });
      return true;
    },
    applyPresetDefinition: (preset, options) => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;

      if (!before || !layer || layer.type === 'group' || preset.nodes.length === 0) {
        return;
      }

      // Clone at this boundary so an immutable durable job can never share a
      // mutable object with UI or storage state after it was reviewed.
      const captured = JSON.parse(JSON.stringify(preset)) as OpPreset;
      const nodes = instantiateOpPresetNodes(
        captured,
        opPresetInstanceKey(before.id, before.revision, layer.id, captured.id),
      );
      if (nodes.length === 0) return;

      const after = updateLayer(before, layer.id, (current) => ({
        ...current,
        effects: [...current.effects, ...nodes],
      }));
      const lastId = nodes[nodes.length - 1]?.id ?? null;
      executeCommand({
        label: 'Apply ' + captured.label,
        do: () => {
          setDocumentFromCommand(after, options?.isolationToken);
          set({ effectSoloTarget: null, selectedEffectId: lastId });
        },
        undo: () => {
          setDocumentFromCommand(before, options?.isolationToken);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      }, options);
    },
    applyAutoLevels: () => {
      buildAutoNode('Auto Levels', (histogram) => {
        const node = createAdjustmentNode('levels');
        node.params = { ...node.params, levels: autoLevelsMap(histogram) };
        return node;
      });
    },
    applyAutoColor: () => {
      buildAutoNode('Auto Color', (histogram) => {
        const node = createAdjustmentNode('levels');
        node.params = { ...node.params, levels: autoColorMap(histogram) };
        return node;
      });
    },
    applyAutoContrast: () => {
      buildAutoNode('Auto Contrast', (histogram) => {
        const node = createAdjustmentNode('levels');
        node.params = { ...node.params, levels: autoContrastMap(histogram) };
        return node;
      });
    },
    applyAutoWhiteBalance: () => {
      buildAutoNode('Auto White Balance', (histogram) => {
        const node = createAdjustmentNode('channel-mixer');
        const gains = autoWhiteBalanceGains(histogram);
        node.params = { ...node.params, rr: gains.rr, gg: gains.gg, bb: gains.bb };
        return node;
      });
    },
    flipDocument: (axis) => {
      const horizontal = axis === 'horizontal';
      const flipResources = (target: Document) => {
        for (const layer of target.layers) {
          if (layer.type !== 'group') {
            get().resourceBridge?.flipLayer(layer.id, horizontal, !horizontal);
          }
        }
      };

      runDocumentCommand(
        horizontal ? 'Flip Horizontal' : 'Flip Vertical',
        (document) => ({
          ...document,
          guides: flipGuides(document.guides, axis, { width: document.width, height: document.height }),
          layoutFrames: flipLayoutFrames(document.layoutFrames, axis, { w: document.width, h: document.height }),
          layers: document.layers.map((layer) => ({
            ...layer,
            offset: horizontal
              ? { ...layer.offset, x: document.width - layer.offset.x - layer.size.w }
              : { ...layer.offset, y: document.height - layer.offset.y - layer.size.h },
            rotation: -layer.rotation,
          })),
        }),
        (before) => flipResources(before),
        (before) => flipResources(before),
      );
    },
    rotateDocument: (clockwise) => {
      const rotateResources = (target: Document, cw: boolean) => {
        for (const layer of target.layers) {
          if (layer.type !== 'group') {
            get().resourceBridge?.rotateLayer(layer.id, cw);
          }
        }
      };

      runDocumentCommand(
        clockwise ? 'Rotate 90° CW' : 'Rotate 90° CCW',
        (document) => ({
          ...document,
          width: document.height,
          height: document.width,
          guides: rotateGuides90(document.guides, clockwise, { width: document.width, height: document.height }),
          layoutFrames: rotateLayoutFrames90(document.layoutFrames, clockwise, { w: document.width, h: document.height }),
          layers: document.layers.map((layer) => ({
            ...layer,
            sourceSize: { w: layer.sourceSize.h, h: layer.sourceSize.w },
            size: { w: layer.size.h, h: layer.size.w },
            offset: clockwise
              ? { x: document.height - layer.offset.y - layer.size.h, y: layer.offset.x }
              : { x: layer.offset.y, y: document.width - layer.offset.x - layer.size.w },
          })),
        }),
        (before) => rotateResources(before, clockwise),
        (before) => rotateResources(before, !clockwise),
      );
    },
    addLayerStyle: (type) => {
      const style = createLayerStyle(type);
      runDocumentCommand('Add layer style', (document) => {
        const layer = activeLayer(document);

        if (!layer || layer.type === 'group') {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: [...current.styles, style] }));
      });
    },
    toggleLayerStyle: (styleId) => {
      runDocumentCommand('Toggle layer style', (document) => {
        const layer = activeLayer(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          styles: current.styles.map((style) => (style.id === styleId ? { ...style, enabled: !style.enabled } : style)),
        }));
      });
    },
    duplicateLayerStyle: (styleId) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const duplicated = duplicateLayerStyleInActiveLayer(before, styleId);

      if (!duplicated) {
        return;
      }

      executeCommand({
        label: 'Duplicate ' + LAYER_STYLE_LABELS[duplicated.style.type],
        do: () => setDocumentFromCommand(duplicated.document),
        undo: () => setDocumentFromCommand(before),
      });
    },
    setLayerStylesEnabled: (layerId, enabled) => {
      runDocumentCommand(
        enabled ? 'Enable layer effects' : 'Bypass layer effects',
        (document) => setLayerStylesEnabledValue(document, layerId, enabled),
      );
    },
    reorderLayerStyle: (layerId, styleId, targetStyleId, position) => {
      runDocumentCommand('Reorder layer effect', (document) =>
        reorderLayerStyle(document, layerId, styleId, targetStyleId, position),
      );
    },
    setLayerStyleParam: (styleId, param, value) => {
      runDocumentCommand('Change layer style', (document) => {
        const layer = activeLayer(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          styles: current.styles.map((style) => (style.id === styleId ? { ...style, params: { ...style.params, [param]: value } } : style)),
        }));
      });
    },
    resetLayerStyleParams: (layerId, styleId) => {
      const document = get().document;
      const style = document
        ? document.layers.find((layer) => layer.id === layerId)?.styles.find((candidate) => candidate.id === styleId) ?? null
        : null;
      const label = style ? 'Reset ' + LAYER_STYLE_LABELS[style.type] : 'Reset layer style';
      runDocumentCommand(label, (doc) => resetLayerStyleParamsValue(doc, layerId, styleId));
    },
    deleteLayerStyle: (styleId) => {
      runDocumentCommand('Delete layer style', (document) => {
        const layer = activeLayer(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: current.styles.filter((style) => style.id !== styleId) }));
      });
    },
    addTextLayer: (request, mutationOptions) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const options = textLayerRequest(request);
      const baseText = createTextContent(before.width, before.height);
      const position = options.position;
      // Whitespace is significant in reviewed automation text. Trim only to
      // determine whether the supplied value is blank; otherwise retain the
      // exact string that was approved (including line endings).
      const content = options.content?.trim() ? options.content : baseText.content;
      const fontFamily = options.fontFamily?.trim() || baseText.fontFamily;
      const fontSize = clampFiniteNumber(options.fontSize, baseText.fontSize, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const letterSpacing = clampFiniteNumber(options.letterSpacing, baseText.letterSpacing, MIN_TEXT_LETTER_SPACING, MAX_TEXT_LETTER_SPACING, 10);
      const lineHeight = clampFiniteNumber(options.lineHeight, baseText.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100);
      const color = normalizeHexColor(options.color ?? '') ?? baseText.color;
      const align = options.align ?? baseText.align;
      const bold = typeof options.bold === 'boolean' ? options.bold : baseText.bold;
      const fontWeight = clampFiniteNumber(options.fontWeight, baseText.fontWeight ?? (bold ? 700 : 400), 1, 1000);
      const fontStretch = clampFiniteNumber(options.fontStretch, baseText.fontStretch ?? 100, 50, 200);
      const italic = typeof options.italic === 'boolean' ? options.italic : baseText.italic;
      const boxWidth = options.boxWidth === undefined ? undefined : clampFiniteNumber(options.boxWidth, before.width, 1, before.width);
      const boxHeight = options.boxHeight === undefined ? undefined : clampFiniteNumber(options.boxHeight, before.height, 1, before.height);
      const overflow = options.overflow === 'clip' || options.overflow === 'auto-fit' || options.overflow === 'visible'
        ? options.overflow
        : baseText.overflow;
      const text = position
        ? {
            ...baseText,
            align,
            bold,
            content,
            color,
            fontFamily,
            fontSize,
            fontWeight,
            fontStretch,
            italic,
            letterSpacing,
            lineHeight,
            ...(boxWidth ? { boxWidth } : {}),
            ...(boxHeight ? { boxHeight } : {}),
            overflow,
            x: Math.max(0, Math.min(before.width - 1, Math.round(position.x))),
            y: Math.max(0, Math.min(before.height - 1, Math.round(position.y))),
          }
        : { ...baseText, align, bold, color, content, fontFamily, fontSize, fontWeight, fontStretch, italic, letterSpacing, lineHeight, ...(boxWidth ? { boxWidth } : {}), ...(boxHeight ? { boxHeight } : {}), overflow };
      const layer = createRasterLayer({
        name: options.name?.trim() ? options.name : layerName(before, 'Text'),
        width: before.width,
        height: before.height,
        parentId: parentForNewLayer(before),
      });
      layer.text = text;
      const index = insertionIndexAboveActive(before);

      runDocumentCommand(
        'Add text layer',
        (document) => insertLayer(document, layer, index),
        () => {
          const bridge = get().resourceBridge;

          try {
            bridge?.createLayer(layer);
            renderTextLayerPixels(layer);
          } catch (error) {
            // Text rendering is a two-stage allocation: either texture
            // creation or the initial glyph upload can fail after the layer
            // id has become resident. Keep the document/history transaction
            // all-or-nothing, just like Add Layer.
            bridge?.disposeLayer(layer.id);
            throw error;
          }
        },
        () => get().resourceBridge?.disposeLayer(layer.id),
        undefined,
        undefined,
        { ...mutationOptions, consumesFreshCanvas: true },
      );

      set({
        activeLayerId: layer.id,
        selectedLayerIds: [layer.id],
        effectSoloTarget: null,
        selectedEffectId: null,
      });
    },
    rasterizeTextLayer: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      runDocumentCommand(
        'Rasterize text layer',
        (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
          current.text && !current.locked ? { ...current, text: undefined } : current
        )),
      );
    },
    textLayerToSelection: (layerId, mode = 'replace') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.text) {
        return;
      }

      const sourceSize = layerSourceSize(layer);
      const localSelection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
      const selection = sourceSelectionToDocument(localSelection, layer, document);

      if (!selection.bounds) {
        return;
      }

      get().applySelection(selection, mode, TEXT_SELECTION_LABELS[mode]);
    },
    layerBoundsToSelection: (layerId, mode = 'replace') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer || layer.type === 'group' || layer.size.w <= 0 || layer.size.h <= 0) {
        return;
      }

      const selection = rasterizePolygon(
        layerDocumentCorners(layer),
        { width: document.width, height: document.height, antialias: true },
      );

      if (!selection.bounds) {
        return;
      }

      get().applySelection(selection, mode, LAYER_BOUNDS_SELECTION_LABELS[mode]);
    },
    centerTextLayer: (layerId, axis = 'both') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      const selection = textToSelection(layer.text, document.width, document.height);

      if (!selection.bounds) {
        return;
      }

      const patch = centeredTextPosition(layer.text, document.width, document.height, selection.bounds, axis);

      runDocumentCommand(
        TEXT_CENTER_LABELS[axis],
        (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
          current.text && !current.locked
            ? { ...current, text: normalizeTextUpdate(current.text, patch, currentDocument.width, currentDocument.height) }
            : current
        )),
        (_before, after) => {
          const nextLayer = after.layers.find((entry) => entry.id === targetId);
          if (nextLayer?.text) {
            renderTextLayerPixels(nextLayer);
          }
        },
        (beforeDoc) => {
          const previousLayer = beforeDoc.layers.find((entry) => entry.id === targetId);
          if (previousLayer?.text) {
            renderTextLayerPixels(previousLayer);
          }
        },
      );
    },
    fitTextLayerToWidth: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      const fitBounds = target === 'selection'
        ? document.selection?.bounds ?? null
        : { x: 0, y: 0, w: document.width, h: document.height };

      if (!fitBounds || fitBounds.w <= 0) {
        return;
      }

      const currentSelection = textToSelection(layer.text, document.width, document.height);

      if (!currentSelection.bounds) {
        return;
      }

      const fontSize = fittedTextFontSize(layer.text.fontSize, currentSelection.bounds.w, fitBounds.w, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const sizedText = normalizeTextUpdate(layer.text, { fontSize }, document.width, document.height);
      const sizedSelection = textToSelection(sizedText, document.width, document.height);

      if (!sizedSelection.bounds) {
        return;
      }

      const fitCenterX = fitBounds.x + fitBounds.w / 2;
      const patch = {
        ...textPositionForBoundsCenter(sizedText, sizedSelection.bounds, fitCenterX, sizedText.y, 'horizontal'),
        fontSize,
      };

      runDocumentCommand(
        TEXT_FIT_LABELS[target],
        (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
          current.text && !current.locked
            ? { ...current, text: normalizeTextUpdate(current.text, patch, currentDocument.width, currentDocument.height) }
            : current
        )),
        (_before, after) => {
          const nextLayer = after.layers.find((entry) => entry.id === targetId);
          if (nextLayer?.text) {
            renderTextLayerPixels(nextLayer);
          }
        },
        (beforeDoc) => {
          const previousLayer = beforeDoc.layers.find((entry) => entry.id === targetId);
          if (previousLayer?.text) {
            renderTextLayerPixels(previousLayer);
          }
        },
      );
    },
    fitTextLayerToBounds: (layerId, target = 'canvas') => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.text || layer.locked) {
        return;
      }

      const fitBounds = target === 'selection'
        ? document.selection?.bounds ?? null
        : { x: 0, y: 0, w: document.width, h: document.height };

      if (!fitBounds || fitBounds.w <= 0 || fitBounds.h <= 0) {
        return;
      }

      const currentSelection = textToSelection(layer.text, document.width, document.height);

      if (!currentSelection.bounds) {
        return;
      }

      const fontSize = fittedTextFontSizeForBounds(layer.text.fontSize, currentSelection.bounds, fitBounds, MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE);
      const sizedText = normalizeTextUpdate(layer.text, { fontSize }, document.width, document.height);
      const sizedSelection = textToSelection(sizedText, document.width, document.height);

      if (!sizedSelection.bounds) {
        return;
      }

      const patch = {
        ...textPositionForBoundsCenter(
          sizedText,
          sizedSelection.bounds,
          fitBounds.x + fitBounds.w / 2,
          fitBounds.y + fitBounds.h / 2,
        ),
        fontSize,
      };

      runDocumentCommand(
        TEXT_BOX_FIT_LABELS[target],
        (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
          current.text && !current.locked
            ? { ...current, text: normalizeTextUpdate(current.text, patch, currentDocument.width, currentDocument.height) }
            : current
        )),
        (_before, after) => {
          const nextLayer = after.layers.find((entry) => entry.id === targetId);
          if (nextLayer?.text) {
            renderTextLayerPixels(nextLayer);
          }
        },
        (beforeDoc) => {
          const previousLayer = beforeDoc.layers.find((entry) => entry.id === targetId);
          if (previousLayer?.text) {
            renderTextLayerPixels(previousLayer);
          }
        },
      );
    },
    setTextContent: (layerId, partial) => {
      runDocumentCommand(
        'Edit text',
        (document) => updateLayer(document, layerId, (current) => {
          if (!current.text) {
            return current;
          }

          const sourceSize = layerSourceSize(current);
          return { ...current, text: normalizeTextUpdate(current.text, partial, sourceSize.w, sourceSize.h) };
        }),
        (_before, after) => {
          const layer = after.layers.find((entry) => entry.id === layerId);
          if (layer?.text) {
            renderTextLayerPixels(layer);
          }
        },
        (beforeDoc) => {
          const layer = beforeDoc.layers.find((entry) => entry.id === layerId);
          if (layer?.text) {
            renderTextLayerPixels(layer);
          }
        },
      );
    },
    setLayoutFrames: (frames) => {
      runDocumentCommand('Update layout frames', (document) => bumpRevision({
        ...document,
        layoutFrames: normalizeLayoutFrames(frames, { w: document.width, h: document.height }),
      }));
    },
    addShapeLayer: (kind, rect, options) => {
      const content = validateVectorContent({
        shapes: [{
          id: createId('shape'),
          path: shapePathFromRect(kind, rect, options.sides, { cornerRadius: options.cornerRadius }),
          fill: options.fill,
          stroke: options.stroke,
        }],
      });

      if (!content) {
        return;
      }

      insertVectorLayer(content, 'Shape', 'Add shape layer');
    },
    addPathLayer: (path, style) => {
      const content = validateVectorContent({
        shapes: [{ id: createId('shape'), path, fill: style.fill, stroke: style.stroke }],
      });

      if (!content) {
        return;
      }

      insertVectorLayer(content, 'Path', 'Add path layer');
    },
    setVectorSelection: (ref) => {
      set((state) => (state.vectorSelection === ref ? {} : { vectorSelection: ref }));
    },
    updateVectorContent: (layerId, content, label, options) => {
      const document = get().document;
      const layer = document?.layers.find((entry) => entry.id === layerId) ?? null;

      if (!document || !layer?.vector || layer.locked) {
        return;
      }

      const next = validateVectorContent(content);

      if (!next) {
        return;
      }

      runDocumentCommand(
        label.trim() || 'Edit vector shape',
        (currentDocument) => updateLayer(currentDocument, layerId, (current) => (
          current.vector && !current.locked ? { ...current, vector: next } : current
        )),
        (_before, after) => {
          const nextLayer = after.layers.find((entry) => entry.id === layerId);
          if (nextLayer?.vector) {
            renderVectorLayerPixels(nextLayer);
          }
        },
        (beforeDoc) => {
          const previousLayer = beforeDoc.layers.find((entry) => entry.id === layerId);
          if (previousLayer?.vector) {
            renderVectorLayerPixels(previousLayer);
          }
        },
        undefined,
        undefined,
        // Nudge coalescing only (see DocumentMutationOptions.undoDocument for
        // why this command may carry a retained undo document at all).
        options,
      );

      // Structural edits (delete anchor) shift the positional indices; clamp
      // the selection against the committed content rather than letting the
      // next gesture edit a different anchor than the one highlighted.
      set((state) => {
        const reconciled = reconcileAnchorRef(next, state.vectorSelection);
        return reconciled === state.vectorSelection ? {} : { vectorSelection: reconciled };
      });
    },
    rasterizeVectorLayer: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.vector || layer.locked) {
        return;
      }

      // Detach the geometry only. The pixels already on the texture are the
      // rasterization of that geometry, so undo restoring the sidecar needs no
      // re-render — which is why this is a 'reversible-edit', not destructive.
      runDocumentCommand(
        'Rasterize vector layer',
        (currentDocument) => updateLayer(currentDocument, targetId, (current) => (
          current.vector && !current.locked ? { ...current, vector: undefined } : current
        )),
      );
    },
    vectorLayerToSelection: (layerId) => {
      const document = get().document;
      const targetId = layerId ?? document?.activeLayerId ?? null;
      const layer = document?.layers.find((entry) => entry.id === targetId) ?? null;

      if (!document || !targetId || !layer?.vector) {
        return;
      }

      const sourceSize = layerSourceSize(layer);

      if (sourceSize.w <= 0 || sourceSize.h <= 0) {
        return;
      }

      const mask = new Float32Array(sourceSize.w * sourceSize.h);
      let covered = false;

      for (const shape of layer.vector.shapes) {
        for (const subpath of flattenVectorPath(shape.path)) {
          if (!subpath.closed) {
            continue;
          }

          // Decimate before rasterizing: adaptive flattening emits far more
          // vertices than a selection scanline needs (Lane C's O(W·H·N) note).
          const points = decimatePolyline(subpath.points);

          if (points.length < 3) {
            continue;
          }

          const partial = rasterizePolygon(points, { width: sourceSize.w, height: sourceSize.h, antialias: true });

          for (let index = 0; index < mask.length; index += 1) {
            const value = partial.data[index] ?? 0;

            if (value > (mask[index] ?? 0)) {
              mask[index] = value;
            }
          }

          covered = true;
        }
      }

      if (!covered) {
        return;
      }

      const localSelection = createSelectionFromMask(sourceSize.w, sourceSize.h, mask);
      const selection = sourceSelectionToDocument(localSelection, layer, document);

      if (!selection.bounds) {
        return;
      }

      get().applySelection(selection, 'replace', 'Vector path to selection');
    },
    addAdjustmentLayer: (type) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const node = createAdjustmentNode(type);
      const label = getOpDefinition(type).label;
      const layer = createAdjustmentLayer({
        name: label,
        width: before.width,
        height: before.height,
        effects: [node],
        parentId: parentForNewLayer(before),
      });
      const index = insertionIndexAboveActive(before);
      const after = insertLayer(before, layer, index);

      executeCommand({
        label: 'Add ' + label + ' adjustment layer',
        do: () => {
          setDocumentFromCommand(after);
          set({ effectSoloTarget: null, selectedEffectId: node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      });
    },
    toggleEffect: (layerId, nodeId) => {
      const document = get().document;
      const current = document ? findLayerEffect(document, layerId, nodeId) : null;
      if (current?.disabledReason === 'missing-lut-asset' && !current.enabled) return;
      runDocumentCommand('Toggle effect', (document) =>
        updateEffect(document, layerId, nodeId, (node) => (
          node.disabledReason === 'missing-lut-asset' && !node.enabled
            ? node
            : { ...node, enabled: !node.enabled }
        )),
      );
    },
    duplicateEffect: (layerId, nodeId) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const duplicated = duplicateEffectNode(before, layerId, nodeId);

      if (!duplicated) {
        return;
      }

      const label = getOpDefinition(duplicated.node.type).label;
      executeCommand({
        label: 'Duplicate ' + label,
        do: () => {
          setDocumentFromCommand(duplicated.document);
          set({ effectSoloTarget: null, selectedEffectId: duplicated.node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ effectSoloTarget: null, selectedEffectId: nodeId });
        },
      });
    },
    setEffectStackEnabled: (layerId, enabled) => {
      runDocumentCommand(
        enabled ? 'Enable effect stack' : 'Bypass effect stack',
        (document) => setEffectStackEnabledValue(document, layerId, enabled),
      );
    },
    deleteEffect: (layerId, nodeId) => {
      runDocumentCommand(
        'Delete effect',
        (document) => removeEffect(document, layerId, nodeId),
        () => get().resourceBridge?.invalidateEffectCache(nodeId),
      );
      set((state) => ({
        effectSoloTarget: state.effectSoloTarget?.nodeId === nodeId ? null : state.effectSoloTarget,
        selectedEffectId: state.selectedEffectId === nodeId ? null : state.selectedEffectId,
      }));
    },
    reorderEffect: (layerId, nodeId, targetNodeId, position) => {
      runDocumentCommand('Reorder effect', (document) => reorderEffect(document, layerId, nodeId, targetNodeId, position));
    },
    setEffectParam: (layerId, nodeId, paramName, value) => {
      runDocumentCommand('Change effect parameter', (document) =>
        setEffectParamValue(document, layerId, nodeId, paramName, value),
      );
    },
    resetEffectParams: (layerId, nodeId) => {
      const document = get().document;
      const node = document ? findLayerEffect(document, layerId, nodeId) : null;
      const label = node ? 'Reset ' + getOpDefinition(node.type).label : 'Reset effect';
      runDocumentCommand(label, (doc) => resetEffectParamsValue(doc, layerId, nodeId));
    },
    setEffectOpacity: (layerId, nodeId, value) => {
      runDocumentCommand('Change effect opacity', (document) =>
        setEffectOpacityValue(document, layerId, nodeId, value),
      );
    },
    previewEffectOpacity: (layerId, nodeId, value) => {
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) return state;
        const next = setEffectOpacityValue(state.document, layerId, nodeId, value);
        const staged = state.effectDraft ? withTransientRevision(next) : next;
        recordIsolationDocument(state, undefined, staged);
        return setDocumentForLayerMutation(staged, state);
      });
    },
    beginEffectParamChange: (layerId, nodeId, kind = 'param') => {
      assertDocumentMutationAllowed();
      const document = get().document;

      if (!document || !findLayerEffect(document, layerId, nodeId)) {
        return;
      }

      set({ effectDraft: { layerId, nodeId, kind, before: document } });
    },
    previewEffectParam: (layerId, nodeId, paramName, value) => {
      assertDocumentMutationAllowed();
      set((state) => {
        if (!state.document) return state;
        const next = setEffectParamValue(state.document, layerId, nodeId, paramName, value);
        const staged = state.effectDraft ? withTransientRevision(next) : next;
        recordIsolationDocument(state, undefined, staged);
        return setDocumentForLayerMutation(staged, state);
      });
    },
    commitEffectParamChange: (layerId, nodeId) => {
      assertDocumentMutationAllowed();
      const draft = get().effectDraft;
      const after = get().document;

      if (!draft || draft.layerId !== layerId || draft.nodeId !== nodeId || !after) {
        set({ effectDraft: null });
        return;
      }

      set((state) => {
        recordIsolationDocument(state, undefined, state.document);
        return { effectDraft: null };
      });

      // Preview ticks may have stamped a transient revision; restore a committed one.
      const committed = committedRevisionAfterPreview(after, draft.before);

      if (findLayerEffect(draft.before, layerId, nodeId) === findLayerEffect(after, layerId, nodeId)) {
        // No net effect change, but a transient preview left the document on a
        // temporary revision — settle it back so thumbnails/scopes refresh.
        if (committed !== after) {
          set((state) => setDocumentForLayerMutation(committed, state));
        }
        return;
      }

      executeCommand({
        label: draft.kind === 'opacity' ? 'Change effect opacity' : 'Change effect parameter',
        do: () => setDocumentFromCommand(committed),
        undo: () => setDocumentFromCommand(draft.before),
      });
    },
    cancelEffectParamChange: (layerId, nodeId) => {
      assertDocumentMutationAllowed();
      const draft = get().effectDraft;
      if (!draft || draft.layerId !== layerId || draft.nodeId !== nodeId) return;
      set((state) => {
        recordIsolationDocument(state, undefined, draft.before);
        return {
          ...setDocumentForLayerMutation(draft.before, state),
          effectDraft: null,
          historyThumbnailCaptureTarget: null,
        };
      });
    },
    toggleGroupCollapsed: (layerId) => {
      runDocumentCommand('Toggle group', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, collapsed: !layer.collapsed })),
      );
    },
    setAllGroupsCollapsed: (collapsed) => {
      runDocumentCommand(collapsed ? 'Collapse all groups' : 'Expand all groups', (document) => {
        let changed = false;
        const layers = document.layers.map((layer) => {
          if (layer.type !== 'group' || layer.collapsed === collapsed) {
            return layer;
          }

          changed = true;
          return { ...layer, collapsed };
        });

        return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
      });
    },
    addLayerMask: (fill) => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;
      const beforeTarget = get().activeEditTarget;

      if (!before || !layer || layer.hasMask || !get().resourceBridge) {
        return;
      }

      if (fill === 'selection' && !before.selection?.bounds) {
        return;
      }

      const fillValue = fill === 'black' ? 0 : 1;
      const after = updateLayer(before, layer.id, (current) => ({
        ...current,
        hasMask: true,
        maskEnabled: true,
        maskLinked: true,
      }));
      const label = fill === 'black' ? 'Add black mask' : fill === 'selection' ? 'Add mask from selection' : 'Add white mask';

      // A mask retains 4 B/px beside its owner (plus a dummy source for
      // non-raster owners); admit before createMask allocates either.
      if (!admitDocumentGrowthOrWarn(before, after)) {
        return;
      }

      // Capture exact selection bytes once from the reviewed source document.
      // Each history invocation deliberately resolves its bridge afresh so a
      // post-context-restore bridge owns redo/undo rather than a stale GL host.
      const sourceSelection = fill === 'selection' && before.selection
        ? documentSelectionToSource(before.selection, layer)
        : null;
      const releaseCreatedMask = (bridge: LayerResourceBridge): void => {
        if (layer.type === 'raster') bridge.deleteMask(layer.id);
        else bridge.disposeLayer(layer.id);
      };
      const createMaskOnLiveBridge = (): void => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('The canvas backing store is unavailable for layer-mask history.');
        // Set this before allocation: a bridge may allocate then throw while
        // uploading, and its resource must still be released fail-closed.
        let allocationAttempted = false;
        try {
          allocationAttempted = true;
          bridge.createMask(layer, fillValue);
          if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while creating the mask.');
          if (sourceSelection) bridge.uploadMask(layer.id, sourceSelection.width, sourceSelection.height, sourceSelection.data);
          if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while uploading the mask.');
        } catch (error) {
          if (allocationAttempted) {
            try { releaseCreatedMask(bridge); } catch { /* Preserve the allocation/upload failure. */ }
          }
          throw error;
        }
      };
      const removeMaskOnLiveBridge = (): void => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('The canvas backing store is unavailable for layer-mask history.');
        releaseCreatedMask(bridge);
        if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while removing the mask.');
      };

      executeCommand({
        label,
        do: () => {
          createMaskOnLiveBridge();
          setDocumentFromCommand(after);
          set({ activeEditTarget: { kind: 'mask', layerId: layer.id } });
        },
        undo: () => {
          removeMaskOnLiveBridge();
          setDocumentFromCommand(before);
          set({ activeEditTarget: beforeTarget });
        },
      });
    },
    deleteLayerMask: (layerId) => {
      const document = get().document;
      const layer = document?.layers.find((candidate) => candidate.id === layerId) ?? null;

      if (!layer?.hasMask) {
        return;
      }

      const maskBackup = createId('delete-mask-backup');
      let backupCaptured = false;

      runDocumentCommand(
        'Delete layer mask',
        (current) => updateLayer(current, layerId, (currentLayer) => ({ ...currentLayer, hasMask: false, maskEnabled: true })),
        () => {
          if (!backupCaptured) {
            get().resourceBridge?.copyMask(layerId, maskBackup);
            backupCaptured = true;
          }

          get().resourceBridge?.deleteMask(layerId);
        },
        () => get().resourceBridge?.restoreMask(maskBackup, layerId),
        [maskBackup],
        layerSourceSize(layer).w * layerSourceSize(layer).h * 4,
      );
    },
    toggleLayerMaskEnabled: (layerId) => {
      const document = get().document;
      const layer = document?.layers.find((candidate) => candidate.id === layerId) ?? null;

      if (!layer?.hasMask) {
        return;
      }

      runDocumentCommand('Toggle layer mask', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, maskEnabled: !layer.maskEnabled })),
      );
    },
    applyLayerMask: (layerId) => {
      const before = get().document;
      const layer = before?.layers.find((candidate) => candidate.id === layerId) ?? null;

      if (!before || !layer?.hasMask || layer.type !== 'raster') {
        return;
      }

      const backupId = createId('mask-apply-backup');
      let hasBackup = false;

      runDocumentCommand(
        'Apply layer mask',
        (document) =>
          updateLayer(document, layerId, (current) => ({ ...current, hasMask: false, maskEnabled: true })),
        () => {
          if (!hasBackup) {
            get().resourceBridge?.copyLayer(layerId, backupId);
            hasBackup = true;
          }

          get().resourceBridge?.applyMask(layerId);
        },
        () => get().resourceBridge?.restoreLayer(backupId, layerId),
        [backupId],
        layerSourceSize(layer).w * layerSourceSize(layer).h * 8,
      );
    },
    selectFromActiveLayerMask: () => {
      const document = get().document;
      const layer = document ? activeLayer(document) : null;
      const readback = layer?.hasMask ? get().resourceBridge?.readMaskPixels?.(layer) : null;
      if (!document || !layer || !readback) return;
      const data = new Float32Array(readback.width * readback.height);
      for (let index = 0; index < data.length; index += 1) data[index] = (readback.data[index * 4] ?? 0) / 255;
      const sourceSelection = createSelectionFromMask(readback.width, readback.height, data);
      get().setSelectionDirect(sourceSelectionToDocument(sourceSelection, layer, document), 'Mask to selection');
    },
    selectLuminosity: () => {
      const document = get().document;
      const layer = document ? activeLayer(document) : null;
      const readback = layer?.type === 'raster' ? get().resourceBridge?.readLayerPixels?.(layer) : null;
      if (!document || !layer || !readback) return;
      // A continuous luma ramp retains highlight/midtone/shadow coverage; this
      // is deliberately not a point threshold selection.
      const data = new Float32Array(readback.width * readback.height);
      for (let index = 0; index < data.length; index += 1) {
        const offset = index * 4;
        const red = srgbToLinearChannel((readback.data[offset] ?? 0) / 255);
        const green = srgbToLinearChannel((readback.data[offset + 1] ?? 0) / 255);
        const blue = srgbToLinearChannel((readback.data[offset + 2] ?? 0) / 255);
        const alpha = (readback.data[offset + 3] ?? 0) / 255;
        data[index] = (red * 0.2126 + green * 0.7152 + blue * 0.0722) * alpha;
      }
      const sourceSelection = createSelectionFromMask(readback.width, readback.height, data);
      get().setSelectionDirect(sourceSelectionToDocument(sourceSelection, layer, document), 'Select luminosity');
    },
    groupActiveLayer: (includeSelection = true) => {
      const beforeState = get();
      const before = beforeState.document;
      const layer = before ? activeLayer(before) : null;

      if (!before || !layer) {
        return;
      }

      const rootIds = operationLayerIdsForRequestedLayer(
        before,
        beforeState.selectedLayerIds,
        layer.id,
        'structural',
        includeSelection,
      );
      const activeRootId = rootIds.find((rootId) => (
        getLayerAndDescendantIds(before, rootId).has(layer.id)
      )) ?? rootIds[0];
      const activeRoot = before.layers.find((candidate) => candidate.id === activeRootId) ?? layer;

      const group = createGroupLayer({
        name: layerName(before, 'Group'),
        width: before.width,
        height: before.height,
        parentId: activeRoot.parentId,
      });
      const rootIdSet = new Set(rootIds);
      const layerIndex = before.layers.findIndex((candidate) => rootIdSet.has(candidate.id));

      runDocumentCommand('Group layer', (document) => {
        const layers = document.layers.map((candidate) =>
          rootIdSet.has(candidate.id) ? { ...candidate, parentId: group.id } : candidate,
        );
        layers.splice(Math.max(0, layerIndex), 0, group);
        return replaceLayers(document, layers, group.id);
      }, undefined, undefined, undefined, undefined, undefined, () => [group.id]);
    },
    ungroupLayer: (layerId) => {
      runDocumentCommand(
        'Ungroup layer',
        (document) => {
          const group = document.layers.find((layer) => layer.id === layerId);

          if (!group || group.type !== 'group') {
            return document;
          }

          const layers = document.layers
            .filter((layer) => layer.id !== layerId)
            .map((layer) => (layer.parentId === layerId ? { ...layer, parentId: group.parentId } : layer));
          return replaceLayers(document, layers, group.parentId);
        },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        (_before, after, selectedLayerIds) => selectedLayerIds.filter((selectedId) => (
          after.layers.some((layer) => layer.id === selectedId)
        )),
      );
    },
  };

  return Object.assign(state, createWorkspaceSlice({ set, get, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createBrushTipLibrarySlice({ set, get }), createQuickMaskSlice({ set, get, assertDocumentMutationAllowed }), createChannelsSlice({ set, get }), createColorSamplerSlice({
      set,
      get,
      assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed,
      colorSamplerContext,
    }), createRecentFilesSlice({ set }), createGuideSlice({
      get,
      commitDocumentChange: (label, buildNext) => runDocumentCommand(label, buildNext),
    }), createAnnotationSlice({
      get,
      commitDocumentChange: (label, buildNext, options) => runDocumentCommand(
        label,
        buildNext,
        undefined,
        undefined,
        undefined,
        undefined,
        options?.coalesceKey ? { coalesceKey: options.coalesceKey, undoDocument: options.undoDocument } : undefined,
      ),
    }), createViewportSlice({ set, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createLayerThumbnailSlice({ set, assertWorkspaceMutationAllowed: assertIsolationWorkspaceAllowed }), createSavedSelectionSlice({
      set,
      get,
      createId,
      applySelection: (selection, mode, label) => get().applySelection(selection, mode, label),
    }), createAlphaSelectionSlice({
      get,
      applySelection: (selection, mode, label) => get().applySelection(selection, mode, label),
      // The only GPU dependency of Select ▸ Alpha to Selection. Reading through
      // the existing raster-history tile port keeps the slice free of WebGL and
      // needs no new `LayerResourceBridge` method; a missing compositor or a
      // disposed resource degrades to `null`, which the slice reports as
      // 'unavailable' instead of throwing at the menu.
      captureLayerTiles: (layerId, rects) => {
        const bridge = get().resourceBridge;

        if (!bridge?.captureDrawableTiles) {
          return null;
        }

        try {
          return bridge.captureDrawableTiles(layerId, 'layer', layerId, rects);
        } catch {
          return null;
        }
      },
    }), createOperationPresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyPreset: (preset, options) => get().applyPresetDefinition(preset, options as DocumentMutationOptions),
    }), createLayerStylePresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyLayerStylePreset: (preset, options) => applyLayerStylePresetDefinition(preset, options as DocumentMutationOptions),
    }), createTextStylePresetSlice({
      set,
      get,
      createId,
      customPresetLabel,
      applyTextStylePreset: (preset, options) => applyTextStylePresetDefinition(preset, options as DocumentMutationOptions),
    })) as EditorState;
});

/**
 * Resolves the command that atomically published the exact current document.
 * This is intentionally local-only and identity-based: copies, stale documents,
 * and subscriber-replaced states must not inherit another command's authority.
 */
export function commandPublishedForDocument(document: Document | null): Command | null {
  if (!document || useEditorStore.getState().document !== document) {
    return null;
  }

  return publishedCommandsByDocument.get(document) ?? null;
}

/**
 * True only when `successor` was published by the editor's command machinery
 * directly from this exact immutable predecessor. Same-id clones, store
 * replacements, and skipped lineage links do not pass.
 */
export function documentPublishedFrom(predecessor: Document, successor: Document): boolean {
  if (useEditorStore.getState().document !== successor) return false;
  const command = publishedCommandsByDocument.get(successor);
  if (!command) return false;
  const documentWitness = completedDocumentCommandWitnesses.get(command);
  // `pushCompletedCommand` performs the final normal revision bump while
  // publishing, so `after` is the pre-bump planned object. The private map is
  // keyed by the exact published successor; the predecessor witness supplies
  // the other half of the edge.
  if (documentWitness) return documentWitness.before === predecessor;
  const resourceWitness = completedResourceCommandWitnesses.get(command);
  return resourceWitness?.predecessor === predecessor && resourceWitness.redoDocument === successor;
}

/**
 * Proves that two exact document objects are connected by only editor-published
 * history edges. This allows a bound opened-file capability to follow a series
 * of normal edits and Undo/Redo, without admitting a same-id clone.
 */
export function documentsSharePublishedLineage(first: Document, second: Document): boolean {
  if (useEditorStore.getState().document !== second) return false;
  const token = publishedDocumentLineage.get(first);
  return token !== undefined && token === publishedDocumentLineage.get(second);
}
