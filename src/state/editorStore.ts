import { create } from 'zustand';

import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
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
import {
  flipGuides,
  normalizeGuidePosition,
  rotateGuides90,
  shiftGuidesForCanvas,
} from '@/lib/guides';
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
import type { Guide, GuideOrientation } from '@/model/Guide';
import {
  bumpRevision,
  createBlankDocument,
  getLayerAndDescendantIds,
  replaceLayers,
  setDocumentActiveLayer,
  setDocumentSelection,
  updateLayer,
  type Document,
} from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createId, createLayerStyle, createRasterLayer, createTextContent, layerSourceSize, layerStyleDefaultParams, type AdjustmentScope, type Layer, type LayerColorLabel, type LayerStyle, type LayerStyleType, type TextContent } from '@/model/Layer';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { renderTextToPixels } from '@/lib/text';
import { centeredTextPosition, fittedTextFontSize, fittedTextFontSizeForBounds, textPositionForBoundsCenter, textToSelection, type TextCenterAxis } from '@/lib/textSelection';
import { documentSelectionToSource, layerDocumentCorners, layerRectToSourceRect, sourceSelectionToDocument } from '@/lib/layerTransform';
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
import type { LiquifyMode } from '@/tools/paint/liquify';
import type { BlendMode, Point, Size } from '@/model/types';
import {
  borderSelection,
  combineSelections,
  createFullSelection,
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
import type { SelectCriterion } from '@/tools/select/fuzzy';
import { DEFAULT_GRADIENT_STOPS, type GradientBlendSpace, type GradientColorMode, type GradientShape, type GradientStop } from '@/tools/paint/gradient';
import { clearRecentFiles as clearStoredRecentFiles, loadRecentFiles, rememberRecentFile, type RecentFileEntry, type RecentFileKind } from '@/lib/recent';
import { MAX_RECENT_COLORS } from '@/lib/recentColors';
import {
  loadSavedColors,
  persistSavedColors,
  savedColorsWith,
  savedColorsWithMany,
  savedColorsWithout,
  sortSavedColorsByHue as sortSavedColorsByHueList,
} from '@/lib/savedColors';
import {
  appendPinnedColorSampler,
  createPinnedColorSampler,
  loadPinnedColorSamplers,
  persistPinnedColorSamplers,
  refreshPinnedColorSampler as refreshPinnedColorSamplerRecord,
  removePinnedColorSampler,
  renamePinnedColorSampler as renamePinnedColorSamplerRecord,
  type ColorSamplerDocumentContext,
  type PinnedColorSampler,
} from '@/lib/colorSamplers';

import {
  clearHistory as clearHistoryState,
  createHistoryState,
  pushCommand,
  redoCommand,
  undoCommand,
  type Command,
  type HistoryState,
} from './history';

export type ToolId =
  | 'move'
  | 'transform'
  | 'marquee'
  | 'lasso'
  | 'wand'
  | 'crop'
  | 'brush'
  | 'pencil'
  | 'eraser'
  | 'bucket'
  | 'gradient'
  | 'clone'
  | 'heal'
  | 'liquify'
  | 'text'
  | 'picker'
  | 'zoom'
  | 'hand';

export type PanelId = PanelDockPanelId;

const PANEL_IDS: PanelId[] = ['layers', 'properties', 'history', 'color', 'scopes', 'navigator'];

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

export interface CanvasSize {
  width: number;
  height: number;
  dpr: number;
}

export interface CursorPosition {
  x: number;
  y: number;
}

export type NewDocumentFill = 'transparent' | 'white' | 'foreground' | 'background';
export type LayerFill = NewDocumentFill;
export type CanvasAnchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';
export type MaskFill = 'white' | 'black' | 'selection';
export type LayerDropPosition = 'above' | 'below' | 'inside';
export type EffectDropPosition = 'above' | 'below';
export type MarqueeShape = 'rectangle' | 'ellipse';
export type MarqueeStyle = 'normal' | 'fixed-size';
export type SymmetryMode = 'off' | 'vertical' | 'horizontal' | 'both';
export type LassoMode = 'freehand' | 'polygon';
export type AspectRatioPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9';
export type PickerTarget = 'foreground' | 'background';
export type MoveAutoSelect = 'off' | 'layer' | 'group';
export type PickerSampleSource = 'merged' | 'layer';
export type PickerSampleSize = 1 | 3 | 5;

export interface NewLayerOptions {
  name?: string;
  fill?: LayerFill;
}

export interface NewGroupOptions {
  name?: string;
}

export interface TextLayerOptions {
  align?: TextContent['align'];
  bold?: boolean;
  color?: string;
  content?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStretch?: number;
  italic?: boolean;
  letterSpacing?: number;
  lineHeight?: number;
  name?: string;
  position?: Point;
}

export interface DuplicateLayerOptions {
  name?: string;
}

export interface ActiveEditTarget {
  kind: DrawableKind;
  layerId: string;
}

export interface PickedColorReadout {
  hex: string;
  target: PickerTarget;
  source: PickerSampleSource;
  sampleSize: PickerSampleSize;
  x: number;
  y: number;
}

export interface ToolOptionsState {
  moveAutoSelect: MoveAutoSelect;
  selectionMode: SelectionCombineMode;
  marqueeShape: MarqueeShape;
  marqueeAspectRatio: AspectRatioPreset;
  marqueeStyle: MarqueeStyle;
  marqueeFixedWidth: number;
  marqueeFixedHeight: number;
  lassoMode: LassoMode;
  featherRadius: number;
  wandThreshold: number;
  wandCriterion: SelectCriterion;
  wandContiguous: boolean;
  wandDiagonal: boolean;
  wandSampleMerged: boolean;
  wandAntialias: boolean;
  wandFeather: number;
  brushSize: number;
  brushHardness: number;
  brushOpacity: number;
  brushFlow: number;
  brushSpacing: number;
  brushSmoothing: number;
  symmetryMode: SymmetryMode;
  cloneAligned: boolean;
  cloneSampleMerged: boolean;
  liquifyMode: LiquifyMode;
  liquifySize: number;
  liquifyStrength: number;
  paintBlendMode: BlendMode;
  bucketThreshold: number;
  bucketCriterion: SelectCriterion;
  bucketContiguous: boolean;
  bucketDiagonal: boolean;
  bucketSampleMerged: boolean;
  bucketAntialias: boolean;
  fillOpacity: number;
  gradientShape: GradientShape;
  gradientColorMode: GradientColorMode;
  gradientBlendSpace: GradientBlendSpace;
  gradientDither: boolean;
  gradientReverse: boolean;
  gradientStops: GradientStop[];
  pickerTarget: PickerTarget;
  pickerSampleMerged: boolean;
  pickerSampleSize: PickerSampleSize;
  textAlign: TextContent['align'];
  textBold: boolean;
  textContent: string;
  textFontFamily: string;
  textFontSize: number;
  textItalic: boolean;
  textLetterSpacing: number;
  textLineHeight: number;
  cropAspectRatio: AspectRatioPreset;
}

export interface LayerThumbnail {
  layer?: string;
  mask?: string;
}

export interface LayerResourceBridge {
  createLayer: (layer: Layer, fill?: readonly [number, number, number, number]) => void;
  /** Duplicate a raster source and/or a non-raster layer's mask backing entry. */
  duplicateLayer: (sourceId: string, target: Layer) => void;
  disposeLayer: (layerId: string) => void;
  /** Free an ephemeral snapshot texture (undo/redo backup) by id, with no compositor invalidation. */
  disposeBackup: (backupId: string) => void;
  flipLayer: (layerId: string, horizontal: boolean, vertical: boolean) => void;
  rotateLayer: (layerId: string, clockwise: boolean) => void;
  clearLayer: (layerId: string) => void;
  createMask: (layer: Layer, fill: number) => void;
  deleteMask: (layerId: string) => void;
  copyLayer: (sourceId: string, targetId: string) => void;
  restoreLayer: (sourceId: string, targetId: string) => void;
  replaceLayer: (sourceId: string, targetId: string) => void;
  copyMask: (layerId: string, targetId: string) => void;
  restoreMask: (sourceId: string, layerId: string) => void;
  replaceMask: (sourceId: string, layerId: string) => void;
  uploadMask: (layerId: string, width: number, height: number, data: Float32Array) => void;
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
  ) => void;
  applyImage: (layerId: string, kind: DrawableKind, width: number, height: number, pixels: Uint8Array, opacity: number) => void;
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
  layerId: string;
  before: Document;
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
  viewport: Viewport;
  activeLayerId: string | null;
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

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
const FIT_MARGIN = 56;
const MIN_MEASURED_CANVAS_EDGE = 32;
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
export type LayerAlignTarget = 'canvas' | 'selection';
export type LayerAlignKind = 'left' | 'horizontal-center' | 'right' | 'top' | 'vertical-center' | 'bottom';
export type LayerAnchor =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';
export type LayerFlipAxis = 'horizontal' | 'vertical';
export type LayerFitTarget = LayerAlignTarget;
const LAYER_ANCHOR_META: Record<LayerAnchor, { horizontal: 'left' | 'center' | 'right'; label: string; vertical: 'top' | 'center' | 'bottom' }> = {
  'bottom-center': { horizontal: 'center', label: 'bottom center', vertical: 'bottom' },
  'bottom-left': { horizontal: 'left', label: 'bottom left', vertical: 'bottom' },
  'bottom-right': { horizontal: 'right', label: 'bottom right', vertical: 'bottom' },
  center: { horizontal: 'center', label: 'center', vertical: 'center' },
  'center-left': { horizontal: 'left', label: 'center left', vertical: 'center' },
  'center-right': { horizontal: 'right', label: 'center right', vertical: 'center' },
  'top-center': { horizontal: 'center', label: 'top center', vertical: 'top' },
  'top-left': { horizontal: 'left', label: 'top left', vertical: 'top' },
  'top-right': { horizontal: 'right', label: 'top right', vertical: 'top' },
};
const LAYER_ALIGN_LABELS: Record<LayerAlignKind, string> = {
  bottom: 'Align layer bottom',
  'horizontal-center': 'Align layer horizontal center',
  left: 'Align layer left',
  right: 'Align layer right',
  top: 'Align layer top',
  'vertical-center': 'Align layer vertical center',
};
const SELECTION_LAYER_ALIGN_LABELS: Record<LayerAlignKind, string> = {
  bottom: 'Align layer to selection bottom',
  'horizontal-center': 'Align layer to selection horizontal center',
  left: 'Align layer to selection left',
  right: 'Align layer to selection right',
  top: 'Align layer to selection top',
  'vertical-center': 'Align layer to selection vertical center',
};
const LAYER_CENTER_LABELS: Record<LayerAlignTarget, string> = {
  canvas: 'Center layer in canvas',
  selection: 'Center layer in selection',
};
function layerAnchorLabel(anchor: LayerAnchor, target: LayerAlignTarget): string {
  return 'Snap layer to ' + (target === 'selection' ? 'selection ' : 'canvas ') + LAYER_ANCHOR_META[anchor].label;
}
const LAYER_FIT_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Fit layer to canvas',
  selection: 'Fit layer to selection',
};
const LAYER_FILL_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Fill layer to canvas',
  selection: 'Fill layer to selection',
};
const LAYER_CROP_LABELS: Record<LayerFitTarget, string> = {
  canvas: 'Crop layer to canvas',
  selection: 'Crop layer to selection',
};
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
  featherRadius: 0,
  wandThreshold: 15,
  wandCriterion: 'composite',
  wandContiguous: true,
  wandDiagonal: false,
  wandSampleMerged: false,
  wandAntialias: true,
  wandFeather: 0,
  brushSize: 48,
  brushHardness: 80,
  brushOpacity: 100,
  brushFlow: 35,
  brushSpacing: 10,
  brushSmoothing: 0,
  symmetryMode: 'off',
  cloneAligned: false,
  cloneSampleMerged: false,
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
  cropAspectRatio: 'free',
};

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function hasMeasuredCanvas(canvasSize: CanvasSize): boolean {
  return (
    Number.isFinite(canvasSize.width) &&
    Number.isFinite(canvasSize.height) &&
    canvasSize.width >= MIN_MEASURED_CANVAS_EDGE &&
    canvasSize.height >= MIN_MEASURED_CANVAS_EDGE
  );
}

