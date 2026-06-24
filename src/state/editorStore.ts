import { create } from 'zustand';

import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import {
  getLayerStylePreset,
  instantiateStylePreset,
  loadCustomLayerStylePresets,
  persistCustomLayerStylePresets,
  type LayerStylePreset,
} from '@/engine/layerStylePresets';
import { getPreset, loadCustomPresets, persistCustomPresets, type OpPreset } from '@/engine/ops/presets';
import { createAdjustmentNode, getOpDefinition, hasOp } from '@/engine/ops/registry';
import { duplicateLayerNameDraft } from '@/lib/layerNames';
import { LAYER_STYLE_LABELS } from '@/lib/layerStyleMeta';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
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
import { createAdjustmentLayer, createGroupLayer, createId, createLayerStyle, createRasterLayer, createTextContent, type Layer, type LayerColorLabel, type LayerStyle, type LayerStyleType, type TextContent } from '@/model/Layer';
import { renderTextToPixels } from '@/lib/text';
import { DEFAULT_TEXT_FONT_FAMILY } from '@/lib/textOptions';
import { hexToRgba, normalizeHexColor, rgbaToLinearTuple } from '@/lib/color';
import type { HistogramData } from '@/model/Histogram';
import type { BenchmarkResult, PerfStats } from '@/lib/perfStats';
import type { LiquifyMode } from '@/tools/paint/liquify';
import type { BlendMode, Point } from '@/model/types';
import {
  borderSelection,
  combineSelections,
  createFullSelection,
  featherSelection,
  growSelection,
  invertSelection as invertSelectionMask,
  shrinkSelection,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import type { DrawableKind } from '@/engine/Compositor';
import type { SelectCriterion } from '@/tools/select/fuzzy';
import type { GradientBlendSpace, GradientColorMode, GradientShape } from '@/tools/paint/gradient';
import { clearRecentFiles as clearStoredRecentFiles, loadRecentFiles, rememberRecentFile, type RecentFileEntry, type RecentFileKind } from '@/lib/recent';
import {
  loadSavedColors,
  persistSavedColors,
  savedColorsWith,
  savedColorsWithMany,
  savedColorsWithout,
  sortSavedColorsByHue as sortSavedColorsByHueList,
} from '@/lib/savedColors';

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
  | 'liquify'
  | 'text'
  | 'picker'
  | 'zoom'
  | 'hand';

export type PanelId = 'layers' | 'properties' | 'history' | 'color' | 'scopes' | 'navigator';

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
export type MarqueeShape = 'rectangle' | 'ellipse';
export type LassoMode = 'freehand' | 'polygon';
export type AspectRatioPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9';
export type PickerTarget = 'foreground' | 'background';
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
  italic?: boolean;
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
  selectionMode: SelectionCombineMode;
  marqueeShape: MarqueeShape;
  marqueeAspectRatio: AspectRatioPreset;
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
  pickerTarget: PickerTarget;
  pickerSampleMerged: boolean;
  pickerSampleSize: PickerSampleSize;
  textAlign: TextContent['align'];
  textBold: boolean;
  textContent: string;
  textFontFamily: string;
  textFontSize: number;
  textItalic: boolean;
  textLineHeight: number;
  cropAspectRatio: AspectRatioPreset;
}

export interface LayerThumbnail {
  layer?: string;
  mask?: string;
}

