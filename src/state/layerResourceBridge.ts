// The contract between the editor store and whoever owns the GPU resources behind a document
// (the canvas host in the app, a spy in tests). The store publishes model changes; every pixel,
// mask and snapshot those changes need is reached through this interface, resolved afresh from
// `resourceBridge` on each history invocation so a restored GL context owns redo and undo.
// Types only: nothing here runs.
import type { DisplacementWarpDirtyRegion, DrawableKind, PaintImageEncoding } from '@/engine/Compositor';
import type { LayerSelectionPixels } from '@/engine/CompositorReadback';
import type { CaptureRawTextureTilesOptions, RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import type { BenchmarkResult, PerfStats } from '@/lib/platform/perfStats';
import type { Document } from '@/model/Document';
import type { PaintCoverageEffect } from '@/model/EditorValueTypes';
import type { HistogramData } from '@/model/Histogram';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { BlendMode } from '@/model/types';

/** A downscaled sRGB readback of the full composite, consumed by the scopes panel. */
export interface ScopeSourceData {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface LayerResourceBridge {
  /** Canvas-owned checked whole-document geometry host. A missing host refuses
   * manual geometry; it never permits an unchecked resource fallback. */
  executeManualDocumentGeometry?: (operation: DocumentGeometryOperation, afterTransform?: (after: Document) => Document, historyLabel?: string) => unknown;
  createLayer: (layer: Layer, fill?: readonly [number, number, number, number]) => void;
  /** Atomically allocate, upload, and attest pixels for a source that is not live yet. */
  installLayerPixelsChecked?: (layer: Layer, width: number, height: number, pixels: Uint8Array) => boolean;
  /** Non-blocking sibling of {@link installLayerPixelsChecked} for large raster publications. */
  installLayerPixelsCheckedAsync?: (
    layer: Layer,
    width: number,
    height: number,
    pixels: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
      readonly onProgress?: (fraction: number) => void;
    },
  ) => Promise<boolean>;
  /** Atomically stage, install, and attest replacement pixels without disturbing a live source on failure. */
  replaceLayerPixelsChecked?: (layer: Layer, width: number, height: number, pixels: Uint8Array) => boolean;
  /** Exact native snapshot and checked restoration for source-size changes. */
  readonly maxTextureSize?: number;
  captureLayerResourceSnapshot?: (layerId: string, maxBytes: number) => LayerResourceSnapshot | null;
  restoreLayerResourceSnapshotChecked?: (snapshot: LayerResourceSnapshot, maxBytes: number) => void;
  /** Duplicate a raster source and/or a non-raster layer's mask backing entry. */
  duplicateLayer: (sourceId: string, target: Layer) => void;
  disposeLayer: (layerId: string) => void;
  /** Free an ephemeral snapshot texture (undo/redo backup) by id, with no compositor invalidation. */
  disposeBackup: (backupId: string) => void;
  /** Exact GPU check that a layer's resident mask equals top-down alpha8 bytes. */
  layerMaskMatchesAlpha8?: (layerId: string, width: number, height: number, alpha8: Uint8Array) => boolean;
  /** Exact CPU-native retained raster history tiles. */
  captureDrawableTiles?: (
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ) => RawTextureTileSnapshot[];
  captureDrawableTilePair?: (
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ) => { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] };
  restoreDrawableTiles?: (layerId: string, kind: DrawableKind, tiles: readonly RawTextureTileSnapshot[]) => void;
  restoreDrawableTilesChecked?: (layerId: string, kind: DrawableKind, desired: readonly RawTextureTileSnapshot[], expectedCurrent: readonly RawTextureTileSnapshot[]) => void;
  /** `within`, in top-left source pixels, mirrors only that part of the pixels in place; for a layer without a mask. */
  flipLayer: (layerId: string, horizontal: boolean, vertical: boolean, within?: { x: number; y: number; w: number; h: number }) => void;
  rotateLayer: (layerId: string, clockwise: boolean) => void;
  /** Writes a group's or adjustment layer's placed mask into the mask itself; false when nothing was written. */
  bakeMaskPlacement?: (layer: Layer) => boolean;
  clearLayer: (layerId: string) => void;
  createMask: (layer: Layer, fill: number) => void;
  /** Non-blocking checked mask installation for unpublished regional layers. */
  installLayerMaskCheckedAsync?: (
    layer: Layer,
    width: number,
    height: number,
    alpha8: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
    },
  ) => Promise<boolean>;
  deleteMask: (layerId: string) => void;
  /** Changes whenever the mask's stored pixels may have changed; null when they are not on the canvas. */
  maskPixelToken?: (layerId: string) => string | null;
  /** Throws `TextureRefusedError`, with nothing changed, when the graphics card has no room for the copy. So do the other copies for Undo. */
  copyLayer: (sourceId: string, targetId: string) => void;
  /** GPU-only pre-gesture backup copy without synchronous readback stall. */
  stageLayerBackup?: (sourceId: string, targetId: string) => boolean;
  restoreLayer: (sourceId: string, targetId: string) => void;
  /** Checked copy/restore used by transactional raster mutations. */
  copyLayerChecked?: (sourceId: string, targetId: string) => boolean;
  restoreLayerChecked?: (sourceId: string, targetId: string) => boolean;
  /** Also takes a new size. The layer's mask is dropped unless the size stays the same or `maskSourceId` names its copy. */
  replaceLayer: (sourceId: string, targetId: string, maskSourceId?: string) => void;
  copyMask: (layerId: string, targetId: string) => void;
  restoreMask: (sourceId: string, layerId: string) => void;
  replaceMask: (sourceId: string, layerId: string) => void;
  /** Canonical top-left source-grid coverage for native selection and copy workflows. */
  uploadMaskTopDown?: (layerId: string, width: number, height: number, data: Float32Array) => void;
  /** Legacy GL row order retained for existing automation resource contracts. */
  uploadMask: (layerId: string, width: number, height: number, data: Float32Array) => void;
  /** Canonical top-left source-grid readback for explicit local mask/selection workflows. */
  readEffectiveMaskPixelsAsync?: (layer: Layer, signal: AbortSignal) => Promise<{ width: number; height: number; data: Uint8Array } | null>;
  isDocumentEditActive?: () => boolean;
  readMaskPixels?: (layer: Layer) => { width: number; height: number; data: Uint8Array } | null;
  /** The box of a raster layer's pixels with any opacity, in top-left source pixels; null when empty or not resident. */
  readLayerPixelBounds?: (layer: Layer) => { x: number; y: number; w: number; h: number } | null;
  /** The box of what a layer's mask leaves of it, in the same pixels; null when that cannot be told. */
  readLayerMaskBounds?: (layer: Layer) => { x: number; y: number; w: number; h: number } | null;
  /** The strongest opacity, 0 to 1, of a raster layer's pixels under its mask within `reach` of a top-left source point; the mask alone for a group or `maskOnly`; null when not resident. */
  readLayerAlphaNear?: (layer: Layer, point: { readonly x: number; readonly y: number }, reach: number, maskOnly?: boolean) => number | null;
  readLayerPixels?: (layer: Layer) => { width: number; height: number; data: Uint8Array } | null;
  /** The same bytes, read while the window goes on: a whole photo of 24 megapixels read at once stops it for half a second. */
  readLayerPixelsAsync?: (layer: Layer) => Promise<{ width: number; height: number; data: Uint8Array } | null>;
  readLayerSelectionPixelsAsync?: (layer: Layer, alpha: boolean, signal: AbortSignal) => Promise<LayerSelectionPixels | null>;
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
  applySelectionCoverage?: (
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    coverage: Uint8Array | null,
    color: readonly [number, number, number, number],
    erase: boolean,
    /** Scales the coverage; 1 when omitted. */
    opacity?: number,
  ) => boolean;
  beginSelectionEditDifference?: (
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    rect: { x: number; y: number; w: number; h: number },
  ) => import('@/engine/gl/drawableDifference').PendingDrawableDifference | null;
  applyImage: (
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    pixels: Uint8Array,
    opacity: number,
    replace?: boolean,
    paintEncoding?: PaintImageEncoding,
  ) => void;
  /**
   * The Gradient tool's fill drawn by a shader. `selection` is passed only when the
   * drawable maps to the document by translation alone. False means nothing was
   * written and the caller keeps the `applyImage` fill.
   */
  applyGradient?: (
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    spec: import('@/engine/gl/gradientFill').GradientFillSpec,
    opacity: number,
    selection: { readonly selection: Selection; readonly shiftX: number; readonly shiftY: number } | null,
  ) => boolean;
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
    paintEncoding?: PaintImageEncoding,
  ) => boolean;
  applyDisplacementWarp: (
    layerId: string,
    backupId: string,
    gridWidth: number,
    gridHeight: number,
    displacement: Float32Array,
    dirty?: DisplacementWarpDirtyRegion | null,
  ) => void;
  /** Cuts or widens a layer and its mask to whole pixels of `layer` as it is now; a failure leaves both as they were. */
  regridLayer?: (layer: Layer, rect: { x: number; y: number; w: number; h: number }) => void;
  /** How many pixels the enabled effects reach past what they are given; as many as the photo has when they take all of it. */
  effectReach?: (effects: Layer['effects'], photo: Pick<Document, 'width' | 'height'>) => number;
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
  /** Histogram of the selected pixels only (whole layer without a selection); used by the Auto adjustments. */
  captureSelectionHistogram?: (layer: Layer) => HistogramData | null;
  captureCurveInput?: (layerId: string, nodeId: string) => ScopeSourceData | null;
  captureCurveInputAsync?: (layerId: string, nodeId: string, signal?: AbortSignal) => Promise<ScopeSourceData | null>;
  /** Monotonic per-layer GPU pixel/mask revision so upstream samplers refresh on paint or mask edits. */
  getLayerSourceRevision?: (layerId: string) => number;
  captureHistogramAsync?: (layer: Layer, signal?: AbortSignal) => Promise<HistogramData | null>;
  captureCompositeSample: (maxEdge?: number) => ScopeSourceData | null;
  /** `averaged`: each pixel the mean of the area it covers, as the object finder wants it. */
  captureCompositeSampleAsync?: (maxEdge?: number, signal?: AbortSignal, averaged?: boolean) => Promise<ScopeSourceData | null>;
  /** Resolves once the GPU has finished the frame drawn for the newest edit; a readback after it does not stall. */
  whenPhotoDrawn?: (signal?: AbortSignal) => Promise<void>;
  getPerfStats: () => PerfStats | null;
  runBenchmark: (iterations?: number) => BenchmarkResult | null;
  /** Demand-paged GPU stroke backup reusing a single recycled texture slot. */
  beginLazyLayerBackup?: (sourceId: string, targetId: string) => boolean;
  beginLazyMaskBackup?: (layerId: string, targetId: string) => boolean;
  stageCloneMergedSource?: (document: Document) => boolean;
  applyGpuBrushDabs?: (
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly {
      readonly x: number;
      readonly y: number;
      readonly radiusX: number;
      readonly radiusY: number;
      readonly flow: number;
      readonly buildUp: number;
      readonly hardness: number;
      readonly pencil: boolean;
    }[],
    restyle: boolean,
    color: readonly [number, number, number, number],
    opacity: number,
    erase?: boolean,
    blendMode?: BlendMode,
    effect?: PaintCoverageEffect,
    /** The stroke's selection, when its layer maps to the document by translation alone. */
    selectionClip?: { readonly selection: Selection; readonly shiftX: number; readonly shiftY: number } | null,
  ) => boolean;
  applyGpuCloneDabs?: (
    layerId: string,
    backupId: string,
    strokeKey: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    dabs: readonly {
      readonly x: number;
      readonly y: number;
      readonly radiusX: number;
      readonly radiusY: number;
      readonly flow: number;
      readonly buildUp: number;
      readonly hardness: number;
      readonly pencil: boolean;
    }[],
    restyle: boolean,
    opacity: number,
    sampleMerged: boolean,
    sampleOffset: { readonly x: number; readonly y: number },
    layerGeometry: {
      readonly offset: { readonly x: number; readonly y: number };
      readonly rotation: number;
      readonly size: { readonly w: number; readonly h: number };
    },
    /** The stroke's selection, when its layer maps to the document by translation alone. */
    selectionClip?: { readonly selection: Selection; readonly shiftX: number; readonly shiftY: number } | null,
  ) => boolean;
  beginCaptureDrawableTilePairAsync?: (
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ) => {
    pollReady: () => boolean;
    finishSync: () => { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] };
    cancel: () => void;
  } | null;
}
