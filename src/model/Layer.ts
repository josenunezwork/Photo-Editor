import type { AdjustmentNode } from './AdjustmentNode';
import type { BlendMode, LayerType, Point, Size } from './types';
import type { VectorContent } from './VectorContent';

export interface TextContent {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  italic: boolean;
  /** Numeric CSS weight; variable fonts use this as their `wght` axis. */
  fontWeight?: number;
  /** CSS width percentage; variable fonts use this as their `wdth` axis. */
  fontStretch?: number;
  letterSpacing: number;
  lineHeight: number;
  x: number;
  y: number;
  /** Optional fixed-width text box. Omit for legacy point text. */
  boxWidth?: number;
  /** Optional fixed-height text box. Omit for legacy point text. */
  boxHeight?: number;
  /** Clip keeps a fixed type scale; auto-fit reduces it deterministically. */
  overflow?: 'visible' | 'clip' | 'auto-fit';
}

/**
 * Optional non-destructive perspective transform: the four document-space corners
 * that the layer's un-transformed display rect (`0,0 → size.w,size.h`) lands on,
 * in TL, TR, BR, BL order. Present only on raster-family layers; supersedes
 * `offset`/`size`/`rotation` for rendering and hit-testing, which are retained so
 * that clearing the quad restores the previous affine transform.
 * See `docs/adr/0012-layer-quad-transform.md`.
 */
export interface LayerQuad {
  corners: readonly [Point, Point, Point, Point];
}

export type LayerStyleType = 'drop-shadow' | 'inner-shadow' | 'outer-glow' | 'inner-glow' | 'bevel-emboss' | 'stroke' | 'color-overlay' | 'gradient-overlay';
export const LAYER_COLOR_LABELS = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'] as const;
export type LayerColorLabel = (typeof LAYER_COLOR_LABELS)[number];
export const ADJUSTMENT_SCOPES = ['backdrop', 'group', 'clipping-base'] as const;
export type AdjustmentScope = (typeof ADJUSTMENT_SCOPES)[number];

export type RasterSourceImportMode = 'open' | 'place';
export type RasterSourceFingerprintAlgorithm = 'sha-256' | 'fnv1a-32';

/**
 * Immutable facts about the file that supplied a raster layer. This is provenance metadata,
 * not a live file reference: browsers do not retain a path or permission-bearing handle here.
 */
export interface RasterSourceProvenance {
  readonly version: 1;
  readonly importMode: RasterSourceImportMode;
  readonly original: {
    readonly name: string;
    readonly type: string;
    readonly byteSize: number;
    readonly lastModified: number | null;
    readonly fingerprint: {
      readonly algorithm: RasterSourceFingerprintAlgorithm;
      readonly value: string;
    };
  };
  readonly capabilities: {
    /** The decoded raster is carried with the editor document/project. */
    readonly pixelStorage: 'embedded';
    /** The original encoded file is not copied into a native project. */
    readonly originalFileBytes: 'not-retained';
    /** No permission-bearing File System Access handle is retained. */
    readonly linkedFile: 'not-linked';
    /** Updating from disk requires the user to import/place the file again. */
    readonly refresh: 'reimport-required';
  };
}

export interface LayerStyle {
  id: string;
  type: LayerStyleType;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  offset: Point;
  rotation: number;
  /** Canonical pixel/texture dimensions. Raster display transforms change `size`, not this value. */
  sourceSize: Size;
  /** Displayed document-space dimensions after non-destructive scaling. */
  size: Size;
  /** Optional 4-corner perspective transform; supersedes offset/size/rotation when set. */
  quad?: LayerQuad;
  /** Present only when a raster was created from a user-supplied file. */
  sourceProvenance?: RasterSourceProvenance;
  hasMask: boolean;
  maskEnabled: boolean;
  maskLinked: boolean;
  effects: AdjustmentNode[];
  styles: LayerStyle[];
  text?: TextContent;
  /**
   * Live vector geometry for a shape/path layer. Present only on raster-family
   * layers, exactly like `text`: the layer stays `type: 'raster'` and its pixels
   * are re-rasterized from this sidecar on every committed edit. Clearing it
   * ("rasterize") detaches the geometry and keeps the pixels.
   */
  vector?: VectorContent;
  parentId: string | null;
  /** Clips this layer to the alpha of the nearest unclipped sibling below it. */
  clipToBelow: boolean;
  /** Meaningful for adjustment layers; normalized to backdrop for every other layer type. */
  adjustmentScope: AdjustmentScope;
  collapsed: boolean;
  colorLabel: LayerColorLabel;
}

export function createTextContent(width: number, height: number): TextContent {
  return {
    content: 'New text',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: Math.max(24, Math.round(height / 9)),
    color: '#ffffff',
    align: 'left',
    bold: true,
    italic: false,
    fontWeight: 700,
    fontStretch: 100,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: Math.round(width * 0.08),
    y: Math.round(height * 0.38),
    overflow: 'visible',
  };
}

export interface RasterLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  offset?: Point;
  rotation?: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  sourceSize?: Size;
  sourceProvenance?: RasterSourceProvenance;
}

export interface GroupLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  opacity?: number;
  blendMode?: BlendMode;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  collapsed?: boolean;
  rotation?: number;
  hasMask?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  sourceSize?: Size;
}