export interface LayerResourceBridge {
  createLayer: (layer: Layer, fill?: readonly [number, number, number, number]) => void;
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

interface EffectDraft {
  layerId: string;
  nodeId: string;
  before: Document;
}

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
const FIT_MARGIN = 56;
const MIN_MEASURED_CANVAS_EDGE = 32;
export const DEFAULT_FOREGROUND_COLOR = '#f2f2f4';
export const DEFAULT_BACKGROUND_COLOR = '#17171a';
const MAX_RECENT_COLORS = 12;
const MIN_TEXT_FONT_SIZE = 6;
const MAX_TEXT_FONT_SIZE = 400;
const MIN_TEXT_LINE_HEIGHT = 0.5;
const MAX_TEXT_LINE_HEIGHT = 3;
const DEFAULT_COLLAPSED_PANELS: Record<PanelId, boolean> = {
  layers: false,
  properties: false,
  history: false,
  color: false,
  // Scopes start collapsed: they are a power-user readout and run a per-edit
  // GPU readback only while the panel is open.
  scopes: true,
  // Navigator likewise samples the composite only while it is open.
  navigator: true,
};

const DEFAULT_TOOL_OPTIONS: ToolOptionsState = {
  selectionMode: 'replace',
  marqueeShape: 'rectangle',
  marqueeAspectRatio: 'free',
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
  pickerTarget: 'foreground',
  pickerSampleMerged: true,
  pickerSampleSize: 1,
  textAlign: 'left',
  textBold: true,
  textContent: 'New text',
  textFontFamily: DEFAULT_TEXT_FONT_FAMILY,
  textFontSize: 48,
  textItalic: false,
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
  state: Pick<EditorState, 'activeEditTarget'>,
): Pick<EditorState, 'document' | 'activeLayerId' | 'activeEditTarget' | 'pendingInitialFit'> {
  const targetLayer = state.activeEditTarget
    ? document.layers.find((layer) => layer.id === state.activeEditTarget?.layerId) ?? null
    : null;
  const activeEditTarget = targetLayer && (state.activeEditTarget?.kind === 'layer' || targetLayer.hasMask)
    ? state.activeEditTarget
    : document.activeLayerId
      ? { kind: 'layer' as const, layerId: document.activeLayerId }
      : null;

  return {
    document,
    activeLayerId: document.activeLayerId,
    activeEditTarget,
    pendingInitialFit: false,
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

function cloneLayerTree(document: Document, root: Layer, rootName?: string): { clones: Layer[]; rasterPairs: Array<{ sourceId: string; target: Layer }> } {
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
    rasterPairs: sourceLayers
      .map((layer, index) => ({ source: layer, target: clones[index] }))
      .filter((pair): pair is { source: Layer; target: Layer } => pair.target !== undefined && pair.source.type === 'raster')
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

function reorderLayerStyle(document: Document, layerId: string, styleId: string, targetStyleId: string): Document {
  if (styleId === targetStyleId) {
    return document;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const fromIndex = layer?.styles.findIndex((style) => style.id === styleId) ?? -1;
  const toIndex = layer?.styles.findIndex((style) => style.id === targetStyleId) ?? -1;

  if (!layer || fromIndex < 0 || toIndex < 0) {
    return document;
  }

  const styles = [...layer.styles];
  const [style] = styles.splice(fromIndex, 1);

  if (!style) {
    return document;
  }

  styles.splice(toIndex, 0, style);
  return updateLayer(document, layerId, (current) => ({ ...current, styles }));
}

function reorderEffect(document: Document, layerId: string, nodeId: string, targetNodeId: string): Document {
  if (nodeId === targetNodeId) {
    return document;
  }

  return updateLayer(document, layerId, (layer) => {
    const fromIndex = layer.effects.findIndex((effect) => effect.id === nodeId);
    const toIndex = layer.effects.findIndex((effect) => effect.id === targetNodeId);

    if (fromIndex < 0 || toIndex < 0) {
      return layer;
    }

    const effects = [...layer.effects];
    const [effect] = effects.splice(fromIndex, 1);

    if (!effect) {
      return layer;
    }

    effects.splice(toIndex, 0, effect);
    return { ...layer, effects };
  });
}

function findLayerEffect(document: Document, layerId: string, nodeId: string) {
  return document.layers.find((layer) => layer.id === layerId)?.effects.find((effect) => effect.id === nodeId) ?? null;
}

interface EditorState {
  activeTool: ToolId;
  foregroundColor: string;
  backgroundColor: string;
  recentColors: string[];
  savedColors: string[];
  toolOptions: ToolOptionsState;
  collapsedPanels: Record<PanelId, boolean>;
  showRulers: boolean;
  showPixelGrid: boolean;
  showPanels: boolean;
  showPerfHud: boolean;
  document: Document | null;
  dirty: boolean;
  savedProjectName: string | null;
  recentFiles: RecentFileEntry[];
  viewport: Viewport;
  canvasSize: CanvasSize;
  activeLayerId: string | null;
  cursor: CursorPosition | null;
  history: HistoryState;
  layerThumbnails: Record<string, LayerThumbnail>;
  pendingInitialFit: boolean;
  opacityDraft: OpacityDraft | null;
  effectDraft: EffectDraft | null;
  selectedEffectId: string | null;
  activeEditTarget: ActiveEditTarget | null;
  lastPickedColor: PickedColorReadout | null;
  resourceBridge: LayerResourceBridge | null;
  setActiveTool: (tool: ToolId) => void;
  setForegroundColor: (color: string) => void;
  setBackgroundColor: (color: string) => void;
  clearRecentColors: () => void;
  addSavedColor: (color: string) => void;
  addSavedColors: (colors: readonly string[]) => void;
  clearSavedColors: () => void;
  deleteSavedColor: (color: string) => void;
  sortSavedColorsByHue: () => void;
  recordPickedColor: (readout: PickedColorReadout) => void;
  swapColors: () => void;
  resetColors: () => void;
  updateToolOptions: (options: Partial<ToolOptionsState>) => void;
  togglePanel: (panel: PanelId) => void;
  toggleRulers: () => void;
  togglePixelGrid: () => void;
  togglePanels: () => void;
  togglePerfHud: () => void;
  resetWorkspace: () => void;
  setDocument: (document: Document | null, options?: { dirty?: boolean; savedProjectName?: string | null }) => void;
  previewDocument: (document: Document) => void;
  commitDocumentChange: (label: string, before: Document, after: Document) => void;
  commitCompletedDocumentResourceCommand: (
    label: string,
    before: Document,
    after: Document,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
  ) => void;
  commitCompletedResourceCommand: (
    label: string,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
  ) => void;
  markDocumentDirty: () => void;
  markDocumentSaved: (projectName?: string | null) => void;
  rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  clearRecentFiles: () => void;
  newDocument: (width: number, height: number, fill: NewDocumentFill) => void;
  resizeCanvas: (width: number, height: number, anchor?: CanvasAnchor) => void;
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
  setLayerRotation: (layerId: string, rotation: number) => void;
  setLayerOpacity: (layerId: string, opacity: number) => void;
  beginLayerOpacityChange: (layerId: string) => void;
  previewLayerOpacity: (layerId: string, opacity: number) => void;
  commitLayerOpacityChange: (layerId: string) => void;
  setLayerBlendMode: (layerId: string, blendMode: BlendMode) => void;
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
  reorderLayerStyle: (layerId: string, styleId: string, targetStyleId: string) => void;
  setLayerStyleParam: (styleId: string, param: string, value: number | string | boolean) => void;
  deleteLayerStyle: (styleId: string) => void;
  applyLayerStylePreset: (presetId: string) => void;
  customLayerStylePresets: LayerStylePreset[];
  saveCurrentLayerStylesAsPreset: (label?: string) => void;
  deleteCustomLayerStylePreset: (presetId: string) => void;
  addTextLayer: (request?: Point | TextLayerOptions) => void;
  setTextContent: (layerId: string, partial: Partial<TextContent>) => void;
  addAdjustmentLayer: (type: AdjustmentOpType) => void;
  toggleEffect: (layerId: string, nodeId: string) => void;
  duplicateEffect: (layerId: string, nodeId: string) => void;
  setEffectStackEnabled: (layerId: string, enabled: boolean) => void;
  deleteEffect: (layerId: string, nodeId: string) => void;
  reorderEffect: (layerId: string, nodeId: string, targetNodeId: string) => void;
  setEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  setEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  previewEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  beginEffectParamChange: (layerId: string, nodeId: string) => void;
  previewEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  commitEffectParamChange: (layerId: string, nodeId: string) => void;
  toggleGroupCollapsed: (layerId: string) => void;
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

  const executeCommand = (command: Command) => {
    command.do();
    set((state) => ({
      history: pushCommand(state.history, command),
      dirty: state.document !== null,
    }));
  };

  const pushCompletedCommand = (command: Command) => {
    set((state) => ({
      document: state.document ? bumpRevision(state.document) : state.document,
      history: pushCommand(state.history, command),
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
  ) => {
    const before = get().document;

    if (!before) {
      return;
    }

    const after = buildNext(before);

    if (after === before) {
      return;
    }

    executeCommand({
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
        set({ selectedEffectId: node.id });
      },
      undo: () => {
        setDocumentFromCommand(before);
        set({ selectedEffectId: null });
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

  return {
    activeTool: 'move',
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    recentColors: [],
    savedColors: loadSavedColors(),
    toolOptions: DEFAULT_TOOL_OPTIONS,
    collapsedPanels: { ...DEFAULT_COLLAPSED_PANELS },
    showRulers: true,
    showPixelGrid: false,
    showPanels: true,
    showPerfHud: false,
    document: null,
    dirty: false,
    savedProjectName: null,
    customPresets: loadCustomPresets(),
    customLayerStylePresets: loadCustomLayerStylePresets(),
    recentFiles: loadRecentFiles(),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    canvasSize: { width: 1, height: 1, dpr: 1 },
    activeLayerId: null,
    cursor: null,
    history: createHistoryState(),
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    lastPickedColor: null,
    resourceBridge: null,
    setActiveTool: (tool) => set({ activeTool: tool }),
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
    recordPickedColor: (readout) => set(() => {
      const normalized = normalizeHexColor(readout.hex);

      return normalized
        ? {
            lastPickedColor: {
              ...readout,
              hex: normalized,
            },
          }
        : {};
    }),
    swapColors: () => set((state) => ({ foregroundColor: state.backgroundColor, backgroundColor: state.foregroundColor })),
    resetColors: () => set({ foregroundColor: DEFAULT_FOREGROUND_COLOR, backgroundColor: DEFAULT_BACKGROUND_COLOR }),
    updateToolOptions: (options) =>
      set((state) => ({
        toolOptions: {
          ...state.toolOptions,
          ...options,
        },
      })),
    togglePanel: (panel) =>
      set((state) => ({
        collapsedPanels: {
          ...state.collapsedPanels,
          [panel]: !state.collapsedPanels[panel],
        },
      })),
    toggleRulers: () => set((state) => ({ showRulers: !state.showRulers })),
    togglePixelGrid: () => set((state) => ({ showPixelGrid: !state.showPixelGrid })),
    togglePanels: () => set((state) => ({ showPanels: !state.showPanels })),
    togglePerfHud: () => set((state) => ({ showPerfHud: !state.showPerfHud })),
    resetWorkspace: () =>
      set({
        collapsedPanels: { ...DEFAULT_COLLAPSED_PANELS },
        showRulers: true,
        showPixelGrid: false,
        showPanels: true,
      }),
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
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document?.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
          lastPickedColor: null,
          pendingInitialFit: document !== null && !canFit,
          viewport: canFit ? fitViewport(document, state.canvasSize) : state.viewport,
        };
      }),
    previewDocument: (document) => set((state) => setDocumentForLayerMutation(document, state)),
    commitDocumentChange: (label, before, after) => {
      const command: Command = {
        label,
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(before),
      };
      pushCompletedCommand(command);
      setDocumentFromCommand(after);
    },
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes) => {
      pushCompletedCommand({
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
      });
      setDocumentFromCommand(after);
    },
    commitCompletedResourceCommand: (label, redo, undo, backupIds, memoryBytes) => {
      pushCompletedCommand({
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
      });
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
          layerThumbnails: {},
          opacityDraft: null,
          effectDraft: null,
          selectedEffectId: null,
          activeEditTarget: document.activeLayerId ? { kind: 'layer', layerId: document.activeLayerId } : null,
          lastPickedColor: null,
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
            return { ...layer, size: { w: safeWidth, h: safeHeight } };
          }

          if (layer.type === 'adjustment') {
            return { ...layer, offset: { x: 0, y: 0 }, size: { w: safeWidth, h: safeHeight } };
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
          layers,
          selection: document.selection && document.selection.width === safeWidth && document.selection.height === safeHeight
            ? document.selection
            : null,
        });
      });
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

        return {
          document,
          activeLayerId: document.activeLayerId,
          activeEditTarget: { kind: 'layer', layerId },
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

      if (!before) {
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
        () => get().resourceBridge?.createLayer(layer, fillColor),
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
      const { clones, rasterPairs } = cloneLayerTree(before, active, rootName);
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
          for (const pair of rasterPairs) {
            get().resourceBridge?.duplicateLayer(pair.sourceId, pair.target);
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
      const rasterBackups = deletedLayers
        .filter((layer) => layer.type === 'raster')
        .map((layer) => ({
          layer,
          layerBackup: createId('delete-layer-backup'),
          maskBackup: layer.hasMask ? createId('delete-mask-backup') : null,
        }));
      let backupsCaptured = false;

      runDocumentCommand(
        'Delete layer',
        (current) => removeLayerTree(current, deletedLayerId),
        () => {
          if (!backupsCaptured) {
            for (const backup of rasterBackups) {
              get().resourceBridge?.copyLayer(backup.layer.id, backup.layerBackup);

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
          for (const backup of rasterBackups) {
            get().resourceBridge?.replaceLayer(backup.layerBackup, backup.layer.id);

            if (backup.maskBackup) {
              get().resourceBridge?.replaceMask(backup.maskBackup, backup.layer.id);
            }
          }
        },
        rasterBackups.flatMap((backup) => [backup.layerBackup, backup.maskBackup].filter(Boolean) as string[]),
        rasterBackups.reduce((sum, backup) => sum + backup.layer.size.w * backup.layer.size.h * 8 * (backup.maskBackup ? 2 : 1), 0),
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
      runDocumentCommand(visible ? 'Show layer' : 'Hide layer', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, visible })),
      );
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
      runDocumentCommand(locked ? 'Lock layer' : 'Unlock layer', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, locked })),
      );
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
      runDocumentCommand('Change layer opacity', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, opacity: nextOpacity })),
      );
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
      runDocumentCommand('Change blend mode', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, blendMode })),
      );
    },
    selectEffect: (nodeId) => set({ selectedEffectId: nodeId }),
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
          set({ selectedEffectId: node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ selectedEffectId: null });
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

      const nodes = preset.nodes
        .filter((entry) => hasOp(entry.type))
        .map((entry) => {
          const node = createAdjustmentNode(entry.type);
          const withParams = entry.params ? { ...node, params: { ...node.params, ...entry.params } } : node;
          const withOpacity = typeof entry.opacity === 'number'
            ? { ...withParams, opacity: Math.min(1, Math.max(0, entry.opacity)) }
            : withParams;
          return typeof entry.enabled === 'boolean' ? { ...withOpacity, enabled: entry.enabled } : withOpacity;
        });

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
          set({ selectedEffectId: lastId });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ selectedEffectId: null });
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
          layers: document.layers.map((layer) => ({
            ...layer,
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
    reorderLayerStyle: (layerId, styleId, targetStyleId) => {
      runDocumentCommand('Reorder layer effect', (document) => reorderLayerStyle(document, layerId, styleId, targetStyleId));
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
      const lineHeight = clampFiniteNumber(options.lineHeight, baseText.lineHeight, MIN_TEXT_LINE_HEIGHT, MAX_TEXT_LINE_HEIGHT, 100);
      const color = normalizeHexColor(options.color ?? '') ?? baseText.color;
      const align = options.align ?? baseText.align;
      const bold = typeof options.bold === 'boolean' ? options.bold : baseText.bold;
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
            italic,
            lineHeight,
            x: Math.max(0, Math.min(before.width - 1, Math.round(position.x))),
            y: Math.max(0, Math.min(before.height - 1, Math.round(position.y))),
          }
        : { ...baseText, align, bold, color, content, fontFamily, fontSize, italic, lineHeight };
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
          get().resourceBridge?.applyImage(layer.id, 'layer', before.width, before.height, renderTextToPixels(text, before.width, before.height), 1);
        },
      );

      set({ activeLayerId: layer.id, selectedEffectId: null });
    },
    setTextContent: (layerId, partial) => {
      runDocumentCommand(
        'Edit text',
        (document) => updateLayer(document, layerId, (current) => (current.text ? { ...current, text: normalizeTextUpdate(current.text, partial, document.width, document.height) } : current)),
        (_before, after) => {
          const layer = after.layers.find((entry) => entry.id === layerId);
          if (layer?.text) {
            get().resourceBridge?.clearLayer(layerId);
            get().resourceBridge?.applyImage(layerId, 'layer', after.width, after.height, renderTextToPixels(layer.text, after.width, after.height), 1);
          }
        },
        (beforeDoc) => {
          const layer = beforeDoc.layers.find((entry) => entry.id === layerId);
          if (layer?.text) {
            get().resourceBridge?.clearLayer(layerId);
            get().resourceBridge?.applyImage(layerId, 'layer', beforeDoc.width, beforeDoc.height, renderTextToPixels(layer.text, beforeDoc.width, beforeDoc.height), 1);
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
          set({ selectedEffectId: node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ selectedEffectId: null });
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
          set({ selectedEffectId: duplicated.node.id });
        },
        undo: () => {
          setDocumentFromCommand(before);
          set({ selectedEffectId: nodeId });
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
      set((state) => ({ selectedEffectId: state.selectedEffectId === nodeId ? null : state.selectedEffectId }));
    },
    reorderEffect: (layerId, nodeId, targetNodeId) => {
      runDocumentCommand('Reorder effect', (document) => reorderEffect(document, layerId, nodeId, targetNodeId));
    },
    setEffectParam: (layerId, nodeId, paramName, value) => {
      runDocumentCommand('Change effect parameter', (document) =>
        setEffectParamValue(document, layerId, nodeId, paramName, value),
      );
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

      set((state) => setDocumentForLayerMutation(setEffectOpacityValue(document, layerId, nodeId, value), state));
    },
    beginEffectParamChange: (layerId, nodeId) => {
      const document = get().document;

      if (!document || !findLayerEffect(document, layerId, nodeId)) {
        return;
      }

      set({ effectDraft: { layerId, nodeId, before: document } });
    },
    previewEffectParam: (layerId, nodeId, paramName, value) => {
      const document = get().document;

      if (!document) {
        return;
      }

      set((state) => setDocumentForLayerMutation(setEffectParamValue(document, layerId, nodeId, paramName, value), state));
    },
    commitEffectParamChange: (layerId, nodeId) => {
      const draft = get().effectDraft;
      const after = get().document;

      if (!draft || draft.layerId !== layerId || draft.nodeId !== nodeId || !after) {
        set({ effectDraft: null });
        return;
      }

      set({ effectDraft: null });

      if (findLayerEffect(draft.before, layerId, nodeId) === findLayerEffect(after, layerId, nodeId)) {
        return;
      }

      executeCommand({
        label: 'Change effect parameter',
        do: () => setDocumentFromCommand(after),
        undo: () => setDocumentFromCommand(draft.before),
      });
    },
    toggleGroupCollapsed: (layerId) => {
      runDocumentCommand('Toggle group', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, collapsed: !layer.collapsed })),
      );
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
            get().resourceBridge?.uploadMask(layer.id, before.selection.width, before.selection.height, before.selection.data);
          }

          setDocumentFromCommand(after);
          set({ activeEditTarget: { kind: 'mask', layerId: layer.id } });
        },
        undo: () => {
          get().resourceBridge?.deleteMask(layer.id);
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
        layer.size.w * layer.size.h * 4,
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
        layer.size.w * layer.size.h * 8,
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
