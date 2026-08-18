import type { AdjustmentNode } from './AdjustmentNode';
import type { BlendMode, LayerType, Point, Size } from './types';
import type { VectorContent } from './VectorContent';

/**
 * Per-run style overrides. Every field is optional; an absent field inherits the
 * layer-level default on `TextContent`. There is no cascade and no nesting: a run
 * either states a value or takes the layer's.
 *
 * `align`, `lineHeight`, `x`, `y`, `boxWidth`, `boxHeight`, and `overflow` are
 * deliberately absent — they are paragraph/box level and never run-scoped.
 * See `.codex/cs3a-rich-text-runs.md` §2.
 */
export interface TextRunStyle {
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly color?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  /** Numeric CSS weight; variable fonts use this as their `wght` axis. */
  readonly fontWeight?: number;
  /** CSS width percentage; variable fonts use this as their `wdth` axis. */
  readonly fontStretch?: number;
  readonly letterSpacing?: number;
}

/**
 * A contiguous span of `content`, in UTF-16 code units — the same index space as
 * `TextEditingLine.start/end/paintEnd`, `caretStops[].offset`, and the hidden
 * textarea's `selectionStart`/`selectionEnd`.
 */
export interface TextRun {
  /** Inclusive. */
  readonly start: number;
  /** Exclusive; `start < end <= content.length`. */
  readonly end: number;
  readonly style: TextRunStyle;
}

/**
 * A run style merged over the layer default: every field is present, and the
 * `bold`/`fontWeight` precedence has already been applied. This is what the
 * renderer measures and paints a fragment with.
 */
export interface ResolvedRunStyle {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly color: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Always concrete: an explicit numeric weight supersedes `bold`. */
  readonly fontWeight: number;
  readonly fontStretch: number;
  readonly letterSpacing: number;
}

export interface TextContent {
  content: string;

  // --- Layer-level DEFAULT style. Every run inherits from these; a layer with
  //     no `runs` is byte-for-byte the pre-CS3a document. ---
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

  /**
   * Sorted, non-overlapping, non-empty spans within `[0, content.length)`. Gaps
   * are legal and mean "the layer default". ABSENT means the whole string uses
   * the layer default — never serialize an empty array, omit the key.
   */
  runs?: readonly TextRun[];
}

/**
 * Per-layer run cap, in the `MAX_SAVED_SELECTIONS_PER_DOCUMENT` /
 * `DOCUMENT_LUT_MAX_ASSETS` tradition.
 *
 * Measured, not rounded: a fully-specified run serializes to 195 JSON bytes
 * (all eight override fields, five-digit offsets) and a typical one-field run
 * to 57. At 256 runs a worst-case layer costs 48.8 kB, and twenty such layers
 * cost 0.95 MB — under a quarter of `MAX_RECOVERY_METADATA_BYTES` (4 MB), which
 * leaves the rest of the session metadata its room. 512 would spend 1.90 MB of
 * that same budget, and `estimateTiledSessionBytes` reports the overrun only as
 * "Not protected", with no cause.
 */
export const MAX_TEXT_RUNS_PER_LAYER = 256;

const TEXT_RUN_STYLE_FIELDS = [
  'fontFamily', 'fontSize', 'color', 'bold', 'italic', 'fontWeight', 'fontStretch', 'letterSpacing',
] as const satisfies readonly (keyof TextRunStyle)[];