function fitViewport(document: Document | null, canvasSize: CanvasSize): Viewport {
  if (!document || !hasMeasuredCanvas(canvasSize) || document.width <= 0 || document.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  const availableWidth = Math.max(1, canvasSize.width - FIT_MARGIN * 2);
  const availableHeight = Math.max(1, canvasSize.height - FIT_MARGIN * 2);
  const zoom = clampZoom(Math.min(availableWidth / document.width, availableHeight / document.height));

  return {
    zoom,
    panX: Math.round((canvasSize.width - document.width * zoom) / 2),
    panY: Math.round((canvasSize.height - document.height * zoom) / 2),
  };
}

function activeLayer(document: Document): Layer | null {
  return document.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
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

function nextPinnedColorSamplerName(records: readonly PinnedColorSampler[]): string {
  const names = new Set(records.map((record) => record.name));

  for (let index = 1; index <= records.length + 1; index += 1) {
    const name = `Pinned readout ${index}`;

    if (!names.has(name)) {
      return name;
    }
  }

  return 'Pinned readout';
}

interface LayerAlignBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function layerAlignTargetBounds(document: Document, target: LayerAlignTarget): LayerAlignBounds | null {
  if (target === 'selection') {
    return document.selection?.bounds ?? null;
  }

  return { x: 0, y: 0, w: document.width, h: document.height };
}

function alignedLayerOffset(layer: Layer, bounds: LayerAlignBounds, kind: LayerAlignKind): Point {
  const x = kind === 'left'
    ? bounds.x
    : kind === 'horizontal-center'
      ? bounds.x + (bounds.w - layer.size.w) / 2
      : kind === 'right'
        ? bounds.x + bounds.w - layer.size.w
        : layer.offset.x;
  const y = kind === 'top'
    ? bounds.y
    : kind === 'vertical-center'
      ? bounds.y + (bounds.h - layer.size.h) / 2
      : kind === 'bottom'
        ? bounds.y + bounds.h - layer.size.h
        : layer.offset.y;

  return {
    x: Math.round(x),
    y: Math.round(y),
  };
}

function centeredLayerOffset(layer: Layer, bounds: LayerAlignBounds): Point {
  return {
    x: Math.round(bounds.x + (bounds.w - layer.size.w) / 2),
    y: Math.round(bounds.y + (bounds.h - layer.size.h) / 2),
  };
}

function anchoredLayerOffset(layer: Layer, bounds: LayerAlignBounds, anchor: LayerAnchor): Point {
  const meta = LAYER_ANCHOR_META[anchor];
  const x = meta.horizontal === 'left'
    ? bounds.x
    : meta.horizontal === 'center'
      ? bounds.x + (bounds.w - layer.size.w) / 2
      : bounds.x + bounds.w - layer.size.w;
  const y = meta.vertical === 'top'
    ? bounds.y
    : meta.vertical === 'center'
      ? bounds.y + (bounds.h - layer.size.h) / 2
      : bounds.y + bounds.h - layer.size.h;

  return {
    x: Math.round(x),
    y: Math.round(y),
  };
}

function fittedLayerRect(layer: Layer, bounds: LayerAlignBounds): { offset: Point; size: { w: number; h: number } } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const scale = Math.min(bounds.w / layer.size.w, bounds.h / layer.size.h);

  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const size = {
    w: Math.max(1, Math.round(layer.size.w * scale)),
    h: Math.max(1, Math.round(layer.size.h * scale)),
  };

  return {
    offset: {
      x: Math.round(bounds.x + (bounds.w - size.w) / 2),
      y: Math.round(bounds.y + (bounds.h - size.h) / 2),
    },
    size,
  };
}

function filledLayerRect(
  layer: Layer,
  bounds: LayerAlignBounds,
): { offset: Point; size: { w: number; h: number } } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const scale = Math.max(bounds.w / layer.size.w, bounds.h / layer.size.h);

  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  const size = {
    w: Math.max(1, Math.round(layer.size.w * scale)),
    h: Math.max(1, Math.round(layer.size.h * scale)),
  };

  return {
    offset: {
      x: Math.round(bounds.x + (bounds.w - size.w) / 2),
      y: Math.round(bounds.y + (bounds.h - size.h) / 2),
    },
    size,
  };
}

