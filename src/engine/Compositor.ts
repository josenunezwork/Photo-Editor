import { maskPropertiesFragmentShader } from './shaders/maskProperties';
import { documentForMaskOverlay, layerMaskInEffect, maskCompositeGeometry, maskGeometry } from '@/lib/layer/maskProperties';
import { documentToSourcePoint, prepareSourceToDocumentPoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import type { CreativePartnerCaptureRegistryV1, CreativePartnerNativeCaptureV1 } from './gl/creativePartnerCaptureLease';
import type { CreativePartnerGpuProofV1, CreativePartnerGpuReducedNativeCaptureV1 } from './gl/creativePartnerGpuProof';
import type { SubjectCutoutGpuRefiner } from './gl/subjectCutoutGpuRefine';
import type { CreativePartnerTileBatchReadbackInputV1, CreativePartnerTileReadbackInputV1 } from './gl/creativePartnerTileReadback';
import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import { crispPan, photoPixelsMeetWithinScreenPixels } from './crispPan';
import { recordFrameTiming } from './gl/programDiagnostics';
import type { IdleProgramWarmup } from './gl/idleProgramWarmup';
import type { ProgramCache } from './gl/programCache';
import type { HistogramData } from '@/model/Histogram';
import type { Selection } from '@/model/Selection';
import {
  blendIfChannelIndex,
  blendIfRangeStops,
  isDefaultBlendIf,
  layerSourceSize,
  type Layer,
} from '@/model/Layer';
import { buildLayerSequence, clippingBaseForLayer, type LayerSequenceEntry } from '@/model/LayerClipping';
import type { BlendMode } from '@/model/types';
import {
  ALL_CHANNELS_TARGETED,
  ALL_CHANNELS_VISIBLE,
  channelViewUniforms,
  channelWriteMask,
  type CanvasSize,
  type ChannelTarget,
  type ChannelView,
  type PaintCoverageEffect,
  type Viewport,
} from '@/model/EditorValueTypes';
import type { RgbaColor } from '@/lib/color/color';
import { effectComparisonBeforeCaptureKey, effectComparisonWindowSplit } from '@/lib/effect/effectComparisonCapture';
import { homographyFromRect, homographyToColumnMajor, invertHomography } from '@/lib/homography';
import { quadCorners, quadTransform } from '@/lib/layer/layerQuad';
import {
  createPerfAccumulator,
  pushPerfSample,
  recordCompositeMode,
  summarizePerf,
  type BenchmarkResult,
  type PerfStats,
} from '@/lib/platform/perfStats';

import { getBlendModeDefinition, paintBlendModeIndex } from './blendModes';
import {
  planIncrementalComposite,
  unionDirtyState,
  type DocDirtyState,
  type RegionRect,
  replaysInPart,
} from './compositeDirtyRegion';
import { CoveragePatches, type CoverageSource } from './coveragePatches';
import { CompositorReadback, loadAsyncTextureReadback, type ReadbackPixels, type ReadbackPixels16 } from './CompositorReadback';
import { placedCopySize } from '@/lib/layer/placedCopySize';
import { isTurned, sharedRimKey } from './layerRim';
import { PlacedLayerCopies } from './placedLayerCopies';
import { regridLayer } from './regridLayer';
import { closingStroke, isStyleBeyondRim, RimPainter } from './rimPainter';
import { DrawArea } from './drawArea';
import { changedPhotoPart, clippingRunPart, entryReach, finishedRun, type DrawnEntries } from './entryPhotoPart';
import type { StylePart } from './layerPhotoPart';
import { LayerExchange, type KnownPixelBounds } from './layerExchange';
import { goesByColour } from './ops/opSpatialClass';
import { onPart, partPicture } from './stylePartOnPhoto';
import { effectReach, maskInRoom, shapeEffectRoom } from './shapeEffectRoom';
import { LayerStyleRenderer } from './LayerStyleRenderer';
import { passThroughGroupEligible, passThroughGroupNeedsMix } from './groupCompositing';
import { buildParentById, describeLayerTreeForBackdrop, describeSequenceEntry, isGroupDescendant, type BackdropKeySources } from './backdropKeys';
import { IncrementalResourceCheckpoint, type IncrementalCheckpointStats } from './incrementalResourceCheckpoint';
import { histogramFromPixels, selectionSampleWeights } from './histogram';
import {
  ResourceManager,
  type LayerResourceSnapshot,
  type ResourceManagerSnapshot,
} from './ResourceManager';
import { createGL, type GLCaps, type GLTextureFormats } from './gl/context';
import { FboPool } from './gl/fboPool';
import { Framebuffer } from './gl/framebuffer';
import { keepGlState } from './gl/keptGlState';
import { CoverageTap, DraftDownsampler, draftShrinks, type DraftSourceRect } from './gl/draftDownsample';
import { waitGpuFenceAsync, whenGpuCaughtUp } from './gl/waitGpuFence';
import {
  DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD,
  DISPLAY_PYRAMID_MIN_EDGE,
  DisplayPyramid,
} from './gl/displayPyramid';
import { discardStaleGlErrors, glBatchClean, glCallClean, glWorkAccepted } from './gl/glErrorPolicy';
import { TextureRefusedError } from './gl/textureRefusedError';
import { makeWholeTexture, newLayerPixels, outOfGraphicsMemory, requireGraphicsMemory, takeTextureMemory } from './gl/wholeTexture';
import { AdjustmentAreaRefusedError } from './ops/adjustmentAreaTextures';
import { GRADIENT_FILL_MAX_STOPS, GradientFillPrograms, type GradientFillSpec } from './gl/gradientFill';
import { beginDeferredProgramLinks, deferProgramLinks, Program } from './gl/program';
import { FullscreenQuad } from './gl/quad';
import { beginDrawableDifference, drawableDifferenceFragmentShader, type PendingDrawableDifference } from './gl/drawableDifference';

/** Opaque, read-only identity proof for one exact resident layer texture. */
export interface LayerResourceResidencyWitnessV1 {
  readonly __layerResourceResidencyWitnessV1?: never;
}
/** Opaque identity proof for every document-owned source texture and mask. */
export interface DocumentResourceResidencyWitnessV1 {
  readonly __documentResourceResidencyWitnessV1?: never;
}
/** Opaque identity proof that the rendered document composite pixels have not changed. */
export interface CompositeReadbackWitnessV1 {
  readonly __compositeReadbackWitnessV1?: never;
}
import { captureRawTextureSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES, readHalfColorTopDown, readHalfColorTopDownAsync } from './gl/rawTextureSnapshot';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import { deepPixelsToBottomUpHalfFloat, deepPixelsToSrgb8 } from './deepPixelUpload';
import type { AgentDocumentGeometryResourceBundle, AgentDocumentGeometryResourcePlanEntry } from './agentDocumentGeometryResources';
import {
  releaseCachedTileAtlas,
  warmHalfPacker,
  type AsyncRawTextureTilePairCapture,
  type CaptureRawTextureTilesOptions,
  type RawTextureTileSnapshot,
} from './gl/rawTextureTileSnapshot';
import { CutoutMendMask, cutoutMendViewMode, type CutoutMendView } from './gl/cutoutMendMask';
import { getTexImageSourceSize, Texture } from './gl/texture';
import {
  askDraftPreviewScale,
  askStarterThumbnailScale,
  draftDetailRoute,
  draftLayerCoversDocument,
  hasDraftDetail,
  isWindowCroppedLayer,
  resolveAskDraftPreviewWindow,
  scaleAdjustmentEffectsForPreview,
  scaleAskDraftDocument,
  scaledDraftSourceAxis,
  shouldPreviewAtViewport,
  windowAskDraftDocument,
  type AskDraftPreviewWindow,
  type AskDraftSelectionCache,
  type DraftDetailRoute,
} from './askDraftPreview';
import {
  BACKDROP_PREVIEW_LAYER_ID,
  buildBackdropReplacementPreview,
  topDownMaskToRgba8,
  type BackdropReplacementMaskCache,
  type BackdropReplacementPreviewSpec,
} from './backdropReplacementPreview';
import type { GpuPaintEvaluator } from './gpuPaint';
import { OpExecutor } from './ops/executor';
import {
  convertFragmentShader,
  copyFragmentShader,
  warpFragmentShader,
  flipFragmentShader,
  rotateFragmentShader,
  blendCompositeFragmentShader,
  applyMaskFragmentShader,
  presentFragmentShader,
  comparisonOverlayFragmentShader,
  adjustmentMixFragmentShader,
  histogramFragmentShader,
  paintCoverageFragmentShader,
  paintImageFragmentShader,
  replaceImageFragmentShader,
  resampleFragmentShader,
} from './Compositor.shaders';
import { fullscreenVertexShader } from './shaders/common';
import {
  blitLazyBackupTileRuns,
  createLazyBackupEntry,
  forEachLazyBackupTile,
  type LazyBackupEntry,
} from './Compositor.lazyBackupTiles';
import {
  liquifyDisplacementReadRect,
  liquifyGridRectToPixelRect,
  unionLiquifyGridRects,
  type LiquifyGridRect,
  type LiquifyPixelRect,
} from '@/tools/paint/liquify';
import { clearLiquifySubRect, diffLiquifyShadow, uploadLiquifySubRect } from './liquifyGridUpload';

export interface DisplacementWarpDirtyRegion {
  readonly gridRect: LiquifyGridRect;
  readonly pixelRect?: LiquifyPixelRect;
}

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Readback Exports                    — Readback pixel types and the draft thumbnail sampler contract callers import from here.
//   2. Drawable Contracts and Blend Uniforms — Drawable variants and Blend If uploads define the class's render inputs.
//   3. GPU Compositor                      — Resource ownership, mutation, compositing, presentation, readback, and cleanup share one GL lifecycle.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Readback Exports ────────────────────────────────────────────────────────

export type { ReadbackPixels, ReadbackPixels16 } from './CompositorReadback';

/** Straight-alpha linear binary16 RGBA, rows top down: a layer exactly as the renderer stores it. */
export interface HalfLayerPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint16Array;
}

export interface DraftThumbnailSampler {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  setMask?(layerId: string, topDownCoverage: Float32Array | null): void;
  sample(variant: Document): ReadbackPixels;
  sampleAsync?(variant: Document, signal?: AbortSignal): Promise<ReadbackPixels | null>;
  dispose(): void;
}

// ── 2. Drawable Contracts and Blend Uniforms ──────────────────────────────────

/** The first-use GPU dab evaluator module, shared by every Compositor once any of them has fetched it. */
let loadedGpuPaintModule: typeof import('./gpuPaint') | null = null;

export type DrawableKind = 'layer' | 'mask';

/** Transfer encoding of the 8-bit RGB bytes passed to `applyImage*` in composite mode. */
export type PaintImageEncoding = 'linear' | 'srgb';

type CompositeVariant = 'full' | 'effects-bypassed';

/**
 * Blend If uniforms for any program that declares `blendIfUniformsGLSL`. A default (fully open)
 * Blend If takes the cheap branch and uploads nothing but the disable flag, so untouched layers
 * pay one `uniform1i` and no shader work.
 */
function setBlendIfUniforms(program: Program, layer: Layer): void {
  if (isDefaultBlendIf(layer.blendIf) || !layer.blendIf) {
    program.setUniform('uHasBlendIf', { kind: 'int', value: 0 });
    return;
  }

  program.setUniform('uHasBlendIf', { kind: 'int', value: 1 });
  program.setUniform('uBlendIfChannel', { kind: 'int', value: blendIfChannelIndex(layer.blendIf.channel) });
  program.setUniform('uBlendIfThis', blendIfRangeStops(layer.blendIf.thisLayer));
  program.setUniform('uBlendIfUnder', blendIfRangeStops(layer.blendIf.underlying));
}

/**
 * How a group's or adjustment layer's mask is read while Free Transform places it through a quad: `shift` is where the mask
 * already lay on the canvas, `samples` how many reads per side keep a shrunken edge smooth. Null for every other mask.
 */
function placedMaskSampling(layer: Layer, mapped: readonly { x: number; y: number }[], width: number, height: number): { shift: [number, number]; samples: number } | null {
  const corner = layer.type === 'raster' ? undefined : layer.quad?.corners[0];
  if (!corner) return null;
  const moved = layer.maskProperties?.offset ?? { x: 0, y: 0 };
  const own = documentToSourcePoint(layer, { x: corner.x + moved.x, y: corner.y + moved.y });
  const step = Math.max(Math.hypot(mapped[1]!.x - mapped[0]!.x, mapped[1]!.y - mapped[0]!.y) / width,
    Math.hypot(mapped[3]!.x - mapped[0]!.x, mapped[3]!.y - mapped[0]!.y) / height);
  return { shift: [layer.offset.x + own.x, layer.offset.y + own.y], samples: Math.max(1, Math.min(4, Math.ceil(step - 1e-3))) };
}

// ── 3. GPU Compositor ─────────────────────────────────────────────────────────

/** Shared by every renderer: a context restore builds a new one for the same layers. Absent means never moved. */
const maskGeometryByLayer = new Map<string, { readonly moves: number; readonly h: boolean; readonly v: boolean }>();
let maskMoves = 0;

interface RecoveryDirtyStep {
  revisionStart: number;
  revisionEnd: number;
  rect: RegionRect | null;
}

interface RecoveryRegionRun {
  readonly texturePrefix: string;
  baseRevision: number;
  count: number;
  lastObservedRevision: number;
  readonly steps: RecoveryDirtyStep[];
}

const MAX_RECOVERY_DIRTY_STEPS = 64;

function unionRegionRect(a: RegionRect | null, b: RegionRect | null): RegionRect | null {
  if (!a) return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export class Compositor {
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private askDraftSourceDocument: Document | null = null;
  private askDraftDocument: Document | null = null;
  private askDraftScale = 1;
  /** The document of the draft on screen when it was drawn whole at photo size, by this renderer and not the child. */
  private photoSizeDraft: Document | null = null;
  /** Whether photo-size drafts of one document and zoom keep up with a drag. */
  private detailDraftWatch: {
    view: string; fence: WebGLSync | null; fencedAt: number; warming: number; slow: number;
    /** Set while a frame waits for the drawing; stops the look-out when the fence goes. */
    waiting: { finishedAt: number | null; stop: AbortController } | null;
  } | null = null;
  /** Below 30 frames a second, twice running, a drag is felt to lag; screen-sized drafts take over. */
  private static readonly DETAIL_DRAFT_MAX_FRAME_MS = 33;
  /** So slow that one drawing is enough to know. */
  private static readonly DETAIL_DRAFT_HOPELESS_MS = 100;
  /** After this the picture on screen matters more than an even queue. */
  private static readonly DETAIL_DRAFT_GIVE_UP_MS = 2_000;
  private askDraftWindow: AskDraftPreviewWindow | null = null;
  private activeDocumentCoordFrame: Parameters<OpExecutor['setDocumentCoordFrame']>[0] = null;
  /** The finished mask of the shape being drawn on the photo's area; set only while that one layer is drawn. */
  private roomMask: Framebuffer | null = null;
  private askDraftRenderer: Compositor | null = null;
  /** True only while `renderDraftPreview` owns the screen; false once full-res `render`/`renderComparison` settles. */
  private askDraftActive = false;
  private askDraftUseCount = 0;
  private askDraftIdleSinceMs: number | null = null;
  private askDraftIdleSinceUses = 0;
  private thumbnailSamplerChild: Compositor | null = null;
  private thumbnailSamplerInUse = false;
  private readonly askDraftLayerCache = new Map<string, {
    sourceHandle: WebGLTexture | null;
    sourceGeneration: number;
    sourceRevision: number;
    maskHandle: WebGLTexture | null;
    maskGeneration: number;
    maskLifecycle: number;
    rectKey: string;
  }>();
  private readonly askDraftSelectionCache: { current: AskDraftSelectionCache | null } = { current: null };
  private readonly previewTargetSizes = new Map<string, { readonly width: number; readonly height: number }>();
  private askDraftModelCache: {
    source: Document;
    window: AskDraftPreviewWindow;
    preview: Document;
  } | null = null;
  private backdropPreviewActive = false;
  private backdropPreviewTargetLayerId: string | null = null;
  private backdropPreviewMaskCache: BackdropReplacementMaskCache | null = null;
  private backdropPreviewMaskTexture: Texture | null = null;
  private backdropPreviewMaskTextureKey: string | null = null;
  private backdropPreviewFillKey: string | null = null;
  private programWarmup: IdleProgramWarmup | null = null;
  private warmupBusy: (() => boolean) | null = null;
  private strokeBackupWarmTask: { key: string; id: number; idle: boolean } | null = null;
  private warmupStarted = false;
  private nextAtomicTextStageId = 0;
  private readonly gl: WebGL2RenderingContext;
  readonly caps: GLCaps;
  readonly formats: GLTextureFormats;
  readonly pool: FboPool;
  readonly resources: ResourceManager;
  private readonly quad: FullscreenQuad;
  private readonly convertProgram: Program;
  private readonly copyProgram: Program;
  private readonly warpProgram: Program;
  private readonly flipProgram: Program;
  private readonly rotateProgram: Program;
  private readonly compositeProgram: Program;
  /** Backdrops that a pass-through group with opacity, mask or clipping must preserve for its final mix. */
  private protectedReadBuffers = new Map<Framebuffer, { primary: Framebuffer; secondary: () => Framebuffer }>();
  private readonly placedCopies: PlacedLayerCopies;
  /** What the pixels `drawLayer` last drew depend on beyond the layer's own texture. */
  private placedSourceKey = '';
  private earlierPlacedSampling = false;
  private readonly rims: RimPainter;
  /** The layer whose box is being dragged to a new size, for the frame being drawn only. */
  private resizingLayerIds: readonly string[] = [];
  /** Moves on a full invalidation only, so painting one layer does not remake the copies of the others. */
  private placedGeneration = 0;
  private readonly applyMaskProgram: Program;
  private readonly maskPropertiesProgram: Program;
  private readonly processedMasks = new Map<string, { key: string; raw: Texture; result: Framebuffer }>();
  private cutoutMend: CutoutMendView | null = null;
  private cutoutMendMask: CutoutMendMask | null = null;
  private maskView: { documentId: string | null; layerId: string | null; mode: 'alone' | 'overlay' | null } | null = null;
  private quickMaskView = false;
  private maskTint: readonly [number, number, number] = [255, 0, 0];
  private readonly readback: CompositorReadback;
  private readonly layerStyles: LayerStyleRenderer;
  private readonly presentProgram: Program;
  private channelView: ChannelView = ALL_CHANNELS_VISIBLE;
  private channelTarget: ChannelTarget = ALL_CHANNELS_TARGETED;
  private readonly comparisonOverlayProgram: Program;
  private readonly adjustmentMixProgram: Program;
  private readonly histogramProgram: Program;
  private readonly paintCoverageProgram: Program;
  private readonly drawableDifferenceProgram: Program;
  private readonly paintImageProgram: Program;
  private gradientFill: GradientFillPrograms | null = null;
  private readonly replaceImageProgram: Program;
  private readonly resampleProgram: Program;
  private draftDownsampler: DraftDownsampler | null = null;
  private coverageTap: CoverageTap | null = null;
  private displayPyramid: DisplayPyramid | null = null;
  private readonly ops: OpExecutor;
  private static readonly PREFIX_COMPOSITE_MAX_PIXELS = 24_000_000;
  private static readonly PREFIX_COMPOSITE_IDLE_RETIREMENT_MS = 15_000;
  private static readonly ASK_DRAFT_IDLE_RETIREMENT_MS = 15_000;
  private static readonly ASK_DRAFT_MAX_RETAINED_BYTES = 128 * 1024 * 1024;
  private accumulatorA: Framebuffer | null = null;
  private accumulatorB: Framebuffer | null = null;
  private cachedComposite: Framebuffer | null = null;
  private cachedRootScopeKey: string | null = null;
  private cachedRootEntryKeys: readonly string[] | null = null;
  /**
   * The inactive ping-pong accumulator left untouched by the final root entry's
   * draw, holding the exact composite of `penultimateEntryKeys` at zero extra VRAM.
   */
  private penultimateComposite: Framebuffer | null = null;
  private penultimateEntryKeys: readonly string[] | null = null;
  /**
   * Optional detached checkpoint holding the composite of root entries
   * `0 .. prefixCompositeEntryKeys.length - 1` when editing a non-topmost layer
   * (or a topmost multi-draw pass-through group). Capped at 24 MP and released
   * on teardown, document paging, clear, and idle retirement.
   */
  private prefixComposite: Framebuffer | null = null;
  private prefixCompositeScopeKey: string | null = null;
  private prefixCompositeEntryKeys: readonly string[] | null = null;
  private prefixCompositeUseCount = 0;
  private prefixCompositeIdleSinceMs: number | null = null;
  private prefixCompositeIdleSinceUses = 0;
  private creativeSamplingMaskOnlyLayerId: string | null = null;
  private cachedDocumentId: string | null = null;
  /** Immutable render graph claimed by the whole-frame cache entry. */
  private cachedLayers: Document['layers'] | null = null;
  /** Selection is a rendered input independent of the immutable layer graph. */
  private cachedSelection: Document['selection'] = null;
  private cachedRevision = -1;
  private cachedVariant: CompositeVariant = 'full';
  private cachedExactSpatialOps = false;
  private cachedWidth = 0;
  private cachedHeight = 0;
  private comparisonSnapshot: Texture | null = null;
  private comparisonCaptureKey: string | null = null;
  private comparisonCaptureSelection: Document['selection'] = null;
  private contentGeneration = 0;
  private creativeCaptures: CreativePartnerCaptureRegistryV1 | null = null;
  private creativeGpuProof: CreativePartnerGpuProofV1 | null = null;
  private subjectCutoutGpuRefiner: SubjectCutoutGpuRefiner | null = null;
  private disposed = false;
  private backdropGeneration = 0;
  /**
   * Union of drawable region edits since the last composite (ADR 0016).
   * 'full' mirrors invalidate(); null means "nothing pending". Consumed
   * (nulled) by every composite, full or regional.
   */
  private pendingDirty: DocDirtyState | 'full' | null = null;
  /** True only while compositeRegion() replays under the document-space scissor. */
  private regionReplayActive = false;
  private drawArea = null as DrawArea | null;
  /** What the cached composite shows, entry by entry; holds only while its keys are still `cachedRootEntryKeys`. */
  private lastDrawnEntries = null as DrawnEntries | null;
  private readonly sourceRevisions = new Map<string, number>();
  private readonly coveragePatches = new CoveragePatches((texture, size, rect, mask) => this.readback.readTextureRegionSrgb(texture, size.w, size.h, rect, mask));
  private layerExchangeRoute: LayerExchange | undefined;
  private readonly pixelBounds = new Map<string, KnownPixelBounds>();
  private readonly textureIdentityIds = new WeakMap<object, number>();
  private nextTextureIdentityId = 1;
  private readonly layerResourceWitnesses = new WeakMap<object, Readonly<{
    layerId: string;
    texture: Texture;
    mask: Texture | null;
    textureStorageMutationGeneration: number;
    maskStorageMutationGeneration: number | null;
    sourceRevision: number;
    maskGeneration: number;
    width: number;
    height: number;
  }>>();
  private readonly documentResourceWitnesses = new WeakMap<object, Readonly<{
    document: Document;
    revision: number;
    layers: readonly Readonly<{
      id: string;
      texture: Texture | null;
      mask: Texture | null;
      textureStorageMutationGeneration: number | null;
      maskStorageMutationGeneration: number | null;
      sourceRevision: number;
      maskGeneration: number;
    }>[];
  }>>();
  /** Reused column-major upload buffer for the optional per-layer quad homography. */
  private readonly homographyScratch = new Float32Array(9);
  private syncedSelectionId: string | null = null;
  private readonly compositeReadbackWitnesses = new WeakMap<object, Readonly<{
    documentId: string;
    width: number;
    height: number;
    layers: Document['layers'];
    lutAssets: Document['lutAssets'];
    contentGeneration: number;
    layerResources: readonly Readonly<{
      id: string;
      texture: Texture | null;
      mask: Texture | null;
      textureStorageMutationGeneration: number | null;
      maskStorageMutationGeneration: number | null;
      sourceRevision: number;
      maskGeneration: number;
    }>[];
  }>>();
  private readonly perf = createPerfAccumulator(120);
  private liquifyTexture: Texture | null = null;
  private liquifyTargetFbo: WebGLFramebuffer | null = null;
  private liquifyShadowData: Float32Array | null = null;
  private liquifyUploadScratch: Float32Array | null = null;
  private liquifyDirtyBounds: LiquifyGridRect | null = null;
  private liquifyStrokeLayerId: string | null = null;
  private liquifyStrokeBackupId: string | null = null;
  private liquifyLastLayerRevision = -1;
  private liquifyLastBackupRevision = -1;
  // Reused per-stroke coverage texture for dirty-rect brush uploads (texSubImage2D per move).
  private coverageStrokeTexture: Texture | null = null;
  private coverageStrokeLayerId: string | null = null;
  /** Reused dirty-rectangle staging texture for {@link applyImageRegionToDrawable}. */
  private imageRegionTexture: Texture | null = null;
  private imageRegionLayerId: string | null = null;
  /** Single-slot recycled GPU backup texture to avoid per-stroke 48 MP allocation and zero-fill. */
  private recycledBackupTexture: Texture | null = null;
  private recycledBackupSourceId: string | null = null;
  private recycledMaskBackupTexture: Texture | null = null;
  private recycledMaskBackupSourceId: string | null = null;
  private readonly maskBackupOrigins = new Map<string, string>();
  private gpuPaint: GpuPaintEvaluator | null = null;
  private gpuPaintLoading: Promise<boolean> | null = null;
  private readonly lazyLayerBackups = new Map<string, LazyBackupEntry>();
  private readonly residentCheckpoint = new IncrementalResourceCheckpoint();
  private readonly recoveryRegionRuns = new Map<string, RecoveryRegionRun>();
  /** Count of in-flight async GPU readbacks/refinements reading transient targets or staging FBOs. */
  private activeTransientGpuOps = 0;
  /** What the last completed {@link captureResidentResourceSnapshotAsync} read back; null before the first. */
  lastResidentCheckpointStats: IncrementalCheckpointStats | null = null;
  // sRGB backdrop for the area around the document; theme-driven (see setBackdrop).
  private backdrop: readonly [number, number, number] = [0.094, 0.094, 0.094];

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, sharedProgramCache?: ProgramCache) {
    this.canvas = canvas;
    const context = createGL(canvas);
    this.gl = context.gl;
    this.caps = context.caps;
    this.formats = context.formats;
    this.pool = new FboPool(this.gl, this.formats);
    // Piggyback on the pool's idle timer drive so detached checkpoints, settled
    // draft-preview caches, and OpExecutor drag caches retire after 15 s of
    // quiet without adding extra hooks in CanvasView.
    const poolRetireIdle = this.pool.retireIdle.bind(this.pool);
    this.pool.retireIdle = (nowMs: number): void => {
      poolRetireIdle(nowMs);
      this.retireIdlePrefixComposite(nowMs);
      this.retireIdleDraftResources(nowMs);
      if (!this.disposed) {
        this.ops?.retireIdleDragCaches(nowMs);
      }
    };
    // The idle timer asks this when it should fire next; a checkpoint, draft, or
    // OpExecutor drag cache still waiting out its 15 s must keep it armed as the
    // pool would.
    const poolNextIdleDelay = this.pool.nextIdleRetirementDelayMs.bind(this.pool);
    this.pool.nextIdleRetirementDelayMs = (nowMs: number): number | null => {
      const delays = [
        poolNextIdleDelay(nowMs),
        this.nextIdlePrefixCompositeDelayMs(nowMs),
        this.nextIdleDraftResourcesDelayMs(nowMs),
        this.disposed ? null : (this.ops?.nextIdleDragCacheDelayMs(nowMs) ?? null),
      ].filter((delay): delay is number => delay !== null);
      return delays.length > 0 ? Math.min(...delays) : null;
    };
    this.resources = new ResourceManager(this.gl, this.formats);
    this.resources.fillCopies = (id, ofIt) => {
      if (this.lazyLayerBackups.size === 0) return;
      if (ofIt) this.materializeLazyBackupsForSource(id);
      if (this.lazyLayerBackups.get(id)?.held) this.materializeLazyBackup(id);
    };
    this.quad = new FullscreenQuad(this.gl);
    // Issue every built-in program without waiting on its link; the first draw that needs one settles it.
    const endDeferredLinks = beginDeferredProgramLinks();
    try {
      this.convertProgram = new Program(this.gl, fullscreenVertexShader, convertFragmentShader);
      this.copyProgram = new Program(this.gl, fullscreenVertexShader, copyFragmentShader);
      this.warpProgram = new Program(this.gl, fullscreenVertexShader, warpFragmentShader);
      this.flipProgram = new Program(this.gl, fullscreenVertexShader, flipFragmentShader);
      this.rotateProgram = new Program(this.gl, fullscreenVertexShader, rotateFragmentShader);
      this.compositeProgram = new Program(this.gl, fullscreenVertexShader, blendCompositeFragmentShader);
      this.maskPropertiesProgram = new Program(this.gl, fullscreenVertexShader, maskPropertiesFragmentShader);
      this.applyMaskProgram = new Program(this.gl, fullscreenVertexShader, applyMaskFragmentShader);
      this.readback = new CompositorReadback(this.gl, this.quad);
      this.presentProgram = new Program(this.gl, fullscreenVertexShader, presentFragmentShader);
      this.comparisonOverlayProgram = new Program(this.gl, fullscreenVertexShader, comparisonOverlayFragmentShader);
      this.adjustmentMixProgram = new Program(this.gl, fullscreenVertexShader, adjustmentMixFragmentShader);
      this.histogramProgram = new Program(this.gl, fullscreenVertexShader, histogramFragmentShader);
      this.paintCoverageProgram = new Program(this.gl, fullscreenVertexShader, paintCoverageFragmentShader);
      this.drawableDifferenceProgram = new Program(this.gl, fullscreenVertexShader, drawableDifferenceFragmentShader);
      this.paintImageProgram = new Program(this.gl, fullscreenVertexShader, paintImageFragmentShader);
      this.replaceImageProgram = new Program(this.gl, fullscreenVertexShader, replaceImageFragmentShader);
      this.resampleProgram = new Program(this.gl, fullscreenVertexShader, resampleFragmentShader);
      this.ops = new OpExecutor(this.gl, this.formats, this.pool, this.quad, sharedProgramCache);
      this.layerStyles = new LayerStyleRenderer(this.gl, this.pool, this.quad, this.ops, (
        base, target, layerTexture, layer, document, layerIsDocument, clipBase,
      ) => this.drawTextureLayer(base, target, layerTexture, layer, document, layerIsDocument, clipBase),
      (source, destination) => this.copyTexture(source, destination));
      this.rims = new RimPainter(this.gl, this.pool, this.quad, () => this.activeDocumentCoordFrame);
      this.placedCopies = new PlacedLayerCopies(this.gl, this.quad, this.formats, () => this.resources.allocationStats().estimatedTextureBytes);
    } finally {
      endDeferredLinks();
    }
  }

  uploadImageToLayer(layerId: string, source: TexImageSource): void {
    const sourceSize = getTexImageSourceSize(source);
    this.uploadScaledImageToLayer(layerId, source, sourceSize.width, sourceSize.height);
  }

  uploadScaledImageToLayer(layerId: string, source: TexImageSource, targetWidth: number, targetHeight: number): void {
    this.materializeLazyBackupsForSource(layerId);
    const sourceSize = getTexImageSourceSize(source);
    const exactMatch = sourceSize.width === targetWidth && sourceSize.height === targetHeight;
    if (exactMatch) {
      this.previewTargetSizes.delete(layerId);
    } else {
      this.previewTargetSizes.set(layerId, { width: targetWidth, height: targetHeight });
    }
    const destination = this.resources.ensureLayerTexture(layerId, sourceSize.width, sourceSize.height);
    const gl = this.gl;
    const tempHandle = gl.createTexture();
    if (!tempHandle) {
      throw new Error('Unable to create temporary upload texture.');
    }
    const target = new Framebuffer(gl, destination, false);
    const blendEnabled = gl.isEnabled(gl.BLEND);
    const scissorEnabled = gl.isEnabled(gl.SCISSOR_TEST);
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tempHandle);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);

      target.bind();
      if (blendEnabled) gl.disable(gl.BLEND);
      if (scissorEnabled) gl.disable(gl.SCISSOR_TEST);
      this.convertProgram.use();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tempHandle);
      this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.convertProgram);
    } finally {
      if (blendEnabled) gl.enable(gl.BLEND);
      if (scissorEnabled) gl.enable(gl.SCISSOR_TEST);
      target.destroy();
      gl.deleteTexture(tempHandle);
    }
    this.bumpLayerSourceRevision(layerId);
  }

  private materializeLayerPreviewTexture(layerId: string): void {
    const target = this.previewTargetSizes?.get(layerId);
    if (!target) return;
    throw new Error(FULL_RESOLUTION_COPY.pending);
  }

  uploadPixelsToLayer(layerId: string, width: number, height: number, pixels: Uint8Array): void {
    this.materializeLazyBackupsForSource(layerId);
    this.previewTargetSizes.delete(layerId);
    const destination = this.resources.ensureLayerTexture(layerId, width, height);
    const temp = this.createRgba8Texture(width, height);
    temp.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    const target = new Framebuffer(this.gl, destination, false);
    target.bind();
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.convertProgram.use();
    temp.bind(0);
    this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.convertProgram);
    target.destroy();
    temp.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * Opt-in deep-source upload: writes 16-bit sRGB (`rgba16-srgb`) or linear half-float (`rgba16f-linear`)
   * pixels directly into an `RGBA16F` linear layer texture (`HALF_FLOAT`, bottom-up row order) without
   * passing through an 8-bit staging texture. On an `RGBA8` fallback context, degrades cleanly to 8-bit.
   */
  uploadDeepPixelsToLayer(layerId: string, pixels: DeepDecodedPixels): void {
    const expectedValues = pixels.width * pixels.height * 4;
    if (pixels.width <= 0 || pixels.height <= 0 || pixels.data.length !== expectedValues) {
      throw new Error('Deep pixel buffer dimensions do not match its length.');
    }
    this.materializeLazyBackupsForSource(layerId);
    this.previewTargetSizes.delete(layerId);
    const destination = this.resources.ensureLayerTexture(layerId, pixels.width, pixels.height);
    if (destination.internalFormat === this.gl.RGBA16F) {
      const halfData = deepPixelsToBottomUpHalfFloat(pixels);
      destination.uploadPixels(halfData, this.gl.RGBA, this.gl.HALF_FLOAT);
      this.bumpLayerSourceRevision(layerId);
      return;
    }
    this.uploadPixelsToLayer(layerId, pixels.width, pixels.height, deepPixelsToSrgb8(pixels));
  }

  /**
   * Synchronous checked sibling of {@link uploadPixelsToLayer}: converts `pixels`
   * into the native linear RGBA16F layer texture and verifies on the GPU that
   * every texel round-trips through `linear_to_srgb` to the exact uploaded RGBA8
   * byte before `temp` is destroyed.
   */
  uploadAndVerifyPixelsToLayerChecked(layerId: string, width: number, height: number, pixels: Uint8Array): boolean {
    if (this.disposed || this.isContextLost() || width <= 0 || height <= 0 || pixels.byteLength !== width * height * 4) {
      return false;
    }
    this.materializeLazyBackupsForSource(layerId);
    this.previewTargetSizes.delete(layerId);
    const destination = this.resources.ensureLayerTexture(layerId, width, height);
    const temp = this.createRgba8Texture(width, height);
    try {
      temp.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
      this.convertRgba8UploadInto(temp, destination, false);
      this.bumpLayerSourceRevision(layerId);
      const installed = this.resources.getTexture(layerId);
      if (this.gl.isContextLost() || !installed || installed !== destination
        || installed.width !== width || installed.height !== height) {
        return false;
      }
      return this.readback
        ? this.readback.verifyInstalledMatchesUploadRgba8Sync(installed, temp, width, height)
        : this.textureMatchesRgba8(installed, width, height, pixels);
    } catch {
      return false;
    } finally {
      temp.destroy();
    }
  }

  /** Nearest-filtered, edge-clamped RGBA8 texture: upload staging, stroke coverage, the comparison snapshot. The caller owns it. */
  private createRgba8Texture(width: number, height: number): Texture {
    return new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  /**
   * Converts an uploaded sRGB RGBA8 texture into `destination`'s native linear storage,
   * replacing every texel. Runs with the scissor off and the caller's GL state restored,
   * so it is safe between the awaits of an async install. `checked` throws on a GL error.
   */
  private convertRgba8UploadInto(upload: Texture, destination: Texture, checked: boolean): void {
    this.withGlState(() => {
      this.gl.disable(this.gl.SCISSOR_TEST);
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        this.convertProgram.use();
        upload.bind(0);
        this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(this.convertProgram);
        if (checked && !glBatchClean(this.gl)) throw new Error('conversion-failed');
      } finally {
        target.destroy();
      }
    });
  }

  /**
   * Stages a whole-layer RGBA8 output buffer directly into `finalId`'s native
   * linear RGBA16F texture across short async row bands and verifies its
   * `linear_to_srgb` round-trip asynchronously via PBO + fenceSync.
   */
  private async prepareWholeLayerPixelsAsync(
    finalId: string,
    width: number,
    height: number,
    pixels: Uint8Array,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted || this.disposed || this.isContextLost()
      || width <= 0 || height <= 0 || pixels.byteLength !== width * height * 4) {
      return false;
    }
    this.activeTransientGpuOps = (this.activeTransientGpuOps ?? 0) + 1;
    let upload: Texture | null = null;
    let succeeded = false;
    try {
      upload = this.createRgba8Texture(width, height);
      const bandRows = Math.max(1, Math.floor((8 * 1024 * 1024) / (width * 4)));
      let sliceStart = performance.now();
      for (let y = 0; y < height; y += bandRows) {
        if (signal?.aborted || this.disposed || this.isContextLost()) {
          return false;
        }
        const bandH = Math.min(bandRows, height - y);
        const startByte = y * width * 4;
        const endByte = (y + bandH) * width * 4;
        upload.uploadSubPixels(0, y, width, bandH, pixels.subarray(startByte, endByte), this.gl.RGBA, this.gl.UNSIGNED_BYTE);
        if (!glCallClean(this.gl)) {
          return false;
        }
        if (y + bandH < height && performance.now() - sliceStart >= 6) {
          // Boundary before yielding: another caller's stale-error drain must not consume this batch's error.
          if (!glBatchClean(this.gl)) return false;
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          sliceStart = performance.now();
        }
      }

      if (signal?.aborted || this.disposed || this.isContextLost()) {
        return false;
      }

      // The card is still taking the pixels in; every question from here on would hold the page until it has them.
      await this.whenGpuIdle(signal);
      if (signal?.aborted || this.disposed || this.isContextLost()) return false;
      const finalTexture = this.resources.ensureLayerTexture(finalId, width, height);
      this.convertRgba8UploadInto(upload, finalTexture, true);
      this.bumpLayerSourceRevision(finalId);

      const verified = typeof this.gl.fenceSync === 'function' && typeof this.gl.getBufferSubData === 'function'
        ? await this.readback.verifyTextureMatchesUploadRgba8Async(finalTexture, upload, width, height, signal)
        : this.readback.verifyInstalledMatchesUploadRgba8Sync(finalTexture, upload, width, height);
      if (!verified || signal?.aborted || this.disposed || this.isContextLost()) {
        return false;
      }

      succeeded = true;
      return true;
    } catch {
      return false;
    } finally {
      upload?.destroy();
      if (!succeeded) {
        this.disposeLayerResource(finalId);
      }
      this.activeTransientGpuOps = Math.max(0, (this.activeTransientGpuOps ?? 1) - 1);
    }
  }

  /**
   * Makes a whole-layer edit ready beside the layer, which stays as it is: afterwards `finalId` holds `pixels`, checked
   * against them, and `backupId` holds the same, checked bit for bit against `finalId`, both behind a fence.
   * {@link exchangeLayerPixels} then lets the edit in without a wait and leaves the photo's own storage under `backupId`.
   * `visible` is the box of the pixels with any opacity. The answer tells whether all three are still as they were
   * checked; null when there was no room or the edit was stopped, and then nothing is left behind.
   */
  async prepareLayerExchangeAsync(
    layerId: string, backupId: string, finalId: string, width: number, height: number, pixels: Uint8Array,
    visible: RegionRect | null, signal?: AbortSignal,
  ): Promise<(() => boolean) | null> {
    const witness = (id: string) => this.captureLayerResourceWitness(id, width, height);
    const layer = witness(layerId);
    if (!layer || !(await this.prepareWholeLayerPixelsAsync(finalId, width, height, pixels, signal))) return null;
    const copied = await this.layerExchange.readyCopy(finalId, backupId, visible, signal);
    const witnesses = [layer, witness(finalId), witness(backupId)];
    const unchanged = () => {
      // A copy that still takes its pixels from the layer gets them now: later, a refusal could no longer stop the edit.
      try { this.materializeLazyBackupsForSource(layerId); } catch { return false; }
      return !this.disposed && witnesses.every(seen => seen !== null && this.layerResourceWitnessMatches(seen));
    };
    if (copied && unchanged()) return unchanged;
    if (!this.disposed) for (const id of [finalId, backupId]) this.disposeLayerResource(id);
    return null;
  }

  /** A layer and one of its History copies exchange their pixels, and what is known of where those are visible. */
  exchangeLayerPixels(layerId: string, copyId: string): boolean { return this.layerExchange.exchange(layerId, copyId); }

  private get layerExchange(): LayerExchange {
    return this.layerExchangeRoute ??= new LayerExchange({
      gl: this.gl, resources: this.resources, readback: this.readback, pixelBounds: this.pixelBounds,
      gone: () => this.disposed || this.isContextLost(), copyTexture: (source, destination) => { this.copyTexture(source, destination); },
      whenIdle: () => this.whenGpuIdle(), filledBy: id => { const lazy = this.lazyLayerBackups.get(id); return lazy ? lazy.held ? 'step' : 'stroke' : null; },
      fillOnDemand: (id, layerId) => {
        const { width, height } = this.resources.textureAsItIs(id)!;
        this.lazyLayerBackups.set(id, { ...createLazyBackupEntry(layerId, 'layer', width, height), held: true });
      },
      fill: id => { this.materializeLazyBackup(id); },
      completeCopies: (layerId, which) => {
        for (const [id, lazy] of [...this.lazyLayerBackups]) if (lazy.sourceId === layerId && !(which && lazy.held)) this.materializeLazyBackup(id);
        this.previewTargetSizes.delete(layerId);
      },
      filledFrom: layerId => [...this.lazyLayerBackups].find(([, lazy]) => lazy.held && lazy.sourceId === layerId)?.[0],
      noLongerFilled: id => { this.lazyLayerBackups.delete(id); },
      sourceRevision: id => this.getSourceRevision(id), bumpSourceRevision: id => { this.bumpLayerSourceRevision(id); },
    });
  }

  /**
   * Exhaustive GPU bit-exact check that `layerId`'s native storage matches `backupId`.
   */
  verifyLayerMatchesBackupBitExact(layerId: string, backupId: string): boolean {
    if (this.disposed || this.isContextLost()) return false;
    this.materializeLazyBackup(backupId);
    discardStaleGlErrors(this.gl); // One left waiting, as by a full card, says nothing about these bits.
    const layer = this.resources.getTexture(layerId), backup = this.resources.getTexture(backupId);
    return !!layer && !!backup && this.textureStorageMatches(layer, backup);
  }

  private ensureLiquifyTexture(width: number, height: number): Texture {
    const existing = this.liquifyTexture;

    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    existing?.destroy();
    const texture = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RG32F,
      format: this.gl.RG,
      type: this.gl.FLOAT,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.liquifyTexture = texture;
    // WebGL2 initializes newly allocated texImage2D(..., null) storage to zeros.
    this.liquifyShadowData = new Float32Array(width * height * 2);
    this.liquifyDirtyBounds = null;
    this.liquifyStrokeLayerId = null;
    this.liquifyStrokeBackupId = null;
    this.liquifyLastLayerRevision = -1;
    this.liquifyLastBackupRevision = -1;
    return texture;
  }

  private ensureLiquifyUploadScratch(floats: number): Float32Array {
    if (!this.liquifyUploadScratch || this.liquifyUploadScratch.length < floats) {
      this.liquifyUploadScratch = new Float32Array(floats);
    }
    return this.liquifyUploadScratch;
  }

  /**
   * Liquify warp: resample a layer from its pre-stroke backup through an accumulated
   * displacement grid, writing only the dirty pixel region into the live layer texture.
   * Uploads only changed grid cells with `texSubImage2D`, pages lazy backup tiles for
   * both the write rect and displaced read rect, reuses a cached framebuffer, and
   * notifies incremental compositing via `bumpLayerSourceRevisionRegion`.
   */
  applyDisplacementWarp(
    layerId: string,
    backupId: string,
    gridWidth: number,
    gridHeight: number,
    displacement: Float32Array,
    dirty?: DisplacementWarpDirtyRegion | null,
  ): void {
    if (dirty === null) {
      return;
    }
    this.materializeLayerPreviewTexture(layerId);
    const backupLazy = this.lazyLayerBackups?.get(backupId);
    if (backupLazy && (backupLazy.sourceId !== layerId || backupLazy.kind !== 'layer')) {
      this.materializeLazyBackup(backupId);
    }
    const source = this.resources.getTexture(backupId);
    const destination = this.resources.getTexture(layerId);

    if (
      !source
      || !destination
      || gridWidth <= 0
      || gridHeight <= 0
      || displacement.length < gridWidth * gridHeight * 2
    ) {
      return;
    }

    const grid = this.ensureLiquifyTexture(gridWidth, gridHeight);
    let shadow = this.liquifyShadowData;
    const expectedLen = gridWidth * gridHeight * 2;
    if (!shadow || shadow.length !== expectedLen) {
      shadow = new Float32Array(expectedLen);
      this.liquifyShadowData = shadow;
    }

    const currentLayerRevision = this.sourceRevisions.get(layerId) ?? 0;
    const currentBackupRevision = this.sourceRevisions.get(backupId) ?? 0;
    const isNewStroke =
      this.liquifyStrokeLayerId !== layerId
      || this.liquifyStrokeBackupId !== backupId
      || this.liquifyLastLayerRevision !== currentLayerRevision
      || this.liquifyLastBackupRevision !== currentBackupRevision;
    if (isNewStroke) {
      if (this.liquifyDirtyBounds) {
        clearLiquifySubRect(this.gl, (floats) => this.ensureLiquifyUploadScratch(floats), grid, gridWidth, shadow, this.liquifyDirtyBounds);
        this.liquifyDirtyBounds = null;
      }
      this.liquifyStrokeLayerId = layerId;
      this.liquifyStrokeBackupId = backupId;
    }

    let dirtyGridRect = null as LiquifyGridRect | null;
    if (dirty !== undefined) {
      const gx0 = Math.max(0, Math.min(gridWidth, Math.floor(dirty.gridRect.x)));
      const gy0 = Math.max(0, Math.min(gridHeight, Math.floor(dirty.gridRect.y)));
      const gx1 = Math.max(gx0, Math.min(gridWidth, Math.ceil(dirty.gridRect.x + dirty.gridRect.w)));
      const gy1 = Math.max(gy0, Math.min(gridHeight, Math.ceil(dirty.gridRect.y + dirty.gridRect.h)));
      if (gx1 > gx0 && gy1 > gy0) {
        dirtyGridRect = { x: gx0, y: gy0, w: gx1 - gx0, h: gy1 - gy0 };
      }
    } else {
      dirtyGridRect = diffLiquifyShadow(displacement, shadow, gridWidth, gridHeight);
    }

    if (!dirtyGridRect) {
      this.liquifyLastLayerRevision = currentLayerRevision;
      this.liquifyLastBackupRevision = currentBackupRevision;
      return;
    }

    uploadLiquifySubRect(this.gl, (floats) => this.ensureLiquifyUploadScratch(floats), grid, gridWidth, displacement, shadow, dirtyGridRect);
    this.liquifyDirtyBounds = unionLiquifyGridRects(this.liquifyDirtyBounds, dirtyGridRect);

    const requiredPixelRect = liquifyGridRectToPixelRect(
      dirtyGridRect,
      gridWidth,
      gridHeight,
      destination.width,
      destination.height,
    );
    let dirtyPixelRect = requiredPixelRect;
    if (dirty?.pixelRect) {
      const px0 = Math.max(0, Math.min(destination.width, Math.floor(dirty.pixelRect.x)));
      const py0 = Math.max(0, Math.min(destination.height, Math.floor(dirty.pixelRect.y)));
      const px1 = Math.max(px0, Math.min(destination.width, Math.ceil(dirty.pixelRect.x + dirty.pixelRect.w)));
      const py1 = Math.max(py0, Math.min(destination.height, Math.ceil(dirty.pixelRect.y + dirty.pixelRect.h)));
      if (px1 > px0 && py1 > py0) {
        if (requiredPixelRect) {
          const ux0 = Math.min(px0, requiredPixelRect.x);
          const uy0 = Math.min(py0, requiredPixelRect.y);
          const ux1 = Math.max(px1, requiredPixelRect.x + requiredPixelRect.w);
          const uy1 = Math.max(py1, requiredPixelRect.y + requiredPixelRect.h);
          dirtyPixelRect = { x: ux0, y: uy0, w: ux1 - ux0, h: uy1 - uy0 };
        } else {
          dirtyPixelRect = { x: px0, y: py0, w: px1 - px0, h: py1 - py0 };
        }
      }
    }

    if (!dirtyPixelRect) {
      return;
    }

    const extraReadRect = liquifyDisplacementReadRect(
      displacement,
      gridWidth,
      gridHeight,
      destination.width,
      destination.height,
      dirtyPixelRect,
    );
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, 'layer', dirtyPixelRect, extraReadRect);

    let fbo = this.liquifyTargetFbo;
    if (!fbo) {
      fbo = this.gl.createFramebuffer();
      if (!fbo) {
        throw new Error('Unable to create WebGL framebuffer.');
      }
      this.liquifyTargetFbo = fbo;
    }

    const scissorY = destination.height - (dirtyPixelRect.y + dirtyPixelRect.h);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fbo);
    this.gl.framebufferTexture2D(
      this.gl.FRAMEBUFFER,
      this.gl.COLOR_ATTACHMENT0,
      this.gl.TEXTURE_2D,
      destination.handle,
      0,
    );
    this.gl.viewport(0, 0, destination.width, destination.height);
    this.gl.enable(this.gl.SCISSOR_TEST);
    this.gl.scissor(dirtyPixelRect.x, scissorY, dirtyPixelRect.w, dirtyPixelRect.h);
    // Keep uSource on NEAREST so sampleBilinear in warpFragmentShader performs premultiplied bilinear filtering.
    source.setFilter(this.gl.NEAREST);
    try {
      this.warpProgram.use();
      source.bind(0);
      grid.bind(1);
      this.warpProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.warpProgram.setUniform('uDisplacement', { kind: 'sampler2D', value: 1 });
      this.warpProgram.setUniform('uGridSize', [gridWidth, gridHeight]);
      this.warpProgram.setUniform('uKeepAlpha', { kind: 'int', value: this.paintKeepsAlpha('layer') ? 1 : 0 });
      this.quad.drawFullscreen(this.warpProgram);
    } finally {
      this.gl.disable(this.gl.SCISSOR_TEST);
      this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.COLOR_ATTACHMENT0, this.gl.TEXTURE_2D, null, 0);
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    }
    this.bumpLayerSourceRevisionRegion(layerId, 'layer', dirtyPixelRect);
    this.liquifyLastLayerRevision = this.sourceRevisions.get(layerId) ?? 0;
    this.liquifyLastBackupRevision = this.sourceRevisions.get(backupId) ?? 0;
  }

  clearLayer(layerId: string, color: readonly [number, number, number, number]): void {
    this.materializeLazyBackupsForSource(layerId);
    const texture = this.resources.getTexture(layerId);

    if (!texture) {
      throw new Error(`Missing texture for layer "${layerId}".`);
    }

    const target = new Framebuffer(this.gl, texture, false);
    target.bind();
    this.gl.clearColor(color[0], color[1], color[2], color[3]);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    target.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * `resizing` names the layer or layers whose size changes every frame. Averaging them again for each one is too slow, so
   * this frame draws them straight from their pixels, and nothing but another such frame may reuse the composite.
   */
  render(document: Document, viewport: Viewport, canvasSize: CanvasSize, resizing: string | readonly string[] | null = null): void {
    if (resizing !== null) {
      this.resizingLayerIds = typeof resizing === 'string' ? [resizing] : resizing;
      try { this.render(document, viewport, canvasSize); } finally {
        this.resizingLayerIds = [];
        this.cachedRevision = -1;
      }
      return;
    }
    const start = performance.now();
    this.deactivateOrReleaseAskDraft(document);
    this.releaseComparisonSnapshot();
    this.syncSelection(document);
    const compositeDocument = this.maskView?.documentId === document.id && this.maskView?.mode === 'overlay'
      ? documentForMaskOverlay(document, this.maskView?.layerId ?? null) : document;
    const direct = this.directSingleLayerSampleTexture(compositeDocument);
    if (direct) {
      this.syncAdjustmentAreas(compositeDocument);
      this.presentTexture(direct, viewport, canvasSize, document);
    } else {
      const accumulator = this.compositeVariant(compositeDocument, 'full');
      this.present(accumulator, viewport, canvasSize, document);
    }
    // CPU-submit time per frame. Cheap to record every frame; the perf HUD reads
    // it via getPerfStats(). True end-to-end GPU time comes from runBenchmark().
    pushPerfSample(this.perf, performance.now() - start);
    recordFrameTiming(start, document.revision);
    this.startIdleProgramsAfterFrame();
  }

  /** True when the visible viewport region is meaningfully smaller than full document resolution. */
  shouldUseViewportPreview(document: Document, viewport: Viewport, canvasSize: CanvasSize): boolean {
    const previousWindow = this.askDraftSourceDocument?.id === document.id ? this.askDraftWindow : null;
    return shouldPreviewAtViewport(document, viewport, canvasSize, this.caps.maxTextureSize, previousWindow);
  }

  /**
   * Render a draft without changing the document's pixels: an isolated, screen-sized copy, or for sharpening effects
   * the photo's own size, so it looks as the kept picture will ({@link draftDetailRoute}).
   */
  renderDraftPreview(document: Document, viewport: Viewport, canvasSize: CanvasSize): void {
    const route = this.affordableDetailRoute(document, viewport, canvasSize);
    if (route === 'photo') {
      this.render(document, viewport, canvasSize);
      this.photoSizeDraft = document;
    } else {
      const { child, preview, adjustedViewport, scale, window } = route === 'window'
        ? this.prepareAskDraft(document, viewport, canvasSize, true)
        : this.prepareAskDraft(document, viewport, canvasSize);
      child.render(preview, adjustedViewport, canvasSize);
      this.finishAskDraft(document, preview, scale, window);
    }
    if (route !== 'screen') this.watchDetailDraft();
  }

  /** {@link draftDetailRoute}, or the screen-sized draft once this device has fallen behind on this photo and zoom. */
  private affordableDetailRoute(document: Document, viewport: Viewport, canvasSize: CanvasSize): DraftDetailRoute {
    if (!hasDraftDetail(document)) return 'screen';
    const route = draftDetailRoute(document, viewport, canvasSize, this.caps.maxTextureSize);
    if (route === 'screen') return route;
    const view = `${document.id}@${viewport.zoom}`;
    if (this.detailDraftWatch?.view !== view) {
      this.dropDetailDraftFence();
      this.detailDraftWatch = { view, fence: null, fencedAt: 0, warming: 2, slow: 0, waiting: null };
      return route;
    }
    this.judgeDetailDraft(this.detailDraftWatch);
    return this.detailDraftWatch.slow >= 2 ? 'screen' : route;
  }

  /**
   * Whether the photo-size draft before is still being drawn. Left alone the browser queues about six, and the picture
   * then trails the pointer by 60 to 130 ms; so the next frame is drawn when this one is done, and the page goes on until
   * then. A drawing that takes longer than {@link DETAIL_DRAFT_GIVE_UP_MS} is not waited for.
   */
  detailDraftIsDrawing(): boolean {
    const watch = this.detailDraftWatch;
    if (!watch?.fence || this.gl.isContextLost() || performance.now() - watch.fencedAt > Compositor.DETAIL_DRAFT_GIVE_UP_MS) return false;
    if (this.gl.getSyncParameter(watch.fence, this.gl.SYNC_STATUS) === this.gl.SIGNALED) return false;
    if (!watch.waiting) {
      const waiting = watch.waiting = { finishedAt: null as number | null, stop: new AbortController() };
      void waitGpuFenceAsync(this.gl, watch.fence, waiting.stop.signal).then(finished => { if (finished) waiting.finishedAt = performance.now(); });
    }
    return true;
  }

  /** With nothing else queued, the time to the fence is what one drawing costs, which decides whether this device keeps up. */
  private judgeDetailDraft(watch: NonNullable<Compositor['detailDraftWatch']>): void {
    if (!watch.fence) return;
    const finished = this.gl.getSyncParameter(watch.fence, this.gl.SYNC_STATUS) === this.gl.SIGNALED;
    const cost = finished && !watch.waiting ? 0 : (watch.waiting?.finishedAt ?? performance.now()) - watch.fencedAt;
    // The first drafts of a view also make its textures and programs, so they are not judged.
    if (watch.warming > 0) {
      watch.warming -= 1;
    } else {
      if (cost > Compositor.DETAIL_DRAFT_HOPELESS_MS) watch.slow = 2;
      else watch.slow = cost > Compositor.DETAIL_DRAFT_MAX_FRAME_MS ? watch.slow + 1 : 0;
    }
    this.dropDetailDraftFence();
  }

  private watchDetailDraft(): void {
    const watch = this.detailDraftWatch;
    if (!watch || watch.fence || typeof this.gl.fenceSync !== 'function') return;
    watch.fence = this.gl.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    watch.fencedAt = performance.now();
  }

  private dropDetailDraftFence(): void {
    const watch = this.detailDraftWatch;
    if (!watch?.fence) return;
    watch.waiting?.stop.abort();
    watch.waiting = null;
    this.gl.deleteSync(watch.fence);
    watch.fence = null;
  }

  /**
   * Render an isolated, screen-sized Before/After split or peek through the warm
   * draft compositor without releasing draft resources. When `split >= 1`, the
   * child comparison skips `'full'` and presents only `'effects-bypassed'`.
   */
  renderDraftComparison(document: Document, viewport: Viewport, canvasSize: CanvasSize, split: number): void {
    const start = performance.now();
    const route = this.affordableDetailRoute(document, viewport, canvasSize);
    if (route === 'photo') {
      this.renderComparison(document, viewport, canvasSize, split);
      this.photoSizeDraft = document;
      this.watchDetailDraft();
      return;
    }
    const { child, preview, adjustedViewport, scale, window } = route === 'window'
      ? this.prepareAskDraft(document, viewport, canvasSize, true)
      : this.prepareAskDraft(document, viewport, canvasSize);
    const windowSplit = effectComparisonWindowSplit(split, window);
    child.renderComparison(preview, adjustedViewport, canvasSize, windowSplit);
    this.finishAskDraft(document, preview, scale, window);
    if (route !== 'screen') this.watchDetailDraft();
    pushPerfSample(this.perf, performance.now() - start);
  }

  /** `photoSize` draws the visible part at the photo's own scale instead of the screen's ({@link draftDetailRoute}). */
  private prepareAskDraft(document: Document, viewport: Viewport, canvasSize: CanvasSize, photoSize = false): {
    adjustedViewport: Viewport;
    child: Compositor;
    preview: Document;
    scale: number;
    window: AskDraftPreviewWindow;
  } {
    if (this.backdropPreviewActive) {
      this.clearBackdropPreviewResources();
    }
    if (this.askDraftDocument && this.askDraftSourceDocument?.id !== document.id) {
      this.releaseAskDraftResources();
    }
    const scale = photoSize ? 1 : askDraftPreviewScale(document, viewport, canvasSize, this.caps.maxTextureSize);
    const window = resolveAskDraftPreviewWindow(document, scale, viewport, canvasSize, this.askDraftWindow);
    const preview = this.askDraftModelCache?.source === document && this.askDraftModelCache.window === window
      ? this.askDraftModelCache.preview
      : windowAskDraftDocument(document, window, this.askDraftSelectionCache, true);
    this.askDraftModelCache = { source: document, window, preview };

    const child = this.askDraftRenderer ??= new Compositor(this.canvas, this.ops.programCache);
    child.setBackdrop(this.backdrop);
    child.setChannelView(this.channelView);
    child.setChannelTarget(this.channelTarget);
    child.setQuickMaskView(this.quickMaskView);
    child.setMaskTint(this.maskTint);
    child.setDocumentCoordFrame(
      window.cropped
        ? {
            glOriginX: window.x,
            glOriginY: window.fullHeight - window.y - window.height,
            fullWidth: window.fullWidth,
            fullHeight: window.fullHeight,
          }
        : null,
    );
    // An effect centred on the document draws a layer differently once the window moves.
    child.placedCopies?.clear();

    const activeIds = new Set(preview.layers.map(layer => layer.id));
    for (const cachedId of [...this.askDraftLayerCache.keys()]) {
      if (!activeIds.has(cachedId)) {
        child.resources.dispose(cachedId);
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
        this.askDraftLayerCache.delete(cachedId);
      }
    }
    for (const cachedId of [...child.ops.cachedLayerIds()]) {
      if (!activeIds.has(cachedId)) {
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
      }
    }

    const sourceLayerById = new Map(document.layers.map(entry => [entry.id, entry]));
    for (const layer of preview.layers) {
      const sourceLayer = sourceLayerById.get(layer.id) ?? layer;
      if (!sourceLayer.visible) {
        continue;
      }
      const source = this.resources.getTexture(layer.id);
      const mask = this.resources.getMask(layer.id);
      if (!source && !mask) {
        if (this.askDraftLayerCache.has(layer.id)) {
          child.resources.dispose(layer.id);
          child.ops.invalidateLayer(layer.id);
          child.invalidate();
          this.askDraftLayerCache.delete(layer.id);
        }
        continue;
      }
      const layerCropped = window.cropped && isWindowCroppedLayer(sourceLayer, document);
      const origDisplayW = sourceLayer.size.w;
      const origDisplayH = sourceLayer.size.h;
      const width = layerCropped
        ? window.width
        : source ? scaledDraftSourceAxis(source.width, origDisplayW, scale) : Math.max(1, Math.round(mask!.width * scale));
      const height = layerCropped
        ? window.height
        : source ? scaledDraftSourceAxis(source.height, origDisplayH, scale) : Math.max(1, Math.round(mask!.height * scale));
      const maskWidth = layerCropped
        ? window.width
        : mask ? scaledDraftSourceAxis(mask.width, origDisplayW, scale) : 0;
      const maskHeight = layerCropped
        ? window.height
        : mask ? scaledDraftSourceAxis(mask.height, origDisplayH, scale) : 0;
      if (width > this.caps.maxTextureSize || height > this.caps.maxTextureSize) {
        throw new Error('This photo is too large for this device to render.');
      }

      // A layer over the whole photo fills the rounded draft (`windowAskDraftDocument`), so its texels are read at the
      // exact draft scale (`wholeDraftRect`). The key then needs that scale and whether the layer still covers, or a tiny
      // zoom step or a move keeps a draft up to a pixel off; panning and dragging change neither, so nothing rebuilds.
      const covers = !window.cropped && scale < 1 && draftLayerCoversDocument(sourceLayer, document);
      const rectKey = layerCropped
        ? `crop:${window.scale}:${window.x},${window.y},${window.width},${window.height}`
        : `full:${width},${height}:${maskWidth},${maskHeight}${covers ? `:covers@${scale}` : ''}`;
      const sourceHandle = source?.handle ?? null;
      const sourceGeneration = source?.storageMutationGeneration ?? -1;
      const sourceRevision = this.getSourceRevision(layer.id);
      const maskHandle = mask?.handle ?? null;
      const maskGeneration = mask?.storageMutationGeneration ?? -1;
      const maskLifecycle = this.resources.getMaskGeneration(layer.id);
      const cached = this.askDraftLayerCache.get(layer.id);
      if (
        cached
        && cached.sourceHandle === sourceHandle
        && cached.sourceGeneration === sourceGeneration
        && cached.sourceRevision === sourceRevision
        && cached.maskHandle === maskHandle
        && cached.maskGeneration === maskGeneration
        && cached.maskLifecycle === maskLifecycle
        && cached.rectKey === rectKey
      ) {
        continue;
      }

      const target = mask ? child.resources.ensureLayerTexture(layer.id, width, height) : child.resources.createLayerTexture(layer.id, width, height);
      // The covering layer spans the rounded draft, whatever its texture size; read the texels that span covers at the
      // exact draft scale (source size over photo size, as the zoomed-in route does), so each draft pixel averages the
      // spot the canvas shows there, with no drift towards the far edge.
      const wholeDraftRect = (texture: Texture): DraftSourceRect | undefined => (
        covers && document.width > 0 && document.height > 0
          ? {
              x: 0,
              y: 0,
              width: (preview.width / scale) * (texture.width / document.width),
              height: (preview.height / scale) * (texture.height / document.height),
            }
          : undefined
      );
      if (source) {
        if (layerCropped) {
          const sx = document.width > 0 ? source.width / document.width : 1;
          const sy = document.height > 0 ? source.height / document.height : 1;
          this.drawDraftTexture(source, target, true, {
            x: (window.x / scale) * sx,
            y: (window.y / scale) * sy,
            width: (window.width / scale) * sx,
            height: (window.height / scale) * sy,
          });
        } else {
          this.drawDraftTexture(source, target, true, wholeDraftRect(source));
        }
      }
      if (mask) {
        const targetMask = child.resources.createMaskTexture(layer.id, maskWidth, maskHeight);
        if (layerCropped) {
          this.drawDraftTexture(mask, targetMask, false, {
            x: window.x / scale,
            y: window.y / scale,
            width: window.width / scale,
            height: window.height / scale,
          });
        } else {
          this.drawDraftTexture(mask, targetMask, false, wholeDraftRect(mask));
        }
      }
      child.bumpLayerSourceRevision(layer.id);
      this.askDraftLayerCache.set(layer.id, {
        sourceHandle,
        sourceGeneration,
        sourceRevision,
        maskHandle,
        maskGeneration,
        maskLifecycle,
        rectKey,
      });
    }

    const previewZoom = viewport.zoom / scale;
    const adjustedViewport = window.cropped
      ? {
          zoom: previewZoom,
          panX: viewport.panX + window.x * previewZoom,
          panY: viewport.panY + window.y * previewZoom,
        }
      : { ...viewport, zoom: previewZoom };
    return { child, preview, adjustedViewport, scale, window };
  }

  private finishAskDraft(document: Document, preview: Document, scale: number, window: AskDraftPreviewWindow): void {
    const documentChanged = this.askDraftSourceDocument !== document;
    this.photoSizeDraft = null;
    this.askDraftSourceDocument = document;
    this.askDraftDocument = preview;
    this.askDraftScale = scale;
    this.askDraftWindow = window;
    this.askDraftActive = true;
    this.askDraftUseCount += 1;
    this.askDraftIdleSinceMs = null;
    if (documentChanged) {
      this.programWarmup?.enqueue(document.layers.flatMap(layer => layer.effects), document.width, document.height);
    }
    this.startIdleProgramsAfterFrame();
  }

  /**
   * Renders a live Replace Background preview on the isolated draft child
   * compositor without mutating canonical layer textures, masks, or History.
   */
  renderBackdropPreview(
    document: Document,
    viewport: Viewport,
    canvasSize: CanvasSize,
    spec: BackdropReplacementPreviewSpec,
  ): void {
    const built = buildBackdropReplacementPreview(document, spec, this.backdropPreviewMaskCache);
    if (!built) {
      this.clearBackdropPreviewResources();
      this.renderDraftPreview(document, viewport, canvasSize);
      return;
    }
    const { plan, maskCache } = built;
    this.backdropPreviewMaskCache = maskCache;

    if (this.askDraftDocument && this.askDraftSourceDocument?.id !== document.id) {
      this.releaseAskDraftResources();
    }
    const scale = askDraftPreviewScale(plan.document, viewport, canvasSize, this.caps.maxTextureSize);
    const window = resolveAskDraftPreviewWindow(plan.document, scale, viewport, canvasSize, this.askDraftWindow);
    const preview = windowAskDraftDocument(plan.document, window, this.askDraftSelectionCache, true);
    this.askDraftModelCache = null;

    const child = this.askDraftRenderer ??= new Compositor(this.canvas, this.ops.programCache);
    child.setBackdrop(this.backdrop);
    child.setChannelView(this.channelView);
    child.setChannelTarget(this.channelTarget);
    child.setQuickMaskView(this.quickMaskView);
    child.setMaskTint(this.maskTint);
    child.setDocumentCoordFrame(
      window.cropped
        ? {
            glOriginX: window.x,
            glOriginY: window.fullHeight - window.y - window.height,
            fullWidth: window.fullWidth,
            fullHeight: window.fullHeight,
          }
        : null,
    );
    child.placedCopies?.clear();

    const activeIds = new Set(preview.layers.map(layer => layer.id));
    if (!activeIds.has(BACKDROP_PREVIEW_LAYER_ID) && this.backdropPreviewFillKey !== null) {
      child.resources.dispose(BACKDROP_PREVIEW_LAYER_ID);
      child.ops.invalidateLayer(BACKDROP_PREVIEW_LAYER_ID);
      child.invalidate();
      this.backdropPreviewFillKey = null;
    }
    for (const cachedId of [...this.askDraftLayerCache.keys()]) {
      if (!activeIds.has(cachedId)) {
        child.resources.dispose(cachedId);
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
        this.askDraftLayerCache.delete(cachedId);
      }
    }
    for (const cachedId of [...child.ops.cachedLayerIds()]) {
      if (!activeIds.has(cachedId)) {
        child.ops.invalidateLayer(cachedId);
        child.invalidate();
      }
    }

    if (plan.pendingMaskSource && maskCache) {
      if (this.backdropPreviewMaskTextureKey !== maskCache.key || !this.backdropPreviewMaskTexture) {
        this.backdropPreviewMaskTexture?.destroy();
        const coverage = plan.pendingMaskSource;
        const texture = new Texture(this.gl, {
          width: coverage.width,
          height: coverage.height,
          internalFormat: this.gl.RGBA8,
          format: this.gl.RGBA,
          type: this.gl.UNSIGNED_BYTE,
          filter: this.gl.LINEAR,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
        texture.uploadPixels(
          topDownMaskToRgba8(coverage.data, coverage.width, coverage.height),
          this.gl.RGBA,
          this.gl.UNSIGNED_BYTE,
        );
        this.backdropPreviewMaskTexture = texture;
        this.backdropPreviewMaskTextureKey = maskCache.key;
      }
    } else if (this.backdropPreviewMaskTexture) {
      this.backdropPreviewMaskTexture.destroy();
      this.backdropPreviewMaskTexture = null;
      this.backdropPreviewMaskTextureKey = null;
    }

    const sourceLayerById = new Map(plan.document.layers.map(entry => [entry.id, entry]));
    for (const layer of preview.layers) {
      if (layer.id === BACKDROP_PREVIEW_LAYER_ID && plan.backdropFill) {
        const backdropW = window.cropped ? window.width : preview.width;
        const backdropH = window.cropped ? window.height : preview.height;
        const fillKey = `${backdropW}x${backdropH}:${plan.backdropFill.join(',')}`;
        if (this.backdropPreviewFillKey !== fillKey || !child.resources.getTexture(BACKDROP_PREVIEW_LAYER_ID)) {
          child.resources.ensureLayerTexture(BACKDROP_PREVIEW_LAYER_ID, backdropW, backdropH);
          child.clearLayer(BACKDROP_PREVIEW_LAYER_ID, plan.backdropFill);
          this.backdropPreviewFillKey = fillKey;
        }
        continue;
      }
      const sourceLayer = sourceLayerById.get(layer.id) ?? layer;
      if (!sourceLayer.visible) {
        continue;
      }
      const source = this.resources.getTexture(layer.id);
      const pendingMask = layer.id === plan.targetLayer.id && plan.pendingMaskSource
        ? this.backdropPreviewMaskTexture
        : null;
      const mask = pendingMask ?? this.resources.getMask(layer.id);
      if (!source && !mask) {
        if (this.askDraftLayerCache.has(layer.id)) {
          child.resources.dispose(layer.id);
          child.ops.invalidateLayer(layer.id);
          child.invalidate();
          this.askDraftLayerCache.delete(layer.id);
        }
        continue;
      }
      const layerCropped = window.cropped && isWindowCroppedLayer(sourceLayer, plan.document);
      const origDisplayW = sourceLayer.size.w;
      const origDisplayH = sourceLayer.size.h;
      const width = layerCropped
        ? window.width
        : source ? scaledDraftSourceAxis(source.width, origDisplayW, scale) : Math.max(1, Math.round(mask!.width * scale));
      const height = layerCropped
        ? window.height
        : source ? scaledDraftSourceAxis(source.height, origDisplayH, scale) : Math.max(1, Math.round(mask!.height * scale));
      const maskWidth = layerCropped
        ? window.width
        : mask ? scaledDraftSourceAxis(mask.width, origDisplayW, scale) : 0;
      const maskHeight = layerCropped
        ? window.height
        : mask ? scaledDraftSourceAxis(mask.height, origDisplayH, scale) : 0;
      if (width > this.caps.maxTextureSize || height > this.caps.maxTextureSize) {
        throw new Error('This photo is too large for this device to render.');
      }

      const covers = !window.cropped && scale < 1 && draftLayerCoversDocument(sourceLayer, plan.document);
      const pendingKey = pendingMask ? `:pending@${this.backdropPreviewMaskTextureKey ?? ''}` : '';
      const rectKey = (layerCropped
        ? `crop:${window.scale}:${window.x},${window.y},${window.width},${window.height}`
        : `full:${width},${height}:${maskWidth},${maskHeight}${covers ? `:covers@${scale}` : ''}`) + pendingKey;
      const sourceHandle = source?.handle ?? null;
      const sourceGeneration = source?.storageMutationGeneration ?? -1;
      const sourceRevision = this.getSourceRevision(layer.id);
      const maskHandle = mask?.handle ?? null;
      const maskGeneration = mask?.storageMutationGeneration ?? -1;
      const maskLifecycle = pendingMask ? -1 : this.resources.getMaskGeneration(layer.id);
      const cached = this.askDraftLayerCache.get(layer.id);
      if (
        cached
        && cached.sourceHandle === sourceHandle
        && cached.sourceGeneration === sourceGeneration
        && cached.sourceRevision === sourceRevision
        && cached.maskHandle === maskHandle
        && cached.maskGeneration === maskGeneration
        && cached.maskLifecycle === maskLifecycle
        && cached.rectKey === rectKey
      ) {
        continue;
      }

      const target = mask ? child.resources.ensureLayerTexture(layer.id, width, height) : child.resources.createLayerTexture(layer.id, width, height);
      const wholeDraftRect = (texture: Texture): DraftSourceRect | undefined => (
        covers && plan.document.width > 0 && plan.document.height > 0
          ? {
              x: 0,
              y: 0,
              width: (preview.width / scale) * (texture.width / plan.document.width),
              height: (preview.height / scale) * (texture.height / plan.document.height),
            }
          : undefined
      );
      if (source) {
        if (layerCropped) {
          const sx = plan.document.width > 0 ? source.width / plan.document.width : 1;
          const sy = plan.document.height > 0 ? source.height / plan.document.height : 1;
          this.drawDraftTexture(source, target, true, {
            x: (window.x / scale) * sx,
            y: (window.y / scale) * sy,
            width: (window.width / scale) * sx,
            height: (window.height / scale) * sy,
          });
        } else {
          this.drawDraftTexture(source, target, true, wholeDraftRect(source));
        }
      }
      if (mask) {
        const targetMask = child.resources.createMaskTexture(layer.id, maskWidth, maskHeight);
        if (layerCropped) {
          this.drawDraftTexture(mask, targetMask, false, {
            x: window.x / scale,
            y: window.y / scale,
            width: window.width / scale,
            height: window.height / scale,
          });
        } else {
          this.drawDraftTexture(mask, targetMask, false, wholeDraftRect(mask));
        }
      }
      child.bumpLayerSourceRevision(layer.id);
      this.askDraftLayerCache.set(layer.id, {
        sourceHandle,
        sourceGeneration,
        sourceRevision,
        maskHandle,
        maskGeneration,
        maskLifecycle,
        rectKey,
      });
    }

    this.backdropPreviewActive = true;
    this.backdropPreviewTargetLayerId = plan.pendingMaskSource ? plan.targetLayer.id : null;

    const previewZoom = viewport.zoom / scale;
    const adjustedViewport = window.cropped
      ? {
          zoom: previewZoom,
          panX: viewport.panX + window.x * previewZoom,
          panY: viewport.panY + window.y * previewZoom,
        }
      : { ...viewport, zoom: previewZoom };
    child.render(preview, adjustedViewport, canvasSize);
    this.photoSizeDraft = null;
    this.askDraftSourceDocument = document;
    this.askDraftDocument = preview;
    this.askDraftScale = scale;
    this.askDraftWindow = window;
    this.askDraftActive = true;
    this.askDraftUseCount += 1;
    this.askDraftIdleSinceMs = null;
    this.startIdleProgramsAfterFrame();
  }

  private clearBackdropPreviewResources(): void {
    this.backdropPreviewMaskTexture?.destroy();
    this.backdropPreviewMaskTexture = null;
    this.backdropPreviewMaskTextureKey = null;
    this.backdropPreviewMaskCache = null;
    this.backdropPreviewFillKey = null;
    if (!this.backdropPreviewActive) {
      this.backdropPreviewTargetLayerId = null;
      return;
    }
    this.backdropPreviewActive = false;
    const child = this.askDraftRenderer;
    if (child) {
      child.resources.dispose(BACKDROP_PREVIEW_LAYER_ID);
      child.ops.invalidateLayer(BACKDROP_PREVIEW_LAYER_ID);
      if (this.backdropPreviewTargetLayerId) {
        child.resources.dispose(this.backdropPreviewTargetLayerId);
        child.ops.invalidateLayer(this.backdropPreviewTargetLayerId);
        this.askDraftLayerCache.delete(this.backdropPreviewTargetLayerId);
      }
      child.invalidate();
    }
    this.backdropPreviewTargetLayerId = null;
  }

  private retainedAskDraftBytes(): number {
    const child = this.askDraftRenderer;
    if (!child || !this.askDraftDocument) return 0;
    return child.creativeNativeAllocationStats().estimatedMainTextureBytes;
  }

  /**
   * Transitions a rendered draft preview to warm-idle when full-resolution
   * rendering takes over, or releases it immediately on document switch or
   * when retained draft VRAM exceeds the 128 MiB cap.
   */
  private deactivateOrReleaseAskDraft(document: Document): void {
    this.photoSizeDraft = null;
    if (this.backdropPreviewActive) {
      this.clearBackdropPreviewResources();
    }
    if (!this.askDraftDocument) return;
    if (
      this.askDraftSourceDocument?.id !== document.id
      || this.retainedAskDraftBytes() > Compositor.ASK_DRAFT_MAX_RETAINED_BYTES
    ) {
      this.releaseAskDraftResources();
      return;
    }
    if (this.askDraftActive) {
      this.askDraftActive = false;
      // Arm on the next idle rAF tick so the 15 s countdown uses the caller's clock.
      this.askDraftIdleSinceMs = null;
    }
  }

  retireIdleDraftResources(nowMs: number): void {
    if (this.disposed || !this.askDraftDocument || this.askDraftActive) {
      this.askDraftIdleSinceMs = null;
      return;
    }
    if (this.retainedAskDraftBytes() > Compositor.ASK_DRAFT_MAX_RETAINED_BYTES) {
      this.releaseAskDraftResources();
      return;
    }
    if (!Number.isFinite(nowMs)) {
      return;
    }
    if (
      this.askDraftIdleSinceMs === null
      || this.askDraftIdleSinceUses !== this.askDraftUseCount
    ) {
      this.askDraftIdleSinceMs = nowMs;
      this.askDraftIdleSinceUses = this.askDraftUseCount;
      return;
    }
    if (nowMs - this.askDraftIdleSinceMs < Compositor.ASK_DRAFT_IDLE_RETIREMENT_MS) {
      return;
    }
    this.releaseAskDraftResources();
  }

  /** Milliseconds until {@link retireIdleDraftResources} can release a settled draft, or `null` when none waits. */
  private nextIdleDraftResourcesDelayMs(nowMs: number): number | null {
    if (this.disposed || !this.askDraftDocument || this.askDraftActive) return null;
    if (this.askDraftIdleSinceMs === null || this.askDraftIdleSinceUses !== this.askDraftUseCount) {
      return Compositor.ASK_DRAFT_IDLE_RETIREMENT_MS;
    }
    return Math.max(0, Compositor.ASK_DRAFT_IDLE_RETIREMENT_MS - (nowMs - this.askDraftIdleSinceMs));
  }

  private releaseAskDraftResources(): void {
    this.photoSizeDraft = null;
    this.dropDetailDraftFence();
    this.clearBackdropPreviewResources();
    const child = this.askDraftRenderer;
    if (child) {
      child.releaseBorrowedDocument();
    }
    this.askDraftLayerCache?.clear();
    if (this.askDraftSelectionCache) {
      this.askDraftSelectionCache.current = null;
    }
    this.askDraftModelCache = null;
    this.askDraftWindow = null;
    this.askDraftDocument = null;
    this.askDraftSourceDocument = null;
    this.askDraftActive = false;
    this.askDraftIdleSinceMs = null;
    this.askDraftIdleSinceUses = this.askDraftUseCount;
  }

  private setDocumentCoordFrame(frame: Parameters<OpExecutor['setDocumentCoordFrame']>[0]): void {
    this.activeDocumentCoordFrame = frame;
    this.ops.setDocumentCoordFrame(frame);
  }

  /**
   * For a child compositor that renders scaled copies of its parent's document: frees every
   * texture and render target the last document left behind. The child keeps its compiled
   * programs and quad geometry, so the next draft or thumbnail set pays no link time.
   */
  private releaseBorrowedDocument(): void {
    this.setDocumentCoordFrame(null);
    this.layerStyles?.invalidateAll();
    this.placedCopies?.clear();
    for (const cached of this.processedMasks.values()) this.pool.release(cached.result);
    this.processedMasks.clear();
    this.resources.disposeAll();
    this.ops.releaseDocumentResources();
    this.pool.releaseIdle();
    this.destroyCompositeTargets();
    this.syncedSelectionId = null;
    this.invalidate();
  }

  /** Destroys both accumulators, the optional prefix checkpoint, display pyramid levels, and their cache keys. */
  private destroyCompositeTargets(): void {
    this.accumulatorA?.destroy();
    this.accumulatorB?.destroy();
    this.accumulatorA = null;
    this.accumulatorB = null;
    this.destroyPrefixComposite();
    this.displayPyramid?.releaseLevels();
    this.cachedComposite = null;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
  }

  private destroyPrefixComposite(): void {
    this.prefixComposite?.destroy();
    this.prefixComposite = null;
    this.prefixCompositeScopeKey = null;
    this.prefixCompositeEntryKeys = null;
    this.prefixCompositeIdleSinceMs = null;
    this.prefixCompositeIdleSinceUses = this.prefixCompositeUseCount;
  }

  private invalidatePrefixCompositeKey(): void {
    this.prefixCompositeScopeKey = null;
    this.prefixCompositeEntryKeys = null;
  }

  /** Milliseconds until {@link retireIdlePrefixComposite} can destroy the detached prefix, or `null` when none is held. */
  private nextIdlePrefixCompositeDelayMs(nowMs: number): number | null {
    if (this.disposed || !this.prefixComposite) return null;
    if (this.prefixCompositeIdleSinceMs === null || this.prefixCompositeIdleSinceUses !== this.prefixCompositeUseCount) {
      return Compositor.PREFIX_COMPOSITE_IDLE_RETIREMENT_MS;
    }
    return Math.max(0, Compositor.PREFIX_COMPOSITE_IDLE_RETIREMENT_MS - (nowMs - this.prefixCompositeIdleSinceMs));
  }

  retireIdlePrefixComposite(nowMs: number): void {
    if (this.disposed || !this.prefixComposite) {
      this.prefixCompositeIdleSinceMs = null;
      return;
    }
    if (
      this.prefixCompositeIdleSinceMs === null
      || this.prefixCompositeIdleSinceUses !== this.prefixCompositeUseCount
    ) {
      this.prefixCompositeIdleSinceMs = nowMs;
      this.prefixCompositeIdleSinceUses = this.prefixCompositeUseCount;
      return;
    }
    if (nowMs - this.prefixCompositeIdleSinceMs < Compositor.PREFIX_COMPOSITE_IDLE_RETIREMENT_MS) {
      return;
    }
    this.destroyPrefixComposite();
  }

  /**
   * Swaps `read` (holding entries `0..prefixKeys.length-1`) into the detached
   * prefix slot in place — zero `copyTexture` draws — and moves the prior
   * prefix FBO (or a fresh one) into `read`'s accumulator slot.
   */
  private promoteAccumulatorToPrefixComposite(
    read: Framebuffer,
    width: number,
    height: number,
    scopeKey: string,
    prefixKeys: readonly string[],
  ): Framebuffer | null {
    if (read !== this.accumulatorA && read !== this.accumulatorB) {
      return null;
    }
    let replacement = this.prefixComposite;
    if (
      replacement
      && (replacement.texture.width !== width || replacement.texture.height !== height)
    ) {
      replacement.destroy();
      this.prefixComposite = null;
      this.prefixCompositeScopeKey = null;
      this.prefixCompositeEntryKeys = null;
      replacement = null;
    }
    if (!replacement) {
      try {
        replacement = Framebuffer.create(this.gl, {
          width,
          height,
          internalFormat: this.formats.internalFormat,
          format: this.formats.format,
          type: this.formats.type,
          filter: this.gl.NEAREST,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
      } catch {
        // Optional cache: degrade gracefully to the two accumulators on allocation failure.
        return null;
      }
    }
    if (read === this.accumulatorA) {
      this.accumulatorA = replacement;
    } else {
      this.accumulatorB = replacement;
    }
    this.prefixComposite = read;
    this.prefixCompositeScopeKey = scopeKey;
    this.prefixCompositeEntryKeys = prefixKeys;
    this.prefixCompositeUseCount += 1;
    return read;
  }

  /**
   * Keeps `prefixComposite` strictly read-only when ping-ponging starts from it:
   * once the first draw writes into `accumulatorA`, subsequent draws bounce
   * exclusively between `accumulatorA` and `accumulatorB`.
   */
  private nextWriteBuffer(
    currentRead: Framebuffer,
    nextRead: Framebuffer,
    currentWrite: Framebuffer,
  ): Framebuffer {
    if (nextRead === currentRead) {
      return currentWrite;
    }
    const protectedAlt = this.protectedReadBuffers?.get(currentRead);
    if (protectedAlt) {
      return nextRead === protectedAlt.primary ? protectedAlt.secondary() : protectedAlt.primary;
    }
    if (currentRead === this.prefixComposite && this.accumulatorA && this.accumulatorB) {
      return nextRead === this.accumulatorA ? this.accumulatorB : this.accumulatorA;
    }
    return currentRead;
  }

  private isPassThroughGroupEntry(
    entry: LayerSequenceEntry | undefined,
    document: Document,
    variant: CompositeVariant,
  ): boolean {
    if (!entry || entry.kind !== 'layer' || entry.layer.type !== 'group') {
      return false;
    }
    const children = document.layers.filter((layer) => layer.parentId === entry.layer.id);
    return children.length > 0 && passThroughGroupEligible(entry.layer, variant, children) && !passThroughGroupNeedsMix(entry.layer);
  }

  /**
   * Reuses an already-rendered full-frame draft composite when a UI panel requests
   * a small composite sample (<= draft edge) on the initial preview frame before
   * the full-resolution settle timer runs.
   */
  captureMatchingDraftPreviewSample(document: Document, maxEdge = 256): ReadbackPixels | null {
    const draft = this.askDraftDocument;
    const child = this.askDraftRenderer;
    // Gate on `askDraftActive !== false` so a warm-idle draft kept after full-res
    // `render()` is never returned as a fresh sample; checking `=== false` rather
    // than `!` preserves prototype-only unit harnesses that omit the field.
    if (!draft || !child || this.askDraftActive === false || this.askDraftSourceDocument !== document || this.askDraftWindow?.cropped) {
      return null;
    }
    const draftEdge = Math.max(draft.width, draft.height);
    const fullEdge = Math.max(document.width, document.height);
    if (draftEdge < Math.min(maxEdge, fullEdge)) {
      return null;
    }
    return child.captureCompositeSample(draft, maxEdge);
  }

  captureDraftPreviewSample(maxEdge: number, rect?: Readonly<{ x: number; y: number; width: number; height: number }>): ReadbackPixels {
    if (this.photoSizeDraft) {
      return rect
        ? this.captureCompositeRectSample(this.photoSizeDraft, rect, 65_536)
        : this.captureCompositeSample(this.photoSizeDraft, maxEdge);
    }
    const document = this.askDraftDocument, child = this.askDraftRenderer, window = this.askDraftWindow;
    if (!document || !child || this.askDraftActive === false) throw new Error('No draft is displayed.');
    if (!rect) {
      if (window?.cropped && this.askDraftSourceDocument) {
        const sampler = this.createDraftThumbnailSampler(this.askDraftSourceDocument, maxEdge);
        if (sampler) {
          try {
            return sampler.sample(this.askDraftSourceDocument);
          } finally {
            sampler.dispose();
          }
        }
      }
      return child.captureCompositeSample(document, maxEdge);
    }
    const scaledX = Math.max(0, Math.floor(rect.x * this.askDraftScale));
    const scaledY = Math.max(0, Math.floor(rect.y * this.askDraftScale));
    const scaledW = Math.max(1, Math.round(rect.width * this.askDraftScale));
    const scaledH = Math.max(1, Math.round(rect.height * this.askDraftScale));
    if (window?.cropped) {
      if (
        scaledX >= window.x
        && scaledY >= window.y
        && scaledX + scaledW <= window.x + window.width
        && scaledY + scaledH <= window.y + window.height
      ) {
        return child.captureCompositeRectSample(document, {
          x: scaledX - window.x,
          y: scaledY - window.y,
          width: scaledW,
          height: scaledH,
        }, 65_536);
      }
      if (this.askDraftSourceDocument) {
        const tempScale = Math.min(1, this.caps.maxTextureSize / Math.max(this.askDraftSourceDocument.width, this.askDraftSourceDocument.height));
        const fullScaled = scaleAskDraftDocument(this.askDraftSourceDocument, tempScale);
        const temp = new Compositor(this.canvas, this.ops.programCache);
        try {
          for (const layer of fullScaled.layers) {
            const source = this.resources.getTexture(layer.id);
            const mask = this.resources.getMask(layer.id);
            if (!source && !mask) continue;
            const target = temp.resources.createLayerTexture(
              layer.id,
              Math.max(1, Math.round((source?.width ?? mask!.width) * tempScale)),
              Math.max(1, Math.round((source?.height ?? mask!.height) * tempScale)),
            );
            if (source) this.drawDraftTexture(source, target, true);
            if (mask) {
              const targetMask = temp.resources.createMaskTexture(
                layer.id,
                Math.max(1, Math.round(mask.width * tempScale)),
                Math.max(1, Math.round(mask.height * tempScale)),
              );
              this.drawDraftTexture(mask, targetMask, false);
            }
          }
          const rx = Math.min(fullScaled.width - 1, Math.max(0, Math.floor(rect.x * tempScale)));
          const ry = Math.min(fullScaled.height - 1, Math.max(0, Math.floor(rect.y * tempScale)));
          return temp.captureCompositeRectSample(fullScaled, {
            x: rx,
            y: ry,
            width: Math.max(1, Math.min(fullScaled.width - rx, Math.round(rect.width * tempScale))),
            height: Math.max(1, Math.min(fullScaled.height - ry, Math.round(rect.height * tempScale))),
          }, 65_536);
        } finally {
          temp.dispose();
        }
      }
    }
    return child.captureCompositeRectSample(document, {
      x: Math.min(document.width - 1, scaledX),
      y: Math.min(document.height - 1, scaledY),
      width: Math.min(document.width - Math.min(document.width - 1, scaledX), scaledW),
      height: Math.min(document.height - Math.min(document.height - 1, scaledY), scaledH),
    }, 65_536);
  }

  /**
   * Draws a layer (`coverage`) or its mask into an Ask draft at the draft's size. A draft smaller than its source
   * averages the area under each pixel (`gl/draftDownsample.ts`), as the canvas does when it shows the kept photo
   * zoomed out; one bilinear sample per pixel skipped the detail between samples and drew steps on thin edges. At
   * 1:1 the one-sample copy stays, so a draft at 100% and above is exactly what it was. The histogram and the
   * thumbnail sampler keep that copy on purpose: what they read feeds measurements, not the screen.
   */
  private drawDraftTexture(source: Texture, target: Texture, coverage: boolean, rect?: DraftSourceRect): void {
    const area = rect ?? { x: 0, y: 0, width: source.width, height: source.height };
    // A lost context cannot link the average's program; its draws are dropped either way until the restore.
    if (!draftShrinks(area, target) || (!this.draftDownsampler && this.gl.isContextLost())) {
      if (rect) this.resampleDraftTexture(source, target, rect);
      else this.copyDraftTexture(source, target);
      return;
    }
    this.draftDownsampler ??= new DraftDownsampler(this.gl, this.quad);
    this.draftDownsampler.draw(source, target, coverage, area);
  }

  private resampleDraftTexture(
    source: Texture,
    target: Texture,
    sourceRect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  ): void {
    const framebuffer = new Framebuffer(this.gl, target, false);
    // Texel for texel, read exactly: software GL's LINEAR mixes a trace of the neighbours in even at a texel centre.
    const exact = Number.isInteger(sourceRect.x) && Number.isInteger(sourceRect.y)
      && sourceRect.width === target.width && sourceRect.height === target.height;
    try {
      framebuffer.bind();
      source.setFilter(exact ? this.gl.NEAREST : this.gl.LINEAR);
      this.resampleProgram.use();
      source.bind(0);
      this.resampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.resampleProgram.setUniform('uSourceSize', [source.width, source.height]);
      this.resampleProgram.setUniform('uSourceRect', [sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height]);
      this.quad.drawFullscreen(this.resampleProgram);
    } finally {
      source.setFilter(this.gl.NEAREST);
      framebuffer.destroy();
    }
  }

  private copyDraftTexture(source: Texture, target: Texture): void {
    const framebuffer = new Framebuffer(this.gl, target, false);
    const exact = source.width === target.width && source.height === target.height;
    try {
      framebuffer.bind();
      source.setFilter(exact ? this.gl.NEAREST : this.gl.LINEAR);
      this.copyProgram.use();
      source.bind(0);
      this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.copyProgram);
    } finally {
      source.setFilter(this.gl.NEAREST);
      framebuffer.destroy();
    }
  }

  getSourceRevision(layerId: string): number {
    return this.sourceRevisions.get(layerId) ?? 0;
  }

  private getTextureIdentityId(texture: object): number {
    const existing = this.textureIdentityIds.get(texture);
    if (existing !== undefined) {
      return existing;
    }
    const created = this.nextTextureIdentityId;
    this.nextTextureIdentityId += 1;
    this.textureIdentityIds.set(texture, created);
    return created;
  }

  private getLayerTextureRevisionPrefix(layerId: string): string | null {
    if (this.disposed || this.isContextLost()) {
      return null;
    }
    const texture = this.resources.getTexture(layerId);
    if (!texture) {
      return null;
    }
    const id = this.getTextureIdentityId(texture);
    return `${id}:${texture.width}x${texture.height}:${texture.storageMutationGeneration}`;
  }

  /**
   * Monotonic token for a layer's pixel backing store so crash recovery can
   * retain already-persisted tile manifests when only metadata or other layers changed.
   */
  getLayerPixelRevisionToken(layerId: string): string | null {
    const prefix = this.getLayerTextureRevisionPrefix(layerId);
    if (!prefix) {
      return null;
    }
    const revision = this.getSourceRevision(layerId);
    const run = this.recoveryRegionRuns?.get(layerId);
    if (run && run.texturePrefix === prefix && run.baseRevision + run.count === revision) {
      run.lastObservedRevision = revision;
    }
    return `${prefix}:${revision}`;
  }

  /**
   * Top-down source-pixel dirty-rect union for a raster layer since
   * `previousRevisionToken`, an empty rect when only non-color edits bumped the
   * revision, or `null` when a non-regional edit or texture replacement requires
   * full layer readback.
   */
  getLayerDirtyRectSince(
    layerId: string,
    previousRevisionToken: string,
  ): { x: number; y: number; w: number; h: number } | null {
    const prefix = this.getLayerTextureRevisionPrefix(layerId);
    if (!prefix) {
      return null;
    }
    const sep = previousRevisionToken.lastIndexOf(':');
    if (sep <= 0) {
      return null;
    }
    const prevPrefix = previousRevisionToken.slice(0, sep);
    const prevRev = Number(previousRevisionToken.slice(sep + 1));
    if (prevPrefix !== prefix || !Number.isInteger(prevRev) || prevRev < 0) {
      return null;
    }
    const currentRev = this.getSourceRevision(layerId);
    if (prevRev === currentRev) {
      return { x: 0, y: 0, w: 0, h: 0 };
    }
    if (prevRev > currentRev) {
      return null;
    }
    const run = this.recoveryRegionRuns?.get(layerId);
    if (!run || run.texturePrefix !== prefix || run.baseRevision + run.count !== currentRev || prevRev < run.baseRevision) {
      return null;
    }
    let dirty = null as RegionRect | null;
    for (const step of run.steps) {
      if (step.revisionEnd > prevRev) {
        dirty = unionRegionRect(dirty, step.rect);
      }
    }
    return dirty ?? { x: 0, y: 0, w: 0, h: 0 };
  }

  /**
   * Monotonic token for a layer mask's pixel backing store so crash recovery
   * can retain already-persisted mask tiles when the mask itself did not change.
   */
  getMaskPixelRevisionToken(layerId: string): string | null {
    if (this.disposed || this.isContextLost()) {
      return null;
    }
    const mask = this.resources.getMask(layerId);
    if (!mask) {
      return null;
    }
    const id = this.getTextureIdentityId(mask);
    return `${id}:${mask.width}x${mask.height}:${mask.storageMutationGeneration}:${this.getSourceRevision(layerId)}:${this.resources.getMaskGeneration(layerId)}`;
  }

  getContentGeneration(): number {
    return this.contentGeneration;
  }

  /**
   * Builds an isolated, downscaled compositor whose resident layer textures are
   * shared across all Ask starter thumbnails for one photo, then freed together.
   */
  createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null {
    if (this.disposed || this.isContextLost() || document.width < 1 || document.height < 1 || document.layers.length === 0) {
      return null;
    }
    for (const layer of document.layers) {
      if (layer.type === 'raster' && layer.visible && !this.resources.getTexture(layer.id)) {
        return null;
      }
    }
    const scale = askStarterThumbnailScale(document, longEdge, this.caps.maxTextureSize);
    const width = Math.max(1, Math.round(document.width * scale));
    const height = Math.max(1, Math.round(document.height * scale));
    const reuseChild = !this.thumbnailSamplerInUse;
    const child = reuseChild
      ? (this.thumbnailSamplerChild ??= new Compositor(this.canvas, this.ops.programCache))
      : new Compositor(this.canvas, this.ops.programCache);
    if (reuseChild) this.thumbnailSamplerInUse = true;
    const releaseChild = () => {
      if (!reuseChild) {
        child.dispose();
        return;
      }
      child.releaseBorrowedDocument();
      this.thumbnailSamplerInUse = false;
    };
    child.setBackdrop(this.backdrop);
    child.setChannelView(ALL_CHANNELS_VISIBLE);

    try {
      this.withGlState(() => {
        this.gl.disable(this.gl.SCISSOR_TEST);
        for (const layer of document.layers) {
          const source = this.resources.getTexture(layer.id);
          const mask = this.resources.getMask(layer.id);
          if (!source && !mask) continue;
          const layerWidth = Math.max(1, Math.round((source?.width ?? mask!.width) * scale));
          const layerHeight = Math.max(1, Math.round((source?.height ?? mask!.height) * scale));
          if (layerWidth > this.caps.maxTextureSize || layerHeight > this.caps.maxTextureSize) {
            throw new Error('This photo is too large for this device to render.');
          }
          const target = child.resources.createLayerTexture(layer.id, layerWidth, layerHeight);
          if (source) this.downscaleDraftTexture(source, target);
          if (mask) {
            const targetMask = child.resources.createMaskTexture(
              layer.id,
              Math.max(1, Math.round(mask.width * scale)),
              Math.max(1, Math.round(mask.height * scale)),
            );
            this.downscaleDraftTexture(mask, targetMask);
          }
        }
        this.gl.flush();
      });
    } catch {
      releaseChild();
      return null;
    }

    let samplerDisposed = false;
    return {
      scale,
      width,
      height,
      sample: (variant: Document): ReadbackPixels => {
        if (samplerDisposed || this.disposed || this.isContextLost()) {
          throw new Error('The starter thumbnail sampler is no longer available.');
        }
        const scaled = scaleAskDraftDocument(variant, scale);
        return this.withGlState(() => {
          this.gl.disable(this.gl.SCISSOR_TEST);
          child.invalidate();
          return child.captureCompositeSample(scaled, Math.max(scaled.width, scaled.height));
        });
      },
      sampleAsync: async (variant: Document, signal?: AbortSignal): Promise<ReadbackPixels | null> => {
        if (samplerDisposed || this.disposed || this.isContextLost() || signal?.aborted) {
          return null;
        }
        const scaled = scaleAskDraftDocument(variant, scale);
        // Without the file that names the programs the draw makes them ready itself, and the page waits for it.
        const preparation = await import('./gl/idleProgramWarmup').catch(() => null);
        // Given up meanwhile: this renderer has let go of its programs, and nothing would free new ones.
        if (samplerDisposed || this.disposed || this.isContextLost() || signal?.aborted) return null;
        await preparation?.linkProgramsFor(this.gl, child.ops.programCache, scaled.layers.flatMap(layer => layer.effects.filter(effect => effect.enabled)), scaled.width, scaled.height, signal);
        const sampled = await child.captureCompositeSampleAsync(
          scaled,
          Math.max(scaled.width, scaled.height),
          signal,
          () => {
            if (samplerDisposed || this.disposed || this.isContextLost() || signal?.aborted) {
              return false;
            }
            this.gl.disable(this.gl.SCISSOR_TEST);
            child.invalidate();
            return true;
          },
        );
        return samplerDisposed || this.disposed || this.isContextLost() || signal?.aborted ? null : sampled;
      },
      setMask: (layerId: string, topDownCoverage: Float32Array | null): void => {
        if (samplerDisposed || this.disposed || this.isContextLost()) return;
        this.withGlState(() => {
          if (!topDownCoverage) {
            child.resources.dispose(layerId);
            child.ops.invalidateLayer(layerId);
            child.invalidate();
            return;
          }
          child.resources.ensureLayerTexture(layerId, width, height);
          child.resources.uploadMaskDataTopDown(layerId, width, height, topDownCoverage);
          child.ops.invalidateLayer(layerId);
          child.invalidate();
        });
      },
      dispose: () => {
        if (samplerDisposed) return;
        samplerDisposed = true;
        releaseChild();
      },
    };
  }

  /**
   * Halves in linear-filtered steps before the final copy so a 12 MP source
   * resamples into a 160 px tile without single-pass decimation aliasing.
   */
  private downscaleDraftTexture(source: Texture, target: Texture): void {
    let previousStep: Framebuffer | null = null;
    try {
      let currentTexture: Texture = source;
      let currentWidth = source.width;
      let currentHeight = source.height;
      source.setFilter(this.gl.LINEAR);

      while (currentWidth > target.width * 2 || currentHeight > target.height * 2) {
        const nextWidth = Math.max(target.width, Math.ceil(currentWidth * 0.5));
        const nextHeight = Math.max(target.height, Math.ceil(currentHeight * 0.5));
        const step = Framebuffer.create(this.gl, {
          width: nextWidth,
          height: nextHeight,
          internalFormat: target.internalFormat,
          format: target.format,
          type: target.type,
          filter: this.gl.LINEAR,
          wrap: this.gl.CLAMP_TO_EDGE,
        });
        step.bind();
        this.copyProgram.use();
        currentTexture.bind(0);
        this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(this.copyProgram);
        previousStep?.destroy();
        previousStep = step;
        currentTexture = step.texture;
        currentWidth = nextWidth;
        currentHeight = nextHeight;
      }

      this.copyDraftTexture(currentTexture, target);
    } finally {
      previousStep?.destroy();
      source.setFilter(this.gl.NEAREST);
    }
  }

  /**
   * Presents a draggable Before/After split without changing the canonical
   * document or any layer resource. The Before side bypasses only live effect
   * stacks and layer styles; all ordinary layer composition remains intact.
   */
  renderComparison(document: Document, viewport: Viewport, canvasSize: CanvasSize, split: number): void {
    const start = performance.now();
    this.deactivateOrReleaseAskDraft(document);
    const safeSplit = Number.isFinite(split) ? Math.min(1, Math.max(0, split)) : 0.5;
    const pixelWidth = Math.max(1, this.gl.drawingBufferWidth);
    const pixelHeight = Math.max(1, this.gl.drawingBufferHeight);
    const snapshot = this.ensureComparisonSnapshot(pixelWidth, pixelHeight);
    const captureKey = effectComparisonBeforeCaptureKey({
      document,
      contentGeneration: this.contentGeneration,
      backdropGeneration: this.backdropGeneration,
      viewport,
      canvasSize,
      drawingBuffer: { width: pixelWidth, height: pixelHeight },
      getSourceRevision: (layerId) => this.sourceRevisions?.get(layerId) ?? 0,
    });

    this.syncSelection(document);

    let capturedBefore = false;
    if (
      this.comparisonCaptureKey !== captureKey
      || this.comparisonCaptureSelection !== document.selection
    ) {
      // A plain photo under its edits is its own Before. Compositing it would evict the one cached composite, so every
      // pan or zoom frame would rebuild both sides at full size.
      const directBefore = this.directSingleLayerSampleTexture(document, true);
      if (directBefore) this.presentTexture(directBefore, viewport, canvasSize, document);
      else this.present(this.compositeVariant(document, 'effects-bypassed'), viewport, canvasSize, document);
      snapshot.bind(0);
      this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, null);
      this.gl.copyTexSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, 0, 0, pixelWidth, pixelHeight);
      this.comparisonCaptureKey = captureKey;
      this.comparisonCaptureSelection = document.selection;
      capturedBefore = true;
    }

    if (safeSplit >= 1) {
      if (!capturedBefore) {
        this.presentComparisonSnapshot(snapshot, pixelWidth, pixelHeight);
      }
      pushPerfSample(this.perf, performance.now() - start);
      return;
    }

    const after = this.compositeVariant(document, 'full');
    this.present(after, viewport, canvasSize, document);
    this.presentComparisonOverlay(snapshot, viewport, canvasSize, document, safeSplit);
    pushPerfSample(this.perf, performance.now() - start);
  }

  /** Rolling frame-time statistics for the live performance HUD. */
  getPerfStats(): PerfStats {
    return summarizePerf(this.perf);
  }

  /**
   * Measure sustained composite throughput. Forces a full recomposite per
   * iteration (the cache is invalidated each pass) and brackets the run with
   * gl.finish() so the wall-clock time reflects real GPU work, not just queue
   * submission. Returns average ms/frame and the implied FPS.
   */
  runBenchmark(document: Document, iterations = 60): BenchmarkResult {
    const safeIterations = Math.max(1, Math.floor(iterations));

    // Warm up so shader/program first-use and target allocation are excluded.
    this.invalidate();
    this.composite(document);
    this.gl.finish();

    const start = performance.now();

    for (let i = 0; i < safeIterations; i += 1) {
      this.invalidate();
      this.composite(document);
    }

    this.gl.finish();
    const totalMs = performance.now() - start;
    const avgMs = totalMs / safeIterations;

    return {
      iterations: safeIterations,
      totalMs,
      avgMs,
      fps: avgMs > 0 ? 1000 / avgMs : 0,
      width: document.width,
      height: document.height,
      layerCount: document.layers.length,
    };
  }

  withExactSpatialOps<T>(fn: () => T): T {
    return this.ops.withExactSpatialOps(fn);
  }

  /** The whole picture, for pixels that are read, copied or baked: it throws rather than leave an adjustment out. */
  composite(document: Document): Framebuffer {
    return this.withEveryArea(() => this.compositeVariant(document, 'full'));
  }

  /**
   * Draws again when the graphics card refused an adjustment's area, and throws when it does so twice. Only the frame on
   * the screen may lack an adjustment; `render` and `renderComparison` therefore call `compositeVariant` themselves.
   */
  private withEveryArea<T>(draw: () => T): T {
    for (let again = false; ; again = true) {
      this.forgetRefusedAreas();
      const drawn = draw();
      if (!this.ops.drewWithoutAnArea) return drawn;
      if (again) throw new AdjustmentAreaRefusedError();
    }
  }

  /** A composite read that waits: null, as for any other failed read, when an adjustment could not be drawn. */
  private trackCompositeRead<T>(run: () => Promise<T>): Promise<T | null> {
    return this.trackTransientGpuOp(run).catch((error: unknown) => {
      if (error instanceof AdjustmentAreaRefusedError) return null;
      throw error;
    });
  }

  private compositeVariant(document: Document, variant: CompositeVariant): Framebuffer {
    this.ops.setDocumentLutAssets(document.lutAssets);
    this.syncAdjustmentAreas(document);
    this.syncSelection(document);
    this.ensureCompositeTargets(document.width, document.height);
    const exactSpatialOps = this.ops.isExactSpatialOps?.() ?? false;

    if (
      this.cachedComposite &&
      this.cachedDocumentId === document.id &&
      this.cachedLayers === document.layers &&
      this.cachedRevision === document.revision &&
      this.cachedVariant === variant &&
      (this.cachedExactSpatialOps ?? false) === exactSpatialOps &&
      this.cachedWidth === document.width &&
      this.cachedHeight === document.height
    ) {
      const pending = this.pendingDirty;
      // No adjustment follows the live selection, so the cached frame is current for a changed one too.
      this.cachedSelection = document.selection;

      if (pending === null) {
        return this.cachedComposite;
      }

      // A matching cache key with pending region edits is the incremental
      // seam (ADR 0016): replay only the affected tiles when the pure planner
      // admits the graph; every bail falls through to the full path below.
      if (pending !== 'full' && variant === 'full') {
        const plan = planIncrementalComposite(document, pending.edits);

        if (plan.mode === 'region') {
          this.pendingDirty = null;
          this.compositeRegion(document, variant, plan.docRect);
          this.displayPyramid?.noteDirtyRegion(
            this.cachedComposite.texture,
            plan.docRect,
            document.width,
            document.height,
            this.contentGeneration,
          );
          recordCompositeMode(this.perf, 'incremental');
          return this.cachedComposite;
        }
      }
    }

    this.pendingDirty = null;

    if (!this.accumulatorA || !this.accumulatorB) {
      throw new Error('Composite targets were not initialized.');
    }

    this.placedCopies?.startComposite();
    const roots = document.layers.filter((layer) => layer.parentId === null);
    if (!this.resources || this.renderLayerSequence !== Compositor.prototype.renderLayerSequence) {
      this.displayPyramid?.markFullDirty();
      let read = this.accumulatorA;
      const write = this.accumulatorB;
      read.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      read = this.renderLayerSequence(roots, document, read, write, variant);
      this.cachedComposite = read;
      this.cachedRootScopeKey = null;
      this.cachedRootEntryKeys = null;
      this.penultimateComposite = null;
      this.penultimateEntryKeys = null;
      this.invalidatePrefixCompositeKey();
      this.cachedDocumentId = document.id;
      this.cachedLayers = document.layers;
      this.cachedSelection = document.selection;
      this.cachedRevision = document.revision;
      this.cachedVariant = variant;
      this.cachedExactSpatialOps = exactSpatialOps;
      this.cachedWidth = document.width;
      this.cachedHeight = document.height;
      recordCompositeMode(this.perf, 'full');
      return read;
    }

    const parentById = new Map<string, string | null>();
    for (const layer of document.layers) {
      parentById.set(layer.id, layer.parentId ?? null);
    }
    const lutDigestKey = document.lutAssets
      ? Object.entries(document.lutAssets).map(([id, asset]) => `${id}:${asset.digest}`).sort().join(',')
      : '';
    const rootScopeKey = `doc:${document.id}:${document.width}x${document.height}:${variant}:${exactSpatialOps ? 'exact' : 'fast'}:resizing:${this.resizingLayerIds.join(',')}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}:luts:${lutDigestKey}`;
    const visibleEntries = buildLayerSequence(roots).filter((entry) => {
      const layer = entry.kind === 'layer' ? entry.layer : entry.base;
      return layer.visible && layer.opacity > 0;
    });
    const entryKeys = visibleEntries.map((entry) => describeSequenceEntry(entry, document, parentById, this.backdropKeySources));
    const drawn = this.drawnEntries(entryKeys, visibleEntries, document, variant);
    const before = this.lastDrawnEntries;
    this.lastDrawnEntries = null;
    const changed = before && variant === 'full' && before.keys === this.cachedRootEntryKeys && this.cachedRootScopeKey === rootScopeKey
      && (this.cachedComposite === this.accumulatorA || this.cachedComposite === this.accumulatorB)
      && replaysInPart(document) ? changedPhotoPart(before, drawn, document) : null;
    if (changed && this.cachedComposite) {
      const docRect = { x: changed.x, y: document.height - changed.y - changed.height, w: changed.width, h: changed.height };
      this.compositeRegion(document, variant, docRect);
      this.displayPyramid?.noteDirtyRegion(this.cachedComposite.texture, docRect, document.width, document.height, this.contentGeneration, document.revision);
      this.finishComposite(this.cachedComposite, document, variant, exactSpatialOps, rootScopeKey, drawn);
      recordCompositeMode(this.perf, 'incremental');
      return this.cachedComposite;
    }
    this.displayPyramid?.markFullDirty();
    const canUsePrefixCache = document.width * document.height <= Compositor.PREFIX_COMPOSITE_MAX_PIXELS;
    if (!canUsePrefixCache && this.prefixComposite) {
      this.destroyPrefixComposite();
    }

    let read = this.accumulatorA;
    let write = this.accumulatorB;
    let startIndex = 0;
    let lastBackdropFb: Framebuffer | null = null;
    let lastBackdropLen = 0;

    if (entryKeys.length >= 2) {
      const prefixLen = entryKeys.length - 1;
      if (
        this.cachedComposite !== null
        && (this.cachedComposite === this.accumulatorA || this.cachedComposite === this.accumulatorB)
        && this.cachedRootScopeKey === rootScopeKey
        && this.cachedRootEntryKeys !== null
        && this.cachedRootEntryKeys.length === prefixLen
        && this.cachedRootEntryKeys.every((key, idx) => key === entryKeys[idx])
      ) {
        read = this.cachedComposite;
        write = read === this.accumulatorA ? this.accumulatorB : this.accumulatorA;
        startIndex = prefixLen;
        lastBackdropFb = read;
        lastBackdropLen = prefixLen;
      } else if (
        this.penultimateComposite !== null
        && (this.penultimateComposite === this.accumulatorA || this.penultimateComposite === this.accumulatorB)
        && this.cachedRootScopeKey === rootScopeKey
        && this.penultimateEntryKeys !== null
        && this.penultimateEntryKeys.length === prefixLen
        && this.penultimateEntryKeys.every((key, idx) => key === entryKeys[idx])
      ) {
        read = this.penultimateComposite;
        write = read === this.accumulatorA ? this.accumulatorB : this.accumulatorA;
        startIndex = prefixLen;
        lastBackdropFb = read;
        lastBackdropLen = prefixLen;
      } else if (
        canUsePrefixCache
        && this.prefixComposite !== null
        && this.prefixComposite.texture.width === document.width
        && this.prefixComposite.texture.height === document.height
        && this.prefixCompositeScopeKey === rootScopeKey
        && this.prefixCompositeEntryKeys !== null
        && this.prefixCompositeEntryKeys.length >= 1
        && this.prefixCompositeEntryKeys.length < entryKeys.length
        && this.prefixCompositeEntryKeys.every((key, idx) => key === entryKeys[idx])
      ) {
        read = this.prefixComposite;
        write = this.accumulatorA;
        startIndex = this.prefixCompositeEntryKeys.length;
        this.prefixCompositeUseCount += 1;
      }
    }

    let targetPrefixLen = 0;
    if (
      canUsePrefixCache
      && entryKeys.length >= 2
      && startIndex < entryKeys.length - 1
      && this.cachedRootScopeKey === rootScopeKey
      && this.cachedRootEntryKeys !== null
    ) {
      let splitIdx = startIndex;
      const limit = Math.min(entryKeys.length - 1, this.cachedRootEntryKeys.length);
      while (splitIdx < limit && this.cachedRootEntryKeys[splitIdx] === entryKeys[splitIdx]) {
        splitIdx += 1;
      }
      if (
        splitIdx > startIndex
        && (splitIdx < entryKeys.length - 1 || this.isPassThroughGroupEntry(visibleEntries[splitIdx], document, variant))
      ) {
        targetPrefixLen = splitIdx;
      }
    }

    if (startIndex === 0) {
      read.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }

    let backdropKey = startIndex > 0
      ? `${rootScopeKey}|${entryKeys.slice(0, startIndex).join('|')}`
      : rootScopeKey;
    for (let i = startIndex; i < visibleEntries.length; i += 1) {
      if (targetPrefixLen > 0 && i === targetPrefixLen) {
        if (read === this.prefixComposite) {
          this.prefixCompositeScopeKey = rootScopeKey;
          this.prefixCompositeEntryKeys = entryKeys.slice(0, targetPrefixLen);
          this.prefixCompositeUseCount += 1;
        } else {
          const promoted = this.promoteAccumulatorToPrefixComposite(
            read,
            document.width,
            document.height,
            rootScopeKey,
            entryKeys.slice(0, targetPrefixLen),
          );
          if (promoted) {
            read = promoted;
            lastBackdropFb = null;
            lastBackdropLen = 0;
          }
        }
      }

      const entry = visibleEntries[i];
      const beforeDrawFb = read;
      const beforeDrawLen = i;
      const step = entry.kind === 'clipping-run'
        ? (this.drawClippingRun(read, write, entry.base, entry.clipped, document, variant, parentById)
          ? { framebuffer: write, drawCount: 1 }
          : { framebuffer: read, drawCount: 0 })
        : this.drawLayerEntry(read, write, entry.layer, document, variant, null, backdropKey, parentById);
      if (step.drawCount > 0) {
        const nextRead = step.framebuffer;
        write = this.nextWriteBuffer(read, nextRead, write);
        read = nextRead;
        if (step.drawCount === 1 && beforeDrawFb !== this.prefixComposite) {
          // A single draw leaves `beforeDrawFb` intact with entries 0..beforeDrawLen-1.
          // Multi-draw pass-through groups ping-pong across both accumulators and overwrite it.
          lastBackdropFb = beforeDrawLen >= 1 ? beforeDrawFb : null;
          lastBackdropLen = beforeDrawLen >= 1 ? beforeDrawLen : 0;
        } else {
          lastBackdropFb = null;
          lastBackdropLen = 0;
        }
        backdropKey += '|' + entryKeys[i];
      }
    }

    // Never return the detached `prefixComposite` as `cachedComposite` (happens only
    // if every entry at `startIndex..N-1` drew nothing); land it in `accumulatorA`.
    if (read === this.prefixComposite) {
      this.copyTexture(read.texture, this.accumulatorA.texture);
      read = this.accumulatorA;
      lastBackdropFb = null;
      lastBackdropLen = 0;
    }

    this.finishComposite(read, document, variant, exactSpatialOps, rootScopeKey, drawn);
    this.penultimateComposite = lastBackdropFb;
    this.penultimateEntryKeys = lastBackdropFb ? entryKeys.slice(0, lastBackdropLen) : null;
    recordCompositeMode(this.perf, 'full');

    return read;
  }

  private finishComposite(composite: Framebuffer, document: Document, variant: CompositeVariant, exactSpatialOps: boolean, rootScopeKey: string, drawn: DrawnEntries): void {
    this.cachedComposite = composite;
    this.cachedRootScopeKey = rootScopeKey;
    this.cachedRootEntryKeys = drawn.keys;
    // A frame that lacks an adjustment is no ground for the next one.
    this.lastDrawnEntries = this.ops.drewWithoutAnArea ? null : drawn;
    this.cachedDocumentId = document.id;
    this.cachedLayers = document.layers;
    this.cachedSelection = document.selection;
    this.cachedRevision = document.revision;
    this.cachedVariant = variant;
    this.cachedExactSpatialOps = exactSpatialOps;
    this.cachedWidth = document.width;
    this.cachedHeight = document.height;
  }

  /**
   * Scissored replay of the whole layer sequence over one tile-snapped
   * document rect (ADR 0016 §4). Reuses the existing accumulator ping-pong —
   * zero new persistent GPU memory: `read` starts as the cached composite, so
   * out-of-region texels are preserved by the scissor throughout, and the
   * presented/readback texture stays full-document correct.
   *
   * Space discipline: the scissor gates document-space accumulator work only.
   * `withScissorDisabled` carves out layer effect and processed mask cache
   * fills in layer texture space, and `copyTexture` keeps the
   * scissor only while `regionReplayActive` (its doc-space pool copies are
   * confined to the replayed rect by design; everywhere else it still
   * force-disables so history snapshots can never be partial).
   */
  private compositeRegion(document: Document, variant: CompositeVariant, docRect: RegionRect): void {
    const cached = this.cachedComposite;
    const a = this.accumulatorA;
    const b = this.accumulatorB;

    if (!cached || !a || !b || (cached !== a && cached !== b)) {
      throw new Error('Region composite requires initialized accumulator targets.');
    }

    const other = cached === a ? b : a;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.invalidatePrefixCompositeKey();
    // docRect is top-left-origin document space; the GL scissor origin is bottom-left.
    const scissorY = document.height - (docRect.y + docRect.h);

    try {
      this.withGlState(() => {
        this.regionReplayActive = true;

        try {
          this.area.replay({ x: docRect.x, y: scissorY, width: docRect.w, height: docRect.h }, () => {
            let read: Framebuffer = cached;
            const write: Framebuffer = other;
            read.bind();
            this.gl.clearColor(0, 0, 0, 0);
            this.gl.clear(this.gl.COLOR_BUFFER_BIT);

            const roots = document.layers.filter((layer) => layer.parentId === null);
            read = this.renderLayerSequence(roots, document, read, write, variant);

            if (read !== cached) {
              // Odd number of ping-pong swaps: land the replayed rect back in
              // the cached target. The scissor is still active, so texels
              // outside docRect keep their previous (still-correct) values.
              this.copyTextureRegion(read.texture, cached);
            }
          });
        } finally {
          this.regionReplayActive = false;
        }
      });
    } catch (error) {
      // A failed replay may have left partial region writes in the cached
      // composite; never serve it — force the next composite to full.
      this.invalidate();
      throw error;
    }
  }

  /** Scissor-respecting copy draw used only by the region replay's copy-back. */
  private copyTextureRegion(source: Texture, destination: Framebuffer): void {
    destination.bind();
    this.copyProgram.use();
    source.bind(0);
    this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.copyProgram);
  }

  /**
   * Runs `operation` with SCISSOR_TEST disabled, restoring it afterwards
   * (including the throw path). Wraps every `applyLayerEffects` call: effect
   * passes run in layer texture space and write the cross-frame layerCache,
   * so they must never be gated by the document-space replay scissor
   * (ADR 0016 §5 — the cache-poisoning invariant). Outside a replay the
   * scissor is already disabled and this is a passthrough.
   */
  private withScissorDisabled<T>(operation: () => T): T {
    return this.area.everywhere(operation);
  }

  private get area(): DrawArea { return this.drawArea ??= new DrawArea(this.gl); }

  /** Where each entry of the layer list is drawn, kept with a finished composite so the next one draws only what changed. */
  private drawnEntries(keys: readonly string[], entries: readonly LayerSequenceEntry[], document: Document, variant: CompositeVariant): DrawnEntries {
    const sources = {
      drawnLayer: (layer: Layer) => this.effectRoom(layer, document, variant)?.layer ?? layer,
      hasTwoSides: (layer: Layer) => this.rims.hasTwoSides(layer, document),
    };
    return { keys, reach: entries.map((entry) => entryReach(entry, document, sources)) };
  }

  /** Set the sRGB backdrop color drawn around the document (theme-aware). */
  setBackdrop(color: readonly [number, number, number]): void {
    if (
      this.backdrop[0] !== color[0]
      || this.backdrop[1] !== color[1]
      || this.backdrop[2] !== color[2]
    ) {
      this.backdropGeneration += 1;
      this.invalidateComparisonCapture();
    }

    this.backdrop = color;
  }

  /**
   * Channel view is a presentation setting, so it lives beside `setBackdrop` rather than widening
   * `present()`'s signature. It deliberately does NOT invalidate any cache or bump a revision: the
   * accumulator it reads is unchanged, and only the final present pass differs.
   */
  setChannelView(view: ChannelView): void {
    if (
      this.channelView.red === view.red
      && this.channelView.green === view.green
      && this.channelView.blue === view.blue
      && this.channelView.alpha === view.alpha
    ) {
      return;
    }

    this.channelView = view;
    // The Before/After comparison snapshots the FIRST present, so a live capture would keep showing
    // the previous channel filter. `effectComparisonBeforeCaptureKey` carries no channel term, so the
    // capture has to be dropped explicitly — the same thing `setBackdrop` does for the same reason.
    this.invalidateComparisonCapture();
  }

  /** Which channels a stroke may write. Independent of visibility, exactly as Photoshop keeps it. */
  setChannelTarget(target: ChannelTarget): void {
    this.channelTarget = target;
  }

  present(accumulator: Framebuffer, viewport: Viewport, canvasSize: CanvasSize, document: Document): void {
    this.presentTexture(accumulator.texture, viewport, canvasSize, document);
  }

  private resolveDisplayPyramidTexture(
    texture: Texture,
    document: Document,
    footprintX: number,
    footprintY: number,
  ): Texture | null {
    if (
      this.disposed
      || Math.max(footprintX, footprintY) <= DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD
      || typeof texture.width !== 'number'
      || typeof texture.height !== 'number'
      || Math.max(texture.width, texture.height) <= DISPLAY_PYRAMID_MIN_EDGE
      || !this.formats
      || !this.quad
      || typeof this.gl?.createFramebuffer !== 'function'
      || this.gl.isContextLost?.()
    ) {
      return null;
    }
    this.displayPyramid ??= new DisplayPyramid(
      this.gl,
      this.quad,
      this.formats.internalFormat,
      this.formats.format,
      this.formats.type,
    );
    return this.displayPyramid.resolve(
      {
        source: texture,
        documentId: document.id,
        revision: document.revision,
        contentGeneration: this.contentGeneration ?? 0,
        storageMutationGeneration: texture.storageMutationGeneration ?? 0,
        width: texture.width,
        height: texture.height,
      },
      footprintX,
      footprintY,
    );
  }

  private presentTexture(texture: Texture, viewport: Viewport, canvasSize: CanvasSize, document: Document): void {
    const viewLayer = this.maskView?.documentId === document.id && this.maskView?.mode
      ? document.layers.find(layer => layer.id === this.maskView?.layerId && layer.hasMask) : null;
    const inspectMask = viewLayer ? this.effectiveMask(viewLayer) : null;
    const maskSize = viewLayer ? layerSourceSize(viewLayer) : { w: 1, h: 1 };
    const viewGeometry = viewLayer ? maskCompositeGeometry(viewLayer) : null;
    const corners = viewGeometry ? [sourceToDocumentPoint(viewGeometry, { x: 0, y: 0 }), sourceToDocumentPoint(viewGeometry, { x: maskSize.w, y: 0 }),
      sourceToDocumentPoint(viewGeometry, { x: maskSize.w, y: maskSize.h }), sourceToDocumentPoint(viewGeometry, { x: 0, y: maskSize.h })] as const : null;
    const forward = corners ? homographyFromRect(maskSize.w, maskSize.h, corners) : null;
    const inverse = forward ? invertHomography(forward) : null;
    const mend = this.cutoutMend;
    const mendMask = mend ? (this.cutoutMendMask ??= new CutoutMendMask(this.gl, Texture)).follow(mend.mask) : null;
    const maskInspectActive = !mend && Boolean(inspectMask && inverse);
    const quickMaskActive = !mend && !maskInspectActive && this.quickMaskView === true;
    const quickMaskSelection = quickMaskActive && document.selection
      ? this.selectionTextureFor(document.selection)
      : null;
    const maskViewMode = mend ? cutoutMendViewMode(mend) : maskInspectActive
      ? (this.maskView?.mode === 'alone' ? 1 : 2)
      : quickMaskActive
        ? 3
        : 0;
    const screenPixels = viewport.zoom * canvasSize.dpr;
    const rawFootprintX = texture.width / (document.width * screenPixels);
    const rawFootprintY = texture.height / (document.height * screenPixels);
    const pyramidTexture = this.resolveDisplayPyramidTexture(texture, document, rawFootprintX, rawFootprintY);
    const sampledTexture = pyramidTexture ?? texture;
    const sampledPremul = pyramidTexture !== null;

    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(this.backdrop[0], this.backdrop[1], this.backdrop[2], 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    const scaledPreview = sampledPremul || (typeof sampledTexture.width === 'number'
      && typeof sampledTexture.height === 'number'
      && (sampledTexture.width !== document.width || sampledTexture.height !== document.height));
    try {
      sampledTexture.setFilter(viewport.zoom >= 1 && !scaledPreview ? this.gl.NEAREST : this.gl.LINEAR);
      this.presentProgram.use();
      sampledTexture.bind(0);
      this.presentProgram.setUniform('uAccumulator', { kind: 'sampler2D', value: 0 });
      this.presentProgram.setUniform('uPixelsMeet', { kind: 'int', value: !scaledPreview && photoPixelsMeetWithinScreenPixels(viewport.zoom, canvasSize.dpr) ? 1 : 0 });
      this.presentProgram.setUniform('uAccumulatorPremul', { kind: 'int', value: sampledPremul ? 1 : 0 });
      this.presentProgram.setUniform('uCanvasSize', [canvasSize.width, canvasSize.height]);
      this.presentProgram.setUniform('uDocumentSize', [document.width, document.height]);
      this.presentProgram.setUniform('uPan', crispPan(viewport, canvasSize.dpr));
      this.presentProgram.setUniform('uZoom', viewport.zoom);
      this.presentProgram.setUniform('uDevicePixelRatio', canvasSize.dpr);
      this.presentProgram.setUniform('uFootprint', [sampledTexture.width / (document.width * screenPixels), sampledTexture.height / (document.height * screenPixels)]);
      this.presentProgram.setUniform('uBackdropSrgb', this.backdrop);
      this.presentProgram.setUniform('uMaskView', { kind: 'int', value: maskViewMode });
      if (maskViewMode > 1) this.presentProgram.setUniform('uMaskTint', [this.maskTint[0] / 255, this.maskTint[1] / 255, this.maskTint[2] / 255]);
      if (mend && mendMask) {
        mendMask.bind(1);
        this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: 1 });
        this.presentProgram.setUniform('uMaskSize', [mendMask.width, mendMask.height]);
        if (mend.backdrop && mend.backdrop !== 'tint') this.presentProgram.setUniform('uMaskTint', [...mend.backdrop]);
      } else if (maskInspectActive && inspectMask && inverse) {
        inspectMask.bind(1);
        this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: 1 });
        this.presentProgram.setUniform('uMaskSize', [maskSize.w, maskSize.h]);
        this.presentProgram.setUniform('uDocumentToMask', homographyToColumnMajor(inverse, this.homographyScratch));
      } else if (quickMaskActive) {
        if (quickMaskSelection) {
          quickMaskSelection.bind(1);
          this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: 1 });
          this.presentProgram.setUniform('uMaskSize', [quickMaskSelection.width, quickMaskSelection.height]);
        } else {
          this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: 0 });
          this.presentProgram.setUniform('uMaskSize', [0, 0]);
        }
      } else {
        this.presentProgram.setUniform('uInspectMask', { kind: 'sampler2D', value: 0 });
      }
      const channels = channelViewUniforms(this.channelView);
      this.presentProgram.setUniform('uChannelMode', { kind: 'int', value: channels.mode });
      this.presentProgram.setUniform('uChannelMask', channels.mask);
      this.quad.drawFullscreen(this.presentProgram);
    } finally {
      sampledTexture.setFilter(this.gl.NEAREST);
    }
  }

  private presentComparisonSnapshot(snapshot: Texture, pixelWidth: number, pixelHeight: number): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, pixelWidth, pixelHeight);
    this.copyProgram.use();
    snapshot.bind(0);
    this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(this.copyProgram);
  }

  private presentComparisonOverlay(
    snapshot: Texture,
    viewport: Viewport,
    canvasSize: CanvasSize,
    document: Document,
    split: number,
  ): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.comparisonOverlayProgram.use();
    snapshot.bind(0);
    this.comparisonOverlayProgram.setUniform('uBeforeScreen', { kind: 'sampler2D', value: 0 });
    this.comparisonOverlayProgram.setUniform('uCanvasSize', [canvasSize.width, canvasSize.height]);
    this.comparisonOverlayProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.comparisonOverlayProgram.setUniform('uPan', crispPan(viewport, canvasSize.dpr));
    this.comparisonOverlayProgram.setUniform('uZoom', viewport.zoom);
    this.comparisonOverlayProgram.setUniform('uDevicePixelRatio', canvasSize.dpr);
    this.comparisonOverlayProgram.setUniform('uSplit', split);
    this.quad.drawFullscreen(this.comparisonOverlayProgram);
  }

  /**
   * Frees the reused per-gesture staging textures and drops the references.
   *
   * Both are scratch buffers deliberately kept alive across the flushes of one
   * gesture so the hot path uploads a dirty rect instead of reallocating — do
   * NOT call this from `applyCoverageRegionToDrawable` /
   * `applyImageRegionToDrawable`. Until now nothing ever freed them, so the
   * full-drawable RGBA8 coverage buffer outlived the stroke, the document and
   * the tab switch: the compositor's lifetime is the canvas mount's, not the
   * document's.
   *
   * The fields MUST be nulled, not merely destroyed. `Texture.destroy()` frees
   * the GL handle but leaves `width`/`height` intact, so a destroyed-but-
   * retained reference both keeps billing its bytes in
   * {@link creativeNativeAllocationStats} and — worse — still satisfies the
   * dimensions check in `applyCoverageRegionToDrawable`, which would then skip
   * the allocate branch and bind a deleted GL name on the very next paint.
   */
  private releaseStrokeStagingTextures(): void {
    this.releaseLiquifyStaging();
    this.coverageStrokeTexture?.destroy();
    this.coverageStrokeTexture = null;
    this.coverageStrokeLayerId = null;
    this.imageRegionTexture?.destroy();
    this.imageRegionTexture = null;
    this.imageRegionLayerId = null;
    this.recycledBackupTexture?.destroy();
    this.recycledBackupTexture = null;
    this.recycledBackupSourceId = null;
    this.recycledMaskBackupTexture?.destroy();
    this.recycledMaskBackupTexture = null;
    this.recycledMaskBackupSourceId = null;
    this.gpuPaint?.releaseStagingTextures();
    this.readback?.releaseTransientResources?.();
    releaseCachedTileAtlas(this.gl);
  }

  /** The grid texture goes with its CPU shadow: a kept texture would replay the old displacement under a zeroed shadow. */
  private releaseLiquifyStaging(): void {
    this.liquifyTexture?.destroy();
    this.liquifyTexture = null;
    if (this.liquifyTargetFbo) {
      this.gl.deleteFramebuffer(this.liquifyTargetFbo);
      this.liquifyTargetFbo = null;
    }
    this.liquifyShadowData = null;
    this.liquifyUploadScratch = null;
    this.liquifyDirtyBounds = null;
    this.liquifyStrokeLayerId = null;
    this.liquifyStrokeBackupId = null;
    this.liquifyLastLayerRevision = -1;
    this.liquifyLastBackupRevision = -1;
  }

  /**
   * Materializes any demand-paged backups whose source or backup id belongs to
   * a document about to be paged out, so cold storage receives complete pixels
   * before source textures are evicted.
   */
  prepareForDocumentPaging(documentId: string, resourceIds?: readonly string[]): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) {
      return;
    }
    const owned = new Set(resourceIds ?? (this.resources.documentResourceIds?.(documentId) ?? []));
    for (const [backupId, lazy] of [...this.lazyLayerBackups.entries()]) {
      if (owned.size === 0 || owned.has(backupId) || owned.has(lazy.sourceId)) {
        this.materializeLazyBackup(backupId);
      }
    }
  }

  /**
   * Releases every recomputable transient GPU allocation (composite accumulators,
   * prefix composite, Ask draft caches, comparison snapshot, stroke staging,
   * OpExecutor effect/LUT caches, layer-style caches, placed copies, processed
   * masks, and idle pooled FBOs) while keeping resident source layer textures in
   * {@link resources} and compiled shader programs intact.
   */
  releaseTransientGpuMemory(): void {
    if (this.disposed) {
      return;
    }
    this.cancelStrokeBackupWarm();
    this.releaseAskDraftResources();
    this.releaseComparisonSnapshot();
    this.releaseStrokeStagingTextures();
    this.resources?.letGoOfSetAside?.();
    this.destroyCompositeTargets();
    this.ops?.releaseDocumentResources();
    this.layerStyles?.invalidateAll();
    this.placedCopies?.clear();
    if (this.processedMasks) {
      for (const cached of this.processedMasks.values()) {
        this.pool?.release(cached.result);
      }
      this.processedMasks.clear();
    }
    this.pool?.releaseIdle();
    this.cachedWidth = 0;
    this.cachedHeight = 0;
    this.pendingDirty = null;
    this.invalidate();
  }

  /** True while an async GPU readback, native capture, or cutout refiner still relies on transient targets. */
  hasActiveTransientGpuOp(): boolean {
    return (this.activeTransientGpuOps ?? 0) > 0
      || Boolean(this.thumbnailSamplerInUse)
      || (this.creativeCaptures?.snapshot().captures ?? 0) > 0;
  }

  private async trackTransientGpuOp<T>(run: () => Promise<T>): Promise<T> {
    this.activeTransientGpuOps = (this.activeTransientGpuOps ?? 0) + 1;
    try {
      return await run();
    } finally {
      this.activeTransientGpuOps = Math.max(0, (this.activeTransientGpuOps ?? 1) - 1);
    }
  }

  /**
   * Releases Compositor-owned recycled backups, stroke staging buffers, and
   * transient composite targets when a document pages out. Active-tab
   * transitions pass `releaseAllTransient = true` so the outgoing document's
   * unmanaged textures leave VRAM alongside its ResourceManager entries;
   * background visits pass `false` so the visible document keeps its warm state.
   */
  releaseDocumentPagingResources(
    documentId: string,
    resourceIds?: readonly string[],
    releaseAllTransient = false,
  ): void {
    if (releaseAllTransient) {
      this.releaseTransientGpuMemory();
      return;
    }
    const owned = new Set(resourceIds ?? (this.resources.documentResourceIds?.(documentId) ?? []));
    if (owned.size > 0) {
      for (const id of owned) {
        const cached = this.processedMasks?.get(id);
        if (cached) {
          this.pool.release(cached.result);
          this.processedMasks.delete(id);
        }
        this.layerStyles?.invalidateLayer(id);
        this.placedCopies?.invalidateLayer(id);
      }
    }
    this.releaseStagingOwnedBy(owned);
    if (this.prefixCompositeScopeKey?.startsWith(`doc:${documentId}:`)) {
      this.destroyPrefixComposite();
    }
    if (
      this.askDraftDocument
      && (
        this.askDraftSourceDocument?.id === documentId
        || [...owned].some((id) => this.askDraftLayerCache?.has(id))
      )
    ) {
      this.releaseAskDraftResources();
    }
    this.gpuPaint?.releaseCloneMergedSourceFor(documentId);
  }

  /** Frees the layer-sized stroke staging last used by one of `owned`; staging another layer owns stays warm. */
  private releaseStagingOwnedBy(owned: ReadonlySet<string>): void {
    if (this.recycledBackupTexture && this.recycledBackupSourceId && owned.has(this.recycledBackupSourceId)) {
      this.recycledBackupTexture.destroy();
      this.recycledBackupTexture = null;
      this.recycledBackupSourceId = null;
    }
    if (this.recycledMaskBackupTexture && this.recycledMaskBackupSourceId && owned.has(this.recycledMaskBackupSourceId)) {
      this.recycledMaskBackupTexture.destroy();
      this.recycledMaskBackupTexture = null;
      this.recycledMaskBackupSourceId = null;
    }
    if (this.coverageStrokeTexture && this.coverageStrokeLayerId && owned.has(this.coverageStrokeLayerId)) {
      this.coverageStrokeTexture.destroy();
      this.coverageStrokeTexture = null;
      this.coverageStrokeLayerId = null;
    }
    if (this.imageRegionTexture && this.imageRegionLayerId && owned.has(this.imageRegionLayerId)) {
      this.imageRegionTexture.destroy();
      this.imageRegionTexture = null;
      this.imageRegionLayerId = null;
    }
    if (this.liquifyStrokeLayerId && owned.has(this.liquifyStrokeLayerId)) this.releaseLiquifyStaging();
    this.gpuPaint?.releaseCoverageFor(owned);
  }

  /**
   * Retained bytes of the staging textures above. Coverage and region staging
   * use `gl.RGBA8`/`UNSIGNED_BYTE`; GPU stroke coverage uses `R16F` when float
   * color buffers are available; backups and merged clone sources use `formats`.
   */
  private strokeStagingBytes(): number {
    const coverage = this.coverageStrokeTexture;
    const region = this.imageRegionTexture;
    const recycled = this.recycledBackupTexture;
    const recycledMask = this.recycledMaskBackupTexture;
    const backupPixelBytes = this.formats?.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    return (coverage ? coverage.width * coverage.height * 4 : 0)
      + (region ? region.width * region.height * 4 : 0)
      + (recycled ? recycled.width * recycled.height * backupPixelBytes : 0)
      + (recycledMask ? recycledMask.width * recycledMask.height * 4 : 0)
      + (this.gpuPaint?.stagingBytes() ?? 0);
  }

  clear(canvasSize: CanvasSize): void {
    const start = performance.now();
    this.releaseTransientGpuMemory();
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, Math.max(1, Math.round(canvasSize.width * canvasSize.dpr)), Math.max(1, Math.round(canvasSize.height * canvasSize.dpr)));
    this.gl.clearColor(this.backdrop[0], this.backdrop[1], this.backdrop[2], 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    recordFrameTiming(start, null);
    this.startIdleProgramsAfterFrame();
  }

  scheduleProgramWarmup(isBusy: () => boolean): void {
    this.warmupBusy = isBusy;
  }

  private startIdleProgramsAfterFrame(): void {
    if (!this.warmupBusy || this.warmupStarted) return;
    this.warmupStarted = true;
    // Let the submitted frame reach the screen before importing or preparing shaders.
    requestAnimationFrame(() => {
      if (this.disposed || this.isContextLost()) return;
      // Best effort: a refused link here is retried by the first GPU stroke and must
      // not cost the idle warmup below.
      try { deferProgramLinks(() => this.gpuPaint?.ensurePrograms()); } catch { /* compiled on first use instead */ }
      void import('./gl/idleProgramWarmup').then(({ IdleProgramWarmup }) => {
        if (this.disposed || this.isContextLost() || !this.warmupBusy) return;
        this.programWarmup = new IdleProgramWarmup(this.gl, this.ops.programCache, this.warmupBusy);
      }).catch(() => { this.warmupStarted = false; });
    });
  }

  invalidate(): void {
    this.creativeCaptures?.revokeAll();
    this.contentGeneration += 1;
    this.placedGeneration += 1;
    this.cachedRevision = -1;
    this.cachedDocumentId = null;
    this.cachedLayers = null;
    this.cachedSelection = null;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.invalidatePrefixCompositeKey();
    this.displayPyramid?.releaseLevels();
    this.invalidateComparisonCapture();
    this.pendingDirty = 'full';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseAskDraftResources();
    this.askDraftRenderer?.dispose();
    this.askDraftRenderer = null;
    this.thumbnailSamplerChild?.dispose();
    this.thumbnailSamplerChild = null;
    this.thumbnailSamplerInUse = false;
    this.programWarmup?.dispose();
    this.cancelStrokeBackupWarm();
    this.creativeGpuProof?.dispose();
    this.creativeGpuProof = null;
    this.subjectCutoutGpuRefiner?.dispose();
    this.subjectCutoutGpuRefiner = null;
    this.creativeCaptures?.dispose();
    this.releaseComparisonSnapshot();
    this.cutoutMendMask?.release();
    for (const cached of this.processedMasks.values()) this.pool.release(cached.result);
    this.processedMasks.clear();
    this.resources.disposeAll();
    this.pool.dispose();
    this.destroyCompositeTargets();
    this.convertProgram.destroy();
    this.copyProgram.destroy();
    this.warpProgram.destroy();
    // Routed through the helper so the fields are nulled: a bare destroy leaves
    // the dimensions readable and `estimatedMainTextureBytes` non-zero after
    // dispose (experiments/cp10/cp10-tile.agent-run.browser.spec.ts).
    this.releaseStrokeStagingTextures();
    this.flipProgram.destroy();
    this.rotateProgram.destroy();
    this.compositeProgram.destroy();
    this.applyMaskProgram.destroy();
    this.maskPropertiesProgram.destroy();
    this.readback.dispose();
    this.layerStyles.dispose();
    this.placedCopies?.dispose();
    this.rims?.dispose();
    this.presentProgram.destroy();
    this.comparisonOverlayProgram.destroy();
    this.adjustmentMixProgram.destroy();
    this.histogramProgram.destroy();
    this.paintCoverageProgram.destroy();
    this.drawableDifferenceProgram.destroy();
    this.gpuPaint?.destroyPrograms();
    this.gradientFill?.destroy();
    this.paintImageProgram.destroy();
    this.replaceImageProgram.destroy();
    this.resampleProgram.destroy();
    this.draftDownsampler?.destroy();
    this.draftDownsampler = null;
    this.coverageTap?.destroy();
    this.coverageTap = null;
    this.displayPyramid?.dispose();
    this.displayPyramid = null;
    this.ops.dispose();
    this.quad.destroy();
  }

  /**
   * False when the graphics card refused anything since the last call, usually for want of memory: a refused upload
   * leaves a blank layer and throws nothing. Waits for the GPU, so ask once per layer, not per draw.
   */
  uploadsSucceeded(): boolean {
    return glBatchClean(this.gl) && !this.isContextLost();
  }

  isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  captureLayerResourceSnapshot(layerId: string, maxBytes: number): LayerResourceSnapshot | null {
    this.materializeLayerPreviewTexture(layerId);
    return this.resources.captureLayerResourceSnapshot(layerId, maxBytes);
  }

  restoreLayerResourceSnapshot(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    this.materializeLazyBackupsForSource(snapshot.id);
    this.resources.restoreLayerResourceSnapshot(snapshot, maxBytes);
    this.bumpLayerSourceRevision(snapshot.id);
  }

  /** Restore and read back an agent resource transaction before publishing it. */
  restoreLayerResourceSnapshotChecked(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    this.materializeLazyBackupsForSource(snapshot.id);
    const layerId = this.resources.restoreLayerResourceSnapshotChecked(snapshot, maxBytes);
    this.bumpLayerSourceRevision(layerId);
  }

  layerResourceSnapshotMatchesChecked(snapshot: LayerResourceSnapshot, maxBytes: number): boolean {
    return this.resources.layerResourceSnapshotMatchesChecked(snapshot, maxBytes);
  }

  async prepareBoundedDocumentGeometry(): Promise<import('./boundedDocumentGeometry').BoundedDocumentGeometry> {
    const { BoundedDocumentGeometry } = await import('./boundedDocumentGeometry');
    return this.createBoundedDocumentGeometry((gl, formats, resources) => new BoundedDocumentGeometry(gl, formats, resources));
  }

  createBoundedDocumentGeometry<T>(
    factory: (gl: WebGL2RenderingContext, formats: GLTextureFormats, resources: ResourceManager) => T,
  ): T {
    if (this.disposed || this.isContextLost()) throw new Error('The raster renderer is unavailable.');
    // The geometry object rewrites sources through ResourceManager, past every per-layer seam here.
    this.materializeAllLazyBackups();
    return factory(this.gl, this.formats, this.resources);
  }

  finishBoundedDocumentGeometry(plan: readonly AgentDocumentGeometryResourcePlanEntry[]): void {
    for (const entry of plan) { this.bumpLayerSourceRevision(entry.layerId); this.maskMoved(entry.layerId); }
    this.invalidate();
  }

  captureAgentDocumentGeometryResources(
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    maxBytes: number,
  ): AgentDocumentGeometryResourceBundle {
    return this.resources.captureAgentDocumentGeometryResources(plan, maxBytes);
  }

  /** Prepares the fixed private geometry codec before the Canvas transaction isolates the document. */
  async prepareAgentDocumentGeometryResources(): Promise<void> {
    if (this.disposed || this.isContextLost()) {
      throw new Error('The raster renderer is unavailable.');
    }
    await this.resources.prepareAgentDocumentGeometryResources();
    if (this.disposed || this.isContextLost()) {
      throw new Error('The raster renderer changed while preparing document geometry resources.');
    }
  }

  restoreAgentDocumentGeometryResourcesChecked(
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundle: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ): void {
    for (const entry of plan) this.materializeLazyBackupsForSource(entry.layerId);
    const layerIds = this.resources.restoreAgentDocumentGeometryResourcesChecked(plan, bundle, maxBytes);
    for (const layerId of layerIds) {
      this.sourceRevisions.set(layerId, (this.sourceRevisions.get(layerId) ?? 0) + 1);
      this.recoveryRegionRuns?.delete(layerId);
      this.maskMoved(layerId);
      this.ops.invalidateLayer(layerId);
      this.layerStyles?.invalidateLayer(layerId);
      this.placedCopies?.invalidateLayer(layerId);
    }
    this.invalidate();
  }

  /**
   * Captures live layer sources, masks, retained history backup ids, and the
   * selection texture without color conversion or row flipping.
   */
  captureResourceSnapshot(maxBytes: number): ResourceManagerSnapshot {
    this.materializeAllLazyBackups();
    return this.resources.captureSnapshot(maxBytes);
  }

  /** Context recovery pairs this resident checkpoint with the unchanged cold-page registry. */
  captureResidentResourceSnapshot(maxBytes: number): ResourceManagerSnapshot {
    this.materializeAllLazyBackups();
    return this.resources.captureSnapshot(maxBytes, { residentOnly: true });
  }

  /**
   * Non-blocking PBO + fenceSync sibling of {@link captureResidentResourceSnapshot}
   * for background autosaves. Incremental: a texture unchanged since the last
   * call is not read again, and one changed only by region edits has just that
   * region read. The result shares its pixel arrays with the next call, which
   * rewrites them in place: `onRewritePrevious` runs just before it does, and
   * must drop the earlier result. Until then, and when the call throws, the
   * earlier result is untouched and still restorable.
   */
  async captureResidentResourceSnapshotAsync(maxBytes: number, signal?: AbortSignal, onRewritePrevious?: () => void): Promise<ResourceManagerSnapshot> {
    return this.trackTransientGpuOp(async () => {
      this.materializeAllLazyBackups();
      const { snapshot, stats } = await this.residentCheckpoint.capture(
        this.gl,
        () => this.resources.residentCheckpointTargets(maxBytes),
        (id) => this.getSourceRevision(id),
        maxBytes,
        signal,
        onRewritePrevious,
      );
      this.lastResidentCheckpointStats = stats;
      return snapshot;
    });
  }

  /** Restore a complete raw checkpoint after constructing a fresh context. */
  restoreResourceSnapshot(snapshot: ResourceManagerSnapshot, maxBytes: number): void {
    this.resources.restoreSnapshot(snapshot, maxBytes);
    this.lazyLayerBackups?.clear();
    this.sourceRevisions.clear();
    this.pixelBounds?.clear();
    this.residentCheckpoint?.clear();
    this.recoveryRegionRuns?.clear();
    this.ops.invalidateAll();
    this.layerStyles?.invalidateAll();
    this.placedCopies?.clear();

    for (const resource of snapshot.resources) {
      this.sourceRevisions.set(resource.id, 1);
    }

    this.syncedSelectionId = null;
    this.releaseComparisonSnapshot();
    this.invalidate();
  }

  /**
   * Exact check that a layer's resident RGBA8 mask holds `(v, v, v, 255)` for every top-down
   * `alpha8` byte. The GPU compares every texel and reads back at most 16 KB, where a tile
   * capture read the whole mask back to the CPU (~250 ms on 24 MP).
   */
  layerMaskMatchesAlpha8(layerId: string, width: number, height: number, alpha8: Uint8Array): boolean {
    const gl = this.gl;
    const installed = this.resources.getMask(layerId);
    if (this.disposed || gl.isContextLost() || !installed || installed.width !== width || installed.height !== height
      || installed.internalFormat !== gl.RGBA8 || installed.type !== gl.UNSIGNED_BYTE
      || !Number.isSafeInteger(width * height) || alpha8.length !== width * height) return false;
    const upload = new Texture(gl, {
      width,
      height,
      internalFormat: gl.R8,
      format: gl.RED,
      type: gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
      wrap: gl.CLAMP_TO_EDGE,
    });
    try {
      this.withGlState(() => {
        const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT) as number | null;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        try {
          upload.uploadPixels(alpha8, gl.RED, gl.UNSIGNED_BYTE);
        } finally {
          if (typeof prevAlign === 'number') gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign);
        }
      });
      if (!glCallClean(gl)) return false;
      return this.readback.verifyInstalledMatchesUploadRgba8Sync(installed, upload, width, height, true)
        && this.resources.getMask(layerId) === installed;
    } catch {
      return false;
    } finally {
      upload.destroy();
    }
  }

  captureDrawableTiles(
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): RawTextureTileSnapshot[] {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(sourceId, rects);
    return this.resources.captureDrawableTiles(layerId, kind, sourceId, rects, options);
  }

  captureDrawableTilePair(
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(beforeSourceId, rects);
    this.ensureLazyBackupForRead(afterSourceId, rects);
    return this.resources.captureDrawableTilePair(layerId, kind, beforeSourceId, afterSourceId, rects, options);
  }

  beginCaptureDrawableTilePairAsync(
    layerId: string,
    kind: DrawableKind,
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): AsyncRawTextureTilePairCapture | null {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    this.ensureLazyBackupForRead(beforeSourceId, rects);
    this.ensureLazyBackupForRead(afterSourceId, rects);
    return this.resources.beginCaptureDrawableTilePairAsync(layerId, kind, beforeSourceId, afterSourceId, rects, options);
  }

  restoreDrawableTiles(layerId: string, kind: DrawableKind, tiles: readonly RawTextureTileSnapshot[]): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    this.resources.restoreDrawableTiles(layerId, kind, tiles);
    this.bumpLayerSourceRevision(layerId);
  }

  restoreDrawableTilesChecked(layerId: string, kind: DrawableKind, desired: readonly RawTextureTileSnapshot[], expectedCurrent: readonly RawTextureTileSnapshot[]): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    this.resources.restoreDrawableTilesChecked(layerId, kind, desired, expectedCurrent);
    this.bumpLayerSourceRevision(layerId);
  }

  invalidateLayerCache(layerId: string): void {
    this.ops.invalidateLayer(layerId);
    this.layerStyles?.invalidateLayer(layerId);
    this.placedCopies?.invalidateLayer(layerId);
    this.invalidate();
  }

  disposeLayerResource(layerId: string, forRedo = false): void {
    // A copy that would be filled from this layer takes the layer's own pixels, which no full graphics card can refuse.
    if (!forRedo && this.lazyLayerBackups?.size) this.layerExchange.leaveToCopy(layerId);
    this.materializeLazyBackupsForSource(layerId);
    this.lazyLayerBackups?.delete(layerId);
    const cachedMask = this.processedMasks?.get(layerId);
    if (cachedMask) { this.pool.release(cachedMask.result); this.processedMasks.delete(layerId); }
    this.previewTargetSizes?.delete(layerId);
    this.pixelBounds?.delete(layerId);
    // A layer of a background tab may be paged to disk: getTexture refuses it, and paging already
    // destroyed the texture the pyramid was built from. `dispose` below still removes the page.
    if (this.displayPyramid && this.resources && !this.resources.isLayerResourcePaged?.(layerId)) {
      const layerTex = this.resources.getTexture(layerId);
      if (layerTex) {
        this.displayPyramid.invalidateSource(layerTex);
      }
    }
    this.resources.dispose(layerId, false, forRedo);
    this.releaseStagingOwnedBy(new Set([layerId]));
    this.sourceRevisions.delete(layerId);
    this.residentCheckpoint?.forget(layerId);
    this.recoveryRegionRuns?.delete(layerId);
    this.ops.invalidateLayer(layerId);
    this.layerStyles?.invalidateLayer(layerId);
    this.placedCopies?.invalidateLayer(layerId);
    if (this.askDraftLayerCache?.has(layerId)) {
      this.askDraftRenderer?.resources.dispose(layerId);
      this.askDraftRenderer?.ops.invalidateLayer(layerId);
      this.askDraftRenderer?.layerStyles?.invalidateLayer(layerId);
      this.askDraftRenderer?.invalidate();
      this.askDraftLayerCache.delete(layerId);
    }
    if (this.isRenderedLayerId(layerId)) {
      this.invalidate();
    }
  }

  /**
   * Frees an ephemeral snapshot texture (an undo/redo backup id that is not a live layer). No revision/op-cache
   * bookkeeping or recomposite is needed because the id never participates in rendering.
   */
  disposeBackupResource(backupId: string): void {
    maskGeometryByLayer.delete(backupId);
    if (this.lazyLayerBackups?.has(backupId)) {
      const entry = this.lazyLayerBackups.get(backupId);
      const sourceId = entry?.sourceId ?? null;
      const entryKind = entry?.kind ?? 'layer';
      this.lazyLayerBackups.delete(backupId);
      this.maskBackupOrigins?.delete(backupId);
      const recycled = this.resources.takeLayerTexture?.(backupId) ?? null;
      if (recycled) {
        if (entryKind === 'mask') {
          this.recycledMaskBackupTexture?.destroy();
          this.recycledMaskBackupTexture = recycled;
          this.recycledMaskBackupSourceId = sourceId;
        } else {
          this.recycledBackupTexture?.destroy();
          this.recycledBackupTexture = recycled;
          this.recycledBackupSourceId = sourceId;
        }
        this.sourceRevisions?.delete(backupId);
        return;
      }
    }
    if (this.maskBackupOrigins?.has(backupId)) {
      const sourceId = this.maskBackupOrigins.get(backupId) ?? null;
      this.maskBackupOrigins.delete(backupId);
      const recycled = this.resources.takeLayerTexture?.(backupId) ?? null;
      if (recycled) {
        this.recycledMaskBackupTexture?.destroy();
        this.recycledMaskBackupTexture = recycled;
        this.recycledMaskBackupSourceId = sourceId;
        this.sourceRevisions?.delete(backupId);
        return;
      }
    }
    this.resources.dispose(backupId);
  }

  deleteMaskResource(layerId: string): void {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const cached = this.processedMasks?.get(layerId);
    if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layerId); }
    this.layerStyles?.invalidateLayer(layerId);
    this.placedCopies?.invalidateLayer(layerId);
    this.resources.setMask(layerId, undefined);
    this.invalidate();
  }

  uploadMaskData(layerId: string, width: number, height: number, data: Float32Array): Texture {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const texture = this.resources.uploadMaskData(layerId, width, height, data);
    // Advance sourceRevision and invalidate so processed-mask and selfMask effect caches
    // refresh even when maskProperties stay identical (e.g. mask paste or its Undo).
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
    return texture;
  }

  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): Texture {
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const texture = this.resources.uploadMaskDataTopDown(layerId, width, height, data);
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
    return texture;
  }

  invalidateEffectCache(nodeId: string): void {
    this.ops.invalidateEffectCache(nodeId);
    this.invalidate();
  }

  invalidateEffectCaches(nodeIds: Iterable<string>): void {
    this.ops.invalidateEffectCaches(nodeIds);
    this.invalidate();
  }

  createLayerTexture(layer: Layer, fill: readonly [number, number, number, number] = [0, 0, 0, 0]): void {
    if (layer.type !== 'raster') {
      return;
    }

    this.resources.createLayerSourceTexture(layer);
    this.clearLayer(layer.id, fill);
  }

  /**
   * Closed resource-install primitive for Agent-generated text. It owns the
   * complete allocation/upload transaction and reports success only after the
   * exact live raster resource is resident at the requested dimensions.
   */
  installLayerPixelsChecked(layer: Layer, width: number, height: number, pixels: Uint8Array): boolean {
    const expected = layerSourceSize(layer);
    const expectedBytes = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height * 4
      : -1;
    if (this.gl.isContextLost() || layer.type !== 'raster' || expected.w !== width || expected.h !== height
      || expectedBytes < 0 || !Number.isSafeInteger(expectedBytes) || pixels.byteLength !== expectedBytes
      || this.resources.getTexture(layer.id) !== null) {
      return false;
    }
    discardStaleGlErrors(this.gl);

    try {
      const destination = this.resources.createLayerSourceTexture(layer);
      if (destination.width !== width || destination.height !== height || !glCallClean(this.gl)) throw new Error('allocation-failed');

      const upload = this.createRgba8Texture(width, height);
      try {
        upload.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
        if (!glCallClean(this.gl)) throw new Error('upload-failed');
        const target = new Framebuffer(this.gl, destination, false);
        try {
          target.bind();
          this.gl.clearColor(0, 0, 0, 0);
          this.gl.clear(this.gl.COLOR_BUFFER_BIT);
          this.convertProgram.use();
          upload.bind(0);
          this.convertProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.quad.drawFullscreen(this.convertProgram);
          if (!glCallClean(this.gl)) throw new Error('conversion-failed');
        } finally {
          target.destroy();
        }
        // Verify while the upload texture is still alive: the GPU compares every texel and reads
        // back at most 16 KB, where the CPU path read back the whole layer (~600 ms on 24 MP Redo).
        const installed = this.resources.getTexture(layer.id);
        if (this.gl.isContextLost() || !installed || installed !== destination || installed.width !== width || installed.height !== height
          || !(this.readback
            ? this.readback.verifyInstalledMatchesUploadRgba8Sync(installed, upload, width, height)
            : this.textureMatchesRgba8(installed, width, height, pixels))
          || !glBatchClean(this.gl)) throw new Error('residency-failed');
      } finally {
        upload.destroy();
      }
      this.bumpLayerSourceRevision(layer.id);
      return true;
    } catch {
      // This primitive only accepts a fresh Agent layer ID, so every retained
      // allocation at this point is partial work owned by this failed call.
      this.disposeLayerResource(layer.id);
      return false;
    }
  }

  /** Stages a replacement before swapping it into an existing live source. */
  replaceLayerPixelsChecked(layer: Layer, width: number, height: number, pixels: Uint8Array): boolean {
    const stageId = '__text-stage-' + layer.id + '-' + (this.nextAtomicTextStageId++).toString();
    const stage = { ...layer, id: stageId };
    if (!this.installLayerPixelsChecked(stage, width, height, pixels)) return false;
    let transferred = false;
    try {
      this.materializeLazyBackupsForSource(layer.id, 'layer');
      this.sourceRevisions.delete(stageId);
      this.residentCheckpoint?.forget(stageId);
      this.recoveryRegionRuns?.delete(stageId);
      this.bumpLayerSourceRevision(layer.id);
      if (!this.resources.replaceLayerSourceFromStage(layer.id, stageId)) return false;
      transferred = true;
      return true;
    } catch {
      return false;
    } finally {
      if (!transferred) this.disposeLayerResource(stageId);
    }
  }

  /**
   * Read-only residency witness for a checked raster install. It deliberately
   * exposes neither the texture nor generic ResourceManager authority.
   */
  layerResourceMatches(layerId: string, width: number, height: number): boolean {
    const texture = this.resources.getTexture(layerId);
    return !this.gl.isContextLost()
      && texture !== null
      && texture.width === width
      && texture.height === height
      && glCallClean(this.gl);
  }

  /** Native full-resolution evidence; callers must admit allocation before capture. */
  captureCreativeNativeSnapshot(document: Document, sourceLayerId?: string, samplingMaskOnlyLayerId?: string) {
    if (this.isContextLost()) return null;
    this.creativeSamplingMaskOnlyLayerId = samplingMaskOnlyLayerId ?? null;
    if (samplingMaskOnlyLayerId) this.invalidate();
    try {
      const texture = sourceLayerId ? this.resources.getTexture(sourceLayerId) : this.composite(document).texture;
      return texture ? captureRawTextureSnapshot(this.gl, texture, 'resource-color') : null;
    } finally {
      this.creativeSamplingMaskOnlyLayerId = null;
      if (samplingMaskOnlyLayerId) this.invalidate();
    }
  }

  /** Private native evidence path. Settles once and transfers its accumulator, never its pixels. */
  async openCreativeNativeCapture(document: Document, input: Readonly<{
    signal: AbortSignal; isCurrent: () => boolean; maxRetainedBytes: number; localPreview?: boolean;
  }>): Promise<CreativePartnerNativeCaptureV1 | null> {
    const { signal, isCurrent, maxRetainedBytes } = input;
    const { createCreativePartnerCaptureRegistryV1, withCreativePartnerCaptureGlStateV1 } = await import('./gl/creativePartnerCaptureLease');
    try { if (this.disposed || signal.aborted || !isCurrent() || this.isContextLost()) return null; } catch { return null; }
    this.creativeCaptures ??= createCreativePartnerCaptureRegistryV1(this.gl);
    const bytes = document.width * document.height * (this.formats.internalFormat === this.gl.RGBA16F ? 8 : 4);
    if (!Number.isSafeInteger(document.width) || !Number.isSafeInteger(document.height) || document.width < 1 || document.height < 1
      || document.width > this.caps.maxTextureSize || document.height > this.caps.maxTextureSize
      || (!input.localPreview && document.width * document.height > 24_000_000)
      || !this.creativeCaptures.canRetain(bytes, maxRetainedBytes, input.localPreview)) return null;
    let ownedTicket: CreativePartnerNativeCaptureV1 | null = null;
    try {
      return withCreativePartnerCaptureGlStateV1(this.gl, () => {
        const witness = this.captureDocumentResourceWitness(document);
        if (!witness) return null;
        const accumulator = this.composite(document);
        if (accumulator !== this.accumulatorA && accumulator !== this.accumulatorB) return null;
        const layers = document.layers, revision = document.revision, generation = this.contentGeneration;
        const ticket = this.creativeCaptures!.retain(accumulator, { signal, maxRetainedBytes, localPreview: input.localPreview,
          isCurrent: () => isCurrent() && !this.disposed && generation === this.contentGeneration
            && document.layers === layers && document.revision === revision && this.documentResourceWitnessMatches(witness) });
        if (!ticket) return null;
        ownedTicket = ticket;
        if (accumulator === this.accumulatorA) this.accumulatorA = null;
        if (accumulator === this.accumulatorB) this.accumulatorB = null;
        this.cachedComposite = null; this.cachedRevision = -1; this.cachedLayers = null;
        this.cachedDocumentId = null; this.cachedSelection = null; this.pendingDirty = null;
        this.cachedRootScopeKey = null; this.cachedRootEntryKeys = null;
        this.penultimateComposite = null; this.penultimateEntryKeys = null;
        this.invalidatePrefixCompositeKey();
        return ticket;
      });
    } catch { if (ownedTicket) this.creativeCaptures.release(ownedTicket); return null; }
  }

  /** R106. Reports the pixels the readback wrote into `input.target`, or `false`. The count is the
   * engine's own, never a restatement of `input.tile`: a read that covers fewer pixels than the tile
   * it accepted is reported short, and the caller's completeness tally is what refuses it. */
  async readCreativeNativeCaptureTileInto(ticket: CreativePartnerNativeCaptureV1,
    input: Omit<CreativePartnerTileReadbackInputV1, 'gl' | 'texture'>): Promise<number | false> {
    const { readCreativePartnerNativeTileV1 } = await import('./gl/creativePartnerTileReadback');
    let written: number | false = false;
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      written = readCreativePartnerNativeTileV1({ ...input, gl: this.gl, texture });
      return written !== false;
      // `withTexture` rechecks the capture after the read; a lease revoked mid-read discards the count.
    }) ?? false;
    if (!accepted) {
      written = false;
      try {
        if (input.target instanceof Float32Array) Float32Array.prototype.fill.call(input.target, 0);
        else Uint8Array.prototype.fill.call(input.target, 0);
      } catch { /* A detached or invalid target has no accepted readback. */ }
    }
    return written;
  }

  /** MAGIC1 S2. The batched form: one lease check before and after, one GL error scope for every
   * tile in `input.reads` (see `readCreativePartnerNativeTilesV1`). Per-read counts are the engine's
   * own, as above; any refusal zeroes every destination and reports `false` for the batch. */
  async readCreativeNativeCaptureTilesInto(ticket: CreativePartnerNativeCaptureV1,
    input: Omit<CreativePartnerTileBatchReadbackInputV1, 'gl' | 'texture'>): Promise<readonly number[] | false> {
    const { readCreativePartnerNativeTilesV1 } = await import('./gl/creativePartnerTileReadback');
    let written: readonly number[] | false = false;
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      written = readCreativePartnerNativeTilesV1({ ...input, gl: this.gl, texture });
      return written !== false;
    }) ?? false;
    if (!accepted) {
      written = false;
      for (const read of input.reads) {
        try {
          if (read.target instanceof Float32Array) Float32Array.prototype.fill.call(read.target, 0);
          else Uint8Array.prototype.fill.call(read.target, 0);
        } catch { /* A detached or invalid target has no accepted readback. */ }
      }
    }
    return written;
  }

  creativeNativeCaptureIsCurrent(ticket: CreativePartnerNativeCaptureV1): boolean {
    return !this.disposed && (this.creativeCaptures?.isCurrent(ticket) ?? false);
  }

  releaseCreativeNativeCapture(ticket: CreativePartnerNativeCaptureV1): void {
    if (!this.creativeCaptures) return;
    if (!this.disposed && !this.isContextLost()) {
      const fb = this.creativeCaptures.take(ticket);
      if (fb) {
        if (fb.texture.internalFormat === this.formats.internalFormat) {
          if (!this.accumulatorA && fb !== this.accumulatorB) {
            this.accumulatorA = fb;
            return;
          }
          if (
            !this.accumulatorB
            && fb !== this.accumulatorA
            && (!this.accumulatorA || (fb.texture.width === this.accumulatorA.texture.width && fb.texture.height === this.accumulatorA.texture.height))
          ) {
            this.accumulatorB = fb;
            return;
          }
        }
        fb.destroy();
        return;
      }
    }
    this.creativeCaptures.release(ticket);
  }

  /**
   * Reclaims a proven final Keep capture as the live composite cache for `revision`, avoiding
   * a second full-resolution Gaussian blur or adjustment pass when Keep commits immediately after.
   */
  promoteCreativeNativeCaptureToComposite(
    ticket: CreativePartnerNativeCaptureV1,
    document: Document,
    revision: number,
  ): void {
    if (this.disposed || this.isContextLost() || !this.creativeCaptures) {
      this.creativeCaptures?.release(ticket);
      return;
    }
    const fb = this.creativeCaptures.take(ticket);
    if (!fb) return;
    if (
      fb.texture.internalFormat !== this.formats.internalFormat
      || fb.texture.width !== document.width
      || fb.texture.height !== document.height
    ) {
      fb.destroy();
      return;
    }
    if (this.accumulatorA && this.accumulatorA !== fb) {
      if (
        !this.accumulatorB
        && this.accumulatorA.texture.width === document.width
        && this.accumulatorA.texture.height === document.height
      ) {
        this.accumulatorB = this.accumulatorA;
      } else {
        this.accumulatorA.destroy();
      }
    }
    this.accumulatorA = fb;
    if (
      this.accumulatorB
      && (this.accumulatorB.texture.width !== document.width || this.accumulatorB.texture.height !== document.height)
    ) {
      this.accumulatorB.destroy();
      this.accumulatorB = null;
    }
    this.accumulatorB ??= Framebuffer.create(this.gl, {
      width: document.width,
      height: document.height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.cachedComposite = fb;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.invalidatePrefixCompositeKey();
    this.cachedDocumentId = document.id;
    this.cachedLayers = document.layers;
    this.cachedSelection = document.selection;
    this.cachedRevision = revision;
    this.cachedVariant = 'full';
    this.cachedExactSpatialOps = this.ops.isExactSpatialOps();
    this.cachedWidth = document.width;
    this.cachedHeight = document.height;
    this.pendingDirty = null;
  }

  /**
   * Advances the cached composite's revision marker when a completed regional
   * resource edit publishes its History entry without changing the layer graph,
   * selection, or canvas dimensions. Any pending regional replay stays intact.
   */
  adoptCachedCompositeRevision(document: Document): void {
    if (
      this.cachedComposite &&
      this.cachedRevision >= 0 &&
      this.cachedDocumentId === document.id &&
      this.cachedLayers === document.layers &&
      this.cachedSelection === document.selection &&
      this.cachedWidth === document.width &&
      this.cachedHeight === document.height
    ) {
      this.cachedRevision = document.revision;
    }
  }

  /**
   * Exhaustive GPU native-frame reduction for large local Ask sessions (ADR 0124).
   * Every native texel is inspected on the GPU for finiteness and exact opacity before
   * hashing the bounded reduced pyramid into a SHA-256 source identity.
   */
  async reduceCreativeNativeCapture(
    ticket: CreativePartnerNativeCaptureV1,
    input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean; allowTranslucent?: boolean }>,
  ): Promise<CreativePartnerGpuReducedNativeCaptureV1 | null> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    try {
      if (this.disposed || input.signal.aborted || !input.isCurrent() || this.isContextLost()) return null;
    } catch {
      return null;
    }
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    const gpuProof = this.creativeGpuProof;
    await gpuProof.whenReady(input.signal);
    const holder: { current: ReturnType<CreativePartnerGpuProofV1['submitReduceCapture']> } = { current: null };
    const current = () => !this.disposed && !input.signal.aborted && input.isCurrent() && this.creativeNativeCaptureIsCurrent(ticket);
    const accepted = this.creativeCaptures?.withTexture(ticket, texture => {
      holder.current = gpuProof.submitReduceCapture(texture, {
        signal: input.signal,
        isCurrent: current,
        allowTranslucent: input.allowTranslucent,
      });
      return holder.current !== null;
    }) ?? false;
    const pending = holder.current;
    if (!accepted || !pending) {
      pending?.dispose();
      return null;
    }
    const hashed = await gpuProof.finishReducedCapture(pending, { signal: input.signal, isCurrent: current });
    return hashed && current() ? hashed : null;
  }

  async isLayerResourceOpaqueGpu(
    layerId: string,
    witness: LayerResourceResidencyWitnessV1,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    const check = () => {
      try {
        return !this.disposed && !this.isContextLost() && isCurrent() && this.layerResourceWitnessMatches(witness);
      } catch {
        return false;
      }
    };
    if (!check()) return false;
    const texture = this.resources.getTexture(layerId);
    if (!texture) return false;
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    return (await this.creativeGpuProof.isTextureOpaque(texture, check)) && check();
  }

  async verifyCreativeNativeComplementGpu(
    beforeTicket: CreativePartnerNativeCaptureV1,
    afterTicket: CreativePartnerNativeCaptureV1,
    coverageValues: Uint8Array | Float32Array,
    input: Readonly<{ signal: AbortSignal; isCurrent: () => boolean; allowMaskedAlphaReduction?: boolean;
      allowMaskedAlphaIncrease?: boolean; allowMaskedAlphaRange?: boolean }>,
  ): Promise<boolean> {
    const { createCreativePartnerGpuProofV1 } = await import('./gl/creativePartnerGpuProof');
    const check = () => {
      try {
        return !this.disposed
          && !this.isContextLost()
          && !input.signal.aborted
          && input.isCurrent()
          && this.creativeNativeCaptureIsCurrent(beforeTicket)
          && this.creativeNativeCaptureIsCurrent(afterTicket);
      } catch {
        return false;
      }
    };
    if (!check()) return false;
    this.creativeGpuProof ??= createCreativePartnerGpuProofV1(this.gl);
    const gpuProof = this.creativeGpuProof;
    await gpuProof.whenReady(input.signal);
    const holder: { current: ReturnType<CreativePartnerGpuProofV1['submitComplement']> } = { current: null };
    const submitted = this.creativeCaptures?.withTexture(beforeTicket, beforeTex =>
      this.creativeCaptures?.withTexture(afterTicket, afterTex => {
        holder.current = gpuProof.submitComplement(beforeTex, afterTex, coverageValues, {
          signal: input.signal,
          isCurrent: check,
          allowMaskedAlphaReduction: input.allowMaskedAlphaReduction,
          allowMaskedAlphaIncrease: input.allowMaskedAlphaIncrease,
          allowMaskedAlphaRange: input.allowMaskedAlphaRange,
        });
        return holder.current !== null;
      }) ?? false,
    ) ?? false;
    const pending = holder.current;
    if (!submitted || !pending) {
      pending?.dispose();
      return false;
    }
    return (await gpuProof.finishComplement(pending)) && check();
  }

  warmSubjectCutoutGpuRefiner(): void {
    if (this.disposed || this.isContextLost()) return;
    if (this.subjectCutoutGpuRefiner) {
      this.subjectCutoutGpuRefiner.warm();
      return;
    }
    void import('./gl/subjectCutoutGpuRefine').then(({ createSubjectCutoutGpuRefiner }) => {
      if (!this.disposed && !this.isContextLost()) {
        this.subjectCutoutGpuRefiner ??= createSubjectCutoutGpuRefiner(this.gl);
        this.subjectCutoutGpuRefiner.warm();
      }
    }).catch(() => undefined);
  }

  /**
   * Refines a working-size subject cutout seed directly against `document`'s resident GPU composite,
   * returning canonical top-left alpha8 bytes without reading back a full-resolution RGBA8 copy.
   */
  async refineSubjectCutoutGpu(
    document: Document,
    seed: Uint8Array,
    grid: Readonly<{ width: number; height: number }>,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || document.width < 1 || document.height < 1) {
      return null;
    }
    return this.trackCompositeRead(async () => {
      const { createSubjectCutoutGpuRefiner } = await import('./gl/subjectCutoutGpuRefine');
      if (signal?.aborted || this.disposed || this.isContextLost()) return null;
      this.subjectCutoutGpuRefiner ??= createSubjectCutoutGpuRefiner(this.gl);
      const texture = this.directSingleLayerSampleTexture(document) ?? this.composite(document).texture;
      if (texture.width !== document.width || texture.height !== document.height) return null;
      return this.subjectCutoutGpuRefiner.refineAsync(texture, seed, grid, signal);
    });
  }

  /** Main native pixel allocations. Driver/shader overhead and incidental presentation owners are separate. */
  creativeNativeAllocationStats() {
    const resources = this.resources.allocationStats(), pool = this.pool.allocationStats();
    const captures = this.creativeCaptures?.snapshot() ?? { captures: 0, retainedBytes: 0, disposed: this.disposed };
    const pixelBytes = this.formats.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    let accumulatorBytes = 0;
    for (const framebuffer of new Set([this.accumulatorA, this.accumulatorB, this.prefixComposite])) if (framebuffer) accumulatorBytes += framebuffer.texture.width * framebuffer.texture.height * pixelBytes;
    const displayPyramidBytes = this.displayPyramid?.retainedBytes() ?? 0;
    const effectCacheBytes = this.ops.layerCacheRetainedBytes()
      + this.ops.prefixCacheRetainedBytes()
      + (this.ops.intermediateBlurRetainedBytes?.() ?? 0);
    const styleCacheBytes = this.layerStyles?.retainedBytes() ?? 0;
    const placedCopyBytes = this.placedCopies?.retainedBytes() ?? 0;
    const draftCacheBytes = this.retainedAskDraftBytes();
    const comparisonSnapshotBytes = this.comparisonSnapshot ? this.comparisonSnapshot.width * this.comparisonSnapshot.height * 4 : 0;
    // Per-gesture staging is a main pixel allocation like any other: the
    // coverage buffer is drawable-sized, so omitting it under-reported the
    // renderer by tens of MiB for the whole life of a stroke.
    const stagingBytes = this.strokeStagingBytes();
    return Object.freeze({ resources, pool, captures, accumulatorBytes, displayPyramidBytes, effectCacheBytes, styleCacheBytes, placedCopyBytes, draftCacheBytes, comparisonSnapshotBytes, stagingBytes,
      estimatedMainTextureBytes: resources.estimatedTextureBytes + pool.estimatedTextureBytes + captures.retainedBytes + accumulatorBytes + displayPyramidBytes + effectCacheBytes + styleCacheBytes + placedCopyBytes + draftCacheBytes + comparisonSnapshotBytes + stagingBytes });
  }

  /** Captures identity only; the opaque proof cannot read or mutate the texture. */
  captureLayerResourceWitness(layerId: string, width: number, height: number): LayerResourceResidencyWitnessV1 | null {
    const texture = this.resources.getTexture(layerId);
    const mask = this.resources.getMask(layerId);
    if (this.gl.isContextLost() || texture === null || texture.width !== width || texture.height !== height
      || !glCallClean(this.gl)) return null;
    const witness = Object.freeze(Object.create(null)) as LayerResourceResidencyWitnessV1;
    this.layerResourceWitnesses.set(witness, Object.freeze({
      layerId,
      texture,
      mask,
      textureStorageMutationGeneration: texture.storageMutationGeneration,
      maskStorageMutationGeneration: mask?.storageMutationGeneration ?? null,
      sourceRevision: this.sourceRevisions.get(layerId) ?? 0,
      maskGeneration: this.resources.getMaskGeneration(layerId),
      width,
      height,
    }));
    return witness;
  }

  /** Exact object/revision check after synchronous subscribers have run. */
  layerResourceWitnessMatches(witness: LayerResourceResidencyWitnessV1): boolean {
    const record = this.layerResourceWitnesses.get(witness as object);
    const texture = record && this.resources.getTexture(record.layerId);
    return record !== undefined
      && !this.gl.isContextLost()
      && texture === record.texture
      && this.resources.getMask(record.layerId) === record.mask
      && texture.storageMutationGeneration === record.textureStorageMutationGeneration
      && (record.mask?.storageMutationGeneration ?? null) === record.maskStorageMutationGeneration
      && texture.width === record.width
      && texture.height === record.height
      && (this.sourceRevisions.get(record.layerId) ?? 0) === record.sourceRevision
      && this.resources.getMaskGeneration(record.layerId) === record.maskGeneration
      && glCallClean(this.gl);
  }

  /** Only exact local tab pages carry this proof to a new WebGL allocation. */
  captureLayerHistoryResourceProof(layerId: string, width: number, height: number): ((allowPaged?: boolean) => boolean) | null {
    const witness = this.captureLayerResourceWitness(layerId, width, height);
    const identity = witness && this.resources.captureHistoryResourceIdentity(layerId);
    if (!identity) return null;
    const revision = this.getSourceRevision(layerId);
    return (allowPaged = false) => !this.disposed && !this.gl.isContextLost()
      && this.getSourceRevision(layerId) === revision
      && this.resources.historyResourceIdentityMatches(layerId, identity, allowPaged)
      && glCallClean(this.gl);
  }

  /** Exact resource-map absence proof; dimensions and GL error cannot masquerade as cleanup. */
  layerResourceAbsent(layerId: string): boolean {
    return this.resources.getTexture(layerId) === null;
  }

  /**
   * Captures document-owned layer resources. The compositor selection texture
   * is a global derived cache and is deliberately excluded: transient Studio
   * candidates have no selection and may rotate that cache without changing
   * the source. The paired exact model witness binds selection id and bytes.
   */
  captureDocumentResourceWitness(document: Document): DocumentResourceResidencyWitnessV1 | null {
    if (this.gl.isContextLost() || !glCallClean(this.gl)) return null;
    const layers = document.layers.map((layer) => Object.freeze({
      id: layer.id,
      texture: this.resources.getTexture(layer.id),
      mask: this.resources.getMask(layer.id),
      textureStorageMutationGeneration: this.resources.getTexture(layer.id)?.storageMutationGeneration ?? null,
      maskStorageMutationGeneration: this.resources.getMask(layer.id)?.storageMutationGeneration ?? null,
      sourceRevision: this.sourceRevisions.get(layer.id) ?? 0,
      maskGeneration: this.resources.getMaskGeneration(layer.id),
    }));
    if (!glCallClean(this.gl)) return null;
    const witness = Object.freeze(Object.create(null)) as DocumentResourceResidencyWitnessV1;
    this.documentResourceWitnesses.set(witness, Object.freeze({
      document,
      revision: document.revision,
      layers: Object.freeze(layers),
    }));
    return witness;
  }

  /** Exact source resource identity/revision proof after arbitrary subscribers. */
  documentResourceWitnessMatches(witness: DocumentResourceResidencyWitnessV1): boolean {
    const record = this.documentResourceWitnesses.get(witness as object);
    if (!record || this.gl.isContextLost() || record.document.revision !== record.revision
      || record.document.layers.length !== record.layers.length) return false;
    for (let index = 0; index < record.layers.length; index += 1) {
      const expected = record.layers[index];
      const layer = record.document.layers[index];
      if (!expected || !layer || layer.id !== expected.id
        || this.resources.getTexture(expected.id) !== expected.texture
        || this.resources.getMask(expected.id) !== expected.mask
        || (expected.texture?.storageMutationGeneration ?? null) !== expected.textureStorageMutationGeneration
        || (expected.mask?.storageMutationGeneration ?? null) !== expected.maskStorageMutationGeneration
        || (this.sourceRevisions.get(expected.id) ?? 0) !== expected.sourceRevision
        || this.resources.getMaskGeneration(expected.id) !== expected.maskGeneration) return false;
    }
    return glCallClean(this.gl);
  }

  duplicateLayerTexture(sourceId: string, target: Layer): void {
    if (target.type !== 'raster' && !target.hasMask) {
      return;
    }

    const source = this.resources.getTexture(sourceId);
    const sourceMask = target.hasMask ? this.resources.getMask(sourceId) : null;

    if (target.type === 'raster') {
      if (source) {
        const destination = this.resources.createLayerSourceTexture(target);
        this.copyTexture(source, destination);
        this.bumpLayerSourceRevision(target.id);
      } else {
        this.createLayerTexture(target);
      }
    } else {
      // Group/adjustment masks share a ResourceManager entry with a dummy
      // source texture. They have no raster source to copy, but the owner entry
      // must exist before its mask can be recreated below.
      this.resources.createLayerSourceTexture(target);
    }

    if (target.hasMask) {
      const sourceSize = layerSourceSize(target);
      const mask = this.resources.createMaskTexture(target.id, sourceSize.w, sourceSize.h);

      if (sourceMask) {
        this.copyTexture(sourceMask, mask);
      } else {
        // Keep metadata and GPU state coherent even if an older/corrupt source
        // document declared a mask without retaining its texture.
        const targetFramebuffer = new Framebuffer(this.gl, mask, false);
        targetFramebuffer.bind();
        this.gl.clearColor(1, 1, 1, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        targetFramebuffer.destroy();
      }
    }

    this.invalidate();
  }

  /**
   * Strict same-context duplicate for an independently editable document.
   * Unlike the legacy duplicate helper, it never invents blank pixels or a
   * white mask when source residency is incomplete. The copy shader preserves
   * the existing texture storage format; no CPU readback or colour conversion
   * crosses this boundary.
   */
  duplicateLayerResourceChecked(source: Layer, target: Layer): LayerResourceResidencyWitnessV1 | null | false {
    const size = layerSourceSize(source);
    const targetSize = layerSourceSize(target);
    if (this.gl.isContextLost() || source.id === target.id || source.type !== target.type || size.w !== targetSize.w || size.h !== targetSize.h
      || this.resources.getTexture(target.id) !== null || (source.type !== 'raster' && !source.hasMask)
      || (target.type !== 'raster' && !target.hasMask)) return null;
    discardStaleGlErrors(this.gl);
    const sourceWitness = this.captureLayerResourceWitness(source.id, size.w, size.h);
    const sourceTexture = this.resources.getTexture(source.id);
    const sourceMask = this.resources.getMask(source.id);
    if (!sourceWitness || (source.type === 'raster' && sourceTexture === null) || (source.hasMask && sourceMask === null)
      || source.hasMask !== target.hasMask) return null;
    try {
      if (target.type === 'raster') {
        if (!sourceTexture) return null;
        const destination = this.resources.createLayerSourceTexture(target);
        if (destination.width !== size.w || destination.height !== size.h) throw new Error('target-size');
        this.copyTexture(sourceTexture, destination);
        this.bumpLayerSourceRevision(target.id);
      } else {
        this.resources.createLayerSourceTexture(target);
      }
      if (target.hasMask) {
        if (!sourceMask) throw new Error('source-mask');
        const mask = this.resources.createMaskTexture(target.id, size.w, size.h);
        if (mask.width !== size.w || mask.height !== size.h) throw new Error('mask-size');
        this.copyTexture(sourceMask, mask);
      }
      const witness = this.captureLayerResourceWitness(target.id, size.w, size.h);
      if (!witness || !this.layerResourceWitnessMatches(sourceWitness) || !this.layerResourceWitnessMatches(witness) || !glBatchClean(this.gl)) throw new Error('witness');
      this.invalidate();
      return witness;
    } catch {
      try { this.disposeLayerResource(target.id); } catch { return false; }
      return this.layerResourceAbsent(target.id) ? null : false;
    }
  }

  /**
   * Non-blocking sibling of {@link installLayerPixelsChecked} for large raster
   * publications. Uploads source pixels in row bands with event-loop yields and
   * verifies exact texel-by-texel RGBA8 residency on the GPU via fenceSync so a
   * 12–48 MP Keep never stalls the main thread on a document-sized readback.
   */
  async installLayerPixelsCheckedAsync(
    layer: Layer,
    width: number,
    height: number,
    pixels: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
      readonly onProgress?: (fraction: number) => void;
    },
  ): Promise<boolean> {
    const signal = options?.signal;
    const expected = layerSourceSize(layer);
    const expectedBytes = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height * 4
      : -1;
    if (signal?.aborted || this.disposed || this.gl.isContextLost() || layer.type !== 'raster'
      || expected.w !== width || expected.h !== height
      || expectedBytes < 0 || !Number.isSafeInteger(expectedBytes) || pixels.byteLength !== expectedBytes
      || this.resources.getTexture(layer.id) !== null) {
      return false;
    }
    discardStaleGlErrors(this.gl);

    const stripRows = Math.max(64, Math.floor(options?.stripRows ?? 1024));
    let destination: Texture | null = null;
    this.activeTransientGpuOps = (this.activeTransientGpuOps ?? 0) + 1;
    try {
      destination = this.resources.createLayerSourceTexture(layer);
      if (destination.width !== width || destination.height !== height || !glCallClean(this.gl)) {
        throw new Error('allocation-failed');
      }

      const upload = this.createRgba8Texture(width, height);
      try {
        if (!glCallClean(this.gl)) throw new Error('upload-alloc-failed');
        const rowBytes = width * 4;
        let sliceStart = performance.now();
        for (let y = 0; y < height; y += stripRows) {
          if (signal?.aborted || this.disposed || this.gl.isContextLost()
            || this.resources.getTexture(layer.id) !== destination) {
            throw new Error('upload-aborted');
          }
          const bandH = Math.min(stripRows, height - y);
          const band = pixels.subarray(y * rowBytes, (y + bandH) * rowBytes);
          this.withGlState(() => {
            upload.uploadSubPixels(0, y, width, bandH, band, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
          });
          if (!glCallClean(this.gl)) throw new Error('upload-failed');
          options?.onProgress?.(((y + bandH) / height) * 0.6);
          if (y + bandH < height && performance.now() - sliceStart >= 8) {
            if (!glBatchClean(this.gl)) throw new Error('upload-failed');
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            sliceStart = performance.now();
          }
        }

        if (signal?.aborted || this.disposed || this.gl.isContextLost()
          || this.resources.getTexture(layer.id) !== destination) {
          throw new Error('conversion-aborted');
        }

        await this.whenGpuIdle(signal);
        if (signal?.aborted || this.disposed || this.gl.isContextLost()
          || this.resources.getTexture(layer.id) !== destination) throw new Error('conversion-aborted');
        this.convertRgba8UploadInto(upload, destination, true);
        options?.onProgress?.(0.8);

        const installed = this.resources.getTexture(layer.id);
        if (signal?.aborted || this.disposed || this.gl.isContextLost()
          || !installed || installed !== destination || installed.width !== width || installed.height !== height) {
          throw new Error('residency-failed');
        }
        const verified = typeof this.gl.fenceSync === 'function' && typeof this.gl.getBufferSubData === 'function'
          ? await this.readback.verifyTextureMatchesUploadRgba8Async(installed, upload, width, height, signal)
          : this.textureMatchesRgba8(installed, width, height, pixels);
        if (!verified) throw new Error('residency-failed');
      } finally {
        upload.destroy();
      }

      const finalInstalled = this.resources.getTexture(layer.id);
      if (signal?.aborted || this.disposed || this.gl.isContextLost()
        || !finalInstalled || finalInstalled !== destination
        || finalInstalled.width !== width || finalInstalled.height !== height
        || !glBatchClean(this.gl)) {
        throw new Error('residency-failed');
      }
      this.bumpLayerSourceRevision(layer.id);
      options?.onProgress?.(1);
      return true;
    } catch {
      // Every await above lets another owner dispose this id and install its own source;
      // only the allocation this call made is partial work to clean up.
      const current = this.resources.getTexture(layer.id);
      if (!destination || current === null || current === destination) this.disposeLayerResource(layer.id);
      return false;
    } finally {
      this.activeTransientGpuOps = Math.max(0, (this.activeTransientGpuOps ?? 1) - 1);
    }
  }

  createMask(layer: Layer, fill: number): void {
    this.materializeLazyBackupsForSource(layer.id, 'mask');
    const held = this.resources.getTexture(layer.id);
    const accepted = glWorkAccepted(this.gl, () => {
      const resourceLayer = this.resources.ensureLayerSourceTexture(layer);
      if (resourceLayer !== held) this.takeTextureMemory(resourceLayer);
      const mask = this.resources.createMaskTexture(layer.id, resourceLayer.width, resourceLayer.height);
      const target = new Framebuffer(this.gl, mask, false);
      target.bind();
      this.gl.clearColor(fill, fill, fill, 1);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      target.destroy();
    });
    if (!accepted) {
      // A mask or carrier without memory would be taken for a real one by the next try.
      if (held && this.resources.getTexture(layer.id) === held) this.resources.setMask(layer.id, undefined);
      else this.disposeLayerResource(layer.id);
      throw outOfGraphicsMemory();
    }
    this.invalidate();
  }

  /**
   * Non-blocking checked mask installation for unpublished layers. Packs top-left
   * alpha8 rows into bottom-up RGBA8 bands with event-loop yields and verifies
   * every installed mask texel on the GPU against an R8 upload reference via
   * fenceSync, disposing any partial allocation on failure.
   */
  async installLayerMaskCheckedAsync(
    layer: Layer,
    width: number,
    height: number,
    alpha8: Uint8Array,
    options?: {
      readonly signal?: AbortSignal;
      readonly stripRows?: number;
    },
  ): Promise<boolean> {
    const signal = options?.signal;
    const expected = layerSourceSize(layer);
    const expectedPixels = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
      ? width * height
      : -1;
    if (
      signal?.aborted
      || this.disposed
      || this.gl.isContextLost()
      || !layer.hasMask
      || expected.w !== width
      || expected.h !== height
      || expectedPixels < 0
      || !Number.isSafeInteger(expectedPixels)
      || !(alpha8 instanceof Uint8Array)
      || (typeof SharedArrayBuffer !== 'undefined' && alpha8.buffer instanceof SharedArrayBuffer)
      || alpha8.byteLength !== expectedPixels
      || this.resources.getMask(layer.id) !== null
    ) {
      return false;
    }
    discardStaleGlErrors(this.gl);

    const sourceAlpha = alpha8.slice();
    if (expectedPixels >= 4_000_000) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (
        signal?.aborted
        || this.disposed
        || this.gl.isContextLost()
        || this.resources.getMask(layer.id) !== null
      ) {
        return false;
      }
      // Nothing of this batch is queued yet; whatever ran during the yield is not ours.
      discardStaleGlErrors(this.gl);
    }

    const hadLayerTexture = this.resources.getTexture(layer.id) !== null;
    const stripRows = Math.max(1, Math.floor(options?.stripRows ?? 512));
    const littleEndian = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;
    let ownedSource: Texture | null = null;
    let ownedMask: Texture | null = null;
    this.activeTransientGpuOps = (this.activeTransientGpuOps ?? 0) + 1;
    try {
      const source = ownedSource = this.resources.ensureLayerSourceTexture(layer);
      const destination = ownedMask = this.resources.createMaskTexture(layer.id, width, height);
      if (
        source.width !== width
        || source.height !== height
        || destination.width !== width
        || destination.height !== height
        || !glCallClean(this.gl)
      ) {
        throw new Error('mask-allocation-failed');
      }

      const upload = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.R8,
        format: this.gl.RED,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      try {
        if (!glCallClean(this.gl)) throw new Error('mask-upload-alloc-failed');
        const maxBandPixels = Math.min(height, stripRows) * width;
        const packedBytes = new Uint8Array(maxBandPixels * 4);
        const packedWords = littleEndian ? new Uint32Array(packedBytes.buffer) : null;
        let sliceStart = performance.now();

        for (let y = 0; y < height; y += stripRows) {
          if (
            signal?.aborted
            || this.disposed
            || this.gl.isContextLost()
            || this.resources.getTexture(layer.id) !== source
            || this.resources.getMask(layer.id) !== destination
          ) {
            throw new Error('mask-upload-aborted');
          }
          const bandH = Math.min(stripRows, height - y);
          const bandAlpha = sourceAlpha.subarray(y * width, (y + bandH) * width);
          for (let row = 0; row < bandH; row += 1) {
            const srcRow = row * width;
            const dstRow = (bandH - 1 - row) * width;
            if (packedWords) {
              for (let x = 0; x < width; x += 1) {
                packedWords[dstRow + x] = 0xff000000 | (bandAlpha[srcRow + x]! * 0x010101);
              }
            } else {
              for (let x = 0; x < width; x += 1) {
                const v = bandAlpha[srcRow + x]!;
                const o = (dstRow + x) * 4;
                packedBytes[o] = v;
                packedBytes[o + 1] = v;
                packedBytes[o + 2] = v;
                packedBytes[o + 3] = 255;
              }
            }
          }
          const packedView = packedBytes.subarray(0, bandH * width * 4);
          this.withGlState(() => {
            const prevAlign = this.gl.getParameter(this.gl.UNPACK_ALIGNMENT) as number | null;
            this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
            try {
              upload.uploadSubPixels(0, y, width, bandH, bandAlpha, this.gl.RED, this.gl.UNSIGNED_BYTE);
            } finally {
              if (typeof prevAlign === 'number') {
                this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, prevAlign);
              }
            }
            destination.uploadSubPixels(0, height - y - bandH, width, bandH, packedView, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
          });
          if (!glCallClean(this.gl)) throw new Error('mask-upload-failed');
          if (y + bandH < height && performance.now() - sliceStart >= 8) {
            if (!glBatchClean(this.gl)) throw new Error('mask-upload-failed');
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            sliceStart = performance.now();
          }
        }

        // Boundary before the verify awaits: the whole allocation + upload batch.
        if (!glBatchClean(this.gl)) throw new Error('mask-upload-failed');
        const installed = this.resources.getMask(layer.id);
        if (
          signal?.aborted
          || this.disposed
          || this.gl.isContextLost()
          || this.resources.getTexture(layer.id) !== source
          || !installed
          || installed !== destination
          || installed.width !== width
          || installed.height !== height
        ) {
          throw new Error('mask-residency-failed');
        }
        const verified = typeof this.gl.fenceSync === 'function' && typeof this.gl.getBufferSubData === 'function'
          ? await this.readback.verifyMaskMatchesUploadAlpha8Async(installed, upload, width, height, signal)
          : this.maskMatchesAlpha8(layer, width, height, sourceAlpha);
        if (!verified) throw new Error('mask-residency-failed');
      } finally {
        upload.destroy();
      }

      const finalInstalled = this.resources.getMask(layer.id);
      if (
        signal?.aborted
        || this.disposed
        || this.gl.isContextLost()
        || this.resources.getTexture(layer.id) !== source
        || !finalInstalled
        || finalInstalled !== destination
        || finalInstalled.width !== width
        || finalInstalled.height !== height
        || !glBatchClean(this.gl)
      ) {
        throw new Error('mask-residency-failed');
      }
      this.invalidate();
      return true;
    } catch {
      // Same ownership rule as installLayerPixelsCheckedAsync: a mask or owner entry that
      // replaced this call's allocation during an await belongs to whoever installed it.
      const currentMask = this.resources.getMask(layer.id);
      const maskIsOurs = !ownedMask || currentMask === null || currentMask === ownedMask;
      const currentSource = this.resources.getTexture(layer.id);
      const sourceIsOurs = !ownedSource || currentSource === null || currentSource === ownedSource;
      if (!hadLayerTexture && sourceIsOurs && maskIsOurs) {
        this.disposeLayerResource(layer.id);
      } else if (maskIsOurs) {
        this.deleteMaskResource(layer.id);
      }
      return false;
    } finally {
      this.activeTransientGpuOps = Math.max(0, (this.activeTransientGpuOps ?? 1) - 1);
    }
  }

  copyLayerTexture(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);

    if (!source || sourceId === targetId) {
      return false;
    }

    // A checked copy must never discard an existing history resource before it
    // has proved it can replace it exactly. Existing backups are therefore only
    // writable when their dimensions already agree with the source.
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) return false;

    const destination = existing ?? this.resources.createLayerTexture(targetId, source.width, source.height);
    try {
      if (!this.copyTextureChecked(source, destination, existing !== null)) throw new Error('copy-failed');
      this.lazyLayerBackups?.delete(targetId);
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  /**
   * The copy an edit's Undo needs. Throws when the graphics card has no room for it, so the edit stops while the layer is
   * still whole: done without its copy, a deleted layer could never come back. A layer without pixels needs no copy.
   */
  copyLayerForUndo(sourceId: string, targetId: string): void {
    // The copy is checked by asking for errors, so one that was already waiting would refuse an ordinary edit.
    discardStaleGlErrors(this.gl);
    if (!this.copyLayerTexture(sourceId, targetId) && sourceId !== targetId && this.resources.getTexture(sourceId)) throw outOfGraphicsMemory();
  }

  /**
   * Puts a layer back for Undo or Redo. The checked copy first saves what it replaces, which a full graphics card has no
   * room for; the copy itself needs none, and `sourceId` stays, so it is then made without that safety.
   */
  restoreLayerForUndo(sourceId: string, targetId: string): boolean {
    const taken = this.layerExchange.takeKept(sourceId, targetId);
    if (taken !== null) return taken;
    if (this.restoreLayerTexture(sourceId, targetId)) return true;
    const source = this.resources.getTexture(sourceId);
    const destination = this.resources.getTexture(targetId);
    if (!source || !destination || sourceId === targetId
      || source.width !== destination.width || source.height !== destination.height) return false;
    const accepted = glWorkAccepted(this.gl, () => this.copyTexture(source, destination));
    this.bumpLayerSourceRevision(targetId);
    return accepted;
  }

  private wholeCopy(source: Texture, kind: DrawableKind): Texture {
    return makeWholeTexture(this.gl, (keep) => this.copyTexture(source, keep(kind === 'mask' ? this.resources.createRgba8Texture(source.width, source.height) : newLayerPixels(this.gl, this.formats, source.width, source.height))));
  }

  /**
   * GPU-only pre-gesture backup copy for interactive raster strokes. Avoids
   * allocating a rollback texture or forcing a synchronous CPU readback stall
   * on pointerdown; stroke settlement verifies the retained tile diff (or runs
   * a checked restore on undo).
   */
  stageLayerBackup(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);
    if (!source || sourceId === targetId) {
      return false;
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    const destination = existing ?? this.resources.createLayerTexture(targetId, source.width, source.height);
    try {
      this.copyTexture(source, destination);
      this.lazyLayerBackups?.delete(targetId);
      if (typeof (this.gl as Partial<WebGL2RenderingContext>).flush === 'function') {
        this.gl.flush();
      }
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      if (!existing) this.disposeLayerResource(targetId);
      return false;
    }
  }

  /**
   * `warmStrokeBackup` in idle time: a hover over the canvas asks for it here so the 12–50 MP backup
   * allocation and the paint-program link land between frames instead of inside a pointer event. Repeated
   * asks for the same target coalesce; a stroke that starts first warms on its own synchronous path.
   * Returns false when nothing new was scheduled (disposed, lost, or already pending for this target).
   */
  requestStrokeBackupWarm(sourceId: string, kind: DrawableKind = 'layer'): boolean {
    if (this.disposed || this.isContextLost()) return false;
    void this.loadGpuPaint();
    const key = `${kind}:${sourceId}`;
    if (this.strokeBackupWarmTask?.key === key) return false;
    this.cancelStrokeBackupWarm();
    const run = () => {
      if (this.strokeBackupWarmTask?.key !== key) return;
      this.strokeBackupWarmTask = null;
      if (this.disposed || this.isContextLost()) return;
      this.warmStrokeBackup(sourceId, kind);
    };
    const idle = typeof requestIdleCallback === 'function';
    const id = idle ? requestIdleCallback(run, { timeout: 250 }) : setTimeout(run, 16) as unknown as number;
    this.strokeBackupWarmTask = { key, id, idle };
    return true;
  }

  private cancelStrokeBackupWarm(): void {
    const task = this.strokeBackupWarmTask;
    this.strokeBackupWarmTask = null;
    if (!task) return;
    if (task.idle) cancelIdleCallback(task.id);
    else clearTimeout(task.id);
  }

  /**
   * Pre-warms GPU paint programs and the single-slot recycled stroke backup
   * texture during pointer hover or after full-resolution presentation so the
   * first stroke on a newly opened 24–50 MP drawable pays neither shader link
   * nor ANGLE robust-resource zero-fill at pointer-down.
   */
  warmStrokeBackup(sourceId: string, kind: DrawableKind = 'layer'): boolean {
    if (this.disposed || this.isContextLost()) {
      return false;
    }
    void this.loadGpuPaint();
    warmHalfPacker(this.gl);
    if (kind === 'layer' && this.previewTargetSizes?.has(sourceId)) {
      return false;
    }
    if (this.lazyLayerBackups && this.lazyLayerBackups.size > 0) {
      for (const entry of this.lazyLayerBackups.values()) {
        if (entry.kind === kind) return true;
      }
    }
    const source = kind === 'mask' ? this.resources.getMask(sourceId) : this.resources.getTexture(sourceId);
    if (source && kind === 'layer') {
      this.readback?.warm?.(source);
    }
    const maybeGl = this.gl as Partial<WebGL2RenderingContext>;
    if (
      !source
      || typeof maybeGl.blitFramebuffer !== 'function'
      || typeof this.resources.takeLayerTexture !== 'function'
      || (kind === 'mask' && typeof this.resources.createMaskBackupTexture !== 'function')
    ) {
      return false;
    }
    const existing = kind === 'mask' ? this.recycledMaskBackupTexture : this.recycledBackupTexture;
    if (
      existing
      && existing.width === source.width
      && existing.height === source.height
      && existing.internalFormat === source.internalFormat
      && existing.format === source.format
      && existing.type === source.type
    ) {
      if (kind === 'mask') {
        this.recycledMaskBackupSourceId = sourceId;
      } else {
        this.recycledBackupSourceId = sourceId;
      }
      return true;
    }
    const warmId = kind === 'mask' ? '__warm_mask_stroke_backup__' : '__warm_stroke_backup__';
    try {
      const accepted = glWorkAccepted(this.gl, () => this.takeTextureMemory(kind === 'mask'
        ? this.resources.createMaskBackupTexture(warmId, source.width, source.height)
        : this.resources.createLayerTexture(warmId, source.width, source.height)));
      const tex = this.resources.takeLayerTexture(warmId);
      if (!tex) return false;
      if (!accepted) {
        // A stroke would paint over pixels this texture cannot keep.
        tex.destroy();
        return false;
      }
      if (kind === 'mask') {
        this.recycledMaskBackupTexture?.destroy();
        this.recycledMaskBackupTexture = tex;
        this.recycledMaskBackupSourceId = sourceId;
      } else {
        this.recycledBackupTexture?.destroy();
        this.recycledBackupTexture = tex;
        this.recycledBackupSourceId = sourceId;
      }
      const gl = this.gl;
      const prevReadFbo = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const prevDrawFbo = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
      const readFbo = gl.createFramebuffer();
      const drawFbo = gl.createFramebuffer();
      try {
        if (readFbo && drawFbo) {
          if (prevScissor) gl.disable(gl.SCISSOR_TEST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
          gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.handle, 0);
          if (
            gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
            && gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
          ) {
            gl.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.flush();
          }
        }
      } finally {
        if (prevScissor) gl.enable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevReadFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
        if (readFbo) gl.deleteFramebuffer(readFbo);
        if (drawFbo) gl.deleteFramebuffer(drawFbo);
      }
      return true;
    } catch {
      this.resources.dispose(warmId);
      return false;
    }
  }

  /**
   * Demand-paged GPU stroke backup: adopts a recycled texture when dimensions match
   * and copies only touched 256 px tiles before each regional drawable write, so
   * pointer-down on 24–50 MP layers avoids zero-filling and copying hundreds of MBs.
   */
  beginLazyLayerBackup(sourceId: string, targetId: string): boolean {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    this.materializeLayerPreviewTexture(sourceId);
    const source = this.resources.getTexture(sourceId);
    if (!source || sourceId === targetId) {
      return false;
    }
    if (typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer !== 'function') {
      return this.stageLayerBackup(sourceId, targetId);
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    try {
      if (!existing) {
        const recycled = this.recycledBackupTexture;
        if (
          recycled
          && recycled.width === source.width
          && recycled.height === source.height
          && recycled.internalFormat === source.internalFormat
          && recycled.format === source.format
          && recycled.type === source.type
          && typeof this.resources.adoptLayerTexture === 'function'
        ) {
          this.recycledBackupTexture = null;
          this.recycledBackupSourceId = null;
          this.resources.adoptLayerTexture(targetId, recycled);
        } else {
          requireGraphicsMemory(this.gl, () => this.takeTextureMemory(this.resources.createLayerTexture(targetId, source.width, source.height)));
        }
      }
      this.lazyLayerBackups.set(targetId, createLazyBackupEntry(sourceId, 'layer', source.width, source.height));
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch (error) {
      this.lazyLayerBackups?.delete(targetId);
      if (!existing) this.disposeLayerResource(targetId);
      if (error instanceof TextureRefusedError) throw error;
      return false;
    }
  }

  /**
   * Demand-paged GPU mask stroke backup: adopts `recycledMaskBackupTexture` when
   * dimensions match and blits only touched 256 px mask tiles before each regional
   * mask write, eliminating whole-mask RGBA8 copies at pointer-down.
   */
  beginLazyMaskBackup(layerId: string, targetId: string): boolean {
    this.materializeLazyBackup(layerId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getMask(layerId);
    if (!source || layerId === targetId) {
      return false;
    }
    if (
      typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer !== 'function'
      || typeof this.resources.createMaskBackupTexture !== 'function'
    ) {
      this.copyMaskTexture(layerId, targetId);
      return Boolean(this.resources.getTexture(targetId));
    }
    const existing = this.resources.getTexture(targetId);
    if (existing && (existing.width !== source.width || existing.height !== source.height)) {
      return false;
    }
    try {
      if (!existing) {
        const recycled = this.recycledMaskBackupTexture;
        if (
          recycled
          && recycled.width === source.width
          && recycled.height === source.height
          && recycled.internalFormat === source.internalFormat
          && recycled.format === source.format
          && recycled.type === source.type
          && typeof this.resources.adoptLayerTexture === 'function'
        ) {
          this.recycledMaskBackupTexture = null;
          this.recycledMaskBackupSourceId = null;
          this.resources.adoptLayerTexture(targetId, recycled);
        } else {
          requireGraphicsMemory(this.gl, () => this.takeTextureMemory(this.resources.createMaskBackupTexture(targetId, source.width, source.height)));
        }
      }
      this.lazyLayerBackups.set(targetId, createLazyBackupEntry(layerId, 'mask', source.width, source.height));
      this.maskBackupOrigins?.set(targetId, layerId);
      this.copyMaskGeometry(layerId, targetId);
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch (error) {
      this.lazyLayerBackups?.delete(targetId);
      this.maskBackupOrigins?.delete(targetId);
      if (!existing) this.disposeLayerResource(targetId);
      if (error instanceof TextureRefusedError) throw error;
      return false;
    }
  }

  restoreLayerTexture(sourceId: string, targetId: string): boolean {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (lazy && lazy.sourceId === targetId && typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer === 'function') {
      // Materialize any sibling lazy backup referencing `targetId` (such as a
      // full-layer post-stroke `finalId`) before restoring pre-stroke tiles over `targetId`.
      if (this.lazyLayerBackups) {
        for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
          if (otherId !== sourceId && otherLazy.sourceId === targetId) {
            this.materializeLazyBackup(otherId);
          }
        }
      }
      const backup = this.resources.getTexture(sourceId);
      const destination = this.resources.getTexture(targetId);
      if (
        !backup || !destination || sourceId === targetId
        || backup.width !== destination.width || backup.height !== destination.height
      ) {
        return false;
      }
      try {
        this.blitLazyBackupTiles(backup, destination, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.dirtyTiles, 1);
        lazy.dirtyTiles.fill(0);
        this.bumpLayerSourceRevision(targetId);
        return true;
      } catch {
        return false;
      }
    }
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getTexture(sourceId);
    const destination = this.resources.getTexture(targetId);

    if (!source || !destination || sourceId === targetId
      || source.width !== destination.width || source.height !== destination.height) {
      return false;
    }

    try {
      if (!this.copyTextureChecked(source, destination)) return false;
      this.bumpLayerSourceRevision(targetId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Puts a layer back from its Undo copy, at the copy's size, together with its mask when `maskSourceId` names one. Both
   * are ready before either is let in, so a refusal leaves the layer as it was and the step can be tried again.
   */
  replaceLayerTexture(sourceId: string, targetId: string, maskSourceId?: string): void {
    // A new texture drops the layer's mask, so a size that still fits is copied in place.
    if (maskSourceId === undefined && this.restoreLayerForUndo(sourceId, targetId)) return;
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getTexture(sourceId);

    if (!source) {
      return;
    }

    const maskSource = maskSourceId === undefined ? null : this.resources.getTexture(maskSourceId);
    const mask = maskSource && this.wholeCopy(maskSource, 'mask');
    try {
      this.resources.adoptLayerTexture(targetId, this.wholeCopy(source, 'layer'));
    } catch (error) {
      mask?.destroy();
      throw error;
    }
    if (mask) this.resources.setMask(targetId, mask);
    if (mask) this.copyMaskGeometry(maskSourceId!, targetId);
    this.bumpLayerSourceRevision(targetId);
  }

  /**
   * Takes back a refused edit that had changed the layer's size: the copies become the layer and its mask, so not even a
   * full graphics card can refuse it. The copies are gone afterwards; for one that Undo still needs, use `replaceLayerTexture`.
   */
  returnLayerFromBackup(backupId: string, layerId: string, maskBackupId: string | null): void {
    if (this.disposed) return;
    this.materializeLazyBackup(backupId);
    this.materializeLazyBackupsForSource(layerId);
    const layer = this.resources.takeLayerTexture(backupId);
    if (!layer) return;
    this.resources.adoptLayerTexture(layerId, layer);
    const mask = maskBackupId && this.resources.takeLayerTexture(maskBackupId);
    if (mask) {
      this.resources.setMask(layerId, mask);
      this.copyMaskGeometry(maskBackupId, layerId);
    }
    for (const id of [backupId, maskBackupId]) if (id) this.disposeBackupResource(id);
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
  }

  applyMaskToLayer(layerId: string, layer?: Layer): void {
    this.materializeLazyBackupsForSource(layerId);
    const layerTexture = this.resources.getTexture(layerId);
    const mask = layer ? this.effectiveMask(layer) : this.resources.getMask(layerId);

    if (!layerTexture || !mask) {
      return;
    }

    const temp = this.pool.acquire(layerTexture.width, layerTexture.height);
    try {
      // The mask is deleted below, so it must be in the pixels by then.
      requireGraphicsMemory(this.gl, () => {
        temp.bind();
        this.applyMaskProgram.use();
        layerTexture.bind(0);
        mask.bind(1);
        this.applyMaskProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.applyMaskProgram.setUniform('uMask', { kind: 'sampler2D', value: 1 });
        this.quad.drawFullscreen(this.applyMaskProgram);
      });
      requireGraphicsMemory(this.gl, () => this.copyTexture(temp.texture, layerTexture));
    } finally {
      this.pool.release(temp);
    }
    this.deleteMaskResource(layerId);
    this.bumpLayerSourceRevision(layerId);
  }

  copyMaskTexture(layerId: string, targetId: string): void {
    this.materializeLazyBackupsForSource(targetId);
    const source = this.resources.getMask(layerId);

    if (!source) {
      return;
    }

    let adopted: Texture | null = null;
    const recycled = this.recycledMaskBackupTexture;
    if (
      recycled
      && !this.resources.getTexture?.(targetId)
      && recycled.width === source.width
      && recycled.height === source.height
      && recycled.internalFormat === source.internalFormat
      && recycled.format === source.format
      && recycled.type === source.type
      && typeof this.resources.adoptLayerTexture === 'function'
    ) {
      this.recycledMaskBackupTexture = null;
      this.recycledMaskBackupSourceId = null;
      adopted = this.resources.adoptLayerTexture(targetId, recycled);
    }
    this.lazyLayerBackups?.delete(targetId);
    this.maskBackupOrigins?.set(targetId, layerId);
    this.copyMaskGeometry(layerId, targetId);
    try {
      requireGraphicsMemory(this.gl, () => this.copyTexture(source, adopted ?? this.resources.createMaskBackupTexture(targetId, source.width, source.height)));
    } catch (error) {
      this.maskBackupOrigins?.delete(targetId);
      this.disposeBackupResource(targetId);
      throw error;
    }
    this.bumpLayerSourceRevision(targetId);
  }

  restoreMaskTexture(sourceId: string, layerId: string): void {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (
      lazy
      && lazy.kind === 'mask'
      && lazy.sourceId === layerId
      && typeof (this.gl as Partial<WebGL2RenderingContext>).blitFramebuffer === 'function'
    ) {
      if (this.lazyLayerBackups) {
        for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
          if (otherId !== sourceId && otherLazy.sourceId === layerId && otherLazy.kind === 'mask') {
            this.materializeLazyBackup(otherId);
          }
        }
      }
      const backup = this.resources.getTexture(sourceId);
      const destination = this.resources.getMask(layerId);
      if (backup && destination && backup.width === destination.width && backup.height === destination.height) {
        this.blitLazyBackupTiles(backup, destination, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.dirtyTiles, 1);
        lazy.dirtyTiles.fill(0);
        this.copyMaskGeometry(sourceId, layerId);
        this.bumpLayerSourceRevision(layerId);
        return;
      }
    }
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const source = this.resources.getTexture(sourceId);
    if (!source) return;
    const live = this.resources.getMask(layerId);
    if (!live || live.width !== source.width || live.height !== source.height) return this.installMaskCopy(source, sourceId, layerId);
    this.copyTexture(source, live);
    this.copyMaskGeometry(sourceId, layerId);
    this.bumpLayerSourceRevision(layerId);
  }

  replaceMaskTexture(sourceId: string, layerId: string): void {
    this.materializeLazyBackup(sourceId);
    this.materializeLazyBackupsForSource(layerId, 'mask');
    const source = this.resources.getTexture(sourceId);
    if (source) this.installMaskCopy(source, sourceId, layerId);
  }

  private installMaskCopy(source: Texture, sourceId: string, layerId: string): void {
    const mask = this.wholeCopy(source, 'mask');
    try {
      // A mask lives beside its layer's texture. A group or adjustment layer that came back from Delete layer without a
      // mask has none, and its mask would otherwise be lost to an earlier Undo.
      if (!this.resources.getTexture(layerId)) {
        this.resources.adoptLayerTexture(layerId, makeWholeTexture(this.gl, (keep) =>
          this.takeTextureMemory(keep(newLayerPixels(this.gl, this.formats, source.width, source.height)))));
      }
    } catch (error) {
      mask.destroy();
      throw error;
    }
    this.resources.setMask(layerId, mask);
    this.copyMaskGeometry(sourceId, layerId);
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
  }

  /**
   * The paint write mask for the current channel selection.
   *
   * A MASK is edited as a single-component drawable, and the alpha channel view is an inspection
   * rather than a paint target, so both keep the ordinary all-ones mask — restricting them would
   * make the brush silently do nothing. Quick Mask routes strokes to a mask drawable and lands
   * here too.
   */
  private paintChannelWrite(kind: DrawableKind): [number, number, number, number] {
    return kind === 'mask' ? [1, 1, 1, 1] : channelWriteMask(this.channelTarget);
  }

  private paintKeepsAlpha(kind: DrawableKind): boolean {
    return kind === 'layer' && this.channelTarget.keepAlpha === true;
  }

  private setPaintCoverageUniforms(
    kind: DrawableKind,
    erase: boolean,
    effect?: PaintCoverageEffect,
    program: Program = this.paintCoverageProgram,
  ): void {
    const mode = effect?.type === 'dodge-burn' ? 3 : effect?.type === 'sponge' ? 4 : kind === 'mask' ? 2 : erase ? 1 : 0;
    const transferRange = effect?.type === 'dodge-burn'
      ? effect.range === 'shadows' ? 0 : effect.range === 'midtones' ? 1 : 2
      : 1;
    program.setUniform('uMode', { kind: 'int', value: mode });
    program.setUniform('uExposure', effect?.type === 'dodge-burn' ? effect.exposure : 0);
    program.setUniform('uTransferRange', { kind: 'int', value: transferRange });
    program.setUniform('uSpongeMode', { kind: 'int', value: effect?.type === 'sponge' && effect.mode === 'desaturate' ? 1 : 0 });
    program.setUniform('uSpongeRate', effect?.type === 'sponge' ? effect.rate : 0);
    program.setUniform('uChannelWrite', this.paintChannelWrite(kind));
    program.setUniform('uKeepAlpha', { kind: 'int', value: this.paintKeepsAlpha(kind) ? 1 : 0 });
  }

  applyCoverageToDrawable(
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase = false,
    blendMode: BlendMode = 'normal',
    effect?: PaintCoverageEffect,
  ): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    const destination = this.drawableTexture(layerId, kind);

    if (!destination || destination.width !== width || destination.height !== height) {
      return;
    }

    const coverageTexture = makeWholeTexture(this.gl, (keep) => (
      keep(this.createRgba8Texture(width, height)).uploadPixels(coverage, this.gl.RGBA, this.gl.UNSIGNED_BYTE)
    ));

    const temp = this.pool.acquire(width, height);
    temp.bind();
    this.paintCoverageProgram.use();
    destination.bind(0);
    coverageTexture.bind(1);
    this.paintCoverageProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.paintCoverageProgram.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
    this.paintCoverageProgram.setUniform('uCoverageOrigin', [0, 0]);
    this.paintCoverageProgram.setUniform('uSolidCoverage', { kind: 'int', value: 0 });
    this.paintCoverageProgram.setUniform('uColor', color);
    this.paintCoverageProgram.setUniform('uOpacity', opacity);
    this.setPaintCoverageUniforms(kind, erase, effect);
    this.paintCoverageProgram.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
    this.quad.drawFullscreen(this.paintCoverageProgram);
    this.copyTexture(temp.texture, destination);
    this.pool.release(temp);
    coverageTexture.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * Dirty-rect variant of {@link applyCoverageToDrawable}. Recomposites only the stroke's
   * `rect` (in source pixel space) directly from the pre-stroke `backupId` snapshot, using a
   * scissored draw so texels outside the rect keep their existing (pre-stroke) values. The
   * caller therefore does NOT restore the drawable first — reading the backup as the paint
   * source both restores and re-applies the accumulated coverage in a single pass. `coverage`
   * holds only the `rect.w * rect.h` sub-region bytes and is uploaded via texSubImage2D into a
   * reused per-stroke coverage texture. Selection masking is already baked into the coverage
   * values (see brush stampDab), so no additional selection handling is required here.
   */
  applyCoverageRegionToDrawable(
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    coverage: Uint8Array,
    color: readonly [number, number, number, number],
    opacity: number,
    erase = false,
    blendMode: BlendMode = 'normal',
    effect?: PaintCoverageEffect,
  ): void {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.drawableTexture(layerId, kind);
    const backup = this.resources.getTexture(backupId);

    if (!destination || !backup || destination.width !== width || destination.height !== height) {
      return;
    }

    // Clamp the rect defensively; a degenerate rect means nothing to composite.
    const rx = Math.max(0, Math.min(rect.x, width - 1));
    const ry = Math.max(0, Math.min(rect.y, height - 1));
    const rw = Math.max(0, Math.min(rect.w, width - rx));
    const rh = Math.max(0, Math.min(rect.h, height - ry));

    if (rw <= 0 || rh <= 0 || coverage.length < rw * rh * 4) {
      return;
    }
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });

    let coverageTexture = this.coverageStrokeTexture;

    if (!coverageTexture || coverageTexture.width !== width || coverageTexture.height !== height) {
      // Let go of first, and kept only once the graphics card has given it: a refused one would draw nothing, unsaid.
      coverageTexture?.destroy();
      this.coverageStrokeTexture = null;
      coverageTexture = makeWholeTexture(this.gl, (keep) => { keep(this.createRgba8Texture(width, height)); });
      this.coverageStrokeTexture = coverageTexture;
    }
    this.coverageStrokeLayerId = layerId;

    coverageTexture.uploadSubPixels(rx, ry, rw, rh, coverage, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    // The paint shader samples coverage flipped vertically (1.0 - vUv.y), so source row `ry`
    // lands at framebuffer rows measured from the top → scissor origin (bottom-left) flips Y.
    const scissorY = height - (ry + rh);

    this.withGlState(() => {
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        this.paintCoverageProgram.use();
        backup.bind(0);
        coverageTexture.bind(1);
        this.paintCoverageProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.paintCoverageProgram.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        this.paintCoverageProgram.setUniform('uCoverageOrigin', [0, 0]);
        this.paintCoverageProgram.setUniform('uSolidCoverage', { kind: 'int', value: 0 });
        this.paintCoverageProgram.setUniform('uColor', color);
        this.paintCoverageProgram.setUniform('uOpacity', opacity);
        this.setPaintCoverageUniforms(kind, erase, effect);
        this.paintCoverageProgram.setUniform('uBlendMode', { kind: 'int', value: paintBlendModeIndex(blendMode) });
        this.quad.drawFullscreen(this.paintCoverageProgram);
      } finally {
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
  }

  /** A one-shot fill or erase samples a compact source-space mask or solid coverage. */
  applySelectionCoverageToDrawable(
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    coverage: Uint8Array | null,
    color: readonly [number, number, number, number],
    erase: boolean,
    opacity = 1,
  ): boolean {
    if (kind === 'layer') this.materializeLayerPreviewTexture(layerId);
    const destination = this.drawableTexture(layerId, kind);
    const backup = this.resources.getTexture(backupId);
    if (!destination || !backup || destination.width !== width || destination.height !== height
      || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
      || rect.x + rect.w > width || rect.y + rect.h > height
      || (coverage && coverage.length !== rect.w * rect.h)) {
      return false;
    }
    this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, rect);

    const gl = this.gl;
    const program = this.paintCoverageProgram;
    this.withGlState(() => {
      const target = new Framebuffer(gl, destination);
      let coverageTexture: Texture | null = null;
      let maskTemp: Framebuffer | null = null;
      try {
        if (coverage) {
          const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          try {
            coverageTexture = makeWholeTexture(gl, (keep) => keep(new Texture(gl, {
              width: rect.w, height: rect.h, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE,
            })).uploadPixels(coverage));
          } finally {
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
          }
        }
        // Mask edits round through the compositor's working format before
        // reaching the RGBA8 mask. Keep both rounding steps.
        if (kind === 'mask') maskTemp = this.pool.acquire(width, height);
        (maskTemp ?? target).bind();
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect.x, height - rect.y - rect.h, rect.w, rect.h);
        program.use();
        backup.bind(0);
        (coverageTexture ?? backup).bind(1);
        program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        program.setUniform('uCoverage', { kind: 'sampler2D', value: 1 });
        program.setUniform('uCoverageOrigin', [rect.x, rect.y]);
        program.setUniform('uSolidCoverage', { kind: 'int', value: coverage ? 0 : 1 });
        program.setUniform('uColor', color);
        program.setUniform('uOpacity', opacity);
        this.setPaintCoverageUniforms(kind, erase);
        program.setUniform('uBlendMode', { kind: 'int', value: 0 });
        this.quad.drawFullscreen(program);
        if (maskTemp) {
          target.bind();
          this.copyProgram.use();
          maskTemp.texture.bind(0);
          this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          this.quad.drawFullscreen(this.copyProgram);
        }
      } finally {
        target.destroy();
        coverageTexture?.destroy();
        if (maskTemp) this.pool.release(maskTemp);
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, rect);
    return true;
  }

  beginSelectionEditDifference(
    layerId: string,
    kind: DrawableKind,
    backupId: string,
    rect: { x: number; y: number; w: number; h: number },
  ): PendingDrawableDifference | null {
    const before = this.resources.getTexture(backupId);
    const after = this.drawableTexture(layerId, kind);
    if (!before || !after || this.isContextLost()) return null;
    this.ensureLazyBackupForRead(backupId, [{ x: rect.x, y: rect.y, width: rect.w, height: rect.h }]);
    try {
      return this.withGlState(() =>
        beginDrawableDifference(this.gl, this.quad, this.drawableDifferenceProgram, before, after, rect));
    } catch {
      return null;
    }
  }

  applyImageToDrawable(
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    pixels: Uint8Array,
    opacity: number,
    replace = false,
    paintEncoding: PaintImageEncoding = 'linear',
  ): void {
    if (replace && this.paintKeepsAlpha(kind)) {
      this.applyImageRegionToDrawable(layerId, kind, layerId, width, height, { x: 0, y: 0, w: width, h: height }, pixels, opacity, true);
      return;
    }
    this.materializeLazyBackupsForSource(layerId, kind);
    const destination = this.drawableTexture(layerId, kind);

    if (!destination || destination.width !== width || destination.height !== height) {
      return;
    }

    const paintTexture = this.createRgba8Texture(width, height);
    paintTexture.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    const temp = this.pool.acquire(width, height);
    temp.bind();
    const program = replace ? this.replaceImageProgram : this.paintImageProgram;
    program.use();
    if (replace) {
      paintTexture.bind(0);
      program.setUniform('uPaint', { kind: 'sampler2D', value: 0 });
      program.setUniform('uPaintOriginX', { kind: 'int', value: 0 });
      program.setUniform('uPaintOriginY', { kind: 'int', value: 0 });
      program.setUniform('uTargetHeight', { kind: 'int', value: height });
      program.setUniform('uKeepAlpha', { kind: 'int', value: 0 });
    } else {
      destination.bind(0);
      paintTexture.bind(1);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uPaint', { kind: 'sampler2D', value: 1 });
      program.setUniform('uPaintOriginX', { kind: 'int', value: 0 });
      program.setUniform('uPaintOriginY', { kind: 'int', value: 0 });
      program.setUniform('uOpacity', opacity);
      program.setUniform('uMode', { kind: 'int', value: kind === 'mask' ? 2 : paintEncoding === 'srgb' ? 1 : 0 });
      program.setUniform('uKeepAlpha', { kind: 'int', value: this.paintKeepsAlpha(kind) ? 1 : 0 });
    }
    this.quad.drawFullscreen(program);
    this.copyTexture(temp.texture, destination);
    this.pool.release(temp);
    paintTexture.destroy();
    this.bumpLayerSourceRevision(layerId);
  }

  /**
   * The Gradient tool's fill, evaluated per fragment instead of uploaded as a
   * drawable-sized RGBA8 buffer. `selection` is given only when the drawable
   * maps to the document by translation alone. False means nothing was
   * written and the caller keeps the CPU fill.
   */
  applyGradientToDrawable(
    layerId: string,
    kind: DrawableKind,
    width: number,
    height: number,
    spec: GradientFillSpec,
    opacity: number,
    selection: { readonly selection: NonNullable<Document['selection']>; readonly shiftX: number; readonly shiftY: number } | null,
  ): boolean {
    if (this.disposed || this.isContextLost() || spec.stopCount < 2 || spec.stopCount > GRADIENT_FILL_MAX_STOPS) return false;
    this.materializeLazyBackupsForSource(layerId, kind);
    const destination = this.drawableTexture(layerId, kind);
    if (!destination || destination.width !== width || destination.height !== height) return false;
    const selectionTexture = selection ? this.selectionTextureFor(selection.selection) : null;
    if (selection && !selectionTexture) return false;
    const programs = this.gradientFill ??= new GradientFillPrograms(this.gl, fullscreenVertexShader);
    const temp = this.pool.acquire(width, height);
    try {
      temp.bind();
      programs.draw(this.quad, destination, spec, opacity, kind === 'mask',
        selection && selectionTexture ? { texture: selectionTexture, shiftX: selection.shiftX, shiftY: selection.shiftY } : null,
        this.paintKeepsAlpha(kind));
      this.copyTexture(temp.texture, destination);
    } finally {
      this.pool.release(temp);
    }
    this.bumpLayerSourceRevision(layerId);
    return true;
  }

  /**
   * Dirty-rect variant of {@link applyImageToDrawable}, and the prerequisite for
   * byte-bounded undo on the image-buffer tools (blur/sharpen, smudge, region
   * fills). The fullscreen variant rewrites **every** texel of an RGBA16F layer
   * from an 8-bit buffer, so a stroke that touched 300 px silently requantised
   * the rest of the layer; a tile-diff undo would then leave those out-of-stroke
   * texels 8-bit forever. Scissoring the draw to `rect` means texels outside it
   * are never written at all, which is both the fidelity fix and what makes the
   * tile pair a complete description of the edit.
   *
   * `pixels` holds only the `rect.w * rect.h * 4` sub-region bytes and is
   * uploaded via texSubImage2D into a reused per-gesture paint texture. Like
   * {@link applyCoverageRegionToDrawable}, the shader samples the caller's
   * pre-gesture `sourceId` snapshot rather than the destination, so there is no
   * read/write feedback on the live texture and the caller does not restore
   * first. A missing/mismatched source or rect is a no-op: callers keep their
   * full-drawable fallback.
   */
  applyImageRegionToDrawable(
    layerId: string,
    kind: DrawableKind,
    sourceId: string,
    width: number,
    height: number,
    rect: { x: number; y: number; w: number; h: number },
    pixels: Uint8Array,
    opacity: number,
    replace = false,
    paintEncoding: PaintImageEncoding = 'linear',
  ): boolean {
    if (kind === 'layer') {
      this.materializeLayerPreviewTexture(layerId);
    }
    const destination = this.drawableTexture(layerId, kind);
    const source = replace ? null : this.resources.getTexture(sourceId);

    if (!destination || destination.width !== width || destination.height !== height
      || (!replace && (!source || source.width !== width || source.height !== height))) {
      return false;
    }

    // Region edits are checked transactions: silently clamping malformed
    // geometry could mutate a different rectangle than the readback/history
    // witness. Refuse it before allocating, binding, or writing anything.
    if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(rect.w) || !Number.isFinite(rect.h)
      || !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.w) || !Number.isInteger(rect.h)
      || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
      || rect.x + rect.w > width || rect.y + rect.h > height
      || pixels.byteLength !== rect.w * rect.h * 4) {
      return false;
    }
    const { x: rx, y: ry, w: rw, h: rh } = rect;
    this.ensureLazyBackupBeforeRegionWrite(sourceId, layerId, kind, { x: rx, y: ry, w: rw, h: rh });

    let paintTexture = this.imageRegionTexture;
    this.imageRegionLayerId = layerId;
    const allocW = Math.min(width, Math.max(rw, Math.ceil(rw / 256) * 256));
    const allocH = Math.min(height, Math.max(rh, Math.ceil(rh / 256) * 256));

    if (
      !paintTexture
      || paintTexture.width < rw
      || paintTexture.height < rh
      || paintTexture.width > width
      || paintTexture.height > height
    ) {
      const nextW = Math.min(width, Math.max(allocW, Math.min(width, paintTexture?.width ?? 0)));
      const nextH = Math.min(height, Math.max(allocH, Math.min(height, paintTexture?.height ?? 0)));
      // As for a stroke's coverage: a refused texture is never kept.
      paintTexture?.destroy();
      this.imageRegionTexture = null;
      paintTexture = makeWholeTexture(this.gl, (keep) => { keep(this.createRgba8Texture(nextW, nextH)); });
      this.imageRegionTexture = paintTexture;
    }

    paintTexture.uploadSubPixels(0, 0, rw, rh, pixels.subarray(0, rw * rh * 4), this.gl.RGBA, this.gl.UNSIGNED_BYTE);

    // Top-left row `ry` lands at framebuffer rows measured from the top, so the
    // bottom-left scissor origin flips Y.
    const scissorY = height - (ry + rh);
    const keepsAlpha = this.paintKeepsAlpha(kind);

    this.withGlState(() => {
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.gl.enable(this.gl.SCISSOR_TEST);
        this.gl.scissor(rx, scissorY, rw, rh);
        const program = replace ? this.replaceImageProgram : this.paintImageProgram;
        program.use();
        program.setUniform('uKeepAlpha', { kind: 'int', value: keepsAlpha ? 1 : 0 });
        // Replacing reads nothing of the layer it draws on, so the old alpha is kept by not writing any.
        if (replace && keepsAlpha) this.gl.colorMask(true, true, true, false);
        if (replace) {
          paintTexture.bind(0);
          program.setUniform('uPaint', { kind: 'sampler2D', value: 0 });
          program.setUniform('uPaintOriginX', { kind: 'int', value: rx });
          program.setUniform('uPaintOriginY', { kind: 'int', value: ry });
          program.setUniform('uTargetHeight', { kind: 'int', value: height });
        } else {
          source!.bind(0);
          paintTexture.bind(1);
          program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          program.setUniform('uPaint', { kind: 'sampler2D', value: 1 });
          program.setUniform('uPaintOriginX', { kind: 'int', value: rx });
          program.setUniform('uPaintOriginY', { kind: 'int', value: ry });
          program.setUniform('uOpacity', opacity);
          program.setUniform('uMode', { kind: 'int', value: kind === 'mask' ? 2 : paintEncoding === 'srgb' ? 1 : 0 });
        }
        this.quad.drawFullscreen(program);
      } finally {
        if (replace && keepsAlpha) this.gl.colorMask(true, true, true, true);
        target.destroy();
      }
    });
    this.bumpLayerSourceRevisionRegion(layerId, kind, { x: rx, y: ry, w: rw, h: rh });
    return true;
  }

  /**
   * GPU brush and Clone dab evaluation is fetched the first time a paint tool is
   * chosen or hovers the canvas. Until it has arrived `gpuPaintReady` is false
   * and strokes take the CPU coverage path, so no stroke waits for the download.
   * A failed fetch is forgotten, so the next paint gesture retries it.
   */
  loadGpuPaint(): Promise<boolean> {
    return this.gpuPaintLoading ??= import('./gpuPaint').then((module) => {
      loadedGpuPaintModule = module;
      const evaluator = this.gpuPaintEvaluator();
      // Best effort: a refused link here is retried by the first GPU stroke.
      // Issued only: the driver links in parallel and the first stroke settles what it draws with.
      try { deferProgramLinks(() => evaluator?.ensurePrograms()); } catch { /* compiled on first use instead */ }
      return evaluator !== null;
    }, () => {
      this.gpuPaintLoading = null;
      return false;
    });
  }

  /** Whether a stroke that starts now can evaluate its dabs on the GPU. */
  get gpuPaintReady(): boolean {
    return this.gpuPaintEvaluator() !== null;
  }

  private gpuPaintEvaluator(): GpuPaintEvaluator | null {
    if (!this.gpuPaint && loadedGpuPaintModule && !this.disposed && !this.isContextLost()) {
      this.gpuPaint = new loadedGpuPaintModule.GpuPaintEvaluator({
        gl: this.gl,
        caps: this.caps,
        formats: this.formats,
        quad: this.quad,
        unavailable: () => this.disposed || this.isContextLost(),
        withGlState: (operation) => this.withGlState(operation),
        sourceTexture: (id) => this.resources.getTexture(id),
        drawableTexture: (layerId, kind) => this.drawableTexture(layerId, kind),
        materializeLayerPreviewTexture: (layerId) => this.materializeLayerPreviewTexture(layerId),
        ensureLazyBackupBeforeRegionWrite: (backupId, layerId, kind, writeRect, extraReadRect) =>
          this.ensureLazyBackupBeforeRegionWrite(backupId, layerId, kind, writeRect, extraReadRect),
        setPaintCoverageUniforms: (kind, erase, effect, program) => this.setPaintCoverageUniforms(kind, erase, effect, program),
        paintChannelWrite: (kind) => this.paintChannelWrite(kind),
        paintKeepsAlpha: (kind) => this.paintKeepsAlpha(kind),
        bumpLayerSourceRevisionRegion: (layerId, kind, rect) => this.bumpLayerSourceRevisionRegion(layerId, kind, rect),
        mergedSampleTexture: (document) => this.directSingleLayerSampleTexture(document) ?? this.composite(document).texture,
        captureMergedWitness: (document) => this.captureCompositeReadbackWitness(document),
        mergedWitnessMatches: (witness, document) => this.compositeReadbackWitnessMatches(witness, document),
        copyTexture: (source, destination) => this.copyTexture(source, destination),
        selectionTexture: (selection) => this.selectionTextureFor(selection),
      });
    }
    return this.gpuPaint;
  }

  /**
   * GPU-only pre-gesture composite snapshot for Clone Stamp when `Sample Merged`
   * is enabled, avoiding a synchronous document-sized CPU readback on pointer-down.
   */
  stageCloneMergedSource(document: Document): boolean {
    return this.gpuPaintEvaluator()?.stageCloneMergedSource(document) ?? false;
  }

  /**
   * Evaluates batched analytic brush dabs into a windowed float16 coverage FBO and
   * composites the dirty rectangle from `backupId` into the drawable without CPU
   * coverage rasterization or RGBA8 byte uploads. False when the evaluator has not
   * loaded or cannot draw; the caller then rasterizes the stroke on the CPU.
   */
  applyGpuBrushDabsToDrawable(...args: Parameters<GpuPaintEvaluator['applyBrushDabs']>): boolean {
    return this.gpuPaintEvaluator()?.applyBrushDabs(...args) ?? false;
  }

  /**
   * Evaluates batched analytic Clone Stamp dabs on the GPU and composites linear-light
   * texels directly from `backupId` (active layer) or the staged merged source
   * (Sample Merged) over the stroke's dirty rectangle.
   */
  applyGpuCloneDabsToDrawable(...args: Parameters<GpuPaintEvaluator['applyCloneDabs']>): boolean {
    return this.gpuPaintEvaluator()?.applyCloneDabs(...args) ?? false;
  }

  /**
   * Keeps Clone's source fixed on the GPU while CPU sampling follows only the stroke footprint.
   * `reuseStagedMerged` shares the texture `stageCloneMergedSource` just filled instead of
   * compositing and copying the document a second time; that slot is rewritten only by the
   * next Clone press, after this gesture has retired its source.
   */
  createRasterStrokeSource(document: Document, layer: Layer, sampleMerged: boolean, backupId: string, reuseStagedMerged = false): {
    width: number;
    height: number;
    readRegion: (rect: { x: number; y: number; w: number; h: number }) => ReadbackPixels | null;
    dispose: () => void;
  } {
    const staged = sampleMerged && reuseStagedMerged ? this.gpuPaint?.stagedCloneMergedSource ?? null : null;
    const shared = staged && staged.width === document.width && staged.height === document.height ? staged : null;
    const source = shared ?? (sampleMerged ? this.composite(document).texture : this.resources.getTexture(backupId));
    if (!source) throw new Error('Clone source is unavailable.');
    const { width, height } = source;
    const owned = sampleMerged && !shared;
    const retained = owned ? new Texture(this.gl, {
      width, height, internalFormat: this.formats.internalFormat, format: this.formats.format,
      type: this.formats.type, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
    }) : source;
    try {
      if (owned) this.copyTexture(source, retained);
    } catch (error) {
      retained.destroy();
      throw error;
    }
    let disposed = false;
    return {
      width, height,
      readRegion: (rect) => {
        if (disposed) throw new Error('Clone source has been retired.');
        // A demand-paged backup holds only the tiles the stroke has reached so far.
        if (!sampleMerged) this.ensureLazyBackupForRead(backupId, [{ x: rect.x, y: rect.y, width: rect.w, height: rect.h }]);
        return this.readback.readTextureRegionSrgb(retained, width, height, rect);
      },
      dispose: () => {
        if (!disposed && owned) retained.destroy();
        disposed = true;
      },
    };
  }

  /**
   * The box of a raster layer's pixels with any opacity, in top-left source pixels, or null when it is empty or was
   * never measured. Measured on first ask and kept until the layer's pixels change. A layer put aside with its tab
   * answers with its last box: the options row and the canvas marks ask while they draw, where a throw ends the editor.
   */
  readLayerPixelBounds(layer: Layer): RegionRect | null {
    if (this.disposed || layer.type !== 'raster') return null;
    const revision = this.getSourceRevision(layer.id);
    const known = this.pixelBounds.get(layer.id);
    if (this.resources.isLayerResourcePaged(layer.id)) return known?.revision === revision ? known.box : null;
    const texture = this.resources.getTexture(layer.id);
    const { w, h } = layerSourceSize(layer);
    if (!texture || texture.width !== w || texture.height !== h) return null;
    if (known?.texture === texture && known.revision === revision && known.generation === texture.storageMutationGeneration) return known.box;
    if (this.isContextLost()) return null;
    const read = this.withGlState(() => this.withScissorDisabled(() => this.layerStyles.readVisibleBounds(texture)));
    if (!glBatchClean(this.gl)) return null;
    // Texture rows run bottom up.
    const box = read && read[2] <= w && read[3] <= h
      ? { x: read[0], y: h - read[3], w: read[2] - read[0], h: read[3] - read[1] } : null;
    this.pixelBounds.set(layer.id, { texture, revision, generation: texture.storageMutationGeneration, box });
    return box;
  }

  /**
   * The strongest opacity, 0 to 1, of a raster layer's pixels under its mask within `reach` of a top-left source point;
   * of the mask alone for a group or with `maskOnly`. Null when not resident.
   */
  readLayerAlphaNear(layer: Layer, point: { readonly x: number; readonly y: number }, reach: number, maskOnly = layer.type !== 'raster'): number | null {
    if (this.disposed || this.isContextLost() || this.resources.isLayerResourcePaged(layer.id)) return null;
    const texture = maskOnly ? null : this.resources.getTexture(layer.id);
    if (!texture && !maskOnly) return null;
    const mask = layerMaskInEffect(layer) ? this.withGlState(() => this.withScissorDisabled(() => this.effectiveMask(layer))) : null;
    const revision = this.getSourceRevision(layer.id);
    const sources: CoverageSource[] = [];
    if (texture) sources.push({ texture, mask: false, stamp: `${revision}|${texture.storageMutationGeneration}` });
    if (mask) sources.push({ texture: mask, mask: true,
      stamp: `${layer.id}|${revision}|${mask.storageMutationGeneration}|${this.resources.getMaskGeneration(layer.id)}|${this.processedMasks.get(layer.id)?.key ?? ''}` });
    return sources.length > 0 ? this.coveragePatches.strongestNear(sources, layerSourceSize(layer), point, reach) : null;
  }

  readLayerPixelsSrgb(layer: Layer): ReadbackPixels | null {
    if (layer.type !== 'raster') {
      return null;
    }

    const texture = this.resources.getTexture(layer.id);

    if (!texture) {
      return null;
    }

    const sourceSize = layerSourceSize(layer);
    return this.readTextureSrgb(texture, sourceSize.w, sourceSize.h, false);
  }

  /**
   * Downsampled sRGB readback of a raster layer for interactive dialog previews.
   * Uses linear texture filtering on the GPU so sampling a 24–50 MP layer at
   * <= 640 px reads back under 1 MB in a couple of milliseconds.
   */
  readLayerSampleSrgb(
    layer: Layer,
    maxEdge = 640,
  ): { pixels: ReadbackPixels; sourceWidth: number; sourceHeight: number } | null {
    if (this.disposed || this.isContextLost() || layer.type !== 'raster') {
      return null;
    }
    const texture = this.resources.getTexture(layer.id);
    if (!texture) {
      return null;
    }
    const sourceSize = layerSourceSize(layer);
    const sourceWidth = sourceSize.w;
    const sourceHeight = sourceSize.h;
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      return null;
    }
    const clampedEdge = Math.max(1, Math.min(Math.floor(maxEdge), Math.max(sourceWidth, sourceHeight)));
    const scale = Math.min(1, clampedEdge / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    if (width === texture.width && height === texture.height) {
      return {
        pixels: this.readTextureSrgb(texture, width, height, false),
        sourceWidth,
        sourceHeight,
      };
    }
    return { pixels: this.readShrunkTextureSrgb(texture, width, height), sourceWidth, sourceHeight };
  }

  /**
   * One bilinear sample per pixel, read back in sRGB, as filter previews and scopes always took it, except that a
   * clear neighbour is weighted out (`CoverageTap`) so a cut-out shows no dark rim. The tap lands in a float target
   * and is read 1:1, so an opaque image reads exactly the old bytes. Without float targets the old read stays.
   */
  private readShrunkTextureSrgb(texture: Texture, width: number, height: number, averaged = false): ReadbackPixels {
    const shrunk = averaged ? this.averageDown(texture, width, height) : null;
    if (shrunk) {
      try { return this.readTextureSrgb(shrunk.texture, width, height, false); } finally { shrunk.destroy(); }
    }
    if (!this.caps?.colorBufferFloat) {
      try {
        texture.setFilter(this.gl.LINEAR);
        return this.readTextureSrgb(texture, width, height, false);
      } finally {
        texture.setFilter(this.gl.NEAREST);
      }
    }
    const tapped = Framebuffer.create(this.gl, {
      width, height, internalFormat: this.gl.RGBA32F, format: this.gl.RGBA, type: this.gl.FLOAT, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      this.withGlState(() => this.withScissorDisabled(() => {
        texture.setFilter(this.gl.LINEAR);
        try {
          (this.coverageTap ??= new CoverageTap(this.gl, this.quad)).draw(texture, tapped.texture, null);
        } finally {
          texture.setFilter(this.gl.NEAREST);
        }
      }));
      // The tap sampled each row exactly as the old read did, so undo the 1:1 read's own row flip.
      const read = this.readTextureSrgb(tapped.texture, width, height, false);
      return { ...read, data: this.flipRgbaRows(read.data, width, height) };
    } finally {
      tapped.destroy();
    }
  }

  /** The texture as the canvas shows it zoomed out, in a target the caller destroys; null when it would not get smaller. */
  private averageDown(texture: Texture, width: number, height: number): Framebuffer | null {
    if (!this.caps?.colorBufferFloat || (width >= texture.width && height >= texture.height)) return null;
    const target = Framebuffer.create(this.gl, {
      width, height, internalFormat: this.formats.internalFormat, format: this.gl.RGBA, type: this.formats.type, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      this.withGlState(() => this.withScissorDisabled(() => {
        (this.draftDownsampler ??= new DraftDownsampler(this.gl, this.quad)).draw(texture, target.texture, true);
      }));
      return target;
    } catch (error) {
      target.destroy();
      throw error;
    }
  }

  async readLayerPixelsSrgbAsync(layer: Layer, signal?: AbortSignal): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || layer.type !== 'raster') {
      return null;
    }

    const texture = this.resources.getTexture(layer.id);

    if (!texture) {
      return null;
    }

    const sourceSize = layerSourceSize(layer);
    return this.trackTransientGpuOp(() => this.readback.readTextureSrgbAsync(texture, sourceSize.w, sourceSize.h, false, signal));
  }

  /**
   * A raster layer's own stored values: linear binary16 RGBA, rows top down, with nothing rounded to 8 bits.
   * Null when the layer has no texture at its source size, or the context stores layers in 8 bits.
   */
  readLayerHalfPixels(layer: Layer): HalfLayerPixels | null {
    const source = this.halfLayerSource(layer);
    return source && this.withGlState(() => ({
      width: source.w, height: source.h, data: readHalfColorTopDown(this.gl, source.texture, { x: 0, y: 0, w: source.w, h: source.h }),
    }));
  }

  /** As {@link readLayerHalfPixels}, for the whole layer or one top-left rectangle of it, without blocking the page. */
  async readLayerHalfPixelsAsync(layer: Layer, rect?: { x: number; y: number; w: number; h: number }): Promise<HalfLayerPixels | null> {
    const source = this.halfLayerSource(layer);
    if (!source) return null;
    const area = rect ?? { x: 0, y: 0, w: source.w, h: source.h };
    if (area.x < 0 || area.y < 0 || area.w <= 0 || area.h <= 0 || area.x + area.w > source.w || area.y + area.h > source.h) return null;
    return this.trackTransientGpuOp(async () => ({
      width: area.w, height: area.h, data: await readHalfColorTopDownAsync(this.gl, source.texture, area),
    }));
  }

  /**
   * As {@link readLayerHalfPixelsAsync} for the whole layer, with every strip handed to the graphics card before this
   * returns: painting on, or freeing the layer, cannot change what is read.
   */
  async readLayerHalfPixelsAtOnce(layer: Layer): Promise<HalfLayerPixels | null> {
    const source = this.halfLayerSource(layer);
    if (!source) return null;
    // Without the texture's change counter the read never pauses between strips, and a later stroke does not refuse it.
    const { handle, width, height, internalFormat, format, type } = source.texture;
    const texture = { handle, width, height, internalFormat, format, type };
    return this.trackTransientGpuOp(async () => ({
      width, height, data: await readHalfColorTopDownAsync(this.gl, texture, { x: 0, y: 0, w: width, h: height }),
    }));
  }

  private halfLayerSource(layer: Layer): { texture: Texture; w: number; h: number } | null {
    if (this.disposed || this.isContextLost() || layer.type !== 'raster') return null;
    const texture = this.resources.getTexture(layer.id);
    const { w, h } = layerSourceSize(layer);
    return texture && texture.width === w && texture.height === h && texture.internalFormat === this.gl.RGBA16F ? { texture, w, h } : null;
  }

  readLayerSelectionPixelsAsync(layer: Layer, alpha: boolean, signal: AbortSignal, canRead?: () => boolean) {
    return this.trackTransientGpuOp(() => this.readback.readLayerSelectionPixelsAsync(() => {
      if (this.disposed || this.isContextLost() || layer.type !== 'raster' || canRead?.() === false) return null;
      const texture = this.resources.getTexture(layer.id);
      const size = layerSourceSize(layer);
      return texture?.width === size.w && texture.height === size.h ? texture : null;
    }, alpha, signal));
  }

  async readLayerRegionPixelsSrgbAsync(
    layer: Layer,
    rect: { x: number; y: number; w: number; h: number },
  ): Promise<ReadbackPixels | null> {
    if (this.disposed || this.isContextLost() || layer.type !== 'raster') return null;
    const texture = this.resources.getTexture(layer.id);
    const size = layerSourceSize(layer);
    return texture ? this.trackTransientGpuOp(() => this.readback.readTextureRegionSrgbAsync(texture, size.w, size.h, rect)) : null;
  }

  /**
   * Bounded top-left drawable readback for checked regional raster tools.
   * This refuses transformed quadrilateral layers: a source-space rectangle
   * cannot be truthfully represented by the reviewed document-space gesture
   * without a homography-aware sampling contract.
   */
  readLayerRegionPixelsSrgb(
    layer: Layer,
    rect: { x: number; y: number; w: number; h: number },
  ): ReadbackPixels | null {
    if (layer.type !== 'raster' || layer.quad) {
      return null;
    }
    const texture = this.resources.getTexture(layer.id);
    const sourceSize = layerSourceSize(layer);
    return texture
      ? this.readback.readTextureRegionSrgb(texture, sourceSize.w, sourceSize.h, rect, false)
      : null;
  }

  /**
   * Fixed, local-only GPU primitive for a reviewed Regional Blur. The caller
   * owns all authority/lease checks; this method deliberately exposes neither
   * a variable sigma nor arbitrary effect plumbing.
   */
  regionalGaussianBlurReviewedMask(layer: Layer, alpha8: Uint8Array, documentWidth: number, documentHeight: number, invertStoredMask = false): ReadbackPixels | null {
    if (layer.type !== 'raster' || !Number.isSafeInteger(documentWidth) || !Number.isSafeInteger(documentHeight)
      || documentWidth <= 0 || documentHeight <= 0 || documentWidth * documentHeight > 16_777_216
      || alpha8.length !== documentWidth * documentHeight) {
      return null;
    }
    const source = this.resources.getTexture(layer.id);
    const sourceSize = layerSourceSize(layer);
    if (!source || source.width !== sourceSize.w || source.height !== sourceSize.h) return null;

    const reviewedMask = new Texture(this.gl, {
      width: documentWidth,
      height: documentHeight,
      internalFormat: this.gl.R8,
      format: this.gl.RED,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      // alpha8 rows are tightly packed. WebGL's default unpack alignment of 4
      // corrupts/rejects R8 masks whose document width is not divisible by 4.
      const unpackAlignment = this.gl.getParameter(this.gl.UNPACK_ALIGNMENT) as number;
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
      try {
        reviewedMask.uploadPixels(alpha8, this.gl.RED, this.gl.UNSIGNED_BYTE);
      } finally {
        this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, unpackAlignment);
      }
      // Preserve the legacy call shape exactly; the polarity parameter is an
      // internal V2-only capability result.
      const result = invertStoredMask
        ? this.ops.applyFixedRegionalGaussianBlur(source, reviewedMask, [documentWidth, documentHeight], [layer.offset.x, layer.offset.y], [layer.size.w, layer.size.h], layer.rotation, true)
        : this.ops.applyFixedRegionalGaussianBlur(source, reviewedMask, [documentWidth, documentHeight], [layer.offset.x, layer.offset.y], [layer.size.w, layer.size.h], layer.rotation);
      try {
        return this.readTextureSrgb(result.texture, sourceSize.w, sourceSize.h, false);
      } finally {
        this.ops.release({ texture: result.texture, framebuffer: result });
      }
    } finally {
      reviewedMask.destroy();
    }
  }

  setMaskView(view: typeof this.maskView): void { this.maskView = view; }

  /** The color, in sRGB bytes, both mask overlays paint hidden areas with. */
  setMaskTint(rgb: readonly [number, number, number]): void {
    if (this.maskTint === rgb) return;
    this.maskTint = rgb;
    this.invalidateComparisonCapture();
  }

  /** Toggle the present-only Quick Mask overlay (`uMaskView == 3`). Never alters document data or caches. */
  setQuickMaskView(active: boolean): void {
    if (this.quickMaskView === active) {
      return;
    }
    this.quickMaskView = active;
    this.invalidateComparisonCapture();
  }

  /** Shows the photo with a cut-out being mended, until it is given null. Never alters document data or caches. */
  setCutoutMend(view: CutoutMendView | null): void {
    if ((this.cutoutMend ?? null) === view) return;
    this.cutoutMend = view;
    if (!view) this.cutoutMendMask?.release();
    this.invalidateComparisonCapture();
  }

  private effectiveMask(layer: Layer): Texture | null {
    if (this.roomMask) return this.roomMask.texture;
    const raw = this.resources.getMask(layer.id);
    if (!raw) return null;
    const properties = layer.maskProperties ?? {};
    // Only a Free Transform preview gives a group or adjustment layer a quad (`mappedMaskLayer`).
    const documentAlignedMove = layer.type !== 'raster' && (layer.offset.x !== 0 || layer.offset.y !== 0 || layer.rotation !== 0 || Boolean(layer.quad));
    const cached = this.processedMasks?.get(layer.id);
    if (!documentAlignedMove && !properties.inverted && !properties.feather && (properties.density ?? 1) === 1 && !properties.offset?.x && !properties.offset?.y) {
      if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layer.id); }
      return raw;
    }
    const key = JSON.stringify([raw.storageMutationGeneration, this.sourceRevisions.get(layer.id) ?? 0, properties, layer.offset, layer.size, layer.rotation, layer.quad]);
    if (cached?.raw === raw && cached.key === key) return cached.result.texture;
    if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layer.id); }
    // Replays scissor in document space, but this cache is built and reused in mask texture space.
    return this.withScissorDisabled(() => this.buildProcessedMask(layer, raw, key));
  }

  private buildProcessedMask(layer: Layer, raw: Texture, key: string): Texture {
    const properties = layer.maskProperties ?? {};
    const geometry = maskGeometry(layer);
    const { width, height } = raw;
    const corners = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }] as const;
    const outputGeometry = maskCompositeGeometry(layer);
    const mapped = corners.map(point => documentToSourcePoint(geometry, sourceToDocumentPoint(outputGeometry, point)));
    const transform = homographyFromRect(width, height, [mapped[0]!, mapped[1]!, mapped[2]!, mapped[3]!]);
    if (!transform) return raw;
    const feather = properties.feather ?? 0;
    const blurred = feather > 0 ? this.ops.applyEffects(raw, [{ id: 'mask-feather', type: 'gaussian-blur', enabled: true,
      params: { stdDevX: feather, stdDevY: feather } }], width, height) : null;
    const result = this.pool.acquire(width, height);
    try {
      const input = blurred?.texture ?? raw;
      input.setFilter(this.gl.LINEAR);
      result.bind();
      this.maskPropertiesProgram.use();
      input.bind(0);
      this.maskPropertiesProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.maskPropertiesProgram.setUniform('uSize', [width, height]);
      this.maskPropertiesProgram.setUniform('uSourceToMask', homographyToColumnMajor(transform, this.homographyScratch));
      const placing = placedMaskSampling(layer, mapped, width, height);
      this.maskPropertiesProgram.setUniform('uPlaced', { kind: 'int', value: placing ? 1 : 0 });
      this.maskPropertiesProgram.setUniform('uShift', placing ? placing.shift : [0, 0]);
      this.maskPropertiesProgram.setUniform('uSamples', { kind: 'int', value: placing ? placing.samples : 1 });
      this.maskPropertiesProgram.setUniform('uDensity', properties.density ?? 1);
      this.maskPropertiesProgram.setUniform('uInverted', { kind: 'int', value: properties.inverted ? 1 : 0 });
      this.quad.drawFullscreen(this.maskPropertiesProgram);
      this.processedMasks.set(layer.id, { key, raw, result });
      return result.texture;
    } catch (error) { this.pool.release(result); throw error; }
    finally { if (blurred) this.ops.release(blurred); }
  }

  /**
   * Writes a group's or adjustment layer's mask as it is placed now into the mask itself, on the canvas grid, so the
   * layer needs no placement of its own. Density, feather and invert stay settings. False when nothing was written.
   */
  bakeMaskPlacement(layer: Layer): boolean {
    const raw = this.resources.getMask(layer.id);
    if (!raw || layer.type === 'raster') return false;
    this.materializeLazyBackupsForSource(layer.id);
    const drop = () => {
      const cached = this.processedMasks.get(layer.id);
      if (cached) { this.pool.release(cached.result); this.processedMasks.delete(layer.id); }
    };
    drop();
    const offset = layer.maskProperties?.offset;
    const placed = this.withScissorDisabled(() => this.buildProcessedMask({ ...layer, maskProperties: offset ? { offset } : undefined }, raw, 'bake'));
    if (placed === raw) return false;
    try { this.copyTexture(placed, raw); } finally { drop(); }
    this.maskMoved(layer.id);
    this.bumpLayerSourceRevision(layer.id);
    this.invalidate();
    return true;
  }

  readEffectiveMaskPixelsSrgbAsync(layer: Layer, signal?: AbortSignal, canRead?: () => boolean): Promise<ReadbackPixels | null> {
    return this.trackTransientGpuOp(() => this.readback.readResolvedTextureSrgbAsync(() => {
      if (this.isContextLost() || canRead?.() === false) return null;
      return this.withGlState(() => this.withScissorDisabled(() => this.effectiveMask(layer)));
    }, true, signal));
  }

  captureEffectiveMaskSample(layer: Layer, maxEdge: number): ReadbackPixels | null {
    return this.withGlState(() => this.withScissorDisabled(() => {
      const texture = this.effectiveMask(layer);
      if (!texture) return null;
      const scale = Math.min(1, maxEdge / Math.max(texture.width, texture.height));
      const width = Math.max(1, Math.round(texture.width * scale));
      const height = Math.max(1, Math.round(texture.height * scale));
      if (scale === 1) return this.readTextureSrgb(texture, width, height, true);
      try {
        texture.setFilter(this.gl.LINEAR);
        return this.readTextureSrgb(texture, width, height, true);
      } finally {
        texture.setFilter(this.gl.NEAREST);
      }
    }));
  }

  readMaskPixelsSrgb(layer: Layer): ReadbackPixels | null {
    if (!layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    return this.readTextureSrgb(texture, texture.width, texture.height, true);
  }

  /** The layer names a mask that is not stored anywhere; it is drawn as if it had none. False while the mask could still return. */
  maskIsGone(layer: Layer): boolean {
    return layer.hasMask && !this.disposed && !this.isContextLost() && !this.resources.isLayerResourcePaged(layer.id)
      && !this.resources.getMask(layer.id);
  }

  /**
   * Which pixels of the layer its mask lines up with. Two equal answers mean a mask stored at one time still
   * fits at the other. Painting leaves it alone; every operation that moves mask pixels must change it.
   */
  maskGeometryToken(layerId: string): string {
    const geometry = maskGeometryByLayer.get(layerId);
    return geometry ? `${geometry.moves}${geometry.h ? 'h' : ''}${geometry.v ? 'v' : ''}` : '0';
  }

  private maskMoved(layerId: string): void {
    maskGeometryByLayer.set(layerId, { moves: maskMoves += 1, h: false, v: false });
  }

  private copyMaskGeometry(sourceId: string, targetId: string): void {
    const geometry = maskGeometryByLayer.get(sourceId);
    if (geometry) maskGeometryByLayer.set(targetId, geometry);
    else maskGeometryByLayer.delete(targetId);
  }

  /** Puts a mask read back from storage on its layer again. Rows run top down. */
  reinstallMask(layer: Layer, width: number, height: number, data: Float32Array): void {
    if (layer.type !== 'raster') this.resources.ensureLayerSourceTexture(layer);
    while (this.gl.getError() !== this.gl.NO_ERROR) { if (this.gl.isContextLost()) break; }
    this.uploadMaskDataTopDown(layer.id, width, height, data);
    // A failed upload leaves a blank texture, which the next save would take for the mask.
    if (this.gl.getError() !== this.gl.NO_ERROR) {
      this.deleteMaskResource(layer.id);
      throw new Error('The mask could not be put back on the graphics card.');
    }
  }

  async readMaskPixelsSrgbAsync(layer: Layer, signal?: AbortSignal): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || !layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    return this.trackTransientGpuOp(() => this.readback.readTextureSrgbAsync(texture, texture.width, texture.height, true, signal));
  }

  /**
   * One-texel sibling of {@link readMaskPixelsSrgb}, in mask coverage (0..1).
   *
   * The provenance inspector needs exactly one mask byte per masked layer.
   * Getting it from the full readback allocated a whole mask-sized CPU buffer
   * plus a mask-sized RGBA8 FBO per layer, and threw outright past
   * `MAX_RGBA8_BUFFER_BYTES` — which the inspector's outer catch turned into a
   * failed inspection. Measured on a 4096x4096 mask in headless Chromium:
   * 67,108,864 bytes and 68.1 ms for the full readback, 4 bytes and 2.2 ms
   * here (`src/engine/boundedReadbackParity.browser.test.ts` holds the
   * byte-identity proof).
   *
   * `readTexturePixelSrgb` is index-identical to `readTextureSrgb`: both
   * sample the source at `1.0 - v`, so texel (x, y) here is the same byte the
   * full readback puts at `(y * width + x) * 4`. The mask's established row
   * orientation is therefore carried through unchanged — deliberately,
   * because correcting it is a separate behavioural question
   * (`.codex/cr7-circle-it.md`), not part of a bounded readback.
   *
   * An out-of-texture coordinate returns 0 rather than throwing, matching what
   * the full-readback caller produced from an out-of-range index.
   */
  sampleMaskPixelSrgb(layer: Layer, x: number, y: number): number | null {
    if (!layer.hasMask) {
      return null;
    }

    const texture = this.resources.getMask(layer.id);

    if (!texture) {
      return null;
    }

    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= texture.width || y >= texture.height) {
      return 0;
    }

    return (this.readback.readTexturePixelSrgb(texture, x, y, true)[0] ?? 0) / 255;
  }

  readCompositePixelsSrgb(document: Document): ReadbackPixels {
    const composite = this.composite(document);
    return this.readTextureSrgb(composite.texture, document.width, document.height, false);
  }

  /**
   * The composite as it was drawn earlier, for checking a document against pixels saved then: with a turned layer, as
   * before its rim was smooth (2026-12-24); without one, or with `beforeAveraging`, as before small layers were averaged
   * (2026-12-16), when no rim was smooth either.
   */
  readEarlierCompositePixelsSrgb(document: Document, beforeAveraging = false): ReadbackPixels {
    this.rims.stepped = document.layers.some(isTurned);
    this.earlierPlacedSampling = beforeAveraging || !this.rims.stepped;
    this.invalidate();
    this.layerStyles?.invalidateAll();
    try {
      return this.readCompositePixelsSrgb(document);
    } finally {
      this.earlierPlacedSampling = this.rims.stepped = false;
      this.invalidate();
      this.layerStyles?.invalidateAll();
    }
  }

  /** After `true`, {@link readCompositePixelsSrgbAsync} draws and submits its whole read before it returns to the caller. */
  async loadAsyncReadback(): Promise<boolean> {
    return await loadAsyncTextureReadback() !== null;
  }

  async readCompositePixelsSrgbAsync(
    document: Document,
    signal?: AbortSignal,
    options?: { readonly exactSpatialOps?: boolean },
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost()) {
      return null;
    }

    return this.trackCompositeRead(async () => {
      const direct = this.directSingleLayerSampleTexture(document);
      const useDirect = direct !== null && direct.width === document.width && direct.height === document.height;
      const texture = useDirect
        ? direct
        : options?.exactSpatialOps
          ? this.withExactSpatialOps(() => this.composite(document)).texture
          : this.composite(document).texture;
      const pixels = await this.readback.readTextureSrgbAsync(texture, document.width, document.height, false, signal);
      if (pixels && useDirect) {
        // Normal compositing over clear removes hidden RGB at zero alpha; direct reads must match it.
        for (let index = 0; index < pixels.data.length; index += 4) {
          if (pixels.data[index + 3] === 0) pixels.data.fill(0, index, index + 3);
        }
      }
      return pixels;
    });
  }

  /**
   * Captures an exact GPU/model proof of the rendered document composite so
   * selection tools can reuse a composite readback across selection-only edits
   * while failing closed on any uncommitted GPU stroke, mask edit, or effect change.
   */
  captureCompositeReadbackWitness(document: Document): CompositeReadbackWitnessV1 | null {
    if (this.disposed || this.gl.isContextLost() || !glCallClean(this.gl)) {
      return null;
    }

    const layerResources = document.layers.map((layer) => {
      const texture = this.resources.getTexture(layer.id);
      const mask = this.resources.getMask(layer.id);
      return Object.freeze({
        id: layer.id,
        texture,
        mask,
        textureStorageMutationGeneration: texture?.storageMutationGeneration ?? null,
        maskStorageMutationGeneration: mask?.storageMutationGeneration ?? null,
        sourceRevision: this.sourceRevisions.get(layer.id) ?? 0,
        maskGeneration: this.resources.getMaskGeneration(layer.id),
      });
    });

    if (!glCallClean(this.gl)) {
      return null;
    }

    const witness = Object.freeze(Object.create(null)) as CompositeReadbackWitnessV1;
    this.compositeReadbackWitnesses.set(witness, Object.freeze({
      documentId: document.id,
      width: document.width,
      height: document.height,
      layers: document.layers,
      lutAssets: document.lutAssets,
      contentGeneration: this.contentGeneration,
      layerResources: Object.freeze(layerResources),
    }));
    return witness;
  }

  compositeReadbackWitnessMatches(witness: CompositeReadbackWitnessV1, document: Document): boolean {
    const record = this.compositeReadbackWitnesses.get(witness as object);
    if (
      !record
      || this.disposed
      || this.gl.isContextLost()
      || document.id !== record.documentId
      || document.width !== record.width
      || document.height !== record.height
      || document.layers !== record.layers
      || document.lutAssets !== record.lutAssets
      || this.contentGeneration !== record.contentGeneration
    ) {
      return false;
    }

    for (let index = 0; index < record.layerResources.length; index += 1) {
      const expected = record.layerResources[index];
      if (
        !expected
        || this.resources.getTexture(expected.id) !== expected.texture
        || this.resources.getMask(expected.id) !== expected.mask
        || (expected.texture?.storageMutationGeneration ?? null) !== expected.textureStorageMutationGeneration
        || (expected.mask?.storageMutationGeneration ?? null) !== expected.maskStorageMutationGeneration
        || (this.sourceRevisions.get(expected.id) ?? 0) !== expected.sourceRevision
        || this.resources.getMaskGeneration(expected.id) !== expected.maskGeneration
      ) {
        return false;
      }
    }

    return glCallClean(this.gl);
  }

  /**
   * Bounded sibling of {@link readCompositePixelsSrgb}. Retouch tools use this
   * instead of materialising a document-sized CPU buffer when Sample Merged is
   * selected for a small dab.
   */
  readCompositeRegionPixelsSrgb(
    document: Document,
    rect: { x: number; y: number; w: number; h: number },
  ): ReadbackPixels | null {
    const composite = this.composite(document);
    return this.readback.readTextureRegionSrgb(composite.texture, document.width, document.height, rect, false);
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link readCompositeRegionPixelsSrgb}
   * so strip-by-strip full-resolution Keep reads never stall the main thread.
   */
  async readCompositeRegionPixelsSrgbAsync(
    document: Document,
    rect: { x: number; y: number; w: number; h: number },
    signal?: AbortSignal,
    regions?: readonly { x: number; y: number; w: number; h: number }[],
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost()) return null;
    return this.trackCompositeRead(async () => {
      const direct = this.directSingleLayerSampleTexture(document);
      const texture = direct?.width === document.width && direct.height === document.height
        ? direct : this.composite(document).texture;
      const pixels = await this.readback.readTextureRegionSrgbAsync(
        texture,
        document.width,
        document.height,
        rect,
        false,
        signal,
        regions,
      );
      if (pixels && texture === direct) {
        // Normal compositing over clear removes hidden RGB at zero alpha; direct reads must match it.
        for (let index = 0; index < pixels.data.length; index += 4) {
          if (pixels.data[index + 3] === 0) pixels.data.fill(0, index, index + 3);
        }
      }
      return pixels;
    });
  }

  /**
   * True when this engine can render and read back a float composite
   * (`EXT_color_buffer_float`), i.e. when the 16-bit export path is available
   * (ADR 0017). On the RGBA8 fallback engine callers must disable deep-color
   * options with a reason instead of silently degrading.
   */
  deepColorReadbackSupported(): boolean {
    return this.caps.colorBufferFloat;
  }

  /** Deep-color sibling of {@link readCompositePixelsSrgb} (ADR 0017). */
  readCompositePixelsSrgb16(document: Document): ReadbackPixels16 {
    const composite = this.composite(document);
    return this.readback.readTextureSrgb16(composite.texture, document.width, document.height);
  }

  /**
   * Read back a downscaled sRGB sample of the full composite. Used by the live
   * scopes panel: capping the longest edge keeps the GPU→CPU readback cheap
   * enough to run on every document revision (the histogram uses the same trick).
   * `averaged` is for a picture someone looks at (a stored thumbnail): each pixel is the mean of the area it covers,
   * where the plain sample takes one point and turns small text to specks. Measurements keep the plain sample.
   */
  captureCompositeSample(document: Document, maxEdge = 256, averaged = false): ReadbackPixels {
    const longestEdge = Math.max(document.width, document.height);
    const scale = longestEdge > 0 ? Math.min(1, maxEdge / longestEdge) : 1;
    const width = Math.max(1, Math.round(document.width * scale));
    const height = Math.max(1, Math.round(document.height * scale));
    // A single unedited opaque raster layer equals its resident texture; reading or downsampling it
    // directly avoids reallocating and rendering a full-resolution float accumulator.
    const direct = this.directSingleLayerSampleTexture(document);
    if (direct) {
      if (width === direct.width && height === direct.height) {
        return this.readTextureSrgb(direct, width, height, false);
      }
      return this.readShrunkTextureSrgb(direct, width, height, averaged);
    }
    const composite = this.composite(document);
    if (width === document.width && height === document.height) {
      return this.readTextureSrgb(composite.texture, width, height, false);
    }
    return this.readShrunkTextureSrgb(composite.texture, width, height, averaged);
  }

  /**
   * Non-blocking PBO + fenceSync sibling of {@link captureCompositeSample} so
   * Ask statistics, preview thumbnails and subject/background sampling do not
   * drain pending 24–50 MP texture uploads on the main thread.
   */
  async captureCompositeSampleAsync(
    document: Document,
    maxEdge = 256,
    signal?: AbortSignal,
    beforeResolve?: () => boolean,
    averaged = false,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost()) return null;
    const longestEdge = Math.max(document.width, document.height);
    const scale = longestEdge > 0 ? Math.min(1, maxEdge / longestEdge) : 1;
    const width = Math.max(1, Math.round(document.width * scale));
    const height = Math.max(1, Math.round(document.height * scale));
    return this.trackCompositeRead(() => this.readback.readSampleTextureSrgbAsync(
      () => this.withGlState(() => {
        if (signal?.aborted || this.disposed || this.isContextLost()) return null;
        if (beforeResolve && !beforeResolve()) return null;
        const source = this.directSingleLayerSampleTexture(document) ?? this.composite(document).texture;
        const shrunk = averaged ? this.averageDown(source, width, height) : null;
        if (shrunk) return { texture: shrunk.texture, linearDownsample: false, release: () => { shrunk.destroy(); } };
        return { texture: source, linearDownsample: width !== source.width || height !== source.height };
      }),
      width,
      height,
      signal,
    ));
  }

  /** Waits, without blocking the page, for everything drawn so far; a stopped wait simply resolves. */
  async whenGpuIdle(signal?: AbortSignal): Promise<void> {
    if (!this.disposed && !this.isContextLost()) await whenGpuCaughtUp(this.gl, signal);
  }

  /**
   * The photo layer's own texture when it is exactly what the composite would hold. `bypassModifiers` asks the same of
   * the Before side, which skips adjustment layers, live effects and layer styles.
   */
  private directSingleLayerSampleTexture(document: Document, bypassModifiers = false): Texture | null {
    if (
      !bypassModifiers
      && this.cachedComposite
      && this.pendingDirty === null
      && this.cachedDocumentId === document.id
      && this.cachedLayers === document.layers
      && this.cachedRevision === document.revision
      && this.cachedVariant === 'full'
      && this.cachedWidth === document.width
      && this.cachedHeight === document.height
    ) {
      return null;
    }
    if (!this.resources || this.creativeSamplingMaskOnlyLayerId || !Array.isArray(document.layers)) {
      return null;
    }
    const drawn = bypassModifiers
      ? document.layers.filter(entry => entry.type !== 'adjustment' && entry.visible && entry.opacity > 0)
      : document.layers;
    if (drawn.length !== 1) return null;
    const layer = drawn[0]!;
    if (
      layer.type !== 'raster'
      || !layer.visible
      || layer.parentId !== null
      || layer.blendMode !== 'normal'
      || layer.opacity !== 1
      || (layer.hasMask && layer.maskEnabled)
      || layer.clipToBelow
      || layer.blendIf
      || (layer.rotation ?? 0) !== 0
      || layer.quad
      || layer.offset.x !== 0
      || layer.offset.y !== 0
      || layer.size.w !== document.width
      || layer.size.h !== document.height
      || (!bypassModifiers && (layer.effects.some(effect => effect.enabled) || layer.styles.some(style => style.enabled)))
    ) {
      return null;
    }
    const texture = this.resources.getTexture(layer.id);
    if (!texture) return null;
    const previewTarget = this.previewTargetSizes?.get(layer.id);
    const matchesDocument = (texture.width === document.width && texture.height === document.height)
      || (previewTarget?.width === document.width && previewTarget.height === document.height);
    return matchesDocument ? texture : null;
  }

  /** Bounded direct rect resample; avoids global-grid phase dropping a 1px region. */
  captureCompositeRectSample(document: Document, rect: { x: number; y: number; width: number; height: number }, maxPixels = 65_536): ReadbackPixels {
    if (!Number.isSafeInteger(rect.x) || !Number.isSafeInteger(rect.y) || !Number.isSafeInteger(rect.width) || !Number.isSafeInteger(rect.height)
      || !Number.isSafeInteger(maxPixels) || maxPixels < 1 || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.x + rect.width > document.width || rect.y + rect.height > document.height) throw new Error('Invalid composite sample rect.');
    const scale = Math.min(1, Math.sqrt(maxPixels / (rect.width * rect.height)));
    let width = Math.max(1, Math.floor(rect.width * scale)); let height = Math.max(1, Math.floor(rect.height * scale));
    while (width * height > maxPixels) { if (width >= height && width > 1) width -= 1; else if (height > 1) height -= 1; else throw new Error('Composite sample cap is invalid.'); }
    const composite = this.composite(document);
    const target = Framebuffer.create(this.gl, { width, height, internalFormat: this.formats.internalFormat, format: this.gl.RGBA, type: this.formats.type, filter: this.gl.LINEAR, wrap: this.gl.CLAMP_TO_EDGE });
    try {
      target.bind(); this.resampleProgram.use(); composite.texture.setFilter(this.gl.LINEAR); composite.texture.bind(0);
      this.resampleProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 }); this.resampleProgram.setUniform('uSourceSize', [document.width, document.height]);
      this.resampleProgram.setUniform('uSourceRect', [rect.x, rect.y, rect.width, rect.height]); this.quad.drawFullscreen(this.resampleProgram);
      return this.readTextureSrgb(target.texture, width, height, false);
    } finally { composite.texture.setFilter(this.gl.NEAREST); target.destroy(); }
  }

  sampleCompositePixel(document: Document, x: number, y: number): RgbaColor | null {
    if (x < 0 || y < 0 || x >= document.width || y >= document.height) {
      return null;
    }

    return this.withGlState(() => {
      const composite = this.composite(document);
      const pixel = this.readback.readTexturePixelSrgb(composite.texture, Math.floor(x), Math.floor(y));

      return {
        r: (pixel[0] ?? 0) / 255,
        g: (pixel[1] ?? 0) / 255,
        b: (pixel[2] ?? 0) / 255,
        a: (pixel[3] ?? 255) / 255,
      };
    });
  }

  /**
   * One-pixel deep-colour readback for the human-only provenance inspector.
   * It is deliberately separate from the public 16-bit export path so callers
   * cannot accidentally allocate a full document-sized CPU buffer for a single
   * explanation checkpoint.
   */
  sampleCompositePixelSrgb16(document: Document, x: number, y: number): Uint16Array | null {
    if (!this.caps.colorBufferFloat || x < 0 || y < 0 || x >= document.width || y >= document.height) {
      return null;
    }

    return this.withGlState(() => {
      const composite = this.composite(document);
      return this.readback.readTexturePixelSrgb16(composite.texture, Math.floor(x), Math.floor(y));
    });
  }

  /** Renderer availability guard for explicit, best-effort read-only tools. */
  isRendererAvailable(): boolean {
    return !this.gl.isContextLost();
  }

  resampleDrawableToLayer(
    layerId: string,
    kind: DrawableKind,
    sourceRect: { x: number; y: number; w: number; h: number },
    nextWidth: number,
    nextHeight: number,
  ): void {
    this.materializeLazyBackupsForSource(layerId, kind);
    const source = this.drawableTexture(layerId, kind);

    if (!source) {
      return;
    }

    // Drawn whole before the old texture is let go: a refusal must not cost the layer.
    const resampled = makeWholeTexture(this.gl, (keep) => {
      const target = keep(kind === 'mask' ? this.resources.createRgba8Texture(nextWidth, nextHeight) : newLayerPixels(this.gl, this.formats, nextWidth, nextHeight));
      // A real shrink averages the area under each pixel; a layer off the texel grid takes the coverage-weighted
      // tap so a clear neighbour adds no dark rim. A whole-pixel copy, and a mask kept or enlarged, are unchanged.
      const rect = { x: sourceRect.x, y: sourceRect.y, width: sourceRect.w, height: sourceRect.h };
      const onGrid = Number.isInteger(rect.x) && Number.isInteger(rect.y) && rect.width === nextWidth && rect.height === nextHeight;
      if (Math.max(rect.width / nextWidth, rect.height / nextHeight) > 1.5) {
        (this.draftDownsampler ??= new DraftDownsampler(this.gl, this.quad)).draw(source, target, kind !== 'mask', rect, false);
      } else if (kind === 'layer' && !onGrid) {
        source.setFilter(this.gl.LINEAR);
        try {
          (this.coverageTap ??= new CoverageTap(this.gl, this.quad)).draw(source, target, rect);
        } finally {
          source.setFilter(this.gl.NEAREST);
        }
      } else {
        this.resampleDraftTexture(source, target, rect);
      }
    });
    if (kind === 'mask') this.resources.setMask(layerId, resampled);
    else this.resources.adoptLayerTexture(layerId, resampled);
    this.maskMoved(layerId);
    this.bumpLayerSourceRevision(layerId);
  }

  readonly effectReach = effectReach;

  /** Cuts or widens a layer and its mask to whole pixels of its own; what lies outside is lost, new room is empty. */
  regridLayer(layer: Layer, rect: { x: number; y: number; w: number; h: number }): void {
    regridLayer(this.gl, this, layer, rect);
  }

  captureLayerThumbnail(layer: Layer, maskOnly = false, width = 40, height = 32): string | null {
    const texture = maskOnly ? this.effectiveMask(layer) : this.resources.getTexture(layer.id);
    return texture ? this.readback.captureThumbnail(texture, maskOnly, width, height) : null;
  }

  captureLayerThumbnailAsync(layer: Layer, maskOnly = false, width = 40, height = 32, signal?: AbortSignal): Promise<string | null> {
    if (signal?.aborted || this.disposed || (this.gl && this.isContextLost())) return Promise.resolve(null);
    // Resolve the texture after the readback helper loads so a full-size upload swapping the preview texture mid-open cannot strand the read on a deleted handle.
    return this.trackTransientGpuOp(() => this.readback.captureThumbnailAsync(
      () => (maskOnly ? this.effectiveMask(layer) : this.resources.getTexture(layer.id)), maskOnly, width, height, signal,
    ));
  }

  /**
   * Captures one raster source after its own effect stack. Adjustment layers
   * intentionally return null: their pixels depend on a document/group/
   * clipping backdrop that this layer-only API cannot identify truthfully.
   */
  captureLayerHistogram(layer: Layer, bins = 256, maxSampleEdge = 192, selection: Selection | null = null): HistogramData | null {
    const sample = this.captureLayerEffectSample(layer, maxSampleEdge);
    return sample ? histogramFromPixels(sample.data, bins, this.histogramSelectionWeights(layer, sample.width, sample.height, selection, false), sample.width) : null;
  }

  /** Coverage of the active selection over a layer sample grid; null keeps every pixel. */
  private histogramSelectionWeights(layer: Layer, width: number, height: number, selection: Selection | null, bottomUp: boolean): Uint8Array | null {
    if (!selection || layer.type !== 'raster') return null;
    return selectionSampleWeights(selection, width, height, prepareSourceToDocumentPoint({ ...layer, sourceSize: { w: width, h: height } }), bottomUp);
  }

  /** Sample the colors feeding the next layer effect, including existing LUTs. */
  captureLayerEffectInputSample(document: Document, layer: Layer, maxSampleEdge: number): ReadbackPixels | null {
    return this.withGlState(() => {
      this.ops.setDocumentLutAssets(document.lutAssets);
      return this.withScissorDisabled(() => this.captureLayerEffectSample(layer, maxSampleEdge));
    });
  }

  /** Samples the input of one curve, without the curve or effects above it. */
  captureCurveInput(document: Document, layerId: string, nodeId: string): ReadbackPixels | null {
    const target = this.resolveCurveInputTarget(document, layerId, nodeId);
    if (!target) return null;
    if (target.kind === 'raster') {
      this.ops?.setDocumentLutAssets?.(document.lutAssets);
      return this.captureLayerEffectSample(target.layer, 512);
    }
    // Composite adjustment-layer inputs on an isolated 512 px draft child so a
    // 24 MP photo never stalls on a full-res composite or evicts cachedComposite.
    const sampler = this.createDraftThumbnailSampler(target.document, 512);
    if (!sampler) return null;
    try {
      return sampler.sample(target.document);
    } finally {
      sampler.dispose();
    }
  }

  /**
   * Non-blocking PBO + fenceSync sibling of {@link captureCurveInput}. Adjustment
   * layers composite on an isolated 512 px draft child so full-resolution caches stay intact.
   */
  async captureCurveInputAsync(
    document: Document,
    layerId: string,
    nodeId: string,
    signal?: AbortSignal,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || (this.gl && this.isContextLost())) return null;
    const target = this.resolveCurveInputTarget(document, layerId, nodeId);
    if (!target) return null;
    if (target.kind === 'raster') {
      this.ops?.setDocumentLutAssets?.(document.lutAssets);
      return this.captureLayerEffectSampleAsync(target.layer, 512, signal);
    }
    const sampler = this.createDraftThumbnailSampler(target.document, 512);
    if (!sampler) return null;
    try {
      return sampler.sampleAsync
        ? await sampler.sampleAsync(target.document, signal)
        : sampler.sample(target.document);
    } finally {
      sampler.dispose();
    }
  }

  private resolveCurveInputTarget(
    document: Document,
    layerId: string,
    nodeId: string,
  ): { kind: 'raster'; layer: Layer } | { kind: 'adjustment'; document: Document } | null {
    const layer = document.layers.find(entry => entry.id === layerId);
    const index = layer?.effects.findIndex(node => node.id === nodeId) ?? -1;
    if (!layer || index < 0) return null;
    const inputLayer = { ...layer, effects: layer.effects.slice(0, index) };
    if (layer.type === 'raster') return { kind: 'raster', layer: inputLayer };
    if (layer.type !== 'adjustment') return null;
    const scoped = this.scopedCurveInputLayers(document, layer, inputLayer);
    if (scoped) return { kind: 'adjustment', document: { ...document, layers: scoped } };
    const ordered = flattenLayerTreeTopDown({ ...document, layers: document.layers.map(entry => entry.type === 'group' ? { ...entry, collapsed: false } : entry) });
    const startIndex = ordered.findIndex(entry => entry.id === layer.id);
    const below = new Set(startIndex >= 0 ? ordered.slice(startIndex).map(entry => entry.id) : [layer.id]);
    let parentId = layer.parentId;
    while (parentId && !below.has(parentId)) {
      below.add(parentId);
      parentId = document.layers.find(entry => entry.id === parentId)?.parentId ?? null;
    }
    const inputDocument = {
      ...document,
      layers: document.layers
        .filter(entry => below.has(entry.id))
        .map(entry => entry.id === layer.id ? inputLayer : entry),
    };
    return { kind: 'adjustment', document: inputDocument };
  }

  /**
   * A clipped or group-scoped adjustment reads only what `drawClippingRun` / `drawGroup` feed it: the isolated
   * clipping base and earlier clipped siblings, or the layers below it inside its group. A base or group at opacity 0
   * stays clear, since the composite skips it. Null for backdrop scope.
   */
  private scopedCurveInputLayers(document: Document, layer: Layer, inputLayer: Layer): Layer[] | null {
    const parentById = new Map(document.layers.map(entry => [entry.id, entry.parentId ?? null] as const));
    const inside = (entry: Layer, roots: ReadonlySet<string>): boolean => {
      const seen = new Set<string>();
      for (let id = entry.parentId ?? null; id !== null && !seen.has(id); id = parentById.get(id) ?? null) {
        if (roots.has(id)) return true;
        seen.add(id);
      }
      return false;
    };
    const base = clippingBaseForLayer(document.layers, layer.id);
    if (base) {
      const baseIndex = document.layers.indexOf(base);
      const layerIndex = document.layers.findIndex(entry => entry.id === layer.id);
      const run = new Set(document.layers.slice(baseIndex, layerIndex + 1).filter(entry => entry.parentId === layer.parentId).map(entry => entry.id));
      return document.layers.filter(entry => run.has(entry.id) || inside(entry, run)).map((entry): Layer => {
        if (entry.id === base.id) return { ...base, parentId: null, clipToBelow: false, adjustmentScope: 'backdrop', blendMode: 'normal', opacity: base.opacity > 0 ? 1 : 0, blendIf: undefined };
        if (!run.has(entry.id)) return entry;
        return { ...(entry.id === layer.id ? inputLayer : entry), parentId: null };
      });
    }
    const group = layer.adjustmentScope === 'group' && layer.parentId ? document.layers.find(entry => entry.id === layer.parentId) : undefined;
    if (!group || group.type !== 'group') return null;
    const ordered = flattenLayerTreeTopDown({ ...document, layers: document.layers.map(entry => entry.type === 'group' ? { ...entry, collapsed: false } : entry) });
    const below = new Set(ordered.slice(ordered.findIndex(entry => entry.id === layer.id)).map(entry => entry.id));
    const roots = new Set([group.id]);
    return document.layers.filter(entry => entry.id === group.id || (below.has(entry.id) && inside(entry, roots))).map((entry): Layer => {
      if (entry.id === group.id) return { ...group, parentId: null, clipToBelow: false, blendMode: 'normal', opacity: group.opacity > 0 ? 1 : 0, blendIf: undefined, hasMask: false, effects: [], styles: [] };
      return entry.id === layer.id ? inputLayer : entry;
    });
  }

  private flipRgbaRows(pixels: Uint8Array, width: number, height: number): Uint8Array {
    // Histogram order is immaterial, but the photo picker addresses top-left pixels.
    const data = new Uint8Array(pixels.length);
    const rowBytes = width * 4;
    for (let row = 0; row < height; row += 1) {
      data.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), (height - row - 1) * rowBytes);
    }
    return data;
  }

  /** The grid a layer is sampled on: at most `maxSampleEdge` pixels long. */
  private layerSampleSize(source: Texture, maxSampleEdge: number): { width: number; height: number; scale: number } {
    const scale = Math.min(1, maxSampleEdge / Math.max(source.width, source.height));
    return { scale, width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)) };
  }

  /**
   * Draws a layer after its own effects at its sample size, and lets `read` take the pixels while that target is bound.
   * Null when an adjustment's area was refused.
   */
  private withLayerEffectSample<T>(layer: Layer, source: Texture, maxSampleEdge: number, read: () => T): T | null {
    const { width, height, scale } = this.layerSampleSize(source, maxSampleEdge);
    const revision = this.sourceRevisions.get(layer.id) ?? 0;
    const target = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.LINEAR,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    let smallSource: Framebuffer | null = null;
    let smallResult: { texture: Texture; framebuffer: Framebuffer | null } | null = null;

    try {
      const sampleTexture = this.withEveryArea(() => {
        const cached = this.ops.peekCachedLayerEffects(layer.id, source, layer.effects, revision);
        if (cached !== null) return cached;
        if (scale >= 0.999) return this.withScissorDisabled(() => this.ops.applyLayerEffects(layer.id, source, layer.effects, revision));
        // Evaluate uncached histograms at the sample grid (<= 192 px) rather than
        // blocking the commit frame on a full-resolution 24 MP effect pass + readback.
        const small = smallSource ??= this.pool.acquire(width, height);
        if (smallResult) this.ops.release(smallResult);
        smallResult = null;
        return this.withScissorDisabled(() => {
          this.copyDraftTexture(source, small.texture);
          smallResult = this.ops.applyEffects(small.texture, scaleAdjustmentEffectsForPreview(layer.effects, scale, null), width, height);
          return smallResult.texture;
        });
      });

      target.bind();
      this.histogramProgram.use();
      sampleTexture.bind(0);
      this.histogramProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      this.quad.drawFullscreen(this.histogramProgram);
      return read();
    } catch (error) {
      if (error instanceof AdjustmentAreaRefusedError) return null;
      throw error;
    } finally {
      if (smallResult) this.ops.release(smallResult);
      if (smallSource) this.pool.release(smallSource);
      target.destroy();
    }
  }

  private captureLayerEffectSample(layer: Layer, maxSampleEdge: number): ReadbackPixels | null {
    const source = layer.type === 'raster' ? this.resources.getTexture(layer.id) : null;
    if (!source) return null;
    const { width, height } = this.layerSampleSize(source, maxSampleEdge);
    const pixels = new Uint8Array(width * height * 4);
    return this.withLayerEffectSample(layer, source, maxSampleEdge, () => {
      this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
      return { width, height, data: this.flipRgbaRows(pixels, width, height) };
    });
  }

  private async captureLayerEffectSampleAsync(
    layer: Layer,
    maxSampleEdge: number,
    signal?: AbortSignal,
  ): Promise<ReadbackPixels | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || layer.type !== 'raster') {
      return null;
    }

    return this.trackTransientGpuOp(async () => {
      const source = this.resources.getTexture(layer.id);
      if (!source) {
        return null;
      }

      const { width, height } = this.layerSampleSize(source, maxSampleEdge);
      const pending = this.withGlState(() => this.withLayerEffectSample(layer, source, maxSampleEdge,
        () => this.readback.submitBoundFramebufferPboRead(width, height)));

      if (!pending) {
        return this.captureLayerEffectSample(layer, maxSampleEdge);
      }

      const pixels = await this.readback.finishPboReadRgba8Async(pending, signal);
      if (!pixels || signal?.aborted || this.disposed || this.isContextLost()) {
        return null;
      }
      return { width, height, data: this.flipRgbaRows(pixels, width, height) };
    });
  }

  async captureLayerHistogramAsync(
    layer: Layer,
    bins = 256,
    maxSampleEdge = 192,
    signal?: AbortSignal,
    selection: Selection | null = null,
  ): Promise<HistogramData | null> {
    if (signal?.aborted || this.disposed || this.isContextLost() || layer.type !== 'raster') {
      return null;
    }

    return this.trackTransientGpuOp(async () => {
      await this.whenGpuIdle(signal);
      if (signal?.aborted || this.disposed || this.resources.isLayerResourcePaged(layer.id)) return null;
      const source = this.resources.getTexture(layer.id);
      if (!source) return null;

      const { width, height } = this.layerSampleSize(source, maxSampleEdge);
      const pending = this.withLayerEffectSample(layer, source, maxSampleEdge,
        () => this.readback.submitBoundFramebufferPboRead(width, height));

      if (!pending) {
        return this.captureLayerHistogram(layer, bins, maxSampleEdge, selection);
      }

      const pixels = await this.readback.finishPboReadRgba8Async(pending, signal);
      // PBO rows are bottom-up (not flipped like the sync sample), so weights read rows in that order.
      return pixels ? histogramFromPixels(pixels, bins, this.histogramSelectionWeights(layer, width, height, selection, true), width) : null;
    });
  }

  private get backdropKeySources(): BackdropKeySources { return { resources: this.resources, sourceRevisions: this.sourceRevisions }; }

  private renderLayerSequence(
    layers: Layer[],
    document: Document,
    initialRead: Framebuffer,
    initialWrite: Framebuffer,
    variant: CompositeVariant,
    initialBackdropKey: string | null = null,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): Framebuffer {
    return this.renderLayerSequenceWithDrawCount(
      layers,
      document,
      initialRead,
      initialWrite,
      variant,
      initialBackdropKey,
      existingParentById,
    ).framebuffer;
  }

  private renderLayerSequenceWithDrawCount(
    layers: Layer[],
    document: Document,
    initialRead: Framebuffer,
    initialWrite: Framebuffer,
    variant: CompositeVariant,
    initialBackdropKey: string | null = null,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): { framebuffer: Framebuffer; drawCount: number } {
    let read = initialRead;
    let write = initialWrite;
    let drawCount = 0;
    let pendingWriteFrom: { prevRead: Framebuffer; prevWrite: Framebuffer } | null = null;
    let backdropKey = this.regionReplayActive ? null : initialBackdropKey;
    const parentById = backdropKey !== null ? (existingParentById ?? buildParentById(document)) : undefined;

    for (const entry of buildLayerSequence(layers)) {
      const layer = entry.kind === 'layer' ? entry.layer : entry.base;

      if (!layer.visible || layer.opacity <= 0) {
        continue;
      }

      if (pendingWriteFrom) {
        write = this.nextWriteBuffer(pendingWriteFrom.prevRead, read, pendingWriteFrom.prevWrite);
        pendingWriteFrom = null;
      }

      const step = entry.kind === 'clipping-run'
        ? (this.drawClippingRun(read, write, entry.base, entry.clipped, document, variant, parentById)
          ? { framebuffer: write, drawCount: 1 }
          : { framebuffer: read, drawCount: 0 })
        : this.drawLayerEntry(read, write, entry.layer, document, variant, null, backdropKey, parentById);

      if (step.drawCount > 0) {
        const prevRead = read;
        read = step.framebuffer;
        pendingWriteFrom = { prevRead, prevWrite: write };
        drawCount += step.drawCount;
        if (backdropKey !== null && parentById) {
          backdropKey += '|' + describeSequenceEntry(entry, document, parentById, this.backdropKeySources);
        }
      }
    }

    return { framebuffer: read, drawCount };
  }

  private drawLayerEntry(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
    parentById?: ReadonlyMap<string, string | null>,
    /** The part of the photo that `base` and `target` hold, when they do not hold all of it. */
    part: StylePart | null = null,
  ): { framebuffer: Framebuffer; drawCount: number } {
    if (!layer.visible || layer.opacity <= 0) {
      return { framebuffer: base, drawCount: 0 };
    }

    if (layer.type === 'group') {
      return this.drawGroup(base, target, layer, document, variant, clipBase, backdropKey, parentById);
    }

    const didDraw = layer.type === 'adjustment'
      ? this.drawAdjustmentLayer(base, target, layer, part ?? document, variant, clipBase, backdropKey)
      : this.drawLayer(base, target, layer, document, variant, clipBase, part);
    return didDraw ? { framebuffer: target, drawCount: 1 } : { framebuffer: base, drawCount: 0 };
  }

  /**
   * A clipping run is rendered as one isolated document-aligned source. The
   * base's mask/effects establish the retained alpha, clipped siblings compose
   * only inside that alpha, and the base blend mode/opacity are applied once
   * when the completed run meets the real backdrop.
   */
  private drawClippingRun(
    backdrop: Framebuffer,
    target: Framebuffer,
    baseLayer: Layer,
    clippedLayers: readonly Layer[],
    document: Document,
    variant: CompositeVariant,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): boolean {
    const styled = variant === 'full' && this.hasActiveStyles(baseLayer);
    const shape = this.effectRoom(baseLayer, document, variant)?.layer ?? baseLayer;
    const part = clippingRunPart(shape, clippedLayers, styled ? baseLayer.styles.filter((style) => style.enabled) : [], document, goesByColour);
    const draw = (from: Framebuffer, into: Framebuffer, onPhoto: boolean) => this.drawClippingRunInto(from, into, baseLayer, clippedLayers, document, variant, styled, existingParentById, part, onPhoto);
    // The clipped layers lie on the base's stroke too, so an opaque one leaves no rim to fade.
    if (!styled || closingStroke(baseLayer)) return draw(backdrop, target, true);
    if (!part) return this.rims.paintBothSides(backdrop, target, shape, document, (into) => draw(backdrop, into, true));
    if (!this.rims.hasRim(shape, document)) return draw(backdrop, target, true);
    // Both sides of the rim are drawn on the part alone. Beyond it lies what is outside the rim: the photo, or, with a
    // style that shows there, the photo with a clear run over it, which some modes round.
    const beyond = baseLayer.styles.some((style) => style.enabled && isStyleBeyondRim(style));
    let from = null as Framebuffer | null, into = null as Framebuffer | null;
    try {
      const behind = from = partPicture(this.pool, part), mixed = into = partPicture(this.pool, part);
      const drawn = this.area.within(part, () => {
        this.layerStyles.partOnPhoto.takeOut(backdrop, behind, part);
        return this.rims.paintBothSides(behind, mixed, shape, document, (side) => draw(behind, side, false), part);
      });
      if (!drawn) return false;
      if (beyond) {
        this.drawTextureLayer(backdrop, target, mixed.texture, { ...finishedRun(baseLayer, document), offset: { x: 1e6, y: 1e6 } }, document, 'part', null);
        this.layerStyles.partOnPhoto.place(target, mixed, part);
      } else this.layerStyles.partOnPhoto.putBack(target, backdrop, mixed, part, 1, 0);
      return true;
    } finally {
      for (const used of [from, into]) if (used) this.pool.release(used);
    }
  }

  private drawClippingRunInto(
    backdrop: Framebuffer,
    target: Framebuffer,
    baseLayer: Layer,
    clippedLayers: readonly Layer[],
    document: Document,
    variant: CompositeVariant,
    styled: boolean,
    existingParentById: ReadonlyMap<string, string | null> | undefined,
    part: StylePart | null,
    onPhoto: boolean,
  ): boolean {
    const { width, height } = part ?? document;
    let runA: Framebuffer | null = null;
    let runB: Framebuffer | null = null;
    let clipBase: Framebuffer | null = null;

    try {
      runA = this.pool.acquire(width, height);
      runB = this.pool.acquire(width, height);
      clipBase = this.pool.acquire(width, height);
      const own = clipBase, inPart = <T>(draw: () => T): T => part ? this.area.within(part, draw) : draw();
      runA.bind();
      inPart(() => {
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      });

      const isolatedBase: Layer = {
        ...baseLayer,
        adjustmentScope: 'backdrop',
        blendMode: 'normal',
        // Blend If joins blend mode and opacity here for the same reason: its Underlying-Layer band
        // must test the REAL backdrop, not the empty run buffer. `runLayer` below re-applies it
        // once, when the completed run meets that backdrop.
        blendIf: undefined,
        clipToBelow: false,
        opacity: 1,
      };
      let read = runA;
      let write = runB;
      const parentById = !this.regionReplayActive ? (existingParentById ?? buildParentById(document)) : undefined;
      let runBackdropKey: string | null = !this.regionReplayActive
        ? `clip${this.rims.sideOf(baseLayer.id) ?? ''}${part ? `@${part.x},${part.y},${width}x${height}` : ''}:${baseLayer.id}:${document.id}:${document.width}x${document.height}:${variant}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}`
        : null;

      const run = this.rims.startRun(styled ? null : baseLayer.id,
        () => inPart(() => this.drawLayerEntry(read, write, isolatedBase, document, variant, null, runBackdropKey, parentById, part)));
      const baseStep = run.drawn;
      if (baseStep.drawCount === 0) {
        return false;
      }

      if (baseStep.framebuffer !== read) {
        [read, write] = [write, read];
      }
      inPart(() => this.copyTexture(read.texture, own.texture));
      if (runBackdropKey !== null && parentById) {
        runBackdropKey += '|base:' + describeLayerTreeForBackdrop(isolatedBase, document, parentById, this.backdropKeySources);
      }

      for (const clipped of clippedLayers) {
        const clippedStep = inPart(() => this.drawLayerEntry(read, write, clipped, document, variant, own.texture, runBackdropKey, parentById, part));
        if (clippedStep.drawCount === 0) {
          continue;
        }

        if (clippedStep.framebuffer !== read) {
          [read, write] = [write, read];
        }
        if (runBackdropKey !== null && parentById) {
          runBackdropKey += '|clipped:' + describeLayerTreeForBackdrop(clipped, document, parentById, this.backdropKeySources);
        }
      }

      const runLayer = finishedRun(baseLayer, document);
      if (!part) return run.finish(() => this.drawTextureLayer(backdrop, target, read.texture, runLayer, document, true, null));
      const placed = onPhoto ? { ...runLayer, offset: { x: part.x, y: part.y } } : runLayer;
      return run.finish(() => this.drawTextureLayer(backdrop, onPhoto ? target : onPart(this.gl, target, part), read.texture, placed, document, 'part', null));
    } finally {
      if (clipBase) this.pool.release(clipBase);
      if (runB) this.pool.release(runB);
      if (runA) this.pool.release(runA);
    }
  }

  private drawGroup(
    base: Framebuffer,
    target: Framebuffer,
    group: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
    existingParentById?: ReadonlyMap<string, string | null>,
  ): { framebuffer: Framebuffer; drawCount: number } {
    const children = document.layers.filter((layer) => layer.parentId === group.id);

    if (children.length === 0) {
      return { framebuffer: base, drawCount: 0 };
    }

    const hasDrawableChild = children.some(
      (child) => child.visible && (child.type !== 'raster' || Boolean(this.resources.getTexture(child.id))),
    );
    if (!hasDrawableChild) {
      return { framebuffer: base, drawCount: 0 };
    }

    const parentById = !this.regionReplayActive ? (existingParentById ?? buildParentById(document)) : undefined;

    if (passThroughGroupEligible(group, variant, children)) {
      const ptKey = !this.regionReplayActive && backdropKey !== null ? `${backdropKey}>pt:${group.id}` : null;
      if (!clipBase && !passThroughGroupNeedsMix(group)) {
        return this.renderLayerSequenceWithDrawCount(children, document, base, target, variant, ptKey, parentById);
      }
      // Pass-through group with opacity, mask, or clipping: render children onto `base` without overwriting it, then mix by coverage.
      let groupA: Framebuffer | null = null;
      let groupB: Framebuffer | null = null;
      const protectedBuffers = this.protectedReadBuffers ??= new Map();
      const previousProtected = protectedBuffers.get(base);
      try {
        const primary = groupA = this.pool.acquire(document.width, document.height);
        protectedBuffers.set(base, { primary, secondary: () => (groupB ??= this.pool.acquire(document.width, document.height)) });
        const step = this.renderLayerSequenceWithDrawCount(children, document, base, primary, variant, ptKey, parentById);
        if (step.drawCount === 0) return { framebuffer: base, drawCount: 0 };
        const mask = group.hasMask && group.maskEnabled ? this.effectiveMask(group) : null;
        mask?.setFilter(this.gl.NEAREST);
        this.mixBackdropWithResult(base, target, step.framebuffer.texture, group, clipBase, mask, false, false);
        return { framebuffer: target, drawCount: 1 };
      } finally {
        if (previousProtected) protectedBuffers.set(base, previousProtected); else protectedBuffers.delete(base);
        if (groupB) this.pool.release(groupB);
        if (groupA) this.pool.release(groupA);
      }
    }

    let groupRead: Framebuffer | null = null;
    let groupWrite: Framebuffer | null = null;

    try {
      groupRead = this.pool.acquire(document.width, document.height);
      groupWrite = this.pool.acquire(document.width, document.height);
      groupRead.bind();
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      const isoKey = !this.regionReplayActive
        ? `group:${group.id}:${document.id}:${document.width}x${document.height}:${variant}:maskOnly:${this.creativeSamplingMaskOnlyLayerId ?? ''}`
        : null;
      const result = this.renderLayerSequence(children, document, groupRead, groupWrite, variant, isoKey, parentById);
      const effectedTexture = variant === 'full'
        ? this.withScissorDisabled(() => this.ops.applyLayerEffects(
            group.id,
            result.texture,
            group.effects,
            this.groupEffectSourceKey(document, group),
          ))
        : result.texture;
      const didDraw = this.drawTextureLayer(base, target, effectedTexture, group, document, true, clipBase);
      return didDraw ? { framebuffer: target, drawCount: 1 } : { framebuffer: base, drawCount: 0 };
    } finally {
      if (groupRead) this.pool.release(groupRead);
      if (groupWrite) this.pool.release(groupWrite);
    }
  }

  /**
   * Group effects operate on a composed texture, so their cache cannot use
   * only the document revision. Include all rendered descendants' structural
   * identity and raster source generations to prevent stale group effects.
   */
  private groupEffectSourceKey(document: Document, group: Layer): string {
    // Built once per call instead of a `layers.find` per ancestor per layer:
    // this runs on every composite of a group with effects, so the ancestor
    // walk was O(layers x depth x layers).
    const parentById = new Map<string, string | null>();

    for (const layer of document.layers) {
      parentById.set(layer.id, layer.parentId ?? null);
    }

    const descendants = document.layers
      .filter((layer) => layer.id === group.id || isGroupDescendant(layer, group.id, parentById))
      .map((layer) => {
        const corners = quadCorners(layer);
        return [
          layer.id, layer.parentId ?? '', layer.type, layer.visible ? 1 : 0,
          layer.opacity, layer.blendMode, layer.clipToBelow ? 1 : 0,
          layer.adjustmentSelection ?? '',
          layer.offset.x, layer.offset.y, layer.size.w, layer.size.h, layer.rotation,
          corners ? corners.flatMap((corner) => [corner.x, corner.y]).join(',') : '',
          // Masks are independently mutable GPU resources, including masks on
          // nested groups. applyCoverageRegion bumps this same generation map
          // without necessarily changing Document.revision.
          layer.type === 'raster' || layer.hasMask ? this.sourceRevisions.get(layer.id) ?? 0 : '',
          JSON.stringify(layer.effects), JSON.stringify(layer.styles),
          // Blend If changes the composed result without changing any raster source, and this key
          // deliberately does not trust document.revision alone — omitting it renders a stale frame.
          layer.blendIf ? JSON.stringify(layer.blendIf) : '',
          sharedRimKey(layer, document),
        ].join(':');
      });
    return `${document.id}:${document.revision}:${descendants.join('|')}`;
  }

  private drawAdjustmentLayer(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    size: Pick<Document, 'width' | 'height'>,
    variant: CompositeVariant,
    clipBase: Texture | null,
    backdropKey: string | null = null,
  ): boolean {
    if (variant === 'effects-bypassed') {
      return false;
    }

    const enabledEffects = layer.effects.filter((effect) => effect.enabled);

    if (enabledEffects.length === 0) {
      this.ops.invalidateLayer(layer.id);
      return false;
    }

    const mask = layer.hasMask && layer.maskEnabled ? this.effectiveMask(layer) : null;
    // Document-aligned coverage uses nearest sampling. Finish filter changes before sampler
    // bindings: Texture.setFilter may bind unit 0 when a previous draw changed the filter.
    mask?.setFilter(this.gl.NEAREST);
    const uncachedResult = this.regionReplayActive || backdropKey === null
      ? this.ops.applyEffects(base.texture, enabledEffects, size.width, size.height, mask)
      : null;
    const adjustedTexture = uncachedResult
      ? uncachedResult.texture
      : this.withScissorDisabled(() => this.ops.applyLayerEffects(
          layer.id,
          base.texture,
          enabledEffects,
          `${backdropKey}:selfMask:${this.sourceRevisions.get(layer.id) ?? 0}:${JSON.stringify(layer.maskProperties ?? null)}`,
          mask,
        ));
    try {
      const precomposedTransparentFill = Boolean(
        mask
        && this.creativeSamplingMaskOnlyLayerId !== layer.id
        && enabledEffects.length === 1
        && enabledEffects[0]!.type === 'color-fill'
        && enabledEffects[0]!.params.subjectSafeMask === true
        && enabledEffects[0]!.params.transparent === true,
      );
      const cutoutSolidColorFill = Boolean(
        mask
        && this.creativeSamplingMaskOnlyLayerId !== layer.id
        && enabledEffects.length === 1
        && enabledEffects[0]!.type === 'color-fill'
        && enabledEffects[0]!.params.subjectSafeMask === true
        && enabledEffects[0]!.params.transparent !== true,
      );
      this.mixBackdropWithResult(base, target, adjustedTexture, layer, clipBase, mask, precomposedTransparentFill, cutoutSolidColorFill);
      return true;
    } finally {
      if (uncachedResult) this.ops.release(uncachedResult);
    }
  }

  private mixBackdropWithResult(
    base: Framebuffer, target: Framebuffer, adjustedTexture: Texture, layer: Layer,
    clipBase: Texture | null, mask: Texture | null, precomposedTransparentFill: boolean, cutoutSolidColorFill: boolean,
  ): void {
    target.bind();
    this.adjustmentMixProgram.use();
    base.texture.bind(0);
    adjustedTexture.bind(1);
    this.adjustmentMixProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.adjustmentMixProgram.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
    this.adjustmentMixProgram.setUniform('uOpacity', layer.opacity);
    setBlendIfUniforms(this.adjustmentMixProgram, layer);
    if (clipBase) clipBase.bind(2);
    this.adjustmentMixProgram.setUniform('uClipBase', { kind: 'sampler2D', value: clipBase ? 2 : 0 });
    this.adjustmentMixProgram.setUniform('uHasClipBase', { kind: 'int', value: clipBase ? 1 : 0 });
    this.adjustmentMixProgram.setUniform('uPrecomposedMask', { kind: 'int', value: precomposedTransparentFill ? 1 : 0 });
    this.adjustmentMixProgram.setUniform('uCutoutColorFill', { kind: 'int', value: cutoutSolidColorFill ? 1 : 0 });
    const useMask = Boolean(mask && this.creativeSamplingMaskOnlyLayerId !== layer.id && !precomposedTransparentFill);
    if (useMask) mask!.bind(3);
    this.adjustmentMixProgram.setUniform('uMask', { kind: 'sampler2D', value: useMask ? 3 : 0 });
    this.adjustmentMixProgram.setUniform('uHasMask', { kind: 'int', value: useMask ? 1 : 0 });
    this.quad.drawFullscreen(this.adjustmentMixProgram);
  }

  private effectRoom(layer: Layer, document: Document, variant: CompositeVariant): ReturnType<typeof shapeEffectRoom> {
    const texture = variant === 'full' && layer.type === 'raster' ? this.resources.getTexture(layer.id) : null;
    const { fullWidth, fullHeight } = this.activeDocumentCoordFrame ?? { fullWidth: document.width, fullHeight: document.height };
    return texture && shapeEffectRoom(layer, { w: texture.width, h: texture.height }, { w: fullWidth, h: fullHeight }, document, this.caps.maxTextureSize);
  }

  private drawLayer(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    part: StylePart | null = null,
  ): boolean {
    const layerTexture = this.resources.getTexture(layer.id);
    if (!layerTexture) return false;
    const revision = this.sourceRevisions.get(layer.id) ?? 0;
    const room = this.effectRoom(layer, document, variant);
    if (!room) return this.drawLayerFrom(base, target, layer, layerTexture, revision, document, variant, clipBase, part);
    const { rect, partOf } = room;
    const placedRevision = `${revision}@${rect.x},${rect.y}${partOf ? `/${partOf.width}x${partOf.height}` : ''}`;
    let pixels = null as Framebuffer | null;
    let mask = null as Framebuffer | null;
    try {
      const asked = { width: rect.w, height: rect.h } as Texture;
      let source = this.ops.peekCachedLayerEffects(layer.id, asked, room.layer.effects, placedRevision);
      this.withScissorDisabled(() => {
        if (!source || source === asked) {
          pixels = this.pool.acquire(rect.w, rect.h);
          this.resampleDraftTexture(layerTexture, pixels.texture, { x: rect.x, y: rect.y, width: rect.w, height: rect.h });
          source = pixels.texture;
        }
        const own = layer.hasMask && layer.maskEnabled ? this.effectiveMask(layer) : null;
        if (own) mask = maskInRoom(this.gl, this.pool, own, room);
      });
      this.roomMask = mask;
      return this.ops.withBlursPlannedFor(partOf, () => this.drawLayerFrom(base, target, room.layer, source!, placedRevision, document, variant, clipBase, part));
    } finally {
      this.roomMask = null;
      for (const used of [pixels, mask]) if (used) this.pool.release(used);
    }
  }

  private drawLayerFrom(
    base: Framebuffer,
    target: Framebuffer,
    layer: Layer,
    layerTexture: Texture,
    sourceRevision: number | string,
    document: Document,
    variant: CompositeVariant,
    clipBase: Texture | null,
    part: StylePart | null,
  ): boolean {
    // Non-covering layers inside a cropped preview window keep their own local texture space;
    // clear the document window origin while running their effects so UV-based ops stay layer-local.
    const activeFrame = this.activeDocumentCoordFrame ?? null;
    const localLayerEffects = activeFrame !== null && (
      layer.offset.x !== 0
      || layer.offset.y !== 0
      || layer.size.w !== document.width
      || layer.size.h !== document.height
      || layerTexture.width !== document.width
      || layerTexture.height !== document.height
    );
    const effectedTexture = variant === 'full'
      ? this.withScissorDisabled(() => {
          if (localLayerEffects) this.ops.setDocumentCoordFrame(null);
          try {
            return this.ops.applyLayerEffects(
              layer.id,
              layerTexture,
              layer.effects,
              sourceRevision,
            );
          } finally {
            if (localLayerEffects) this.ops.setDocumentCoordFrame(activeFrame);
          }
        })
      : layerTexture;

    const enabledEffects = variant === 'full' ? layer.effects.filter((effect) => effect.enabled) : [];
    const styled = variant === 'full' && this.hasActiveStyles(layer);
    const placedSize = placedCopySize(layer, effectedTexture.width, effectedTexture.height);
    const effectsKey = enabledEffects.length === 0 || !(styled || placedSize)
      ? ''
      : JSON.stringify([
          enabledEffects,
          document.lutAssets
            ? Object.entries(document.lutAssets).map(([id, asset]) => `${id}:${asset.digest}`).sort().join(',')
            : '',
        ]);
    if (!placedSize) this.placedCopies?.invalidateLayer(layer.id);
    this.placedSourceKey = `${this.placedGeneration}|${sourceRevision}|${this.ops.isExactSpatialOps?.() ? 'exact' : 'fast'}|${effectsKey}`;

    if (variant === 'full') {
      if (styled) {
        const rawMask = layer.hasMask && layer.maskEnabled ? this.resources.getMask(layer.id) : null;
        return this.layerStyles.render(base, target, layer, effectedTexture, document, clipBase, {
          sourceRevision,
          maskTexture: rawMask,
          effectsKey: this.resizingLayerIds.includes(layer.id) ? `${effectsKey}|resizing` : effectsKey,
          exactSpatialOps: this.ops.isExactSpatialOps?.() ?? false,
          rims: this.rims,
          area: this.area,
          part,
        });
      }
      this.layerStyles?.invalidateLayer(layer.id);
    }

    return this.drawTextureLayer(base, part ? onPart(this.gl, target, part) : target, effectedTexture, layer, document, false, clipBase);
  }

  private hasActiveStyles(layer: Layer): boolean {
    return (
      layer.type === 'raster' &&
      Array.isArray(layer.styles) &&
      layer.styles.some((style) => style.enabled)
    );
  }

  private drawTextureLayer(
    base: Framebuffer,
    target: Pick<Framebuffer, 'bind'>,
    layerTexture: Texture,
    layer: Layer,
    document: Document,
    layerIsDocument: boolean | 'part',
    clipBase: Texture | null,
  ): boolean {
    const mask = layer.hasMask && layer.maskEnabled ? this.effectiveMask(layer) : null;
    const size = layerIsDocument || this.earlierPlacedSampling || this.resizingLayerIds.includes(layer.id) || !this.placedCopies ? null : placedCopySize(layer, layerTexture.width, layerTexture.height);
    if (!size) return this.drawLayerPixels(base, target, layerTexture, mask, layer, document, layerIsDocument, clipBase);
    const maskKey = mask ? `${mask.storageMutationGeneration}|${this.resources.getMaskGeneration(layer.id)}|${this.processedMasks.get(layer.id)?.key ?? ''}` : '';
    // Replays scissor in document space, but the copy is made and reused in the layer's own.
    const copy = this.withScissorDisabled(() => this.placedCopies.acquire(
      layer.id, `${layerTexture.storageMutationGeneration}|${this.placedSourceKey}|${maskKey}`, layerTexture, mask, size,
    ));
    try {
      return this.drawLayerPixels(base, target, copy.texture, null, layer, document, false, clipBase, true);
    } finally {
      copy.release();
    }
  }

  private drawLayerPixels(
    base: Framebuffer,
    target: Pick<Framebuffer, 'bind'>,
    layerTexture: Texture,
    mask: Texture | null,
    layer: Layer,
    document: Document,
    layerIsDocument: boolean | 'part',
    clipBase: Texture | null,
    premultiplied = false,
  ): boolean {
    const mode = getBlendModeDefinition(layer.blendMode === 'pass-through' ? 'normal' : layer.blendMode);
    target.bind();
    this.compositeProgram.use();
    // Groups and adjustment layers take the layerIsDocument short-circuit and never
    // carry a quad (ADR 0012); resolving it here keeps that exclusion in one place.
    const inverseHomography = layerIsDocument ? null : quadTransform(layer)?.inverse ?? null;
    const transformed = !layerIsDocument && (
      inverseHomography !== null ||
      Math.abs(layer.rotation) > 1e-6 ||
      Math.abs(layer.size.w - layerTexture.width) > 1e-6 ||
      Math.abs(layer.size.h - layerTexture.height) > 1e-6
    );
    const filter = transformed ? this.gl.LINEAR : this.gl.NEAREST;
    // Texture.setFilter binds the texture on unit 0 when the filter changes.
    // Finish every filter mutation before establishing the sampler bindings;
    // otherwise a linked mask changing NEAREST/LINEAR across quad + Undo can
    // replace the real backdrop on unit 0 immediately before the draw.
    layerTexture.setFilter(filter);
    mask?.setFilter(filter);
    base.texture.bind(0);
    layerTexture.bind(1);
    this.compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    this.compositeProgram.setUniform('uLayer', { kind: 'sampler2D', value: 1 });
    this.compositeProgram.setUniform('uDocumentSize', [document.width, document.height]);
    this.compositeProgram.setUniform('uLayerOffset', [layer.offset.x, layer.offset.y]);
    this.compositeProgram.setUniform('uLayerSize', [layer.size.w, layer.size.h]);
    this.compositeProgram.setUniform('uLayerRotation', layer.rotation);
    this.compositeProgram.setUniform('uUseHomography', { kind: 'int', value: inverseHomography ? 1 : 0 });

    if (inverseHomography) {
      this.compositeProgram.setUniform('uInverseHomography', homographyToColumnMajor(inverseHomography, this.homographyScratch));
    }

    this.rims?.setLayer(this.compositeProgram, layer, document, Boolean(layerIsDocument));

    this.compositeProgram.setUniform('uPremultiplied', { kind: 'int', value: premultiplied ? 1 : 0 });
    this.compositeProgram.setUniform('uOpacity', layer.opacity);
    this.compositeProgram.setUniform('uLayerIsDocument', { kind: 'int', value: layerIsDocument === 'part' ? 2 : layerIsDocument ? 1 : 0 });
    this.compositeProgram.setUniform('uFIndex', { kind: 'int', value: mode.fIndex });
    this.compositeProgram.setUniform('uBlendSpace', { kind: 'int', value: mode.blendSpace });
    this.compositeProgram.setUniform('uCompositeAtop', { kind: 'int', value: mode.compositeAtop ? 1 : 0 });
    this.compositeProgram.setUniform('uLegacyComposite', { kind: 'int', value: mode.family === 'legacy' ? 1 : 0 });
    this.compositeProgram.setUniform('uClampBlend', { kind: 'int', value: mode.clampBlend ? 1 : 0 });

    setBlendIfUniforms(this.compositeProgram, layer);

    if (mask) {
      mask.bind(2);
      this.compositeProgram.setUniform('uMask', { kind: 'sampler2D', value: 2 });
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 1 });
    } else {
      // Active samplers still participate in feedback validation when their branch is disabled.
      this.compositeProgram.setUniform('uMask', { kind: 'sampler2D', value: 0 });
      this.compositeProgram.setUniform('uHasMask', { kind: 'int', value: 0 });
    }

    if (clipBase) {
      clipBase.bind(3);
      this.compositeProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 3 });
      // Smaller than the photo, it belongs to a run drawn on a part of it, and so does the target.
      const onRunPart = clipBase.width < document.width || clipBase.height < document.height;
      this.compositeProgram.setUniform('uHasClipBase', { kind: 'int', value: onRunPart ? 2 : 1 });
    } else {
      this.compositeProgram.setUniform('uClipBase', { kind: 'sampler2D', value: 0 });
      this.compositeProgram.setUniform('uHasClipBase', { kind: 'int', value: 0 });
    }

    try {
      this.quad.drawFullscreen(this.compositeProgram);
    } finally {
      if (transformed) {
        layerTexture.setFilter(this.gl.NEAREST);
        mask?.setFilter(this.gl.NEAREST);
      }
    }
    return true;
  }

  /**
   * Mirrors a layer's pixels and its mask. `within` (top-left source pixels) mirrors only that part of the pixels about
   * its own middle, for a layer without a mask; the same call again is always the exact inverse.
   */
  flipLayerResources(layerId: string, horizontal: boolean, vertical: boolean, within?: RegionRect): void {
    this.materializeLazyBackupsForSource(layerId);
    const flip = (texture: Texture | null, part?: RegionRect) => {
      if (!texture) {
        return;
      }

      const temp = this.pool.acquire(texture.width, texture.height);

      try {
        temp.bind();
        this.flipProgram.use();
        texture.bind(0);
        this.flipProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.flipProgram.setUniform('uFlipH', { kind: 'int', value: horizontal ? 1 : 0 });
        this.flipProgram.setUniform('uFlipV', { kind: 'int', value: vertical ? 1 : 0 });
        // Texture rows run bottom up.
        this.flipProgram.setUniform('uWithin', part ? [
          part.x / texture.width, 1 - (part.y + part.h) / texture.height,
          (part.x + part.w) / texture.width, 1 - part.y / texture.height,
        ] : [0, 0, 1, 1]);
        this.quad.drawFullscreen(this.flipProgram);
        this.copyTexture(temp.texture, texture);
      } finally {
        this.pool.release(temp);
      }
    };

    flip(this.resources.getTexture(layerId), within);
    flip(this.resources.getMask(layerId));
    // A second flip puts the mask back, so undoing one restores the same answer.
    const { moves, h, v } = maskGeometryByLayer.get(layerId) ?? { moves: 0, h: false, v: false };
    maskGeometryByLayer.set(layerId, { moves, h: h !== horizontal, v: v !== vertical });
    this.bumpLayerSourceRevision(layerId);
    this.invalidate();
  }

  rotateLayerResources(layerId: string, clockwise: boolean): void {
    this.materializeLazyBackupsForSource(layerId);
    const oldTexture = this.resources.getTexture(layerId);

    if (!oldTexture) {
      return;
    }

    const oldMask = this.resources.getMask(layerId);
    const newWidth = oldTexture.height;
    const newHeight = oldTexture.width;

    const tempTexture = this.pool.acquire(newWidth, newHeight);
    let tempMask: Framebuffer | null = null;

    try {
      this.renderRotate(oldTexture, tempTexture, clockwise);
      tempMask = oldMask ? this.pool.acquire(oldMask.height, oldMask.width) : null;

      if (oldMask && tempMask) {
        this.renderRotate(oldMask, tempMask, clockwise);
      }

      // Both turned copies are ready before the old texture and mask are let go.
      const newMask = tempMask && this.wholeCopy(tempMask.texture, 'mask');
      try {
        this.resources.adoptLayerTexture(layerId, this.wholeCopy(tempTexture.texture, 'layer'));
      } catch (error) {
        newMask?.destroy();
        throw error;
      }
      if (newMask) this.resources.setMask(layerId, newMask);

      this.maskMoved(layerId);
      this.bumpLayerSourceRevision(layerId);
      this.invalidate();
    } finally {
      this.pool.release(tempTexture);

      if (tempMask) {
        this.pool.release(tempMask);
      }
    }
  }

  private renderRotate(source: Texture, target: Framebuffer, clockwise: boolean): void {
    target.bind();
    this.rotateProgram.use();
    source.bind(0);
    this.rotateProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.rotateProgram.setUniform('uClockwise', { kind: 'int', value: clockwise ? 1 : 0 });
    this.quad.drawFullscreen(this.rotateProgram);
  }

  private copyTexture(source: Texture, destination: Texture): void {
    if (source.width !== destination.width || source.height !== destination.height) {
      throw new Error(`Cannot copy textures with different dimensions: ${source.width} × ${source.height} → ${destination.width} × ${destination.height}.`);
    }

    this.withGlState(() => {
      this.assertNoGlCallError('before texture copy');
      // Copy is a whole-texture primitive. An inherited dirty-rect scissor
      // must never turn it into a partial history snapshot. The one exception
      // is the incremental region replay, whose document-space pool copies
      // (pass-through groups, clipping-run bases) are deliberately confined to
      // the replayed rect — see compositeRegion (ADR 0016 §4).
      if (!this.regionReplayActive) {
        this.gl.disable(this.gl.SCISSOR_TEST);
      }
      const target = new Framebuffer(this.gl, destination, false);
      try {
        target.bind();
        this.copyProgram.use();
        source.bind(0);
        this.copyProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(this.copyProgram);
        this.assertNoGlCallError('during texture copy');
      } finally {
        target.destroy();
      }
    });
  }

  private copyTextureChecked(source: Texture, destination: Texture, preserveExisting = true): boolean {
    if (source.width !== destination.width || source.height !== destination.height) return false;
    if (!preserveExisting) {
      this.copyTexture(source, destination);
      return this.textureStorageMatches(source, destination);
    }
    // Preserve the destination until the candidate is byte-for-byte proven.
    // Undo resources routinely pre-exist, so an optimistic draw is not an
    // acceptable transaction boundary.
    // Photo pixels borrow a pooled target, so stepping back and forth through a filter reuses one allocation.
    const lease = this.pool && this.formats
      && destination.internalFormat === this.formats.internalFormat
      && destination.format === this.formats.format
      && destination.type === this.formats.type
      ? this.pool.acquire(destination.width, destination.height)
      : null;
    let preserved = false;
    let rollback = lease?.texture ?? null;
    try {
      rollback ??= new Texture(this.gl, {
        width: destination.width,
        height: destination.height,
        internalFormat: destination.internalFormat,
        format: destination.format,
        type: destination.type,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      this.copyTexture(destination, rollback);
      preserved = true;
      this.copyTexture(source, destination);
      const matches = this.textureStorageMatches(source, destination);
      if (!matches) this.copyTexture(rollback, destination);
      return matches;
    } catch (error) {
      // Until the first copy lands, the rollback holds blank or another pass's pixels and the destination is untouched.
      try {
        if (preserved && rollback) this.copyTexture(rollback, destination);
      } catch {
        // Preserve the original failure. A context/error fault can make a GL
        // rollback impossible; the caller still fails closed and never bumps
        // the revision or publishes the candidate.
      }
      throw error;
    } finally {
      if (lease) this.pool.release(lease);
      else rollback?.destroy();
    }
  }

  private textureMatchesRgba8(texture: Texture, width: number, height: number, expected: Uint8Array): boolean {
    const readback = this.readTextureSrgb(texture, width, height, false);
    if (readback.width !== width || readback.height !== height || readback.data.length !== expected.length) {
      return false;
    }
    const actual = readback.data;
    const length = expected.length;
    for (let index = 0; index < length; index += 1) {
      if (actual[index] !== expected[index]) return false;
    }
    return true;
  }

  private maskMatchesAlpha8(layer: Layer, width: number, height: number, expected: Uint8Array): boolean {
    const readback = this.readMaskPixelsSrgb(layer);
    if (!readback || readback.width !== width || readback.height !== height || readback.data.length !== expected.length * 4) {
      return false;
    }
    const actual = readback.data;
    for (let index = 0; index < expected.length; index += 1) {
      const v = expected[index]!;
      const o = index * 4;
      if (actual[o] !== v || actual[o + 1] !== v || actual[o + 2] !== v || actual[o + 3] !== 255) {
        return false;
      }
    }
    return true;
  }

  /**
   * Exact native-carrier comparison for history copies. This intentionally
   * bypasses thumbnail conversion: RGBA16F values that quantize to the same
   * sRGB8 result must still fail a checked copy.
   */
  private textureStorageMatches(source: Texture, destination: Texture): boolean {
    if (source.width !== destination.width || source.height !== destination.height
      || source.internalFormat !== destination.internalFormat || source.format !== destination.format
      || source.type !== destination.type) return false;
    if (this.readback) {
      return this.readback.verifyTexturesMatchBitExact(source, destination);
    }
    const sourceSnapshot = captureRawTextureSnapshot(this.gl, source, 'resource-color', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    const destinationSnapshot = captureRawTextureSnapshot(this.gl, destination, 'resource-color', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    if (sourceSnapshot.storage !== destinationSnapshot.storage || sourceSnapshot.data.byteLength !== destinationSnapshot.data.byteLength) return false;

    const sourceBytes = new Uint8Array(sourceSnapshot.data.buffer, sourceSnapshot.data.byteOffset, sourceSnapshot.data.byteLength);
    const destinationBytes = new Uint8Array(destinationSnapshot.data.buffer, destinationSnapshot.data.byteOffset, destinationSnapshot.data.byteLength);
    const length = sourceBytes.length;
    for (let index = 0; index < length; index += 1) {
      if (sourceBytes[index] !== destinationBytes[index]) return false;
    }
    return true;
  }

  /** Batch boundary: always drains the GL error queue (see glErrorPolicy). */
  private assertNoGlError(stage: string): void {
    if (!glBatchClean(this.gl)) throw new Error(`WebGL error ${stage}.`);
  }

  /** Per-call check: dev builds or the debug flag only (see glErrorPolicy). */
  private assertNoGlCallError(stage: string): void {
    if (!glCallClean(this.gl)) throw new Error(`WebGL error ${stage}.`);
  }

  private withGlState<T>(operation: () => T): T {
    return keepGlState(this.gl, operation);
  }

  private drawableTexture(layerId: string, kind: DrawableKind): Texture | null {
    return kind === 'mask' ? this.resources.getMask(layerId) : this.resources.getTexture(layerId);
  }

  private readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {
    return this.readback.readTextureSrgb(texture, width, height, maskOnly);
  }

  /**
   * The selection texture, made current for `selection`. Only paint and Quick Mask read it, and each asks here; an
   * adjustment keeps the area it was made in (AdjustmentArea.ts) and never follows the live selection.
   * Null when the graphics card had no room. Nothing is kept of a refused one: the next caller asks again.
   */
  private selectionTextureFor(selection: NonNullable<Document['selection']>): Texture | null {
    if (selection.id !== this.syncedSelectionId) {
      const { width, height, data, bounds } = selection;
      if (!glWorkAccepted(this.gl, () => this.resources.updateSelectionTexture(width, height, data, bounds))) {
        this.resources.updateSelectionTexture(width, height, null);
        this.syncedSelectionId = null;
        return null;
      }
      this.syncedSelectionId = selection.id;
    }
    return this.resources.getSelectionTexture();
  }

  /** Frees unused area textures. A frame drawn while one was refused is not reused, so this one tries again. */
  private syncAdjustmentAreas(document: Document): void {
    this.ops.keepAdjustmentAreas?.(document);
    this.forgetRefusedAreas();
  }

  private forgetRefusedAreas(): void {
    if (this.ops.forgetRefusedAreas?.()) this.invalidate();
  }

  /** Frees the selection texture once nothing is selected. */
  private syncSelection(document: Document): void {
    if (document.selection || this.syncedSelectionId === null) return;
    this.resources.updateSelectionTexture(document.width, document.height, null);
    this.syncedSelectionId = null;
  }

  private ensureComparisonSnapshot(width: number, height: number): Texture {
    if (this.comparisonSnapshot) {
      if (this.comparisonSnapshot.width !== width || this.comparisonSnapshot.height !== height) {
        this.comparisonSnapshot.resize(width, height);
        this.invalidateComparisonCapture();
      }

      return this.comparisonSnapshot;
    }

    this.comparisonSnapshot = this.createRgba8Texture(width, height);
    this.invalidateComparisonCapture();
    return this.comparisonSnapshot;
  }

  private invalidateComparisonCapture(): void {
    this.comparisonCaptureKey = null;
    this.comparisonCaptureSelection = null;
  }

  private releaseComparisonSnapshot(): void {
    this.comparisonSnapshot?.destroy();
    this.comparisonSnapshot = null;
    this.invalidateComparisonCapture();
  }

  private ensureCompositeTargets(width: number, height: number): void {
    if (this.accumulatorA && this.accumulatorB && this.cachedWidth === width && this.cachedHeight === height) {
      return;
    }

    if (this.accumulatorA && (this.accumulatorA.texture.width !== width || this.accumulatorA.texture.height !== height)) { this.accumulatorA.destroy(); this.accumulatorA = null; }
    if (this.accumulatorB && (this.accumulatorB.texture.width !== width || this.accumulatorB.texture.height !== height)) { this.accumulatorB.destroy(); this.accumulatorB = null; }
    if (
      this.prefixComposite
      && (
        this.prefixComposite.texture.width !== width
        || this.prefixComposite.texture.height !== height
        || width * height > Compositor.PREFIX_COMPOSITE_MAX_PIXELS
      )
    ) {
      this.destroyPrefixComposite();
    }
    this.accumulatorA ??= Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.accumulatorB ??= Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.cachedComposite = null;
    this.cachedRootScopeKey = null;
    this.cachedRootEntryKeys = null;
    this.penultimateComposite = null;
    this.penultimateEntryKeys = null;
    this.invalidatePrefixCompositeKey();
    this.cachedDocumentId = null;
    this.cachedLayers = null;
    this.cachedSelection = null;
    this.cachedRevision = -1;
    this.cachedVariant = 'full';
    this.cachedWidth = width;
    this.cachedHeight = height;
    // Fresh targets carry no valid content — a pending region from the old
    // targets must never be trusted against them (ADR 0016 bail ladder).
    this.pendingDirty = null;
  }

  private isRenderedLayerId(layerId: string): boolean {
    return !this.cachedLayers || this.cachedLayers.some((layer) => layer.id === layerId);
  }

  private noteRecoveryRegion(layerId: string, kind: DrawableKind, rect: RegionRect, revisionBefore: number): void {
    if (!this.recoveryRegionRuns) return;
    const prefix = this.getLayerTextureRevisionPrefix(layerId);
    if (!prefix) {
      this.recoveryRegionRuns.delete(layerId);
      return;
    }
    const layerRect: RegionRect | null = kind === 'layer' ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null;
    let run = this.recoveryRegionRuns.get(layerId);
    if (!run || run.texturePrefix !== prefix || run.baseRevision + run.count !== revisionBefore) {
      run = {
        texturePrefix: prefix,
        baseRevision: revisionBefore,
        count: 0,
        lastObservedRevision: -1,
        steps: [],
      };
      this.recoveryRegionRuns.set(layerId, run);
    }
    run.count += 1;
    const lastStep = run.steps.length > 0 ? run.steps[run.steps.length - 1] : undefined;
    if (lastStep && revisionBefore !== run.lastObservedRevision) {
      lastStep.revisionEnd = revisionBefore + 1;
      lastStep.rect = unionRegionRect(lastStep.rect, layerRect);
    } else {
      run.steps.push({
        revisionStart: revisionBefore,
        revisionEnd: revisionBefore + 1,
        rect: layerRect,
      });
      if (run.steps.length > MAX_RECOVERY_DIRTY_STEPS) {
        run.steps.shift();
        const oldest = run.steps[0]!;
        run.baseRevision = oldest.revisionStart;
        run.count = (revisionBefore + 1) - run.baseRevision;
      }
    }
  }

  /**
   * A content edit, not a resource teardown: the revision-bearing effect-cache
   * key already forces a recompute, so the cached framebuffer is marked stale
   * and reused rather than destroyed. `disposeLayerResource` still frees it.
   * Ephemeral backup resources that are not in the cached layer graph keep the
   * composite intact so starting a stroke does not force a full recomposite.
   */
  bumpLayerSourceRevision(layerId: string): void {
    this.sourceRevisions.set(layerId, (this.sourceRevisions.get(layerId) ?? 0) + 1);
    this.recoveryRegionRuns?.delete(layerId);
    this.ops.markLayerStale(layerId);
    this.layerStyles?.invalidateLayer(layerId, true);
    if (this.displayPyramid && this.resources) {
      const layerTex = this.resources.getTexture(layerId);
      if (layerTex) {
        this.displayPyramid.invalidateSource(layerTex);
      }
    }
    if (this.isRenderedLayerId(layerId)) {
      this.invalidate();
    }
  }

  /**
   * Region-carrying variant of {@link bumpLayerSourceRevision} for the two
   * scissored drawable seams (ADR 0016 §1). Advances the same revision and
   * effect-cache staleness bookkeeping and bumps `contentGeneration` (the
   * comparison capture key reads it), but records the edit's geometry in
   * `pendingDirty` instead of resetting the whole-frame cache key — that is
   * what lets `compositeVariant` replay only the affected tiles.
   */
  private bumpLayerSourceRevisionRegion(layerId: string, kind: DrawableKind, rect: RegionRect): void {
    this.creativeCaptures?.revokeAll();
    const revisionBefore = this.sourceRevisions.get(layerId) ?? 0;
    this.residentCheckpoint?.noteRegion(layerId, kind, rect, revisionBefore);
    this.noteRecoveryRegion(layerId, kind, rect, revisionBefore);
    this.sourceRevisions.set(layerId, revisionBefore + 1);
    this.ops.markLayerStale(layerId);
    this.layerStyles?.invalidateLayer(layerId, true);
    this.contentGeneration += 1;
    if (kind === 'layer' && this.displayPyramid && this.resources) {
      const layerTex = this.resources.getTexture(layerId);
      if (layerTex) {
        this.displayPyramid.noteDirtyRegion(layerTex, rect, layerTex.width, layerTex.height, this.contentGeneration);
      }
    }

    if (this.pendingDirty !== 'full') {
      this.pendingDirty = unionDirtyState(this.pendingDirty, { layerId, kind, rect });
    }
  }

  private takeTextureMemory(texture: Texture): void {
    this.withGlState(() => takeTextureMemory(this.gl, texture));
  }

  /** Kept as a method so the fake-GL suites can substitute the copy; the GL work is in `blitLazyBackupTileRuns`. */
  private blitLazyBackupTiles(
    source: Texture,
    destination: Texture,
    width: number,
    height: number,
    tilesX: number,
    tilesY: number,
    mask: Uint8Array,
    matchValue: number,
  ): void {
    if (!mask.includes(matchValue)) return;
    this.withGlState(() => {
      this.gl.disable(this.gl.SCISSOR_TEST);
      blitLazyBackupTileRuns(this.gl, source, destination, width, height, tilesX, tilesY, mask, matchValue);
    });
  }

  /** Pages in the not-yet-copied tiles marked 1 in `toCopy`, then records them as copied. */
  private copyLazyBackupTiles(lazy: LazyBackupEntry, source: Texture, backup: Texture, toCopy: Uint8Array): void {
    if (!toCopy.includes(1)) return;
    this.blitLazyBackupTiles(source, backup, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, toCopy, 1);
    for (let i = 0; i < toCopy.length; i += 1) {
      if (toCopy[i] === 1) lazy.copiedTiles[i] = 1;
    }
  }

  private ensureLazyBackupBeforeRegionWrite(
    backupId: string,
    layerId: string,
    kind: DrawableKind,
    writeRect: { x: number; y: number; w: number; h: number },
    extraReadRect?: { x: number; y: number; w: number; h: number } | null,
  ): void {
    if (this.lazyLayerBackups && this.lazyLayerBackups.size > 0) {
      for (const [otherId, otherLazy] of [...this.lazyLayerBackups.entries()]) {
        if (otherId !== backupId && otherLazy.sourceId === layerId && otherLazy.kind === kind) {
          this.materializeLazyBackup(otherId);
        }
      }
    }
    const lazy = this.lazyLayerBackups?.get(backupId);
    if (!lazy) return;
    if (lazy.sourceId !== layerId || lazy.kind !== kind) {
      this.materializeLazyBackupsForSource(layerId, kind);
      return;
    }
    const source = kind === 'mask' ? this.resources.getMask(layerId) : this.resources.getTexture(layerId);
    const backup = this.resources.getTexture(backupId);
    if (!source || !backup) return;

    const toCopy = new Uint8Array(lazy.copiedTiles.length);
    const markForCopy = (rect: { x: number; y: number; w: number; h: number }) => {
      forEachLazyBackupTile(lazy, rect.x, rect.y, rect.w, rect.h, (index) => {
        if (lazy.copiedTiles[index] === 0) toCopy[index] = 1;
      });
    };
    markForCopy(writeRect);
    if (extraReadRect) {
      markForCopy(extraReadRect);
    }
    this.copyLazyBackupTiles(lazy, source, backup, toCopy);
    forEachLazyBackupTile(lazy, writeRect.x, writeRect.y, writeRect.w, writeRect.h, (index) => {
      lazy.dirtyTiles[index] = 1;
    });
  }

  private ensureLazyBackupForRead(
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
  ): void {
    const lazy = this.lazyLayerBackups?.get(sourceId);
    if (!lazy || rects.length === 0) return;
    const source = lazy.kind === 'mask' ? this.resources.getMask(lazy.sourceId) : this.resources.getTexture(lazy.sourceId);
    const backup = this.resources.getTexture(sourceId);
    if (!source || !backup) return;

    const toCopy = new Uint8Array(lazy.copiedTiles.length);
    for (const rect of rects) {
      forEachLazyBackupTile(lazy, rect.x, rect.y, rect.width, rect.height, (index) => {
        // A dirty tile no longer holds what the backup stands for; only a pre-write copy may fill it.
        if (lazy.copiedTiles[index] === 0 && lazy.dirtyTiles[index] === 0) toCopy[index] = 1;
      });
    }
    this.copyLazyBackupTiles(lazy, source, backup, toCopy);
  }

  private materializeLazyBackup(backupId: string): void {
    const lazy = this.lazyLayerBackups?.get(backupId);
    if (!lazy) return;
    if (lazy.held && this.gl.isContextLost()) return;
    this.lazyLayerBackups.delete(backupId);
    const source = lazy.kind === 'mask' ? this.resources.getMask(lazy.sourceId) : this.resources.getTexture(lazy.sourceId);
    const backup = this.resources.getTexture(backupId);
    if (!source || !backup) return;
    if (!lazy.copiedTiles.includes(0)) return;
    const fill = () => this.blitLazyBackupTiles(source, backup, lazy.width, lazy.height, lazy.tilesX, lazy.tilesY, lazy.copiedTiles, 0);
    if (lazy.held) {
      // History holds this one, and what it holds counts as the same picture as before. Refused by the card, it stays on
      // demand, and whoever asked is refused too: nothing may change the layer while its pixels are nowhere else.
      if (glWorkAccepted(this.gl, fill)) return;
      this.lazyLayerBackups.set(backupId, lazy);
      throw outOfGraphicsMemory();
    }
    fill();
    lazy.copiedTiles.fill(1);
    this.sourceRevisions?.set(backupId, (this.sourceRevisions.get(backupId) ?? 0) + 1);
  }

  private materializeLazyBackupsForSource(layerId: string, kind?: DrawableKind): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) return;
    for (const [backupId, lazy] of [...this.lazyLayerBackups.entries()]) {
      if (lazy.sourceId === layerId && (kind === undefined || lazy.kind === kind)) {
        this.materializeLazyBackup(backupId);
      }
    }
  }

  private materializeAllLazyBackups(): void {
    if (!this.lazyLayerBackups || this.lazyLayerBackups.size === 0) return;
    for (const backupId of [...this.lazyLayerBackups.keys()]) {
      this.materializeLazyBackup(backupId);
    }
  }
}