function clampNumeric(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Keeps only the eight run-scoped fields, applying the same bounds
 * `parseTextContent` applies to the layer default. Returns `undefined` when the
 * record states no usable override, so an empty style can never become a run.
 */
function sanitizeTextRunStyle(value: unknown): TextRunStyle | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const source = value as Record<string, unknown>;
  const style: {
    -readonly [K in keyof TextRunStyle]: TextRunStyle[K];
  } = {};

  if (typeof source.fontFamily === 'string' && source.fontFamily.trim().length > 0) {
    style.fontFamily = source.fontFamily;
  }
  if (typeof source.fontSize === 'number' && Number.isFinite(source.fontSize) && source.fontSize > 0) {
    style.fontSize = source.fontSize;
  }
  if (typeof source.color === 'string' && source.color.trim().length > 0) {
    style.color = source.color;
  }
  if (typeof source.bold === 'boolean') {
    style.bold = source.bold;
  }
  if (typeof source.italic === 'boolean') {
    style.italic = source.italic;
  }
  if (typeof source.fontWeight === 'number' && Number.isFinite(source.fontWeight)) {
    style.fontWeight = clampNumeric(source.fontWeight, 1, 1000);
  }
  if (typeof source.fontStretch === 'number' && Number.isFinite(source.fontStretch)) {
    style.fontStretch = clampNumeric(source.fontStretch, 50, 200);
  }
  if (typeof source.letterSpacing === 'number' && Number.isFinite(source.letterSpacing)) {
    style.letterSpacing = source.letterSpacing;
  }

  return Object.keys(style).length > 0 ? style : undefined;
}

function textRunStylesEqual(a: TextRunStyle, b: TextRunStyle): boolean {
  return TEXT_RUN_STYLE_FIELDS.every((field) => a[field] === b[field]);
}

/**
 * Single-level merge of a run style over the layer default. This is the ONLY
 * composition rule; there is no cascade and no run nesting.
 *
 * The `bold`/`fontWeight` precedence is applied *after* the merge, exactly as
 * `renderTextToPixels` applies it at layer level today: an explicit numeric
 * weight supersedes `bold`, and only an absent weight falls back to 700/400.
 */
export function resolveRunStyle(text: TextContent, style: TextRunStyle | undefined): ResolvedRunStyle {
  const fontSize = style?.fontSize ?? text.fontSize;
  const bold = style?.bold ?? text.bold;
  const mergedWeight = style?.fontWeight ?? text.fontWeight;
  const mergedStretch = style?.fontStretch ?? text.fontStretch;
  const letterSpacing = style?.letterSpacing ?? text.letterSpacing;

  return {
    fontFamily: style?.fontFamily ?? text.fontFamily,
    fontSize: Number.isFinite(fontSize) ? fontSize : 48,
    color: style?.color ?? text.color,
    bold,
    italic: style?.italic ?? text.italic,
    fontWeight: typeof mergedWeight === 'number' && Number.isFinite(mergedWeight)
      ? clampNumeric(mergedWeight, 1, 1000)
      : bold ? 700 : 400,
    fontStretch: typeof mergedStretch === 'number' && Number.isFinite(mergedStretch) && mergedStretch !== 0
      ? clampNumeric(mergedStretch, 50, 200)
      : 100,
    letterSpacing: Number.isFinite(letterSpacing) ? letterSpacing : 0,
  };
}

/**
 * Grapheme-cluster start offsets of `value`, ascending, always beginning at 0.
 *
 * One segmentation policy with two callers that have to agree: this decides
 * where `normalizeTextRuns` may place a run boundary, and it decides where
 * `src/lib/text.ts` may chop an unbreakable token. Two copies of the rule would
 * drift, and the symptom would be a run boundary the layout engine does not
 * consider a boundary.
 *
 * `byGrapheme: false` falls back to code points, which the source-mode line
 * breaker needs to reproduce the pre-CS3a `wrapTextLines` chop exactly.
 */
export function graphemeStarts(value: string, byGrapheme = true): number[] {
  type Segment = { readonly segment: string; readonly index: number };
  type Segmenter = { segment(value: string): Iterable<Segment> };
  type SegmenterConstructor = new (locales?: string | string[], options?: { granularity: 'grapheme' }) => Segmenter;
  const Segmenter = byGrapheme ? (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter : undefined;

  if (Segmenter) {
    return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(value), (entry) => entry.index);
  }

  const starts: number[] = [];
  let offset = 0;

  for (const codePoint of value) {
    starts.push(offset);
    offset += codePoint.length;
  }

  return starts;
}

/**
 * Sorts by `start`; drops runs that are empty, inverted, out of range, or whose
 * style resolves to no override; snaps every boundary outward to a grapheme
 * cluster edge, so a run can never cut a cluster in half;
 * clips overlaps by truncating the later run;
 * merges adjacent runs with equal styles; caps the count at
 * `MAX_TEXT_RUNS_PER_LAYER`; returns `undefined` when nothing survives, so a
 * single-style layer carries no `runs` key at all.
 *
 * Idempotent by construction: `normalize(normalize(x))` equals `normalize(x)`.
 */