function croppedLayerRect(
  layer: Layer,
  bounds: LayerAlignBounds,
): { offset: Point; size: { w: number; h: number }; sourceSize: Size; sourceRect: LayerAlignBounds } | null {
  if (layer.size.w <= 0 || layer.size.h <= 0 || bounds.w <= 0 || bounds.h <= 0) {
    return null;
  }

  const layerLeft = layer.offset.x;
  const layerTop = layer.offset.y;
  const layerRight = layerLeft + layer.size.w;
  const layerBottom = layerTop + layer.size.h;
  const boundsRight = bounds.x + bounds.w;
  const boundsBottom = bounds.y + bounds.h;

  if (![layerLeft, layerTop, layerRight, layerBottom, bounds.x, bounds.y, boundsRight, boundsBottom].every(Number.isFinite)) {
    return null;
  }

  const cropLeft = Math.max(layerLeft, bounds.x);
  const cropTop = Math.max(layerTop, bounds.y);
  const cropRight = Math.min(layerRight, boundsRight);
  const cropBottom = Math.min(layerBottom, boundsBottom);
  const cropWidth = cropRight - cropLeft;
  const cropHeight = cropBottom - cropTop;

  if (cropWidth <= 0 || cropHeight <= 0) {
    return null;
  }

  const sourceRect = layerRectToSourceRect(layer, {
    x: cropLeft - layerLeft,
    y: cropTop - layerTop,
    w: cropWidth,
    h: cropHeight,
  });
  const sourceSize = {
    w: Math.max(1, Math.round(sourceRect.w)),
    h: Math.max(1, Math.round(sourceRect.h)),
  };

  return {
    offset: {
      x: Math.round(cropLeft),
      y: Math.round(cropTop),
    },
    size: {
      w: Math.max(1, Math.round(cropWidth)),
      h: Math.max(1, Math.round(cropHeight)),
    },
    sourceSize,
    sourceRect,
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

function normalizeTextUpdate(current: TextContent, partial: Partial<TextContent>, width: number, height: number): TextContent {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);

  return {
    ...current,
    ...partial,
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

const CANVAS_ANCHOR_FACTORS: Record<CanvasAnchor, readonly [number, number]> = {
  'top-left': [0, 0],
  top: [0.5, 0],
  'top-right': [1, 0],
  left: [0, 0.5],
  center: [0.5, 0.5],
  right: [1, 0.5],
  'bottom-left': [0, 1],
  bottom: [0.5, 1],
  'bottom-right': [1, 1],
};

function canvasAnchorOffset(anchor: CanvasAnchor, widthDelta: number, heightDelta: number): Point {
  const [xFactor, yFactor] = CANVAS_ANCHOR_FACTORS[anchor];

  return {
    x: Math.round(widthDelta * xFactor),
    y: Math.round(heightDelta * yFactor),
  };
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
    | 'selectedEffectId'
  >,
): Pick<
  EditorState,
  | 'document'
  | 'activeLayerId'
  | 'activeEditTarget'
  | 'compareEffectsEnabled'
  | 'compareEffectsPeek'
  | 'effectSoloTarget'
  | 'pendingInitialFit'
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

function cloneLayerTree(document: Document, root: Layer, rootName?: string): { clones: Layer[]; resourcePairs: Array<{ sourceId: string; target: Layer }> } {
  const ids = getLayerAndDescendantIds(document, root.id);
  const sourceLayers = document.layers.filter((layer) => ids.has(layer.id));
  const idMap = new Map<string, string>();

  for (const layer of sourceLayers) {
    idMap.set(layer.id, createId(layer.type === 'group' ? 'group' : 'layer'));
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
      name: layer.id === root.id ? rootName?.trim() || `${layer.name} copy` : layer.name,
    };
  });

  return {
    clones,
    resourcePairs: sourceLayers
      .map((layer, index) => ({ source: layer, target: clones[index] }))
      .filter((pair): pair is { source: Layer; target: Layer } => (
        pair.target !== undefined
        && (pair.source.type === 'raster' || pair.source.hasMask)
      ))
      .map((pair) => ({ sourceId: pair.source.id, target: pair.target })),
  };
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

function removeLayerTree(document: Document, layerId: string): Document {
  const ids = getLayerAndDescendantIds(document, layerId);
  const layers = document.layers.filter((layer) => !ids.has(layer.id));
  const preferredIndex = Math.min(document.layers.findIndex((layer) => layer.id === layerId), layers.length - 1);
  const activeLayerId = layers[preferredIndex]?.id ?? layers[layers.length - 1]?.id ?? null;
  return replaceLayers(document, layers, activeLayerId);
}

function reorderLayer(document: Document, layerId: string, targetId: string, position: LayerDropPosition): Document {
  if (layerId === targetId) {
    return document;
  }

  const moving = document.layers.find((layer) => layer.id === layerId);
  const target = document.layers.find((layer) => layer.id === targetId);

  if (!moving || !target) {
    return document;
  }

  const movingTree = getLayerAndDescendantIds(document, layerId);

  if (movingTree.has(targetId)) {
    return document;
  }

  const nextParentId = position === 'inside' && target.type === 'group' ? target.id : target.parentId;
  const withoutMoving = document.layers.filter((layer) => layer.id !== layerId);
  const updatedMoving = { ...moving, parentId: nextParentId };
  const targetIndex = withoutMoving.findIndex((layer) => layer.id === targetId);
  const insertIndex = position === 'above' ? targetIndex : targetIndex + 1;
  withoutMoving.splice(Math.max(0, insertIndex), 0, updatedMoving);
  return replaceLayers(document, withoutMoving, layerId);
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
  return updateEffect(document, layerId, nodeId, (node) => ({
    ...node,
    params: {
      ...node.params,
      [paramName]: value,
    },
  }));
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
  return updateLayer(document, layerId, (layer) => ({ ...layer, effects: layer.effects.filter((effect) => effect.id !== nodeId) }));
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

  return updateEffect(document, layerId, nodeId, (effect) => ({ ...effect, opacity: 1, params }));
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

  return updateLayer(document, layerId, (current) => ({
    ...current,
    effects: current.effects.map((effect) => effect.enabled === enabled ? effect : { ...effect, enabled }),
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

interface DocumentMutationOptions {
  readonly consumesFreshCanvas?: boolean;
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

interface EditorState {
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
  snapToGuides: boolean;
  showPixelGrid: boolean;
  showPanels: boolean;
  showPerfHud: boolean;
  zenMode: boolean;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
  documentStartContext: DocumentStartContext;
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  recentFiles: RecentFileEntry[];
  viewport: Viewport;
  canvasSize: CanvasSize;
  activeLayerId: string | null;
  cursor: CursorPosition | null;
  history: HistoryState;
  historyMemoryWarning: HistoryMemoryWarning | null;
  layerThumbnails: Record<string, LayerThumbnail>;
  pendingInitialFit: boolean;
  opacityDraft: OpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  pinnedColorSamplers: PinnedColorSampler[];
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
  recordPickedColor: (readout: PickedColorReadout) => void;
  pinLastPickedColor: (name?: string) => string | null;
  renamePinnedColorSampler: (id: string, name: string) => void;
  deletePinnedColorSampler: (id: string) => void;
  clearPinnedColorSamplers: () => void;
  refreshPinnedColorSampler: (id: string) => boolean;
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
  toggleGuideSnapping: () => void;
  togglePixelGrid: () => void;
  togglePanels: () => void;
  togglePerfHud: () => void;
  toggleZenMode: () => void;
  setZenMode: (zenMode: boolean) => void;
  setCompareEffectsEnabled: (enabled: boolean) => void;
  toggleCompareEffects: () => void;
  setCompareEffectsSplit: (split: number) => void;
  setCompareEffectsPeek: (peek: boolean) => void;
  setEffectSoloTarget: (target: EffectSoloTarget | null) => void;
  resetWorkspace: () => void;
  captureDocumentSession: () => EditorDocumentSession;
  restoreDocumentSession: (session: EditorDocumentSession) => void;
  disposeDocumentSession: (session: EditorDocumentSession) => void;
  setDocument: (
    document: Document | null,
    options?: { dirty?: boolean; savedProjectName?: string | null; startContext?: DocumentStartContext },
  ) => void;
  previewDocument: (document: Document) => void;
  commitDocumentChange: (
    label: string,
    before: Document,
    after: Document,
    options?: DocumentMutationOptions,
  ) => void;
  commitCompletedDocumentResourceCommand: (
    label: string,
    before: Document,
    after: Document,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: DocumentMutationOptions,
  ) => void;
  commitCompletedResourceCommand: (
    label: string,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: DocumentMutationOptions,
  ) => void;
  markDocumentDirty: () => void;
  markDocumentSaved: (projectName?: string | null) => void;
  rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  clearRecentFiles: () => void;
  newDocument: (width: number, height: number, fill: NewDocumentFill) => void;
  resizeCanvas: (width: number, height: number, anchor?: CanvasAnchor) => void;
  addGuide: (orientation: GuideOrientation, position: number) => string | null;
  moveGuide: (guideId: string, position: number) => void;
  deleteGuide: (guideId: string) => void;
  clearGuides: () => void;
  setViewport: (viewport: Partial<Viewport>) => void;
  zoomTo: (zoom: number) => void;
  zoomAtPoint: (pointX: number, pointY: number, zoom: number) => void;
  fitToWindow: () => void;
  actualSize: () => void;
  setActiveLayer: (layerId: string) => void;
  setCanvasSize: (canvasSize: CanvasSize) => void;
  setCursor: (cursor: CursorPosition | null) => void;
  setResourceBridge: (bridge: LayerResourceBridge | null) => void;
  setLayerThumbnails: (thumbnails: Record<string, LayerThumbnail>) => void;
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
  addLayer: (options?: NewLayerOptions) => void;
  addGroup: (options?: NewGroupOptions) => void;
  duplicateActiveLayer: (options?: DuplicateLayerOptions) => void;
  deleteActiveLayer: () => void;
  moveActiveLayer: (direction: -1 | 1) => void;
  moveActiveLayerToBoundary: (direction: -1 | 1) => void;
  reorderLayer: (layerId: string, targetId: string, position: LayerDropPosition) => void;
  setLayerVisibility: (layerId: string, visible: boolean) => void;
  isolateLayerVisibility: (layerId: string) => void;
  showAllLayers: () => void;
  setLayerLocked: (layerId: string, locked: boolean) => void;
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
  setLayerBlendMode: (layerId: string, blendMode: BlendMode) => void;
  setLayerClipToBelow: (layerId: string, clipToBelow: boolean) => void;
  setAdjustmentScope: (layerId: string, scope: AdjustmentScope) => void;
  selectEffect: (nodeId: string | null) => void;
  addEffectToActiveLayer: (type: AdjustmentOpType) => void;
  applyPreset: (presetId: string) => void;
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
  applyLayerStylePreset: (presetId: string) => void;
  customLayerStylePresets: LayerStylePreset[];
  saveCurrentLayerStylesAsPreset: (label?: string) => void;
  deleteCustomLayerStylePreset: (presetId: string) => void;
  addTextLayer: (request?: Point | TextLayerOptions) => void;
  applyTextStylePreset: (presetId: string) => void;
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
  addAdjustmentLayer: (type: AdjustmentOpType) => void;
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
  toggleGroupCollapsed: (layerId: string) => void;
  setAllGroupsCollapsed: (collapsed: boolean) => void;
  addLayerMask: (fill: MaskFill) => void;
  deleteLayerMask: (layerId: string) => void;
  toggleLayerMaskEnabled: (layerId: string) => void;
  applyLayerMask: (layerId: string) => void;
  groupActiveLayer: () => void;
  ungroupLayer: (layerId: string) => void;
}

export const useEditorStore = create<EditorState>((set, get) => {
  const setDocumentFromCommand = (document: Document) => {
    set((state) => setDocumentForLayerMutation(document, state));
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

  const commandWithFreshCanvasLifecycle = (
    command: Command,
    options: DocumentMutationOptions | undefined,
  ): { command: Command; consumesFreshCanvas: boolean } => {
    const startContext = get().documentStartContext;
    const consumesFreshCanvas = options?.consumesFreshCanvas === true && startContext === 'blank-canvas';

    if (!consumesFreshCanvas) {
      return { command, consumesFreshCanvas: false };
    }

    return {
      consumesFreshCanvas: true,
      command: {
        ...command,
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

  const executeCommand = (command: Command, options?: DocumentMutationOptions) => {
    const contextualCommand = commandWithFreshCanvasLifecycle(command, options).command;
    contextualCommand.do();
    const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };
    set((state) => ({
      history: pushCommand(state.history, contextualCommand, buildHistoryTrimSignalHandler(warningRef)),
      historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
      dirty: state.document !== null,
    }));
  };

  const pushCompletedCommand = (command: Command, options?: DocumentMutationOptions) => {
    const contextual = commandWithFreshCanvasLifecycle(command, options);
    const warningRef: { warning: HistoryMemoryWarning | null } = { warning: null };

    set((state) => ({
      document: state.document ? bumpRevision(state.document) : state.document,
      documentStartContext: contextual.consumesFreshCanvas ? null : state.documentStartContext,
      history: pushCommand(state.history, contextual.command, buildHistoryTrimSignalHandler(warningRef)),
      historyMemoryWarning: warningRef.warning ?? state.historyMemoryWarning,
      pendingInitialFit: false,
      dirty: state.document !== null,
    }));
  };

  const bumpCurrentDocument = () => {
    set((state) => ({
      document: state.document ? bumpRevision(state.document) : state.document,
      pendingInitialFit: false,
      dirty: state.document !== null,
    }));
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

      for (const id of ids) {
        bridge.disposeBackup(id);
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
  ) => {
    const before = get().document;

    if (!before) {
      return;
    }

    const after = buildNext(before);

    if (after === before) {
      return;
    }

    executeCommand(
      {
        label,
        do: () => {
          resourceDo?.(before, after);
          setDocumentFromCommand(after);
        },
        undo: () => {
          resourceUndo?.(before, after);
          setDocumentFromCommand(before);
        },
        memoryBytes,
        dispose: disposeBackups(backupIds),
      },
      options,
    );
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
  const panelDockLayout = loadPanelDockLayoutPrefs();

  return {
    activeTool: 'move',
    appearance: loadAppearance(),
    experienceMode: loadExperienceMode(),
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    recentColors: [],
    savedColors: loadSavedColors(),
    toolOptions: DEFAULT_TOOL_OPTIONS,
    activeEssentialPanel: panelDockLayout.activeEssentialPanel,
    collapsedPanels: { ...panelDockLayout.collapsedPanels },
    panelWidth: loadPanelDockWidth(),
    showRulers: true,
    showGuides: true,
    snapToGuides: true,
    showPixelGrid: false,
    showPanels: panelDockLayout.showPanels,
    showPerfHud: false,
    zenMode: false,
    compareEffectsEnabled: false,
    compareEffectsSplit: 0.5,
    compareEffectsPeek: false,
    effectSoloTarget: null,
    documentStartContext: null,
    document: null,
    dirty: false,
    savedProjectName: null,
    customPresets: loadCustomPresets(),
    customLayerStylePresets: loadCustomLayerStylePresets(),
    customTextStylePresets: loadCustomTextStylePresets(),
    recentFiles: loadRecentFiles(),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    canvasSize: { width: 1, height: 1, dpr: 1 },
    activeLayerId: null,
    cursor: null,
    history: createHistoryState(),
    historyMemoryWarning: null,
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: loadPinnedColorSamplers(),
    resourceBridge: null,
    setActiveTool: (tool) => set({ activeTool: tool }),
    setAppearanceTheme: (theme) => set((state) => {
      if (state.appearance.theme === theme) {
        return {};
      }

      const appearance: AppearanceState = { ...state.appearance, theme };
      saveAppearance(appearance);
      applyAppearance(appearance);

      return { appearance };
    }),
    toggleAppearanceTheme: () => set((state) => {
      const appearance: AppearanceState = {
        ...state.appearance,
        theme: resolveThemeMode(state.appearance.theme) === 'light' ? 'dark' : 'light',
      };
      saveAppearance(appearance);
      applyAppearance(appearance);

      return { appearance };
    }),
    setAppearanceAccent: (accent) => set((state) => {
      const normalized = normalizeHexColor(accent);

      if (!normalized || normalized === state.appearance.accent) {
        return {};
      }

      const appearance: AppearanceState = { ...state.appearance, accent: normalized };
      saveAppearance(appearance);
      applyAppearance(appearance);

      return { appearance };
    }),
    setExperienceMode: (mode) => set((state) => {
      if (state.experienceMode === mode) {
        return {};
      }

      saveExperienceMode(mode);
      applyExperienceMode(mode);

      return { experienceMode: mode };
    }),
    toggleExperienceMode: () => set((state) => {
      const experienceMode = nextExperienceMode(state.experienceMode);

      saveExperienceMode(experienceMode);
      applyExperienceMode(experienceMode);

      return { experienceMode };
    }),
    setForegroundColor: (color) => set((state) => {
      const normalized = normalizeHexColor(color);

      return normalized
        ? { foregroundColor: normalized, recentColors: recentColorsWith(state.recentColors, normalized) }
        : {};
    }),
    setBackgroundColor: (color) => set((state) => {
      const normalized = normalizeHexColor(color);

      return normalized
        ? { backgroundColor: normalized, recentColors: recentColorsWith(state.recentColors, normalized) }
        : {};
    }),
    clearRecentColors: () => set((state) => state.recentColors.length > 0 ? { recentColors: [] } : {}),
    addSavedColor: (color) => set((state) => {
      const savedColors = savedColorsWith(state.savedColors, color);

      if (stringListsEqual(savedColors, state.savedColors)) {
        return {};
      }

      persistSavedColors(savedColors);
      return { savedColors };
    }),
    addSavedColors: (colors) => set((state) => {
      const savedColors = savedColorsWithMany(state.savedColors, colors);

      if (stringListsEqual(savedColors, state.savedColors)) {
        return {};
      }

      persistSavedColors(savedColors);
      return { savedColors };
    }),
    clearSavedColors: () => set((state) => {
      if (state.savedColors.length === 0) {
        return {};
      }

      persistSavedColors([]);
      return { savedColors: [] };
    }),
    deleteSavedColor: (color) => set((state) => {
      const savedColors = savedColorsWithout(state.savedColors, color);

      if (stringListsEqual(savedColors, state.savedColors)) {
        return {};
      }

      persistSavedColors(savedColors);
      return { savedColors };
    }),
    sortSavedColorsByHue: () => set((state) => {
      const savedColors = sortSavedColorsByHueList(state.savedColors);

      if (stringListsEqual(savedColors, state.savedColors)) {
        return {};
      }

      persistSavedColors(savedColors);
      return { savedColors };
    }),
    recordPickedColor: (readout) => set((state) => {
      const normalized = normalizeHexColor(readout.hex);

      if (!normalized) {
        return {};
      }

      const lastPickedColor = { ...readout, hex: normalized };

      return {
        lastPickedColor,
        lastPickedColorContext: colorSamplerContext(state.document, lastPickedColor),
      };
    }),
    pinLastPickedColor: (name) => {
      const state = get();

      if (!state.lastPickedColor) {
        return null;
      }

      const record = createPinnedColorSampler(
        state.lastPickedColor,
        state.lastPickedColorContext ?? colorSamplerContext(state.document, state.lastPickedColor),
        { name: name ?? nextPinnedColorSamplerName(state.pinnedColorSamplers) },
      );

      if (!record) {
        return null;
      }

      const pinnedColorSamplers = appendPinnedColorSampler(state.pinnedColorSamplers, record);
      persistPinnedColorSamplers(pinnedColorSamplers);
      set({ pinnedColorSamplers });
      return record.id;
    },
    renamePinnedColorSampler: (id, name) => set((state) => {
      const existing = state.pinnedColorSamplers.find((record) => record.id === id);
      const normalizedName = name.trim().slice(0, 80);

      if (!existing || normalizedName.length === 0 || normalizedName === existing.name) {
        return {};
      }

      const pinnedColorSamplers = renamePinnedColorSamplerRecord(state.pinnedColorSamplers, id, normalizedName);
      persistPinnedColorSamplers(pinnedColorSamplers);
      return { pinnedColorSamplers };
    }),
    deletePinnedColorSampler: (id) => set((state) => {
      if (!state.pinnedColorSamplers.some((record) => record.id === id)) {
        return {};
      }

      const pinnedColorSamplers = removePinnedColorSampler(state.pinnedColorSamplers, id);
      persistPinnedColorSamplers(pinnedColorSamplers);
      return { pinnedColorSamplers };
    }),
    clearPinnedColorSamplers: () => set((state) => {
      if (state.pinnedColorSamplers.length === 0) {
        return {};
      }

      persistPinnedColorSamplers([]);
      return { pinnedColorSamplers: [] };
    }),
    refreshPinnedColorSampler: (id) => {
      const state = get();

      if (!state.lastPickedColor || !state.pinnedColorSamplers.some((record) => record.id === id)) {
        return false;
      }

      const pinnedColorSamplers = refreshPinnedColorSamplerRecord(
        state.pinnedColorSamplers,
        id,
        state.lastPickedColor,
        state.lastPickedColorContext ?? colorSamplerContext(state.document, state.lastPickedColor),
      );
      persistPinnedColorSamplers(pinnedColorSamplers);
      set({ pinnedColorSamplers });
      return true;
    },
    swapColors: () => set((state) => ({ foregroundColor: state.backgroundColor, backgroundColor: state.foregroundColor })),
    resetColors: () => set({ foregroundColor: DEFAULT_FOREGROUND_COLOR, backgroundColor: DEFAULT_BACKGROUND_COLOR }),
    updateToolOptions: (options) =>
      set((state) => ({
        toolOptions: {
          ...state.toolOptions,
          ...options,
        },
      })),
    setActiveEssentialPanel: (panel) =>
      set((state) => {
        if (panel === state.activeEssentialPanel) {
          return {};
        }

        persistPanelLayout(panel, state.collapsedPanels, state.showPanels);
        return { activeEssentialPanel: panel };
      }),
    setAllPanelsCollapsed: (collapsed) =>
      set((state) => {
        if (state.experienceMode === 'essentials') {
          return {};
        }

        const collapsedPanels = panelsCollapsedState(state.collapsedPanels, state.experienceMode, collapsed);
        persistPanelLayout(state.activeEssentialPanel, collapsedPanels, state.showPanels);

        return { collapsedPanels };
      }),
    focusPanel: (panel) => set((state) => {
      if (state.experienceMode === 'essentials') {
        if (!isEssentialPanelDockPanelId(panel)) {
          return {};
        }

        const activeEssentialPanel = panel;

        if (activeEssentialPanel === state.activeEssentialPanel) {
          return {};
        }

        persistPanelLayout(activeEssentialPanel, state.collapsedPanels, state.showPanels);
        return { activeEssentialPanel };
      }

      const collapsedPanels = focusedPanelState(state.collapsedPanels, state.experienceMode, panel);
      persistPanelLayout(state.activeEssentialPanel, collapsedPanels, state.showPanels);

      return { collapsedPanels };
    }),
    setPanelWidth: (width) =>
      set((state) => {
        const panelWidth = clampPanelDockWidth(width);

        if (panelWidth === state.panelWidth) {
          return {};
        }

        persistPanelDockWidth(panelWidth);
        return { panelWidth };
      }),
    togglePanel: (panel) =>
      set((state) => {
        if (!visiblePanelDockPanelIds(state.experienceMode).includes(panel)) {
          return {};
        }

        if (state.experienceMode === 'essentials') {
          if (!isEssentialPanelDockPanelId(panel)) {
            return {};
          }

          const activeEssentialPanel = panel;

          if (activeEssentialPanel === state.activeEssentialPanel) {
            return {};
          }

          persistPanelLayout(activeEssentialPanel, state.collapsedPanels, state.showPanels);
          return { activeEssentialPanel };
        }

        const collapsedPanels = {
          ...state.collapsedPanels,
          [panel]: !state.collapsedPanels[panel],
        };
        persistPanelLayout(state.activeEssentialPanel, collapsedPanels, state.showPanels);

        return { collapsedPanels };
      }),
    toggleRulers: () => set((state) => ({ showRulers: !state.showRulers })),
    toggleGuides: () => set((state) => ({ showGuides: !state.showGuides })),
    toggleGuideSnapping: () => set((state) => ({ snapToGuides: !state.snapToGuides })),
    togglePixelGrid: () => set((state) => ({ showPixelGrid: !state.showPixelGrid })),
    togglePanels: () => set((state) => {
      const showPanels = !state.showPanels;
      persistPanelLayout(state.activeEssentialPanel, state.collapsedPanels, showPanels);

      return { showPanels };
    }),
    togglePerfHud: () => set((state) => ({ showPerfHud: !state.showPerfHud })),
    toggleZenMode: () => set((state) => ({ zenMode: !state.zenMode })),
    setZenMode: (zenMode) => set({ zenMode }),
    setCompareEffectsEnabled: (enabled) => set((state) => {
      if (enabled === state.compareEffectsEnabled) {
        return {};
      }

      if (enabled && !effectComparisonSummary(state.document).available) {
        return {};
      }

      return { compareEffectsEnabled: enabled };
    }),
    toggleCompareEffects: () => set((state) => {
      if (state.compareEffectsEnabled) {
        return { compareEffectsEnabled: false };
      }

      return effectComparisonSummary(state.document).available
        ? { compareEffectsEnabled: true }
        : {};
    }),
    setCompareEffectsSplit: (split) => set((state) => {
      if (!state.compareEffectsEnabled || !effectComparisonSummary(state.document).available) {
        return {};
      }

      const compareEffectsSplit = normalizeEffectComparisonSplit(split);
      return compareEffectsSplit === state.compareEffectsSplit ? {} : { compareEffectsSplit };
    }),
    setCompareEffectsPeek: (peek) => set((state) => {
      if (peek === state.compareEffectsPeek) {
        return {};
      }

      if (peek && !effectComparisonSummary(state.document).available) {
        return {};
      }

      return { compareEffectsPeek: peek };
    }),
    setEffectSoloTarget: (target) => set((state) => {
      if (target === null) {
        return state.effectSoloTarget === null ? {} : { effectSoloTarget: null };
      }

      if (
        state.effectSoloTarget?.documentId === target.documentId
        && state.effectSoloTarget.layerId === target.layerId
        && state.effectSoloTarget.nodeId === target.nodeId
      ) {
        return {};
      }

      return state.document
        && state.selectedEffectId === target.nodeId
        && effectSoloTargetAvailable(state.document, target)
        ? { effectSoloTarget: target }
        : {};
    }),
    resetWorkspace: () => set((state) => {
      const collapsedPanels = state.experienceMode === 'pro'
        ? { ...state.collapsedPanels }
        : state.collapsedPanels;
      const activeEssentialPanel = state.experienceMode === 'essentials'
        ? DEFAULT_ACTIVE_ESSENTIAL_PANEL
        : state.activeEssentialPanel;

      if (state.experienceMode === 'pro') {
        for (const panel of visiblePanelDockPanelIds(state.experienceMode)) {
          collapsedPanels[panel] = DEFAULT_COLLAPSED_PANELS[panel];
        }
      }

      persistPanelDockWidth(PANEL_DOCK_DEFAULT_WIDTH);
      persistPanelLayout(activeEssentialPanel, collapsedPanels, true);
      resetPanelDockAuxiliaryPrefs();

      return {
        activeEssentialPanel,
        collapsedPanels,
        panelWidth: PANEL_DOCK_DEFAULT_WIDTH,
        showRulers: true,
        showGuides: true,
        snapToGuides: true,
        showPixelGrid: false,
        showPanels: true,
        showPerfHud: false,
        zenMode: false,
        compareEffectsEnabled: false,
        compareEffectsSplit: 0.5,
        compareEffectsPeek: false,
        effectSoloTarget: null,
      };
    }),
    captureDocumentSession: () => {
      const state = get();

      return {
        document: state.document,
        dirty: state.dirty,
        savedProjectName: state.savedProjectName,
        viewport: state.viewport,
        activeLayerId: state.activeLayerId,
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
    restoreDocumentSession: (session) => set({
      document: session.document,
      dirty: session.dirty,
      savedProjectName: session.savedProjectName,
      viewport: session.viewport,
      activeLayerId: session.activeLayerId,
      history: session.history,
      layerThumbnails: session.layerThumbnails,
      pendingInitialFit: session.pendingInitialFit,
      opacityDraft: session.opacityDraft,
      effectDraft: session.effectDraft,
      selectedEffectId: session.selectedEffectId,
      activeEditTarget: session.activeEditTarget,
      lastPickedColor: session.lastPickedColor,
      lastPickedColorContext: session.lastPickedColorContext,
      compareEffectsEnabled: session.compareEffectsEnabled,
      compareEffectsSplit: session.compareEffectsSplit,
      compareEffectsPeek: session.compareEffectsPeek,
      effectSoloTarget: session.effectSoloTarget,
      documentStartContext: session.documentStartContext,
      cursor: null,
    }),
    disposeDocumentSession: (session) => {
      clearHistoryState(session.history);
      const bridge = get().resourceBridge;

      if (!bridge || !session.document) {
        return;
      }

      for (const layer of session.document.layers) {
        // disposeLayer is intentionally idempotent. Raster layers own a source
        // texture, while masked groups/adjustments own a dummy source plus the
        // mask in the same resource entry. Visiting every model id also cleans
        // up a non-raster backing texture left by an older document version.
        bridge.disposeLayer(layer.id);
      }
    },
    setDocument: (document, options) =>
      set((state) => {
        const canFit = document !== null && hasMeasuredCanvas(state.canvasSize);

        return {
          document,
          dirty: options?.dirty ?? false,
          savedProjectName: options?.savedProjectName ?? null,
          activeLayerId: document?.activeLayerId ?? null,
          cursor: null,
          history: createHistoryState(),
          historyMemoryWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document?.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
          lastPickedColor: null,
          lastPickedColorContext: null,
          compareEffectsEnabled: false,
          compareEffectsSplit: 0.5,
          compareEffectsPeek: false,
          effectSoloTarget: null,
          documentStartContext: document ? (options?.startContext ?? null) : null,
          pendingInitialFit: document !== null && !canFit,
          viewport: canFit ? fitViewport(document, state.canvasSize) : state.viewport,
        };
      }),
    previewDocument: (document) => set((state) => setDocumentForLayerMutation(document, state)),
    commitDocumentChange: (label, before, after, options) => {
      if (before === after) {
        return;
      }

      const command: Command = {
        label,
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(before),
      };
      pushCompletedCommand(command, options);
      setDocumentFromCommand(after);
    },
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
      pushCompletedCommand(
        {
          label,
          do: () => {
            redo();
            setDocumentFromCommand(after);
          },
          undo: () => {
            undo();
            setDocumentFromCommand(before);
          },
          memoryBytes,
          dispose: disposeBackups(backupIds),
        },
        options,
      );
      setDocumentFromCommand(after);
    },
    commitCompletedResourceCommand: (label, redo, undo, backupIds, memoryBytes, options) => {
      pushCompletedCommand(
        {
          label,
          do: () => {
            redo();
            bumpCurrentDocument();
          },
          undo: () => {
            undo();
            bumpCurrentDocument();
          },
          memoryBytes,
          dispose: disposeBackups(backupIds),
        },
        options,
      );
    },
    markDocumentDirty: bumpCurrentDocument,
    markDocumentSaved: (projectName) =>
      set((state) => ({
        dirty: false,
        savedProjectName: projectName === undefined ? state.savedProjectName : projectName,
      })),
    rememberRecentFile: (name, kind) => set({ recentFiles: rememberRecentFile({ name, kind }) }),
    clearRecentFiles: () => set({ recentFiles: clearStoredRecentFiles() }),
    newDocument: (width, height) => {
      const document = createBlankDocument(width, height);
      set((state) => {
        const canFit = hasMeasuredCanvas(state.canvasSize);

        return {
          document,
          dirty: true,
          savedProjectName: null,
          activeLayerId: document.activeLayerId,
          cursor: null,
          history: createHistoryState(),
          historyMemoryWarning: null,
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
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
    },
    resizeCanvas: (width, height, anchor = 'top-left') => {
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));
      runDocumentCommand('Canvas size', (document) => {
        if (document.width === safeWidth && document.height === safeHeight) {
          return document;
        }

        const offset = canvasAnchorOffset(anchor, safeWidth - document.width, safeHeight - document.height);
        const layers = document.layers.map((layer) => {
          if (layer.type === 'group') {
            return { ...layer, sourceSize: { w: safeWidth, h: safeHeight }, size: { w: safeWidth, h: safeHeight } };
          }

          if (layer.type === 'adjustment') {
            return {
              ...layer,
              offset: { x: 0, y: 0 },
              sourceSize: { w: safeWidth, h: safeHeight },
              size: { w: safeWidth, h: safeHeight },
            };
          }

          return {
            ...layer,
            offset: {
              x: layer.offset.x + offset.x,
              y: layer.offset.y + offset.y,
            },
          };
        });

        return bumpRevision({
          ...document,
          width: safeWidth,
          height: safeHeight,
          guides: shiftGuidesForCanvas(document.guides, offset, { width: safeWidth, height: safeHeight }),
          layers,
          selection: document.selection && document.selection.width === safeWidth && document.selection.height === safeHeight
            ? document.selection
            : null,
        });
      });
    },
    addGuide: (orientation, position) => {
      const document = get().document;

      if (!document) {
        return null;
      }

      const normalizedPosition = normalizeGuidePosition(orientation, position, document);

      if (normalizedPosition === null) {
        return null;
      }

      const existing = document.guides.find((guide) => (
        guide.orientation === orientation && Math.abs(guide.position - normalizedPosition) < 1e-6
      ));

      if (existing) {
        return existing.id;
      }

      const guide: Guide = {
        id: createId('guide'),
        orientation,
        position: normalizedPosition,
      };
      runDocumentCommand('Add ' + orientation + ' guide', (current) => bumpRevision({
        ...current,
        guides: [...current.guides, guide],
      }));

      return guide.id;
    },
    moveGuide: (guideId, position) => {
      runDocumentCommand('Move guide', (document) => {
        const guide = document.guides.find((candidate) => candidate.id === guideId);

        if (!guide) {
          return document;
        }

        const normalizedPosition = normalizeGuidePosition(guide.orientation, position, document);

        if (normalizedPosition === null || Math.abs(guide.position - normalizedPosition) < 1e-6) {
          return document;
        }

        return bumpRevision({
          ...document,
          guides: document.guides.map((candidate) => (
            candidate.id === guideId ? { ...candidate, position: normalizedPosition } : candidate
          )),
        });
      });
    },
    deleteGuide: (guideId) => {
      runDocumentCommand('Delete guide', (document) => {
        const guides = document.guides.filter((guide) => guide.id !== guideId);

        return guides.length === document.guides.length
          ? document
          : bumpRevision({ ...document, guides });
      });
    },
    clearGuides: () => {
      runDocumentCommand('Clear guides', (document) => (
        document.guides.length === 0 ? document : bumpRevision({ ...document, guides: [] })
      ));
    },
    setViewport: (viewport) =>
      set((state) => ({
        viewport: {
          ...state.viewport,
          ...viewport,
          zoom: viewport.zoom === undefined ? state.viewport.zoom : clampZoom(viewport.zoom),
        },
        pendingInitialFit: false,
      })),
    zoomTo: (zoom) =>
      set((state) => ({
        viewport: {
          ...state.viewport,
          zoom: clampZoom(zoom),
        },
        pendingInitialFit: false,
      })),
    zoomAtPoint: (pointX, pointY, zoom) =>
      set((state) => {
        const nextZoom = clampZoom(zoom);
        const imageX = (pointX - state.viewport.panX) / state.viewport.zoom;
        const imageY = (pointY - state.viewport.panY) / state.viewport.zoom;

        return {
          viewport: {
            zoom: nextZoom,
            panX: pointX - imageX * nextZoom,
            panY: pointY - imageY * nextZoom,
          },
          pendingInitialFit: false,
        };
      }),
    fitToWindow: () =>
      set((state) => ({
        viewport: fitViewport(state.document, state.canvasSize),
        pendingInitialFit: false,
      })),
    actualSize: () =>
      set((state) => {
        if (!state.document) {
          return { viewport: { ...state.viewport, zoom: 1 }, pendingInitialFit: false };
        }

        return {
          viewport: {
            zoom: 1,
            panX: Math.round((state.canvasSize.width - state.document.width) / 2),
            panY: Math.round((state.canvasSize.height - state.document.height) / 2),
          },
          pendingInitialFit: false,
        };
      }),
    setActiveLayer: (layerId) =>
      set((state) => {
        if (!state.document) {
          return { activeLayerId: null };
        }

        const document = setDocumentActiveLayer(state.document, layerId);
        const activeLayerChanged = document.activeLayerId !== state.document.activeLayerId;

        return {
          document,
          activeLayerId: document.activeLayerId,
          activeEditTarget: { kind: 'layer', layerId },
          effectSoloTarget: activeLayerChanged ? null : state.effectSoloTarget,
          selectedEffectId: activeLayerChanged ? null : state.selectedEffectId,
        };
      }),
    setCanvasSize: (canvasSize) =>
      set((state) => {
        const shouldFit = state.pendingInitialFit && state.document !== null && hasMeasuredCanvas(canvasSize);

        return {
          canvasSize,
          viewport: shouldFit ? fitViewport(state.document, canvasSize) : state.viewport,
          pendingInitialFit: shouldFit ? false : state.pendingInitialFit,
        };
      }),
    setCursor: (cursor) => set({ cursor }),
    setResourceBridge: (bridge) => set({ resourceBridge: bridge }),
    setLayerThumbnails: (thumbnails) => set({ layerThumbnails: thumbnails }),
    setActiveEditTarget: (target) => set({ activeEditTarget: target }),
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
      const result = undoCommand(get().history);

      if (!result.command) {
        return;
      }

      result.command.undo();
      set({ history: result.history, dirty: get().document !== null });
    },
    redo: () => {
      const result = redoCommand(get().history);

      if (!result.command) {
        return;
      }

      result.command.do();
      set({ history: result.history, dirty: get().document !== null });
    },
    jumpToHistory: (entryIndex) => {
      const targetUndoLength = Math.max(0, entryIndex + 1);
      let history = get().history;

      while (history.undoStack.length > targetUndoLength) {
        const result = undoCommand(history);

        if (!result.command) {
          break;
        }

        result.command.undo();
        history = result.history;
      }

      while (history.undoStack.length < targetUndoLength) {
        const result = redoCommand(history);

        if (!result.command) {
          break;
        }

        result.command.do();
        history = result.history;
      }

      set({ history, dirty: get().document !== null });
    },
    clearHistory: () => {
      set((state) => ({ history: clearHistoryState(state.history) }));
    },
    dismissHistoryMemoryWarning: () => {
      set((state) => (state.historyMemoryWarning ? { historyMemoryWarning: null } : {}));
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
    duplicateActiveLayer: (options = {}) => {
      const before = get().document;
      const active = before ? activeLayer(before) : null;

      if (!before || !active) {
        return;
      }

      const rootName = options.name?.trim() || duplicateLayerNameDraft(before.layers, active);
      const { clones, resourcePairs } = cloneLayerTree(before, active, rootName);
      const subtreeIds = getLayerAndDescendantIds(before, active.id);
      const lastSubtreeIndex = before.layers.reduce((lastIndex, layer, index) => (subtreeIds.has(layer.id) ? index : lastIndex), -1);

      runDocumentCommand(
        'Duplicate layer',
        (document) => {
          const layers = [...document.layers];
          layers.splice(lastSubtreeIndex + 1, 0, ...clones);
          return replaceLayers(document, layers, clones[0]?.id ?? document.activeLayerId);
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
      );
    },
    deleteActiveLayer: () => {
      const document = get().document;

      if (!document || !document.activeLayerId) {
        return;
      }

      const deletedLayerId = document.activeLayerId;
      const deletedIds = getLayerAndDescendantIds(document, deletedLayerId);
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
        (current) => removeLayerTree(current, deletedLayerId),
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
      runDocumentCommand('Reorder layer', (document) => reorderLayer(document, layerId, targetId, position));
    },
    setLayerVisibility: (layerId, visible) => {
      runDocumentCommand(visible ? 'Show layer' : 'Hide layer', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.visible === visible) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, visible }));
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
    setLayerLocked: (layerId, locked) => {
      runDocumentCommand(locked ? 'Lock layer' : 'Unlock layer', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.locked === locked) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, locked }));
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

        return updateLayer(document, layerId, (current) => ({ ...current, offset: nextOffset }));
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

        return updateLayer(document, layer.id, (current) => ({ ...current, offset: nextOffset }));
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

        return updateLayer(document, layer.id, (current) => ({ ...current, offset: nextOffset }));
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

        return updateLayer(document, layer.id, (current) => ({ ...current, offset: nextOffset }));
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
          layer.offset.x === 0 &&
          layer.offset.y === 0 &&
          Math.abs(layer.rotation) < 1e-6 &&
          layer.size.w === sourceSize.w &&
          layer.size.h === sourceSize.h
        ) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          offset: { x: 0, y: 0 },
          rotation: 0,
          size: { ...layerSourceSize(current) },
        }));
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
        ...candidate,
        offset: fitted.offset,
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
        ...candidate,
        offset: filled.offset,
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
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (!layer || layer.opacity === nextOpacity) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, opacity: nextOpacity }));
      });
    },
    beginLayerOpacityChange: (layerId) => {
      const document = get().document;

      if (!document) {
        return;
      }

      set({ opacityDraft: { layerId, before: document } });
    },
    previewLayerOpacity: (layerId, opacity) => {
      const document = get().document;

      if (!document) {
        return;
      }

      const nextOpacity = Math.min(1, Math.max(0, opacity));
      set((state) => setDocumentForLayerMutation(updateLayer(document, layerId, (layer) => ({ ...layer, opacity: nextOpacity })), state));
    },
    commitLayerOpacityChange: (layerId) => {
      const draft = get().opacityDraft;
      const after = get().document;

      if (!draft || draft.layerId !== layerId || !after) {
        set({ opacityDraft: null });
        return;
      }

      const beforeOpacity = draft.before.layers.find((layer) => layer.id === layerId)?.opacity;
      const afterOpacity = after.layers.find((layer) => layer.id === layerId)?.opacity;
      set({ opacityDraft: null });

      if (beforeOpacity === afterOpacity || beforeOpacity === undefined || afterOpacity === undefined) {
        return;
      }

      executeCommand({
        label: 'Change layer opacity',
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(draft.before),
      });
    },
    setLayerBlendMode: (layerId, blendMode) => {
      runDocumentCommand('Change blend mode', (document) => {
        const layer = document.layers.find((candidate) => candidate.id === layerId);

        if (
          !layer
          || layer.type === 'adjustment'
          || layer.blendMode === blendMode
          || (blendMode === 'pass-through' && layer.type !== 'group')
        ) {
          return document;
        }

        return updateLayer(document, layerId, (current) => ({ ...current, blendMode }));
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
    selectEffect: (nodeId) => set((state) => ({
      effectSoloTarget: state.effectSoloTarget?.nodeId === nodeId ? state.effectSoloTarget : null,
      selectedEffectId: nodeId,
    })),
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
    applyPreset: (presetId) => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;

      if (!before || !layer || layer.type === 'group') {
        return;
      }

      const preset = getPreset(presetId) ?? get().customPresets.find((entry) => entry.id === presetId);

      if (!preset || preset.nodes.length === 0) {
        return;
      }

      const nodes = instantiateOpPresetNodes(
        preset,
        opPresetInstanceKey(before.id, before.revision, layer.id, preset.id),
      );

      if (nodes.length === 0) {
        return;
      }
      const after = updateLayer(before, layer.id, (current) => ({
        ...current,
        effects: [...current.effects, ...nodes],
      }));
      const lastId = nodes[nodes.length - 1]?.id ?? null;

      executeCommand({
        label: 'Apply ' + preset.label,
        do: () => {
          setDocumentFromCommand(after);
          set({ effectSoloTarget: null, selectedEffectId: lastId });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ effectSoloTarget: null, selectedEffectId: null });
        },
      });
    },
    saveCurrentLayerAsPreset: (label) => {
      const document = get().document;
      const layer = document ? activeLayer(document) : null;

      if (!document || !layer || layer.type === 'group' || layer.effects.length === 0) {
        return;
      }

      const nodes = layer.effects.map((effect) => ({
        type: effect.type,
        enabled: effect.enabled,
        opacity: effect.opacity,
        params: JSON.parse(JSON.stringify(effect.params)) as typeof effect.params,
      }));
      const currentPresets = get().customPresets;
      const preset: OpPreset = { id: createId('preset'), label: customPresetLabel(label, currentPresets), nodes };
      const customPresets = [...currentPresets, preset];
      persistCustomPresets(customPresets);
      set({ customPresets });
    },
    deleteCustomPreset: (presetId) => {
      const customPresets = get().customPresets.filter((preset) => preset.id !== presetId);
      persistCustomPresets(customPresets);
      set({ customPresets });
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
    saveCurrentLayerStylesAsPreset: (label) => {
      const document = get().document;
      const layer = document ? activeLayer(document) : null;

      if (!document || !layer || layer.type === 'group' || layer.styles.length === 0) {
        return;
      }

      const styles = layer.styles.map((style) => ({
        type: style.type,
        enabled: style.enabled,
        params: JSON.parse(JSON.stringify(style.params)) as LayerStylePreset['styles'][number]['params'],
      }));
      const currentPresets = get().customLayerStylePresets;
      const preset: LayerStylePreset = { id: createId('stylepreset'), label: customPresetLabel(label, currentPresets), styles };
      const customLayerStylePresets = [...currentPresets, preset];
      persistCustomLayerStylePresets(customLayerStylePresets);
      set({ customLayerStylePresets });
    },
    deleteCustomLayerStylePreset: (presetId) => {
      const customLayerStylePresets = get().customLayerStylePresets.filter((preset) => preset.id !== presetId);
      persistCustomLayerStylePresets(customLayerStylePresets);
      set({ customLayerStylePresets });
    },
    applyLayerStylePreset: (presetId) => {
      const preset = getLayerStylePreset(presetId) ?? get().customLayerStylePresets.find((entry) => entry.id === presetId);

      if (!preset || preset.styles.length === 0) {
        return;
      }

      const styles = instantiateStylePreset(preset);
      runDocumentCommand('Apply ' + preset.label, (document) => {
        const layer = activeLayer(document);

        if (!layer || layer.type === 'group') {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: [...current.styles, ...styles] }));
      });
    },
    addTextLayer: (request) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const options = textLayerRequest(request);
      const baseText = createTextContent(before.width, before.height);
      const position = options.position;
      const content = options.content?.trim() || baseText.content;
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
            x: Math.max(0, Math.min(before.width - 1, Math.round(position.x))),
            y: Math.max(0, Math.min(before.height - 1, Math.round(position.y))),
          }
        : { ...baseText, align, bold, color, content, fontFamily, fontSize, fontWeight, fontStretch, italic, letterSpacing, lineHeight };
      const layer = createRasterLayer({
        name: options.name?.trim() || layerName(before, 'Text'),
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
          get().resourceBridge?.createLayer(layer);
          renderTextLayerPixels(layer);
        },
        undefined,
        undefined,
        undefined,
        { consumesFreshCanvas: true },
      );

      set({ activeLayerId: layer.id, effectSoloTarget: null, selectedEffectId: null });
    },
    applyTextStylePreset: (presetId) => {
      const preset = getTextStylePreset(presetId) ?? get().customTextStylePresets.find((entry) => entry.id === presetId);

      if (!preset) {
        return;
      }

      const renderTextLayer = (document: Document) => {
        const layer = activeLayer(document);
        if (layer?.text) {
          renderTextLayerPixels(layer);
        }
      };

      runDocumentCommand(
        'Apply ' + preset.label + ' text style',
        (document) => {
          const layer = activeLayer(document);

          if (!layer?.text) {
            return document;
          }

          return updateLayer(document, layer.id, (current) => (
            current.text
              ? (() => {
                  const sourceSize = layerSourceSize(current);
                  return { ...current, text: normalizeTextUpdate(current.text, preset.patch, sourceSize.w, sourceSize.h) };
                })()
              : current
          ));
        },
        (_before, after) => renderTextLayer(after),
        (before) => renderTextLayer(before),
      );
    },
    saveCurrentTextStyleAsPreset: (label) => {
      const document = get().document;
      const layer = document ? activeLayer(document) : null;

      if (!layer?.text) {
        return;
      }

      const patch: TextStylePreset['patch'] = {
        align: layer.text.align,
        bold: layer.text.bold,
        color: layer.text.color,
        fontFamily: layer.text.fontFamily,
        fontSize: layer.text.fontSize,
        fontWeight: layer.text.fontWeight,
        fontStretch: layer.text.fontStretch,
        italic: layer.text.italic,
        letterSpacing: layer.text.letterSpacing,
        lineHeight: layer.text.lineHeight,
      };
      const currentPresets = get().customTextStylePresets;
      const preset: TextStylePreset = {
        id: createId('textstyle'),
        label: customPresetLabel(label, [...TEXT_STYLE_PRESETS, ...currentPresets]),
        patch,
      };
      const customTextStylePresets = [...currentPresets, preset];
      persistCustomTextStylePresets(customTextStylePresets);
      set({ customTextStylePresets });
    },
    deleteCustomTextStylePreset: (presetId) => {
      const customTextStylePresets = get().customTextStylePresets.filter((preset) => preset.id !== presetId);
      persistCustomTextStylePresets(customTextStylePresets);
      set({ customTextStylePresets });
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
      runDocumentCommand('Toggle effect', (document) =>
        updateEffect(document, layerId, nodeId, (node) => ({ ...node, enabled: !node.enabled })),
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
      const document = get().document;

      if (!document) {
        return;
      }

      const next = setEffectOpacityValue(document, layerId, nodeId, value);
      const staged = get().effectDraft ? withTransientRevision(next) : next;
      set((state) => setDocumentForLayerMutation(staged, state));
    },
    beginEffectParamChange: (layerId, nodeId, kind = 'param') => {
      const document = get().document;

      if (!document || !findLayerEffect(document, layerId, nodeId)) {
        return;
      }

      set({ effectDraft: { layerId, nodeId, kind, before: document } });
    },
    previewEffectParam: (layerId, nodeId, paramName, value) => {
      const document = get().document;

      if (!document) {
        return;
      }

      const next = setEffectParamValue(document, layerId, nodeId, paramName, value);
      const staged = get().effectDraft ? withTransientRevision(next) : next;
      set((state) => setDocumentForLayerMutation(staged, state));
    },
    commitEffectParamChange: (layerId, nodeId) => {
      const draft = get().effectDraft;
      const after = get().document;

      if (!draft || draft.layerId !== layerId || draft.nodeId !== nodeId || !after) {
        set({ effectDraft: null });
        return;
      }

      set({ effectDraft: null });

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

      if (!before || !layer || layer.hasMask) {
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

      executeCommand({
        label,
        do: () => {
          get().resourceBridge?.createMask(layer, fillValue);

          if (fill === 'selection' && before.selection) {
            const sourceSelection = documentSelectionToSource(before.selection, layer);
            get().resourceBridge?.uploadMask(layer.id, sourceSelection.width, sourceSelection.height, sourceSelection.data);
          }

          setDocumentFromCommand(after);
          set({ activeEditTarget: { kind: 'mask', layerId: layer.id } });
        },
        undo: () => {
          if (layer.type === 'raster') {
            get().resourceBridge?.deleteMask(layer.id);
          } else {
            // createMask allocates a dummy source for non-raster owners. The
            // dummy has no independent document meaning, so undo must release
            // the entire entry rather than only deleting its mask.
            get().resourceBridge?.disposeLayer(layer.id);
          }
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
    groupActiveLayer: () => {
      const before = get().document;
      const layer = before ? activeLayer(before) : null;

      if (!before || !layer) {
        return;
      }

      const group = createGroupLayer({
        name: layerName(before, 'Group'),
        width: before.width,
        height: before.height,
        parentId: layer.parentId,
      });
      const layerIndex = before.layers.findIndex((candidate) => candidate.id === layer.id);

      runDocumentCommand('Group layer', (document) => {
        const layers = document.layers.map((candidate) =>
          candidate.id === layer.id ? { ...candidate, parentId: group.id } : candidate,
        );
        layers.splice(Math.max(0, layerIndex), 0, group);
        return replaceLayers(document, layers, group.id);
      });
    },
    ungroupLayer: (layerId) => {
      runDocumentCommand('Ungroup layer', (document) => {
        const group = document.layers.find((layer) => layer.id === layerId);

        if (!group || group.type !== 'group') {
          return document;
        }

        const layers = document.layers
          .filter((layer) => layer.id !== layerId)
          .map((layer) => (layer.parentId === layerId ? { ...layer, parentId: group.parentId } : layer));
        return replaceLayers(document, layers, group.parentId);
      });
    },
  };
});