export interface AdjustmentLayerOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  effects: AdjustmentNode[];
  opacity?: number;
  locked?: boolean;
  visible?: boolean;
  parentId?: string | null;
  rotation?: number;
  colorLabel?: LayerColorLabel;
  clipToBelow?: boolean;
  adjustmentScope?: AdjustmentScope;
  sourceSize?: Size;
}

const LAYER_STYLE_DEFAULT_PARAMS: Record<LayerStyleType, Record<string, number | string | boolean>> = {
  'drop-shadow': { color: '#000000', opacity: 0.55, distance: 8, angle: 135, size: 8 },
  'inner-shadow': { color: '#000000', opacity: 0.5, distance: 8, angle: 135, size: 6 },
  'outer-glow': { color: '#ffd24d', opacity: 0.6, size: 16 },
  'inner-glow': { color: '#ffe7a0', opacity: 0.6, size: 14 },
  'bevel-emboss': { highlightColor: '#ffffff', shadowColor: '#000000', angle: 135, size: 8, depth: 1, opacity: 0.75 },
  stroke: { color: '#ffffff', opacity: 1, width: 3, placement: 'outside' },
  'color-overlay': { color: '#3b82f6', opacity: 0.5 },
  'gradient-overlay': { color1: '#ff5e7a', color2: '#5b8cff', angle: 90, opacity: 0.85 },
};

/** Preset default parameters for a layer-style type (a fresh copy). Used by the style factory and reset-to-defaults. */
export function layerStyleDefaultParams(type: LayerStyleType): Record<string, number | string | boolean> {
  return { ...LAYER_STYLE_DEFAULT_PARAMS[type] };
}

export function createLayerStyle(type: LayerStyleType): LayerStyle {
  return { id: createId('style'), type, enabled: true, params: layerStyleDefaultParams(type) };
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createRasterLayer({
  id = createId('layer'),
  name,
  width,
  height,
  offset = { x: 0, y: 0 },
  rotation = 0,
  opacity = 1,
  blendMode = 'normal',
  locked = false,
  visible = true,
  parentId = null,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
  colorLabel = 'none',
  clipToBelow = false,
  sourceSize = { w: width, h: height },
  sourceProvenance,
}: RasterLayerOptions): Layer {
  return {
    id,
    name,
    type: 'raster',
    visible,
    locked,
    opacity,
    blendMode,
    offset,
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    ...(sourceProvenance ? { sourceProvenance } : {}),
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    styles: [],
    parentId,
    clipToBelow,
    adjustmentScope: 'backdrop',
    collapsed: false,
    colorLabel,
  };
}

export function createGroupLayer({
  id = createId('group'),
  name,
  width,
  height,
  opacity = 1,
  blendMode = 'pass-through',
  locked = false,
  visible = true,
  parentId = null,
  collapsed = false,
  rotation = 0,
  hasMask = false,
  maskEnabled = true,
  maskLinked = true,
  colorLabel = 'none',
  clipToBelow = false,
  sourceSize = { w: width, h: height },
}: GroupLayerOptions): Layer {
  return {
    id,
    name,
    type: 'group',
    visible,
    locked,
    opacity,
    blendMode,
    offset: { x: 0, y: 0 },
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    hasMask,
    maskEnabled,
    maskLinked,
    effects: [],
    styles: [],
    parentId,
    clipToBelow,
    adjustmentScope: 'backdrop',
    collapsed,
    colorLabel,
  };
}

export function createAdjustmentLayer({
  id = createId('adjustment'),
  name,
  width,
  height,
  effects,
  opacity = 1,
  locked = false,
  visible = true,
  parentId = null,
  rotation = 0,
  colorLabel = 'none',
  clipToBelow = false,
  adjustmentScope = clipToBelow ? 'clipping-base' : 'backdrop',
  sourceSize = { w: width, h: height },
}: AdjustmentLayerOptions): Layer {
  return {
    id,
    name,
    type: 'adjustment',
    visible,
    locked,
    opacity,
    blendMode: 'normal',
    offset: { x: 0, y: 0 },
    rotation,
    sourceSize: { ...sourceSize },
    size: { w: width, h: height },
    hasMask: false,
    maskEnabled: true,
    maskLinked: true,
    effects,
    styles: [],
    parentId,
    clipToBelow,
    adjustmentScope,
    collapsed: false,
    colorLabel,
  };
}

function finiteSourceDimension(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Runtime-safe source dimensions for migrated/hand-authored layer objects. */
export function layerSourceSize(layer: Pick<Layer, 'size' | 'sourceSize' | 'type'>): Size {
  if (layer.type !== 'raster') {
    return layer.size;
  }

  return {
    w: finiteSourceDimension(layer.sourceSize?.w, layer.size.w),
    h: finiteSourceDimension(layer.sourceSize?.h, layer.size.h),
  };
}

/** Adds canonical raster source geometry to legacy layers without changing display geometry. */
export function normalizeLayerSourceSizes(layers: readonly Layer[]): Layer[] {
  return layers.map((layer) => {
    const sourceSize = layer.type === 'raster' ? layerSourceSize(layer) : layer.size;

    return layer.sourceSize?.w === sourceSize.w && layer.sourceSize?.h === sourceSize.h
      ? layer
      : { ...layer, sourceSize: { ...sourceSize } };
  });
}