export function normalizeTextRuns(content: string, runs: unknown): readonly TextRun[] | undefined {
  if (!Array.isArray(runs) || runs.length === 0) {
    return undefined;
  }

  const limit = content.length;
  const candidates: TextRun[] = [];
  // Run offsets are UTF-16 code units — the same index space as `caretStops`
  // and the hidden textarea's `selectionStart` — but a boundary is only
  // *meaningful* on a cluster edge. Splitting `👍👍` at offset 1 cuts a surrogate
  // pair: the layout engine slices there, so the line paints two replacement
  // glyphs instead of one emoji, and `caretStops` gains a stop inside the pair
  // that `InlineTextEditor` hands straight to `setSelectionRange`.
  const boundaries = new Set<number>(graphemeStarts(content));
  boundaries.add(limit);
  const snapDown = (offset: number): number => { let value = offset; while (value > 0 && !boundaries.has(value)) value -= 1; return value; };
  const snapUp = (offset: number): number => { let value = offset; while (value < limit && !boundaries.has(value)) value += 1; return value; };

  for (const entry of runs) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const rawStart = record.start;
    const rawEnd = record.end;

    if (typeof rawStart !== 'number' || typeof rawEnd !== 'number'
      || !Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      continue;
    }

    // Snap outward, never inward: a styled cluster stays whole rather than
    // shrinking to nothing, and a run that already sits on cluster edges is
    // untouched.
    const start = snapDown(Math.max(0, Math.floor(rawStart)));
    const end = snapUp(Math.min(limit, Math.floor(rawEnd)));

    if (start >= end) {
      continue;
    }

    const style = sanitizeTextRunStyle(record.style);

    if (!style) {
      continue;
    }

    candidates.push({ start, end, style });
  }

  if (candidates.length === 0) {
    return undefined;
  }

  candidates.sort((a, b) => (a.start - b.start) || (a.end - b.end));

  const resolved: TextRun[] = [];

  for (const candidate of candidates) {
    const previous = resolved[resolved.length - 1];
    // Overlaps are clipped by truncating the later run: the earlier run wins the
    // contested characters, so the array stays a partition of disjoint spans.
    const start = previous ? Math.max(candidate.start, previous.end) : candidate.start;

    if (start >= candidate.end) {
      continue;
    }

    if (previous && previous.end === start && textRunStylesEqual(previous.style, candidate.style)) {
      resolved[resolved.length - 1] = { start: previous.start, end: candidate.end, style: previous.style };
      continue;
    }

    resolved.push(start === candidate.start ? candidate : { start, end: candidate.end, style: candidate.style });

    if (resolved.length >= MAX_TEXT_RUNS_PER_LAYER) {
      break;
    }
  }

  return resolved.length > 0 ? resolved : undefined;
}

/** Deep-clones runs so a checkpoint never shares an array with the live document. */
function cloneTextRuns(runs: readonly TextRun[] | undefined): TextRun[] | undefined {
  return runs ? runs.map((run) => ({ start: run.start, end: run.end, style: { ...run.style } })) : undefined;
}

/** Deep-clones a `TextContent`, including its runs. */
export function cloneTextContent(text: TextContent): TextContent {
  const runs = cloneTextRuns(text.runs);
  return runs ? { ...text, runs } : { ...text };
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

/**
 * Re-validates every layer's text runs, for the two persistence surfaces that
 * structured-clone `Document` straight in and out of IndexedDB with no manifest
 * and no version to bump. Identity-preserving for run-free layers — which is
 * every pre-CS3a document — so a restore does not churn the layer array.
 */
export function normalizeLayerTextRuns(layers: readonly Layer[]): Layer[] {
  return layers.map((layer) => {
    if (!layer.text) {
      return layer;
    }

    const runs = normalizeTextRuns(layer.text.content, layer.text.runs);

    if (runs === layer.text.runs) {
      return layer;
    }

    const { runs: _discarded, ...rest } = layer.text;
    return { ...layer, text: runs ? { ...rest, runs } : rest };
  });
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
