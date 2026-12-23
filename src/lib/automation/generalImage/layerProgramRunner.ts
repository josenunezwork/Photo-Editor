import { groundCompositeFrameRefusal } from './groundCompositeFrame';
import { isStructuralRemovalFill } from './structuralRemovalFill';
import {
  detectStraightStructuralLines,
  extractStructuralLineProtectionConstraint,
  type StructuralLineProtectionConstraint,
} from './structuralLineProtection';
import { paidMarkSourceScope, paidRemovalZone, registerPaidRequestMask, removalZoneReach } from './paidMarkFootprint';
import { workerRefusalBehaviour } from './sources/workerRefusalReasons';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { isRecord } from '@/lib/guards';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { resampleFramingRgba } from '@/lib/marketplace/resample';
import type { Size } from '@/lib/marketplace/types';
import { applyExteriorRingGrain, resampleRgbaCatmullRom } from './detailTransfer';
import type { BlendSpec } from './blendSpec';
import { screenedPoissonBlend } from './screenedPoissonBlend';
import { computePhotoPhysicsProfile } from './photoPhysicsProfile';
import { detectOpenBevelRim } from './sources/bevelRimCleanup';
import { renderLayerSource, type CompositedLayerSource } from './sources/layerSourceComposite';
import { MAX_PROJECT_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import {
  generalImageFrameMarginPixels,
  generalImageFramePreviewSize,
  generalImageResizePreviewSize,
  layerPhotoReframeSize,
  layerPhotoReframeUsesWorkingGrid,
  mirrorGeneralImageFrameMask,
  mirrorGeneralImageFrameRgba,
  parseGeneralImageFrameTransform,
  planGeneralImageExpansion,
  type GeneralImageFrameMirror,
  type GeneralImageRetainedFrame,
  unmirrorGeneralImageFrameMask,
} from './framing';
import { generalImageFrameExtensionMask, planGeneralImageFrame, renderGeneralImageFrame, renderGeneralImageFrameExtension, renderSelectiveCrop, retainedFrameTransform, unwarpRetainedFrameMask, warpRetainedFrameMaskOnto } from './framingRaster';
import { groundedCropMarks, planSelectiveCrop } from './selectiveCrop';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';
import { assertCompositeProductBytes, bindCompositeProductPreview, isGroundCompositeLayer, resolveCompositeProduct, restoreCompositeProduct, type CompositeProductInterior } from './compositeProductProtection';
import { applyAdjustmentNodeToRaster, carryLinearSteps, hasLinearSteps, lostLinearSteps } from './layerProgramAdjustments';
import { encodeGeneralImagePixels } from './pixels';
import { describeSourceKind, SourceUnavailableError } from './sources/types';
import { copyLayerEdgeReplay, decontaminateMatteRim } from './matteEdge';
import { plainFillMayReplace } from './removalProductCover';
import { physicalRecolorSettings, physicalRecolorWriteScope, resolveProgramRecolorTargets } from './recolorLayer';
import type { RecolorTarget } from './targetColorResolver';
import { collectMatteRefs, computeRing, DEFAULT_MATTE_BAND_PX, extractMatteCrop, matteWriteScope, projectWriteScope, resolveGroundedMark } from './matteExpr';
import { admitsDonorBevelRim, excludeBevelPerson, type BevelRimExclusion, admitBevelRim, projectBevelRimToNative, admitsSoftWithin, conservativeWritePermission, constrainMatteWrites, exactMatteScope, layerWriteScope, limitWriteAlpha, localRemovalWriteScope, paidMarkWriteScope, paidZoneWriteScope } from './matteWriteScope';
import { canSnapRetainedMask } from './nativeMaskReplay';
import { isRemovalRequest } from './removalRequest';
import { hasMeasuredMarkCollar, limitMarkCollar, resolveLayerMatte } from './markCollarRepair';
import { measureGroundedMarkCoverage, resolveGroundedMarkTargets, type GroundedMarkCoverage } from './measuredVerification';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { planPerspectiveFrame, type PerspectiveSearchRegion } from './perspectiveStraighten';
import { perspectiveProgramScopeAllowed, PERSPECTIVE_STRAIGHTEN_COPY } from './perspectiveStraightenRequest';
import { GENERAL_IMAGE_UPSCALE_COPY } from './upscale';
import { renderLayerUpscaleRaster, retainLayerUpscale, type GeneralImageUpscaler } from './upscaleRaster';
import type { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';
import { FRAME_EXTENSION_PART, isFrameExtensionMatte } from './frameExtensionMatte';
import { downsampleWholePhotoRgba } from './wholePhotoScale';
import { measureSceneGeometry } from './sceneModelAnalysis';
import { canExecuteNativeRoi, copyNativeRoiPatch, nativeContextPadPx, padPixelRect, previewNativeRoi, retainNativeRoi, type NativeRoiPatch } from './nativeRoiExecution';
import type {
  AdjustmentNodeValue,
  DetailTransferMode,
  Layer,
  LayerProgram,
  LayerEdgeReplay,
  LayerRenderCache,
  LayerRenderCacheEntry,
  MatteExpr,
  MatteGrid,
  MatteWriteScope,
  NormRect,
  PartAtlas,
  EveryPartAtlasMethod,
  PartAtlasPartMeta,
  PartRef,
  PixelRect,
  Raster,
  ReframeSpec,
  RenderProgramFn,
  RenderTarget,
  ResolvedMatte,
  ResolveMatteFn,
  Rgb,
  RgbCrop,
  RunSourceFn,
  SelectiveCropSpec,
  Source,
} from './layerProgramTypes';
import type { GeneralImagePixels } from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Execution Contracts and Source Refusals — Partial previews, layer traces, retained layers, and renderer dependencies.
//   2. Atlas Reframing and Renderer Inputs — Maps grounding and permissions across frame changes and defines the execution inputs.
//   3. Layer Identity and Render Cache — Suffix replay eligibility, raster and matte hashes, and cache lifecycle.
//   4. Frame Geometry and Raster Transforms — Crop and matte helpers, reframing plans, and photo resize.
//   5. Generative Scope and Local Write Limits — Protected regions, mark footprints, and limits on removal writes.
//   6. Native Region Blending — Native-resolution crops, blend detail, and bounded raster updates.
//   7. Program Execution and Partial Delivery — The ordered layer loop, fenced preview publication, and renderer entry point.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Execution Contracts and Source Refusals ─────────────────────────────────
export interface LayerProgramPartialFrame {
  readonly layerId: string;
  readonly steerEpoch: number;
  readonly index: number;
  readonly total: number;
  readonly pixels: GeneralImagePixels;
}

export type LayerProgramPartialListener = (partial: LayerProgramPartialFrame) => void;

/** Carries layer attribution when a patch layer's Source is unavailable or refuses the region. */
export class LayerSourceRefusedError extends SourceUnavailableError {
  readonly layerId: string;

  constructor(layerId: string, sourceKind: string, message: string) {
    super(sourceKind, message);
    this.name = 'LayerSourceRefusedError';
    this.layerId = layerId;
  }
}

/**
 * A worker refusal for one tile of a tiled request. It judges that tile's slice of the matte, not the region, so the
 * deterministic refusal table does not apply to it. The error keeps the base name, so its reported text is unchanged.
 */
export class TileSourceRefusedError extends SourceUnavailableError {}

/**
 * How a worker refusal behaves on a re-sent request: `region`, `context`, or null for transient. The closed table lives
 * in `sources/workerRefusalReasons.ts`, pinned there to the worker's wording.
 */
export function deterministicWorkerRefusal(sourceKind: string, reason: string): 'region' | 'context' | null {
  return workerRefusalBehaviour(sourceKind, reason);
}

export function isLocalPersonRemovalSource(source: Source): boolean {
  if ('fill' in source) return source.fill === 'match-ring' || isStructuralRemovalFill(source.fill);
  if ('inpaint' in source) return source.inpaint === 'donor' || source.inpaint === 'lama';
  return 'op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark');
}

export function maskCoversPersonHalf(
  person: Uint8Array, size: Size | undefined, roi: PixelRect, alpha: Uint8Array, limit?: Uint8Array,
): boolean {
  const frame = size && person.length === size.width * size.height ? size : undefined;
  const roiPixels = roi.width * roi.height;
  if (alpha.length !== roiPixels || (!frame && person.length !== roiPixels)) return false;
  let covered = 0;
  for (let y = 0; y < roi.height; y++) {
    const fy = roi.y + y;
    if (frame && (fy < 0 || fy >= frame.height)) continue;
    for (let x = 0; x < roi.width; x++) {
      const fx = roi.x + x;
      if (frame && (fx < 0 || fx >= frame.width)) continue;
      const i = y * roi.width + x;
      const p = frame ? fy * frame.width + fx : i;
      if (alpha[i] && (!limit || limit[i]) && person[p]) covered++;
    }
  }
  if (covered === 0) return false;
  // A small mark on a person can fill its own matte without covering half of the person.
  const maxPersonPixels = covered * 2;
  let personPixels = 0;
  for (const value of person) {
    if (value && ++personPixels > maxPersonPixels) return false;
  }
  return true;
}

export function atlasCoversReliablePersonHalf(
  atlas: PartAtlas, grid: MatteGrid, size: Size, matte: Pick<ResolvedMatte, 'roi' | 'alpha'>, limit?: Uint8Array,
): boolean {
  if (!matte.alpha.length) return false;
  const parts = atlas.listPartMeta?.() ?? atlas.listParts().map(part => atlas.getPartMeta?.({ part }));
  const framePixels = size.width * size.height;
  for (const part of parts) {
    if (part?.kind !== 'person' || !part.reliable) continue;
    const ref = { part: part.id };
    if (!atlas.isReliable(ref)) continue;
    let mask = atlas.getMask(ref, grid);
    if (mask?.length !== framePixels && grid === 'native-roi'
      && size.width === atlas.workingSize.width && size.height === atlas.workingSize.height) {
      mask = atlas.getMask(ref, 'working');
    }
    if (mask?.length === framePixels && maskCoversPersonHalf(mask, size, matte.roi, matte.alpha, limit)) return true;
  }
  return false;
}

export interface LayerExecutionTrace {
  readonly section: 'pre' | 'post';
  readonly layerId: string;
  readonly kind: Layer['kind'];
  readonly parentDigest: string;
  readonly layerHash: string;
  readonly outputDigest: string;
  readonly fromCache: boolean;
  readonly roi: PixelRect;
  readonly matteReliable: boolean;
  readonly changedPixels: number;
  readonly outsideMatteMaxDelta: number;
}

export interface RetainedProgramPatchLayer {
  readonly section: 'pre' | 'post';
  readonly layerId: string;
  readonly roi: PixelRect;
  readonly sourceSize: Size;
  readonly patch: Raster;
  readonly workingSource: Raster | null;
  readonly alpha: Uint8Array;
  readonly markWrites?: Uint8Array;
  /**
   * The draft's pixels in `roi` right after this layer ran (preview only): the patch as the draft showed it, after
   * detail transfer, the write limit and `blend`. The removal witness reads it to take a later adjustment's writes
   * back to what this layer left (layerProgramFlow `removalAloneRaster`).
   */
  readonly written?: Raster;
  readonly targetCoverage?: readonly GroundedMarkCoverage[];
  readonly preserveAlpha?: true;
  readonly preserveCoverage?: true;
  readonly band: Uint8Array;
  readonly detail: DetailTransferMode;
  readonly nativeReplay?: LayerEdgeReplay;
  readonly blend?: BlendSpec;
  readonly nativeRoi?: NativeRoiPatch;
  readonly nativeWriteLimit?: (roi: PixelRect, raster: Raster) => Uint8Array;
  readonly excludeDetailMask?: Uint8Array;
  readonly nativeProtection?: (roi: PixelRect, size: Size) => Uint8Array | null;
}

export interface RetainedProgramAdjustmentLayer {
  readonly section: 'pre' | 'post';
  readonly layerId: string;
  readonly id?: string;
  readonly curveSampling?: 'editor';
  readonly name: string;
  readonly node: AdjustmentNodeValue;
  readonly roi: PixelRect;
  readonly mask: Uint8Array;
  readonly maskSize: Size;
  readonly nativeWriteLimit?: (roi: PixelRect, source: Raster) => Uint8Array;
}

export interface LayerProgramExecutionResult {
  readonly raster: Raster;
  readonly outputDigest: string;
  readonly steerEpoch: number;
  readonly target: RenderTarget;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly traces: readonly LayerExecutionTrace[];
  readonly reframeFromCache: boolean;
  readonly reframeFrame: GeneralImageRetainedFrame | null;
  /** Snapshot immediately before `program.reframe` on the source grid (null when `program.reframe === null`). */
  readonly preReframeRaster?: Raster | null;
  /** Snapshot immediately after `program.reframe` on the output grid (null when `program.reframe === null`). */
  readonly postReframeRaster?: Raster | null;
  readonly retainedPatches: readonly RetainedProgramPatchLayer[];
  readonly retainedAdjustments: readonly RetainedProgramAdjustmentLayer[];
  readonly productInterior?: CompositeProductInterior;
  readonly aborted: boolean;
}

export interface LayerProgramRunnerDeps {
  /** Working-resolution source raster used for `target === 'preview'`. */
  readonly workingSource: Raster;
  /** Native-resolution source raster used for `target === 'native-keep'`; defaults to `workingSource`. */
  readonly nativeSource?: Raster;
  readonly readNativeRoi?: (roi: PixelRect) => Promise<Uint8Array | null>;
  readonly catalogueRevision?: typeof ROLE_PROGRAM_SCHEMA;
  /** Local geometry executors can supply a source-bound reframe with a retained native recipe. */
  readonly executeReframe?: (
    source: Raster,
    reframe: ReframeSpec,
  ) => Promise<Readonly<{ raster: Raster; frame: GeneralImageRetainedFrame | null }>>;
  readonly upscaleReframe?: GeneralImageUpscaler;
  readonly retainedReframe?: (reframe: ReframeSpec) => GeneralImageRetainedFrame | undefined;
  /** Optional post-reframe atlas when `program.reframe !== null` and `program.post.length > 0`. */
  readonly postAtlas?: PartAtlas | ((reframed: Raster, target: RenderTarget) => PartAtlas);
  /** Device matte evaluator (`L1` production implementation or test double). */
  readonly resolveMatte: ResolveMatteFn;
  /** Plug-in pixel producer (`L1` production implementation or test double). */
  readonly runSource: RunSourceFn;
  /** Reads the single captured reference only when a plan asks to match its lighting. */
  readonly readToneReference?: () => Raster | null;
  readonly requireGenerativeProtection?: boolean;
  readonly goal?: string;
  readonly recolorGoal?: (layerId: string) => string | undefined;
  readonly recolorTargets?: ReadonlyMap<string, RecolorTarget>;
  /** User-drawn permission on the source grid. Layers after geometry use its transformed coverage. */
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Size }> | null;
  readonly writePermissionMask?: Readonly<{ alpha: Uint8Array; size: Size; nativeRect?: PixelRect }> | null;
  /** Optional display-only progressive frame listener fenced by `steerEpoch`; never cached or written to History. */
  readonly onPartialPreview?: LayerProgramPartialListener;
  /** Optional abort signal cancelling async source execution cleanly. */
  readonly signal?: AbortSignal;
  /** Optional live epoch check returning false if the person steered past `program.steerEpoch`. */
  readonly isSteerEpochCurrent?: (epoch: number) => boolean;
}

// ── 2. Atlas Reframing and Renderer Inputs ─────────────────────────────────────
let frameMirrorMappingReached = 0;
/** How often a source-grid mask was mirrored before a frame warp (test probe; 0 for every frame without `mirror`). */
export function layerFrameMirrorMappingCount(): number {
  return frameMirrorMappingReached;
}

/** keepReadable boxes live on the retained frame's own `transform.source`; a native frame keeps that grid here. */
const nativeFrameMirrorGrids = new WeakMap<GeneralImageRetainedFrame, Size>();
function layerFrameMirrorGrid(frame: GeneralImageRetainedFrame): Size {
  return nativeFrameMirrorGrids.get(frame) ?? frame.transform.source;
}

/**
 * The retained frame re-based on the native grid for an expanded frame (every other frame is returned as is). Its
 * transform's source becomes the native size, so a mirror's keepReadable boxes keep the retained frame's own grid.
 */
export function layerProgramNativeFrame(frame: GeneralImageRetainedFrame, nativeSize: Size, output: Size): GeneralImageRetainedFrame {
  if (!frame.nativeExpansion) return frame;
  const native: GeneralImageRetainedFrame = { ...frame, transform: retainedFrameTransform(frame, nativeSize, output) };
  if (frame.mirror) nativeFrameMirrorGrids.set(native, layerFrameMirrorGrid(frame));
  return native;
}

/**
 * Places a source-grid mask on a retained frame's output. A mirrored frame flips its source (keepReadable boxes keep
 * their own pixel order) before the warp, so the mask follows the pixels it covers; every other frame is main's warp.
 */
export function warpLayerFrameMaskOnto(
  mask: Uint8Array, frame: GeneralImageRetainedFrame, source: Size, output: Size, inward = false,
): Uint8Array {
  if (!frame.mirror) return warpRetainedFrameMaskOnto(mask, frame, source, output, inward);
  frameMirrorMappingReached += 1;
  const placed = mirrorGeneralImageFrameMask(mask, source, frame.mirror, layerFrameMirrorGrid(frame));
  return warpRetainedFrameMaskOnto(placed, frame, source, output, inward);
}

export function reframeLayerProgramAtlas(atlas: PartAtlas, frame: GeneralImageRetainedFrame, inputGrid: MatteGrid, size = frame.transform.output): EveryPartAtlasMethod {
  const inputSize = inputGrid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const warped = new Map<string, Uint8Array | null>();
  const projectMask = (ref: PartRef, field: 'edit' | 'mark', roi?: PixelRect) => {
    const key = 'part' in ref ? `${field}:part:${ref.part}` : `${field}:pick:${ref.pick}`;
    if (!warped.has(key)) {
      if (field === 'edit' && 'part' in ref && ref.part === FRAME_EXTENSION_PART && frame.nativeExpansion) {
        warped.set(key, generalImageFrameExtensionMask(frame.transform, size));
      } else {
        const sourceMask = field === 'edit' ? atlas.getMask(ref, inputGrid) : atlas.getMarkCore?.(ref, inputGrid);
        warped.set(key, sourceMask ? warpLayerFrameMaskOnto(sourceMask, frame, inputSize, size) : null);
      }
    }
    const mask = warped.get(key) ?? null;
    if (!mask || !roi) return mask;
    const crop = new Uint8Array(roi.width * roi.height);
    for (let row = 0; row < roi.height; row += 1) {
      const offset = (roi.y + row) * size.width + roi.x;
      crop.set(mask.subarray(offset, offset + roi.width), row * roi.width);
    }
    return crop;
  };
  const projectedScopes = new Map<string, Uint8Array>();
  const warpScope = (key: string, scope: MatteWriteScope, roi: PixelRect, softEdges?: boolean) => {
    let mask = projectedScopes.get(key);
    if (!mask) {
      const input = scope(inputGrid, { x: 0, y: 0, ...inputSize }, inputSize, softEdges);
      mask = warpLayerFrameMaskOnto(input, frame, inputSize, size, true);
      projectedScopes.set(key, mask);
    }
    return projectWriteScope(mask, size, size, roi);
  };
  const projectedMeta = new Map<string, PartAtlasPartMeta | null>();
  const projectMeta = (part: PartAtlasPartMeta): PartAtlasPartMeta | null => {
    if (projectedMeta.has(part.id)) return projectedMeta.get(part.id) ?? null;
    const mask = projectMask({ part: part.id }, 'edit');
    const bounds = mask && alphaBoundingBox(mask, size, 128);
    let coverage = 0;
    if (mask && bounds) for (const value of mask) if (value >= 128) coverage += 1;
    const result = bounds ? { ...part, coverage: coverage / (size.width * size.height), box: {
      left: Math.round(bounds.x * 10_000 / size.width),
      right: Math.round((bounds.x + bounds.width) * 10_000 / size.width),
      top: Math.round(bounds.y * 10_000 / size.height),
      bottom: Math.round((bounds.y + bounds.height) * 10_000 / size.height),
    } } : null;
    projectedMeta.set(part.id, result);
    return result;
  };
  const listGrids = () => (atlas.listGrids?.() ?? []).flatMap(grid => {
    const cells = grid.cells.flatMap(cell => {
      const part = atlas.getPartMeta?.({ part: cell.partId });
      const projected = part && projectMeta(part);
      return projected ? [{ ...cell, box: projected.box }] : [];
    });
    return cells.length === grid.cells.length ? [{ ...grid, cells }] : [];
  });
  return {
    workingSize: size,
    nativeSize: size,
    getMask: (ref, _grid, roi) => projectMask(ref, 'edit', roi),
    getWriteScope(ref) {
      const scope = atlas.getWriteScope?.(ref);
      if (!scope) return undefined;
      return (_grid, roi, _size, softEdges) => {
        const refKey = 'part' in ref ? `part:${ref.part}` : `pick:${ref.pick}`;
        return warpScope(`${softEdges ? 'soft' : 'hard'}:${refKey}`, scope, roi, softEdges);
      };
    },
    getExactMatteWriteScope(where, exclude) {
      const allowance = exactMatteScope(where, atlas, exclude);
      const key = `matte:${exclude}:${JSON.stringify(where)}`;
      return (_grid, roi) => warpScope(key, allowance, roi);
    },
    // The caller's own frame: not carried through a reframe.
    nativeSilhouetteSize: undefined,
    getNativeSilhouette: undefined,
    measureGroundingColour: undefined,
    getFoundMask: atlas.getFoundMask && (ref => {
      const found = atlas.getFoundMask!(ref);
      return found && warpLayerFrameMaskOnto(projectWriteScope(found, atlas.workingSize, inputSize, { x: 0, y: 0, ...inputSize }), frame, inputSize, size);
    }),
    getMarkCore: atlas.getMarkCore && ((ref, _grid, roi) => projectMask(ref, 'mark', roi)),
    getGroundedMarkTargets: inputGrid === 'working' && atlas.getGroundedMarkTargets
      ? (ref: PartRef, includeSingle?: boolean) =>
        atlas.getGroundedMarkTargets!(ref, includeSingle).flatMap(target => {
          const full = new Uint8Array(inputSize.width * inputSize.height);
          unionLayerProgramPatchMask(full, inputSize.width, target.roi, target.alpha);
          const warpedTarget = warpLayerFrameMaskOnto(full, frame, inputSize, size);
          const roi = alphaBoundingBox(warpedTarget, size, 128);
          return roi ? [{ id: target.id, roi, alpha: projectWriteScope(warpedTarget, size, size, roi) }] : [];
        }) : undefined,
    getPartMeta: ref => {
      const part = atlas.getPartMeta?.(ref);
      return part ? projectMeta(part) : null;
    },
    listPartMeta: () => (atlas.listPartMeta?.() ?? []).flatMap(part => projectMeta(part) ?? []),
    listGrids,
    getGridCell: (row, col, gridId) => listGrids().find(grid => !gridId || grid.gridId === gridId)
      ?.cells.find(cell => cell.row === row && cell.col === col) ?? null,
    isReliable: ref => ('part' in ref && ref.part === FRAME_EXTENSION_PART && frame.nativeExpansion !== undefined) || atlas.isReliable(ref),
    listPicks: () => atlas.listPicks(),
    listParts: () => frame.nativeExpansion ? [...atlas.listParts(), FRAME_EXTENSION_PART] : atlas.listParts(),
    listEdgeProtectedParts: () => atlas.listEdgeProtectedParts?.() ?? [],
  };
}

export function reframeLayerProgramPermission(
  permission: LayerProgramRunnerDeps['userPermissionMask'],
  frame: GeneralImageRetainedFrame,
  output = frame.transform.output,
  inward = false,
): LayerProgramRunnerDeps['userPermissionMask'] {
  if (!permission) return null;
  return Object.freeze({
    alpha: warpLayerFrameMaskOnto(permission.alpha, frame, permission.size, output, inward),
    size: output,
  });
}

export interface ExecuteLayerProgramInput extends LayerProgramRunnerDeps {
  readonly bevelRimExclusion?: BevelRimExclusion;
  readonly program: LayerProgram;
  readonly atlas: PartAtlas;
  readonly cache: LayerRenderCache;
  readonly target: RenderTarget;
  readonly steerDirection?: string | null;
  readonly cacheOnly?: boolean;
  readonly cacheOnlyRecolorLayerId?: string;
  readonly replaySuffixAfter?: string;
  readonly observeAssetPlacement?: { readonly layerId: string; readonly record: (before: Raster, box: NormRect) => void };
  /**
   * The on-device draft of the layer whose image-service call this run makes (the local removal a paid repair
   * replaces). Display only: just before that call the runner shows the draft once, see `paidWaitDraftFrom`.
   */
  readonly paidWaitDraft?: PaidWaitDraft | null;
  /** Receives the `paidWaitDraft` frame; defaults to `onPartialPreview`. Same fences as a step partial. */
  readonly onPaidWaitPreview?: LayerProgramPartialListener;
}

/**
 * What one layer of an on-device draft wrote: its `written` pixels inside its own write alpha. The frame built from
 * it is never cached, never retained, never part of the result and never keepable.
 */
export interface PaidWaitDraft {
  readonly layerId: string;
  readonly section: 'pre' | 'post';
  readonly patches: readonly Readonly<{ roi: PixelRect; alpha: Uint8Array; written: Raster }>[];
}

/**
 * The on-device draft of `layerId` (and of the union `memberLayerIds` a paid call replaces) from a finished preview
 * execution, or null when that execution kept no preview pixels for it. A graphic print or any layer with no local
 * draft gives null: nothing is shown in its place.
 */
export function paidWaitDraftFrom(
  execution: LayerProgramExecutionResult | null | undefined,
  layerId: string,
  section: 'pre' | 'post',
  memberLayerIds?: readonly string[],
): PaidWaitDraft | null {
  if (!execution || execution.target !== 'preview' || (section === 'post' && execution.reframeFrame)) return null;
  const ids = new Set(memberLayerIds ?? [layerId]);
  const patches = execution.retainedPatches.flatMap(patch => patch.section === section && ids.has(patch.layerId) && patch.written
    ? [{ roi: patch.roi, alpha: patch.alpha, written: patch.written }] : []);
  return patches.length ? Object.freeze({ layerId, section, patches: Object.freeze(patches) }) : null;
}

/**
 * `current` with each draft patch's written pixels inside its write alpha and every permission, or null when the
 * draft does not fit this grid or changes nothing. Pixels outside the edit area are `current`'s own bytes.
 */
function composePaidWaitFrame(
  current: Raster,
  draft: PaidWaitDraft,
  permissions: readonly (Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined)[],
): Raster | null {
  const data = current.data.slice();
  let changed = false;
  for (const { roi, alpha, written } of draft.patches) {
    if (written.width !== roi.width || written.height !== roi.height || alpha.length !== roi.width * roi.height
      || roi.x < 0 || roi.y < 0 || roi.x + roi.width > current.width || roi.y + roi.height > current.height) return null;
    const allowed = permissions.map(permission => permission && projectWriteScope(permission.alpha, permission.size, current, roi));
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      if (!alpha[i] || allowed.some(limit => limit && !limit[i])) continue;
      const from = i * 4, to = ((y + roi.y) * current.width + x + roi.x) * 4;
      for (let c = 0; c < 4; c++) {
        if (data[to + c] === written.data[from + c]) continue;
        data[to + c] = written.data[from + c]!;
        changed = true;
      }
    }
  }
  return changed ? { width: current.width, height: current.height, data } : null;
}

// ── 3. Layer Identity and Render Cache ─────────────────────────────────────────
export function independentLayerProgramSuffix(program: LayerProgram, layerId: string) {
  const preIndex = program.pre.findIndex(layer => layer.id === layerId);
  const postIndex = program.post.findIndex(layer => layer.id === layerId);
  if (preIndex < 0 && postIndex < 0) return null;
  const frame = preIndex >= 0 ? program.reframe : null;
  const layers = preIndex >= 0 ? [...program.pre.slice(preIndex + 1), ...program.post] : program.post.slice(postIndex + 1);
  if (!frame && layers.length === 0) return null;
  // Automatic padding samples the rendered border. A subject matte or an inferred
  // transform can also make the same reframe operation depend on the chosen pixels.
  if (frame && !(frame.kind === 'frame' && !frame.subject && frame.padding !== 'auto'
    || frame.kind === 'crop' && frame.padding !== 'auto'
    || frame.kind === 'straighten' && frame.rotationDegrees !== null)) return null;
  if (!layers.every(layer => layer.kind === 'adjust' && !layer.protect
    && 'part' in layer.where && (layer.where.part === 'whole-photo' || layer.where.part === 'full-frame')
    && (layer.node.type === 'exposure' || layer.node.type === 'brightness-contrast'
      || layer.node.type === 'color-temperature' || layer.node.type === 'vibrance'))) return null;
  return { reframe: frame !== null, adjustmentIds: new Set(layers.map(layer => layer.id)) };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** Computes a collision-free SHA-256 digest over a raster's dimensions and exact straight-RGBA bytes. */
export async function computeRasterDigest(raster: Raster): Promise<string> {
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  view.setUint32(0, raster.width, false);
  view.setUint32(4, raster.height, false);
  const combined = new Uint8Array(8 + raster.data.byteLength);
  combined.set(header, 0);
  combined.set(raster.data, 8);
  return sha256Bytes(combined);
}

/** Computes a SHA-256 digest over a resolved matte's ROI and alpha bytes so matte refinements bust cache. */
export async function computeMatteDigest(matte: ResolvedMatte, writeLimit?: Uint8Array, detailExclusion?: Uint8Array): Promise<string> {
  const header = new Uint8Array(18);
  const view = new DataView(header.buffer);
  view.setUint32(0, matte.roi.x, false);
  view.setUint32(4, matte.roi.y, false);
  view.setUint32(8, matte.roi.width, false);
  view.setUint32(12, matte.roi.height, false);
  header[16] = matte.reliable ? 1 : 0;
  header[17] = (matte.edge === 'open' ? 1 : matte.edge === 'bounded' ? 2 : 0)
    | (writeLimit ? 4 : 0) | (detailExclusion ? 8 : 0);
  const combined = new Uint8Array(header.length + matte.alpha.byteLength + matte.band.byteLength
    + (writeLimit?.length ?? 0) + (detailExclusion?.length ?? 0));
  combined.set(header, 0);
  combined.set(matte.alpha, header.length);
  combined.set(matte.band, header.length + matte.alpha.byteLength);
  const extraOffset = header.length + matte.alpha.length + matte.band.length;
  if (writeLimit) combined.set(writeLimit, extraOffset);
  if (detailExclusion) combined.set(detailExclusion, extraOffset + (writeLimit?.length ?? 0));
  return sha256Bytes(combined);
}

/** Stable cache key hash for one layer definition, its resolved matte digest, and target grid. */
export function computeLayerHash(layer: Layer, matteDigest: string, target: RenderTarget, sourceCacheKey?: string): string {
  return canonicalJson({
    v: 1,
    target,
    layer,
    matteDigest,
    ...(sourceCacheKey === undefined ? {} : { sourceCacheKey }),
  });
}

/** Stable cache key for the resolved reframe, subject matte and preview grid choice. */
export function computeReframeHash(
  reframe: ReframeSpec,
  subjectMatteDigest: string | null,
  target: RenderTarget,
  workingGrid = false,
  native?: Size,
  cropMarks: readonly NormRect[] = [],
): string {
  return canonicalJson({
    v: 1,
    target,
    reframe,
    subjectMatteDigest,
    ...(reframe.kind === 'crop' && native ? { native, cropMarks } : {}),
    ...(reframe.kind === 'frame' && cropMarks.length > 0 ? { frameMarks: cropMarks } : {}),
    ...(workingGrid ? { workingGrid } : {}),
  });
}

/** Adjust nodes whose radii `applyAdjustmentNodeToRaster` multiplies by the draft grid's scale (an inline test there, not exported). */
const SCALE_READING_NODES: ReadonlySet<string> = new Set(['gaussian-blur', 'unsharp-mask', 'sharpen', 'clarity', 'shadows-highlights']);

/** Layers drawn as adjustments, which read the half floats behind the layer before them. */
const drawsTone = (layer: Layer): boolean => layer.kind === 'adjust'
  || (layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'match-reference-look');

/**
 * Bounded LRU implementation of the frozen `LayerRenderCache` contract keyed by `(parentDigest, layerHash)`.
 * Always clones buffers on write and read so callers can never corrupt cached snapshots.
 * `maxEntries` counts rasters of bytes. An adjustment's entry also holds half floats, twice the bytes again, so it takes the
 * room of three and the most a cache can hold does not depend on what the layers are.
 */
export function createLayerRenderCache(maxEntries = 32): LayerRenderCache & Readonly<{ size: () => number; clear: () => void }> {
  const limit = Math.max(1, Math.floor(maxEntries));
  const store = new Map<string, LayerRenderCacheEntry>();
  const roomOf = ({ raster }: LayerRenderCacheEntry) => hasLinearSteps(raster) && !lostLinearSteps(raster) ? 3 : 1;
  const keyOf = (parentDigest: string, layerHash: string) => `${parentDigest}|${layerHash}`;
  const copyRaster = (raster: Raster, bytesOnly = false): Raster => {
    const copy = { width: raster.width, height: raster.height, data: raster.data.slice() };
    carryLinearSteps(raster, copy, [], bytesOnly);
    return copy;
  };
  const copyEntry = ({ raster, reframe, patch, patchAlpha, placedAssetBox, nativeReplay, nativeRoi, preserveCoverage, bytesOnly }: LayerRenderCacheEntry): LayerRenderCacheEntry => ({
    raster: copyRaster(raster, bytesOnly),
    ...(reframe ? { reframe } : {}),
    ...(patch ? { patch: copyRaster(patch) } : {}),
    ...(patchAlpha ? { patchAlpha: patchAlpha.slice() } : {}),
    ...(placedAssetBox ? { placedAssetBox: { ...placedAssetBox } } : {}),
    ...(nativeReplay ? { nativeReplay: copyLayerEdgeReplay(nativeReplay) } : {}),
    ...(nativeRoi ? { nativeRoi: copyNativeRoiPatch(nativeRoi) } : {}),
    ...(preserveCoverage ? { preserveCoverage } : {}),
  });

  return Object.freeze({
    get(parentDigest: string, layerHash: string): LayerRenderCacheEntry | null {
      const key = keyOf(parentDigest, layerHash);
      const hit = store.get(key);
      if (!hit) return null;
      store.delete(key);
      store.set(key, hit);
      return copyEntry(hit);
    },
    set(parentDigest: string, layerHash: string, entry: LayerRenderCacheEntry): void {
      const key = keyOf(parentDigest, layerHash);
      if (store.has(key)) store.delete(key);
      store.set(key, copyEntry(entry));
      let room = 0;
      for (const kept of store.values()) room += roomOf(kept);
      for (const [oldest, kept] of store) {
        if (room <= limit || oldest === key) break;
        store.delete(oldest);
        room -= roomOf(kept);
      }
    },
    size: () => store.size,
    clear: () => store.clear(),
  });
}

// ── 4. Frame Geometry and Raster Transforms ────────────────────────────────────
function sliceRgbCrop(raster: Raster, roi: PixelRect): RgbCrop {
  const data = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const srcStart = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return { width: roi.width, height: roi.height, data, roi };
}

export function clampMatteToUserMask(
  matte: ResolvedMatte,
  rasterSize: Size,
  userMask: Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined,
): ResolvedMatte {
  if (!userMask) return matte;
  const clamped = new Uint8Array(matte.alpha.length);
  const scaleX = userMask.size.width / rasterSize.width;
  const scaleY = userMask.size.height / rasterSize.height;
  for (let ry = 0; ry < matte.roi.height; ry += 1) {
    const uy = Math.min(userMask.size.height - 1, Math.floor((matte.roi.y + ry + 0.5) * scaleY));
    const uRow = uy * userMask.size.width;
    const mRow = ry * matte.roi.width;
    for (let rx = 0; rx < matte.roi.width; rx += 1) {
      const ux = Math.min(userMask.size.width - 1, Math.floor((matte.roi.x + rx + 0.5) * scaleX));
      const allowed = userMask.alpha[uRow + ux] ?? 0;
      const desired = matte.alpha[mRow + rx] ?? 0;
      clamped[mRow + rx] = allowed < desired ? allowed : desired;
    }
  }
  return Object.freeze({ ...matte, alpha: clamped, silhouetteProtection: undefined, ...(matte.edge ? { edge: 'bounded' as const } : {}) });
}

function estimateBorderRgb(raster: Raster): Rgb {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stepX = Math.max(1, Math.floor(raster.width / 64));
  const stepY = Math.max(1, Math.floor(raster.height / 64));
  const push = (x: number, y: number) => {
    const p = (y * raster.width + x) * 4;
    if (raster.data[p + 3]! < 200) return;
    rs.push(raster.data[p]!);
    gs.push(raster.data[p + 1]!);
    bs.push(raster.data[p + 2]!);
  };
  for (let x = 0; x < raster.width; x += stepX) {
    push(x, 0);
    push(x, raster.height - 1);
  }
  for (let y = 0; y < raster.height; y += stepY) {
    push(0, y);
    push(raster.width - 1, y);
  }
  if (rs.length === 0) return [255, 255, 255];
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  return [rs[mid]!, gs[mid]!, bs[mid]!];
}

function expandRoiMatteToFull(matte: ResolvedMatte, fullSize: Size): Uint8Array {
  if (
    matte.roi.x === 0
    && matte.roi.y === 0
    && matte.roi.width === fullSize.width
    && matte.roi.height === fullSize.height
  ) {
    return matte.alpha.slice();
  }
  const full = new Uint8Array(fullSize.width * fullSize.height);
  for (let ry = 0; ry < matte.roi.height; ry += 1) {
    const srcStart = ry * matte.roi.width;
    const dstStart = (matte.roi.y + ry) * fullSize.width + matte.roi.x;
    full.set(matte.alpha.subarray(srcStart, srcStart + matte.roi.width), dstStart);
  }
  return full;
}

type ReframeCanvasRefusalKind = 'reframe:frame' | 'reframe:straighten' | 'reframe:expand';
const REFRAME_CANVAS_ACTION: Readonly<Record<ReframeCanvasRefusalKind, string>> = Object.freeze({
  'reframe:frame': 'frame the photo',
  'reframe:straighten': 'straighten the photo',
  'reframe:expand': 'expand the canvas',
});
const MAX_REFRAME_MEGAPIXELS = Math.floor(MAX_RGBA8_BUFFER_BYTES / 4 / 1_000_000);

let reframeCanvasRefusalReached = 0;
/** How often a frame, straighten or expand reframe refused because no canvas could be planned (test probe). */
export function layerReframeCanvasRefusalCount(): number {
  return reframeCanvasRefusalReached;
}

/**
 * A frame, straighten or expand whose canvas cannot be planned is the reframe's refusal (the planner can repair it),
 * not an internal failure. The sentence names the requested size and, when that is the cause, the supported limit.
 */
function reframeCanvasRefusal(kind: ReframeCanvasRefusalKind, requested: Size): SourceUnavailableError {
  reframeCanvasRefusalReached += 1;
  const at = `Could not ${REFRAME_CANVAS_ACTION[kind]} at width ${requested.width}, height ${requested.height}`;
  return new SourceUnavailableError(kind, generalImageFramePreviewSize(requested)
    ? `${at}; ask for a different size.`
    : `${at}: the supported canvas is at most ${MAX_PROJECT_DIMENSION} pixels on a side and ${MAX_REFRAME_MEGAPIXELS} million pixels in all, so ask for a smaller size.`);
}

let frameMirrorReached = 0;
/** How often a frame was mirrored before framing (test probe; 0 for every frame without `mirror`). */
export function layerFrameMirrorCount(): number {
  return frameMirrorReached;
}

const MIRROR_REFUSAL = 'This mirrored frame cannot be kept the same way it is drawn';
const KEEP_READABLE_KINDS: ReadonlySet<string> = new Set(['mark', 'text', 'label', 'logo']);

function mirrorRefusal(reason: string): SourceUnavailableError {
  return new SourceUnavailableError('reframe:mirror', `${MIRROR_REFUSAL}: ${reason}.`);
}

/** Resolves keepReadable parts to pixel boxes on `size`, re-checking kind and product overlap on the atlas. */
function resolveLayerFrameMirror(
  reframe: Extract<ReframeSpec, { kind: 'frame' }>, atlas: PartAtlas, size: Size,
): GeneralImageFrameMirror {
  const parts = atlas.listPartMeta?.() ?? [];
  const products = parts.filter(part => part.kind === 'product' && part.reliable);
  const keepReadable = (reframe.keepReadable ?? []).map(id => {
    const part = atlas.getPartMeta?.({ part: id }) ?? parts.find(candidate => candidate.id === id);
    if (!part) throw mirrorRefusal(`the part ${id} to keep readable was not found in this photo`);
    if (!KEEP_READABLE_KINDS.has(part.kind)) throw mirrorRefusal(`${id} is a ${part.kind}, and only marks, text, labels and logos are kept readable`);
    const { box } = part;
    if (products.some(({ box: p }) => p.left < box.right && box.left < p.right && p.top < box.bottom && box.top < p.bottom)) {
      throw mirrorRefusal(`${id} overlaps the product`);
    }
    const x = Math.max(0, Math.floor(box.left * size.width / 10_000)), y = Math.max(0, Math.floor(box.top * size.height / 10_000));
    const right = Math.min(size.width, Math.ceil(box.right * size.width / 10_000));
    const bottom = Math.min(size.height, Math.ceil(box.bottom * size.height / 10_000));
    if (right <= x || bottom <= y) throw mirrorRefusal(`${id} has no area in this photo`);
    return Object.freeze({ x, y, width: right - x, height: bottom - y });
  });
  return Object.freeze({ axis: reframe.mirror!, keepReadable: Object.freeze(keepReadable) });
}

/** Mirrors the frame inputs (pixels, subject matte, marks) so the frame is planned on the mirrored photo. */
function mirrorLayerReframeInputs(
  source: Raster, mirror: GeneralImageFrameMirror, subjectMatte: ResolvedMatte | null, marks: readonly NormRect[],
) {
  const size: Size = { width: source.width, height: source.height };
  const raster: Raster = { ...size, data: mirrorGeneralImageFrameRgba(source, mirror, size) };
  const matte: ResolvedMatte | null = subjectMatte ? {
    roi: { x: 0, y: 0, ...size },
    alpha: mirrorGeneralImageFrameMask(expandRoiMatteToFull(subjectMatte, size), size, mirror, size),
    band: mirrorGeneralImageFrameMask(expandRoiMatteToFull({ ...subjectMatte, alpha: subjectMatte.band }, size), size, mirror, size),
    reliable: subjectMatte.reliable,
  } : null;
  const flipped = marks.map(mark => mirror.axis === 'horizontal'
    ? { ...mark, left: 10_000 - mark.right, right: 10_000 - mark.left }
    : { ...mark, top: 10_000 - mark.bottom, bottom: 10_000 - mark.top });
  return { raster, matte, marks: flipped };
}

let frameMarkCentringReached = 0;
/** How often a grounded mark outside the product moved a frame's centring box (test probe). */
export function layerFrameMarkCentringCount(): number {
  return frameMarkCentringReached;
}

function markPixelRect(mark: NormRect, size: Size) {
  const grid = GENERAL_IMAGE_REMOVAL_GRID;
  const x0 = Math.max(0, Math.floor(mark.left * size.width / grid));
  const y0 = Math.max(0, Math.floor(mark.top * size.height / grid));
  const x1 = Math.min(size.width, Math.ceil(mark.right * size.width / grid));
  const y1 = Math.min(size.height, Math.ceil(mark.bottom * size.height / grid));
  return { x0, y0, x1, y1 };
}

function withoutMarkPixels(alpha: Uint8Array, size: Size, rects: readonly ReturnType<typeof markPixelRect>[]): Uint8Array {
  const out = alpha.slice();
  for (const { x0, y0, x1, y1 } of rects) {
    for (let y = y0; y < y1; y += 1) out.fill(0, y * size.width + x0, y * size.width + Math.max(x0, x1));
  }
  return out;
}

/**
 * A baked-in caption or corner logo inside the subject matte would pull the centring: the box ignores the pixels of
 * grounded marks that lie outside the product's mark-free core. The marks stay in the picture. Null keeps main's box.
 */
function frameMarkCentringBox(fullSubject: Uint8Array, size: Size, marks: readonly NormRect[]) {
  if (marks.length === 0) return null;
  const rects = marks.map(mark => markPixelRect(mark, size));
  const core = alphaBoundingBox(withoutMarkPixels(fullSubject, size, rects), size, 128);
  if (!core) return null;
  const outside = rects.filter(({ x0, y0, x1, y1 }) =>
    x1 <= core.x || x0 >= core.x + core.width || y1 <= core.y || y0 >= core.y + core.height);
  if (outside.length === 0) return null;
  const box = alphaBoundingBox(withoutMarkPixels(fullSubject, size, outside), size, 128);
  const main = alphaBoundingBox(fullSubject, size, 128);
  if (!box || !main || (box.x === main.x && box.y === main.y && box.width === main.width && box.height === main.height)) return null;
  frameMarkCentringReached += 1;
  return box;
}

/** Marks a frame centres around: none for an expansion or without grounded marks (ag-framemarks). */
function layerFrameMarks(reframe: ReframeSpec | null | undefined, atlas: PartAtlas): readonly NormRect[] {
  return reframe?.kind === 'crop' || (reframe?.kind === 'frame' && !reframe.expand)
    ? groundedCropMarks(atlas.listPartMeta?.() ?? [], atlas.workingSize) : [];
}

/** A subjectless frame centres on the one grounded product when a grounded mark lies outside that product. */
function layerFrameSubject(reframe: ReframeSpec, atlas: PartAtlas, marks: readonly NormRect[]): MatteExpr | null {
  if (reframe.kind !== 'frame') return null;
  if (reframe.subject) return reframe.subject;
  if (reframe.expand || marks.length === 0) return null;
  const products = (atlas.listPartMeta?.() ?? []).filter(part => part.kind === 'product' && part.reliable);
  if (products.length !== 1) return null;
  const { box, id } = products[0]!;
  if (!marks.some(mark => mark.right <= box.left || mark.left >= box.right || mark.bottom <= box.top || mark.top >= box.bottom)) return null;
  frameMarkCentringReached += 1;
  return { part: id };
}

function planLayerSubjectFrame(
  source: Raster,
  reframe: Extract<ReframeSpec, { kind: 'frame' }>,
  subjectMatte: ResolvedMatte | null,
  target: RenderTarget,
  native: Size,
  marks: readonly NormRect[] = [],
) {
  const sourceSize: Size = { width: source.width, height: source.height };
  const requestedSize = layerPhotoReframeSize(reframe, native);
  const outputSize = layerPhotoReframeOutput(reframe, sourceSize, requestedSize, target);
  if (!outputSize) throw reframeCanvasRefusal('reframe:frame', requestedSize);

  const fullSubject = subjectMatte ? expandRoiMatteToFull(subjectMatte, sourceSize) : null;
  const subjectBox = fullSubject
    ? frameMarkCentringBox(fullSubject, sourceSize, marks) ?? alphaBoundingBox(fullSubject, sourceSize, 128) : null;
  const box = subjectBox ?? { x: 0, y: 0, width: sourceSize.width, height: sourceSize.height };

  const shortEdge = Math.min(outputSize.width, outputSize.height);
  const requestedMargin = generalImageFrameMarginPixels(reframe, outputSize, requestedSize) ?? 0.075 * shortEdge;
  const inset = Math.min(requestedMargin, 0.49 * shortEdge);
  const availW = Math.max(1, outputSize.width - 2 * inset);
  const availH = Math.max(1, outputSize.height - 2 * inset);
  let scale = Math.min(availW / box.width, availH / box.height);
  if (Math.abs(scale - 1) < 1e-4) scale = 1;

  const boxCenterX = box.x + box.width / 2;
  const boxCenterY = box.y + box.height / 2;
  let translateX = outputSize.width / 2 - boxCenterX * scale;
  let translateY = outputSize.height / 2 - boxCenterY * scale;

  // At unit scale, snap translation to integer pixels so resampleFramingRgba copies pixels byte-exact.
  if (scale === 1) {
    translateX = Math.round(translateX);
    translateY = Math.round(translateY);
  }

  const layout: LayoutTransform = {
    scale,
    translateX,
    translateY,
    canvas: outputSize,
    mode: 'centre',
    placedBox: {
      left: box.x * scale + translateX,
      top: box.y * scale + translateY,
      right: (box.x + box.width) * scale + translateX,
      bottom: (box.y + box.height) * scale + translateY,
    },
  };

  const paddingRgb: Rgb | undefined = reframe.padding === 'transparent'
    ? undefined
    : reframe.padding === 'auto'
      ? estimateBorderRgb(source)
      : reframe.padding;

  const centerX = Math.max(0, Math.min(sourceSize.width, (outputSize.width / 2 - translateX) / scale));
  const centerY = Math.max(0, Math.min(sourceSize.height, (outputSize.height / 2 - translateY) / scale));
  const transform = parseGeneralImageFrameTransform({
    source: sourceSize,
    output: outputSize,
    centerX,
    centerY,
    scale,
    rotation: 0,
  }, target === 'native-keep');

  return {
    layout,
    paddingRgb,
    frame: transform
      ? Object.freeze({
          transform,
          requestedSize,
          subjectMask: null,
          localRaster: Object.freeze({
            background: null,
            padding: paddingRgb ? Object.freeze([...paddingRgb] as const) : null,
            sourceAlphaCutout: false,
            refractiveTrimap: false,
          }),
        })
      : null,
  };
}

function layerPhotoReframeOutput(
  reframe: Extract<ReframeSpec, { kind: 'frame' | 'straighten' }>, source: Size, requested: Size, target: RenderTarget,
): Size | null {
  const preview = generalImageFramePreviewSize(requested);
  if (!preview) return null;
  if (target === 'native-keep') return requested;
  return layerPhotoReframeUsesWorkingGrid(reframe, source) ? source : preview;
}

type StraightenSpec = Extract<ReframeSpec, { kind: 'straighten' }>;
const STRAIGHTEN_TILT_UNMEASURED = 'No tilt could be measured in this photo, so it was not rotated. Give an angle to straighten it.';

/**
 * The scene tilt the program was admitted with, re-measured from the same working pixels and mapped as
 * `toOperationScene` maps it: a roll under 0.25 degrees on a measured axis is level (0), no axis is unknown (null).
 */
function measureAdmittedSceneTilt(source: Raster): number | null {
  const { chosenAxis, recommendedRollDegrees } = measureSceneGeometry(source, source, 'plain', null, {}).tilt;
  if (recommendedRollDegrees !== null && Math.abs(recommendedRollDegrees) >= 0.25) return recommendedRollDegrees;
  return chosenAxis !== null ? 0 : null;
}

/**
 * The contract lets a straighten leave `rotationDegrees` null for the host to fill from the measured tilt. Resolve it
 * once, from the working pixels, with the sign the saved-method path uses (`rotationDegrees = sceneTilt`), so preview
 * and native Keep rotate by one angle. With no measurable tilt the reframe refuses rather than rotating by 0.
 */
function resolveLayerStraightenAngle(spec: StraightenSpec, stage: Raster): StraightenSpec {
  if (spec.rotationDegrees !== null) return spec;
  const tilt = measureAdmittedSceneTilt(stage);
  if (tilt === null) throw new LayerSourceRefusedError('reframe', 'reframe:straighten', STRAIGHTEN_TILT_UNMEASURED);
  return Object.freeze({ ...spec, rotationDegrees: tilt });
}

/** A post patch over the added canvas replaces the padding, which then stays the neutral carrier main always used. */
function postPatchFillsFrameExtension(program: LayerProgram): boolean {
  return program.post.some(layer => layer.kind === 'patch'
    && collectMatteRefs(layer.where).some(ref => 'part' in ref && ref.part === FRAME_EXTENSION_PART));
}

/**
 * Resolves the values a reframe leaves to the host from the stage pixels: a null straighten angle from the working
 * source, and `auto` expansion padding from the photo border when no post patch fills the added canvas.
 */
function resolveHostReframe(spec: ReframeSpec, program: LayerProgram, working: Raster, stage: Raster): ReframeSpec {
  if (spec.kind === 'frame' && spec.expand && spec.padding === 'auto' && !postPatchFillsFrameExtension(program)) {
    return Object.freeze({ ...spec, padding: estimateBorderRgb(stage) });
  }
  return spec.kind === 'straighten' ? resolveLayerStraightenAngle(spec, working) : spec;
}

function planLayerStraightenFrame(
  source: Size, reframe: Extract<ReframeSpec, { kind: 'straighten' }>, target: RenderTarget, native: Size,
): GeneralImageRetainedFrame | null {
  const requestedSize = layerPhotoReframeSize(reframe, native);
  const output = layerPhotoReframeOutput(reframe, source, requestedSize, target);
  if (!output) return null;
  const transform = planGeneralImageFrame(source, output,
    { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: reframe.rotationDegrees ?? 0 },
    null, target === 'native-keep');
  return transform ? Object.freeze({ transform, requestedSize, subjectMask: null }) : null;
}

export function planLayerFrameExpansion(
  source: Size,
  native: Size,
  reframe: Extract<ReframeSpec, { kind: 'frame' }>,
  target: RenderTarget,
): GeneralImageRetainedFrame | null {
  if (!reframe.expand) return null;
  const { left, top, right, bottom } = reframe.expand;
  const requestedSize = { width: native.width + left + right, height: native.height + top + bottom };
  if (!generalImageFramePreviewSize(requestedSize)) return null;
  const transform = planGeneralImageExpansion(source, native, reframe.expand, target === 'native-keep');
  if (!transform) return null;
  const padding = reframe.padding === 'transparent' ? null : reframe.padding === 'auto' ? [128, 128, 128] as const : reframe.padding;
  return Object.freeze({
    transform, requestedSize, subjectMask: null, nativeExpansion: reframe.expand,
    localRaster: { background: null, padding, sourceAlphaCutout: false, refractiveTrimap: false },
  });
}

/** Plans the retained frame metadata for `reframe` without running pixel resampling. */
function upscaleFrameSize(reframe: Extract<ReframeSpec, { kind: 'upscale' }>, native: Size): Size {
  return {
    width: reframe.width || Math.round(native.width * reframe.scale),
    height: reframe.height || Math.round(native.height * reframe.scale),
  };
}

function requireCropGeometry(native: Size, spec: SelectiveCropSpec, cropMarks: readonly NormRect[]) {
  const geometry = planSelectiveCrop(native, spec, cropMarks);
  if (!('transform' in geometry)) {
    throw new LayerSourceRefusedError('reframe', 'reframe:crop',
      geometry.status === 'cannot-fit' ? COPY.cropCannotFit : COPY.cropTooLarge);
  }
  return geometry;
}

function planLayerCropFrame(source: Raster, spec: SelectiveCropSpec, target: RenderTarget, native: Size,
  cropMarks: readonly NormRect[]): GeneralImageRetainedFrame {
  const geometry = requireCropGeometry(native, spec, cropMarks);
  const { transform: nativeTransform } = geometry;
  const output = target === 'preview' ? geometry.previewSize : nativeTransform.output;
  const padding = geometry.status === 'pads'
    ? spec.padding === 'auto' ? estimateBorderRgb(source) : spec.padding === 'refuse' ? null : spec.padding
    : null;
  // The public transform describes the preview grids. Raster and mask replay use the native
  // transform so rounding a preview axis cannot shift the crop at Keep.
  const transform = Object.freeze({
    source: Object.freeze({ width: source.width, height: source.height }), output: Object.freeze(output),
    centerX: nativeTransform.centerX * source.width / native.width,
    centerY: nativeTransform.centerY * source.height / native.height,
    scale: nativeTransform.scale * Math.min(
      output.width * native.width / (nativeTransform.output.width * source.width),
      output.height * native.height / (nativeTransform.output.height * source.height),
    ),
    rotation: 0,
  });
  return Object.freeze({
    transform, requestedSize: nativeTransform.output, subjectMask: null,
    crop: Object.freeze({
      transform: nativeTransform, padding: padding && Object.freeze([...padding] as const),
      ...(geometry.status === 'pads' && spec.padding === 'auto' ? {
        backdrop: Object.freeze({
          subject: Object.freeze({ ...spec.box }),
          marks: Object.freeze(cropMarks.map(box => Object.freeze({ ...box }))),
        }),
      } : {}),
    }),
  });
}

export function applyLayerPhotoResize(source: Raster, requestedSize: Size, native: Size):
  Readonly<{ raster: Raster; frame: GeneralImageRetainedFrame }> | null {
  const sourceSize = { width: source.width, height: source.height };
  const output = generalImageResizePreviewSize(sourceSize, requestedSize);
  if (!output) return null;
  const transform = parseGeneralImageFrameTransform({
    source: sourceSize, output, centerX: sourceSize.width / 2, centerY: sourceSize.height / 2,
    scale: Math.min(output.width / sourceSize.width, output.height / sourceSize.height), rotation: 0,
  });
  if (!transform) return null;
  return {
    raster: { ...output, data: downsampleWholePhotoRgba(source.data, sourceSize.width, sourceSize.height, output.width, output.height) },
    frame: Object.freeze({ transform, requestedSize: Object.freeze({ ...requestedSize }),
      subjectMask: null, resizeSource: Object.freeze({ width: native.width, height: native.height }) }),
  };
}

/** The mask's bounding box scaled from its own grid onto `source`, or undefined for no mask or an empty one. */
export function perspectiveMaskRegion(mask: Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined, source: Size): PerspectiveSearchRegion | undefined {
  if (!mask || mask.alpha.length !== mask.size.width * mask.size.height) return undefined;
  let left = mask.size.width, top = mask.size.height, right = -1, bottom = -1;
  for (let y = 0; y < mask.size.height; y++) {
    for (let x = 0; x < mask.size.width; x++) {
      if (!mask.alpha[y * mask.size.width + x]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return undefined;
  const sx = source.width / mask.size.width, sy = source.height / mask.size.height;
  const x = Math.floor(left * sx), y = Math.floor(top * sy);
  return Object.freeze({ x, y, width: Math.ceil((right + 1) * sx) - x, height: Math.ceil((bottom + 1) * sy) - y });
}

export function planLayerReframeFrame(
  source: Raster,
  reframe: ReframeSpec,
  subjectMatte: ResolvedMatte | null,
  target: RenderTarget,
  native: Size,
  cropMarks: readonly NormRect[] = [],
  perspectiveRegion?: PerspectiveSearchRegion,
): GeneralImageRetainedFrame | null {
  const sourceSize: Size = { width: source.width, height: source.height };
  if (reframe.kind === 'crop') return planLayerCropFrame(source, reframe, target, native, cropMarks);
  if (reframe.kind === 'perspective') return planPerspectiveFrame(source, native, target === 'preview',
    reframe.width || reframe.height ? { width: reframe.width, height: reframe.height } : undefined, perspectiveRegion);
  if (reframe.kind === 'upscale') {
    const requestedSize = upscaleFrameSize(reframe, native);
    const previewSize = generalImageFramePreviewSize(requestedSize);
    if (!previewSize) return null;
    const outputSize = target === 'preview'
      ? previewSize
      : requestedSize;
    const transform = parseGeneralImageFrameTransform({
      source: sourceSize,
      output: outputSize,
      centerX: sourceSize.width / 2,
      centerY: sourceSize.height / 2,
      scale: Math.min(outputSize.width / sourceSize.width, outputSize.height / sourceSize.height),
      rotation: 0,
    }, target === 'native-keep');
    return transform ? Object.freeze({ transform, requestedSize, subjectMask: null }) : null;
  }
  if (reframe.kind === 'straighten') {
    return planLayerStraightenFrame(sourceSize, resolveLayerStraightenAngle(reframe, source), target, native);
  }
  return reframe.expand ? planLayerFrameExpansion(sourceSize, native, reframe, target)
    : planLayerSubjectFrame(source, reframe, subjectMatte, target, native, cropMarks).frame;
}

// ── 5. Generative Scope and Local Write Limits ─────────────────────────────────
function isGenerativePatch(layer: Layer): layer is Extract<Layer, { kind: 'patch' }> & { source: Extract<Source, { generative: unknown }> } {
  return layer.kind === 'patch' && 'generative' in layer.source;
}

function generativeDetailExclusion(
  layer: Layer, atlas: PartAtlas, grid: MatteGrid, matte: ResolvedMatte, intent?: string,
): Uint8Array | undefined {
  if (!isGenerativePatch(layer) || layer.detail !== 'preserve-hf' || !atlas.getMarkCore) return undefined;
  if (!isRemovalRequest(intent || layer.source.generative.prompt)) return undefined;
  const mark = resolveGroundedMark(layer.where, atlas, grid, matte.roi);
  if (!mark || mark.length !== matte.alpha.length) return undefined;
  const exclusion = limitWriteAlpha(mark, matte.alpha);
  return exclusion.some(Boolean) ? exclusion : undefined;
}

function hasCompositeGrounding(program: LayerProgram): boolean {
  return [...program.pre, ...program.post].some(isGroundCompositeLayer);
}

function generativeProtection(layer: Layer, atlas: PartAtlas, composite: boolean): MatteExpr | undefined {
  if (!composite || isFrameExtensionMatte(layer.where)) return layer.protect;
  const canonical = { part: 'product' };
  const product = atlas.listParts().includes(canonical.part) && atlas.isReliable(canonical) ? canonical
    : atlas.listPartMeta?.().find(part => part.kind === 'product' && atlas.isReliable({ part: part.id }));
  if (!product) return undefined;
  const subject = 'part' in product ? product : { part: product.id };
  return layer.protect ? { union: [subject, layer.protect] } : subject;
}

/** Any coverage on a part the person wants kept pins that pixel, including translucent edge pixels. */
function clampGenerativeMatte(
  matte: ResolvedMatte, protection: ResolvedMatte, size: Size, requireNonempty: boolean,
): ResolvedMatte | null {
  if (!protection.reliable || requireNonempty && !protection.alpha.some(Boolean)) return null;
  const cover = extractMatteCrop(protection, size, matte.roi).alpha;
  return { ...matte, alpha: Uint8Array.from(matte.alpha, (value, index) => cover[index] ? 0 : value) };
}

/** Resolves the source-grid union of paid patch masks before any Source can spend. */
export function resolveGenerativeProgramRegion(
  program: LayerProgram,
  source: Raster,
  atlas: PartAtlas,
  resolveMatte: ResolveMatteFn,
  retainedReframe?: LayerProgramRunnerDeps['retainedReframe'],
  requireProtection = false,
  permission?: LayerProgramRunnerDeps['userPermissionMask'],
): Uint8Array | null {
  const pre = program.pre.filter(isGenerativePatch), post = program.post.filter(isGenerativePatch);
  const composite = hasCompositeGrounding(program);
  if (pre.length === 0 && post.length === 0) return null;
  const union = (layers: readonly Layer[], sectionAtlas: PartAtlas, allowed = permission): Uint8Array => {
    const alpha = new Uint8Array(sectionAtlas.workingSize.width * sectionAtlas.workingSize.height);
    for (const layer of layers) {
      if (!isGenerativePatch(layer)) continue;
      const protection = generativeProtection(layer, sectionAtlas, composite);
      const required = (composite || requireProtection) && !isFrameExtensionMatte(layer.where);
      if (required && !protection) continue;
      const target = resolveMatte(layer.where, undefined, sectionAtlas, 'working');
      const matte = protection
        ? clampGenerativeMatte(target, resolveMatte(protection, undefined, sectionAtlas, 'working'), sectionAtlas.workingSize, required)
        : target;
      if (!matte) continue;
      const scope = isFrameExtensionMatte(layer.where)
        ? undefined : layerWriteScope(program, layer, target, sectionAtlas, allowed);
      unionLayerProgramPatchMask(alpha, sectionAtlas.workingSize.width, matte.roi, scope ? limitWriteAlpha(matte.alpha, scope('working', matte.roi)) : matte.alpha);
    }
    return alpha;
  };
  const alpha = union(pre, atlas);
  if (post.length === 0) return alpha;
  const spec = program.reframe;
  // A mirrored frame is planned on the flipped photo, so only its retained frame (which carries the mirror) places it.
  const mirrored = spec?.kind === 'frame' && !!spec.mirror;
  if (mirrored && !retainedReframe?.(spec)?.mirror) throw mirrorRefusal('a generative edit after a mirrored frame needs the kept framing');
  const marks = spec ? layerFrameMarks(spec, atlas) : [];
  const subject = spec ? layerFrameSubject(spec, atlas, marks) : null;
  const frame = spec && (retainedReframe?.(spec) ?? planLayerReframeFrame(source, spec,
    subject ? resolveMatte(subject, undefined, atlas, 'working') : null, 'preview', atlas.nativeSize, marks));
  if (spec && !frame) throw new Error('Post-frame layers require a retained framing transform.');
  const unwarped = frame
    ? unwarpRetainedFrameMask(union(post, reframeLayerProgramAtlas(atlas, frame, 'working'),
      reframeLayerProgramPermission(permission, frame, frame.transform.output, true)), frame)
    : null;
  const postAlpha = !frame || !unwarped ? union(post, atlas)
    : frame.mirror ? unmirrorGeneralImageFrameMask(unwarped, frame.transform.source, frame.mirror, frame.transform.source) : unwarped;
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = Math.max(alpha[index]!, postAlpha[index]!);
  return alpha;
}

export function unionLayerProgramPatchMask(output: Uint8Array, stride: number, roi: PixelRect, matte: Uint8Array): void {
  const { x, y, width, height } = roi;
  for (let row = 0; row < height; row += 1) {
    const offset = (y + row) * stride + x;
    for (let col = 0; col < width; col += 1) {
      output[offset + col] = Math.max(output[offset + col]!, matte[row * width + col]!);
    }
  }
}

/**
 * Applies the single geometric `ReframeSpec` between `pre` and `post` layers.
 * Guarantees at most one linear-light resample and integer translation snapping at unit scale.
 */
export function applyLayerReframe(
  source: Raster,
  reframe: ReframeSpec,
  subjectMatte: ResolvedMatte | null,
  target: RenderTarget,
  native: Size = source,
  cropMarks: readonly NormRect[] = [],
  perspectiveRegion?: PerspectiveSearchRegion,
): Readonly<{ raster: Raster; frame: GeneralImageRetainedFrame | null }> {
  const sourceSize: Size = { width: source.width, height: source.height };

  if (reframe.kind === 'crop') {
    const frame = planLayerCropFrame(source, reframe, target, native, cropMarks);
    const output = frame.transform.output;
    return { raster: { ...output, data: renderSelectiveCrop(source, output, frame.crop!) }, frame };
  }

  if (reframe.kind === 'perspective') {
    const frame = planLayerReframeFrame(source, reframe, null, target, native, [], perspectiveRegion);
    if (!frame) throw new SourceUnavailableError('reframe:perspective', reframe.width > 0
      ? PERSPECTIVE_STRAIGHTEN_COPY.outputUnavailable : PERSPECTIVE_STRAIGHTEN_COPY.unavailable);
    const { output } = frame.transform;
    return { raster: { ...output, data: renderGeneralImageFrame(source, output, frame.transform, null) }, frame };
  }

  if (reframe.kind === 'upscale') {
    const requestedSize = upscaleFrameSize(reframe, native);
    const previewSize = generalImageFramePreviewSize(requestedSize);
    if (!previewSize) throw new SourceUnavailableError('reframe:upscale', 'The requested enlargement exceeds the supported canvas size.');
    const outputSize = target === 'preview'
      ? previewSize
      : requestedSize;
    const resampled = resampleRgbaCatmullRom(source, outputSize.width, outputSize.height);
    const transform = parseGeneralImageFrameTransform({
      source: sourceSize,
      output: outputSize,
      centerX: sourceSize.width / 2,
      centerY: sourceSize.height / 2,
      scale: Math.min(outputSize.width / sourceSize.width, outputSize.height / sourceSize.height),
      rotation: 0,
    }, target === 'native-keep');
    return {
      raster: resampled,
      frame: transform ? Object.freeze({ transform, requestedSize, subjectMask: null }) : null,
    };
  }

  if (reframe.kind === 'straighten') {
    const frame = planLayerStraightenFrame(sourceSize, resolveLayerStraightenAngle(reframe, source), target, native);
    if (!frame) throw reframeCanvasRefusal('reframe:straighten', layerPhotoReframeSize(reframe, native));
    const { output } = frame.transform;
    const data = renderGeneralImageFrame(source, output, frame.transform, null);
    return {
      raster: { ...output, data },
      frame,
    };
  }

  if (reframe.expand) {
    const frame = planLayerFrameExpansion(sourceSize, native, reframe, target);
    if (!frame) {
      const { left, top, right, bottom } = reframe.expand;
      throw reframeCanvasRefusal('reframe:expand', { width: native.width + left + right, height: native.height + top + bottom });
    }
    const { output } = frame.transform;
    const data = renderGeneralImageFrameExtension(source, output, frame.transform, frame.localRaster?.padding ?? null);
    return { raster: { ...output, data }, frame };
  }
  const { layout, frame, paddingRgb } = planLayerSubjectFrame(source, reframe, subjectMatte, target, native, cropMarks);
  const data = resampleFramingRgba(source, layout, paddingRgb);
  return { raster: { ...layout.canvas, data }, frame };
}

function countChangedPixels(before: Raster, after: Raster, roi: PixelRect): number {
  let changed = 0;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const row = (roi.y + ry) * before.width + roi.x;
    for (let rx = 0; rx < roi.width; rx += 1) {
      const p = (row + rx) * 4;
      if (
        before.data[p] !== after.data[p]
        || before.data[p + 1] !== after.data[p + 1]
        || before.data[p + 2] !== after.data[p + 2]
        || before.data[p + 3] !== after.data[p + 3]
      ) {
        changed += 1;
      }
    }
  }
  return changed;
}

function markWriteFootprint(before: RgbCrop, after: Raster): Uint8Array {
  const { roi, width, height, data } = before;
  const changed = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const src = i * 4;
      const dst = ((roi.y + y) * after.width + roi.x + x) * 4;
      if (data[src] !== after.data[dst] || data[src + 1] !== after.data[dst + 1] || data[src + 2] !== after.data[dst + 2]) {
        changed[i] = 255;
      }
    }
  }
  return changed;
}

export function localRemovalTarget(program: LayerProgram, layer: Layer, atlas: PartAtlas, goal?: string): MatteExpr | undefined {
  if (layer.kind !== 'patch') return undefined;
  const intent = program.intent.find(entry => entry.layerId === layer.id)?.say ?? goal ?? '';
  const typed = ('op' in layer.source && ['remove-mark', 'remove-corner-mark'].includes(layer.source.op))
    || ('fill' in layer.source && isStructuralRemovalFill(layer.source.fill));
  const grounded = ('inpaint' in layer.source || layer.over && 'fill' in layer.source)
    && (isRemovalRequest(intent) || collectMatteRefs(layer.where).some(ref => 'part' in ref
      && program.queries.some(query => query.id === ref.part && query.query.kind === 'mark-stroke')));
  if (!typed && !grounded) return undefined;
  const expanded = program.attempts.some(attempt => attempt.layerId === layer.id && attempt.outcome === 'applied'
    && (attempt.rung === 'host:adjust-matte:ring-expand' || attempt.rung === 'host:adjust-matte:over-ring-expand'));
  const edge = 'union' in layer.where ? layer.where.union.at(-1) : expanded ? layer.where : undefined;
  const original = expanded && edge && 'ring' in edge ? edge.ring : layer.where;
  if (typed || atlas.getMarkCore || layer.over || !('part' in original || 'pick' in original)) return original;
  return undefined;
}

type SurfaceRange = Readonly<{ low: readonly number[]; high: readonly number[]; tolerance?: number }>;

function matchesSurface(data: Uint8Array, offset: number, { low, high }: SurfaceRange, tolerance = 1): boolean {
  return data[offset + 3] === 255 && low.every((value, channel) => {
    const sample = data[offset + channel]!;
    return sample >= value - tolerance && sample <= high[channel]! + tolerance;
  });
}

/** A nearly uniform surround identifies clean surface pixels inside a loose mark hull. */
function measureContinuousSurface(crop: RgbCrop, alpha: Uint8Array, allowNarrowGaps: boolean): SurfaceRange | null {
  const boundary = computeRing(alpha, crop.width, crop.height, 1);
  const low = [255, 255, 255], high = [0, 0, 0];
  const colours = new Map<number, number>();
  let samples = 0;
  for (let i = 0; i < boundary.length; i++) {
    if (!boundary[i]) continue;
    const offset = i * 4;
    if (crop.data[offset + 3] !== 255) return null;
    const colour = (crop.data[offset]! << 16) | (crop.data[offset + 1]! << 8) | crop.data[offset + 2]!;
    colours.set(colour, (colours.get(colour) ?? 0) + 1);
    samples++;
    for (let c = 0; c < 3; c++) {
      const value = crop.data[offset + c]!;
      low[c] = Math.min(low[c]!, value);
      high[c] = Math.max(high[c]!, value);
    }
  }
  const surface = { low, high };
  let interior = 0, continuous = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    interior++;
    if (matchesSurface(crop.data, i * 4, surface)) continuous++;
  }
  if (continuous * 2 > interior && high.every((value, c) => value - low[c]! <= 2)) return surface;
  if (!allowNarrowGaps) return null;
  // A narrow gap can have little area even when it exactly matches the surrounding paint.
  for (const [colour, count] of colours) {
    if (count < 12 || count * 4 < samples * 3) continue;
    const rgb = [colour >>> 16, (colour >>> 8) & 255, colour & 255];
    const exact = { low: rgb, high: rgb };
    if (alpha.some((value, i) => value && matchesSurface(crop.data, i * 4, exact, 0))) return { ...exact, tolerance: 0 };
  }
  return null;
}

function excludeContinuousSurface(allowed: Uint8Array, roi: PixelRect, raster: Raster, surface: SurfaceRange): Uint8Array {
  return allowed.map((value, i) => {
    if (!value) return 0;
    const pixel = (roi.y + Math.floor(i / roi.width)) * raster.width + roi.x + i % roi.width;
    return matchesSurface(raster.data, pixel * 4, surface, surface.tolerance) ? 0 : value;
  });
}

/**
 * Compiles follow-up structural-line preservation requests (for example "Too far, back off. Keep the door frame lines.")
 * into a concrete host write-scope constraint. Only activates on follow-up steer turns (`steerEpoch > 0` or explicit
 * `steerDirection`), keeping first-pass default insertion and removal runs untouched.
 */
export function layerStructuralLineConstraint(
  program: LayerProgram,
  layer: Layer,
  steerDirection?: string | null,
): StructuralLineProtectionConstraint | null {
  if (layer.kind !== 'patch') return null;
  if (program.steerEpoch <= 0 && !steerDirection) return null;
  const intent = program.steerEpoch > 0 ? program.intent.find(item => item.layerId === layer.id)?.say : undefined;
  return extractStructuralLineProtectionConstraint([steerDirection, intent]);
}

/** Excludes straight structural lines (door gaps, panel seams, frame lines) inside `roi` from an allowed write mask. */
export function excludeProtectedStructuralLines(
  allowed: Uint8Array,
  roi: PixelRect,
  raster: Raster,
  constraint: StructuralLineProtectionConstraint,
): Uint8Array {
  const detected = detectStraightStructuralLines(raster, roi, {
    requireTwoSidedExterior: false,
    requireIntactAcrossRoi: false,
    marginPx: constraint.strictMarginPx,
  });
  if (detected.protectedPixels === 0) return allowed;
  const next = allowed.slice();
  for (let y = 0; y < roi.height; y++) {
    const srcRow = (roi.y + y) * raster.width + roi.x;
    const dstRow = y * roi.width;
    for (let x = 0; x < roi.width; x++) {
      if (next[dstRow + x]! && detected.mask[srcRow + x]! >= 128) {
        next[dstRow + x] = 0;
      }
    }
  }
  return next;
}

export function limitLocalRemovalWrites(
  layer: Extract<Layer, { kind: 'patch' }>,
  matte: ResolvedMatte,
  raster: Raster,
  scope: Uint8Array | undefined,
  selection: LayerProgramRunnerDeps['userPermissionMask'],
) {
  if (!scope) return { limit: undefined, surface: null };
  const selected = selection
    ? limitWriteAlpha(scope, projectWriteScope(selection.alpha, selection.size, raster, matte.roi)
      .map(value => value === 255 ? 255 : 0))
    : scope;
  const surface = 'inpaint' in layer.source
    ? measureContinuousSurface(sliceRgbCrop(raster, matte.roi), limitWriteAlpha(matte.alpha, selected),
      !layer.protect && !layer.over) : null;
  return { limit: surface ? excludeContinuousSurface(selected, matte.roi, raster, surface) : selected, surface };
}

// ── 6. Native Region Blending ──────────────────────────────────────────────────
interface NativeLayerRoi {
  readonly window: RgbCrop;
  readonly matte: ResolvedMatte;
}

export interface WorkingBevelRim {
  readonly rim: Uint8Array;
  readonly roi: PixelRect;
  readonly workingSize: Size;
}

function expandNativeBevelMatte(
  matte: ResolvedMatte, bevel: WorkingBevelRim, size: Size, exclusions: Uint8Array, authored = matte.alpha,
): ResolvedMatte {
  const rim = projectBevelRimToNative(bevel.rim, bevel.roi, bevel.workingSize, matte.roi, size);
  const alpha = admitBevelRim(matte.alpha, rim, authored, matte.band, exclusions);
  if (alpha === matte.alpha) return matte;
  const scale = Math.max(1, size.width / bevel.workingSize.width, size.height / bevel.workingSize.height);
  return { ...matte, alpha, edge: undefined,
    band: computeRing(alpha, matte.roi.width, matte.roi.height, Math.round(DEFAULT_MATTE_BAND_PX * scale)) };
}

export function resolveNativeLayerRoi(
  program: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>, atlas: PartAtlas, resolveMatte: ResolveMatteFn,
  writePermission: LayerProgramRunnerDeps['userPermissionMask'], permission: LayerProgramRunnerDeps['userPermissionMask'],
  goal: string | undefined,
  workingBevel?: WorkingBevelRim | null,
  bevelRimExclusion?: BevelRimExclusion,
): ResolvedMatte | null {
  if (program.reframe || hasMeasuredMarkCollar(layer) || layer.over !== undefined
    || !('part' in layer.where || 'pick' in layer.where) || !atlas.getPartMeta?.(layer.where)?.nativeMarkGrounded
    || atlas.nativeSize.width < atlas.workingSize.width || atlas.nativeSize.height < atlas.workingSize.height
    || atlas.nativeSize.width === atlas.workingSize.width && atlas.nativeSize.height === atlas.workingSize.height) return null;
  const resolved = resolveLayerMatte(layer, resolveMatte, atlas, 'native-roi');
  if (!resolved.reliable || !canExecuteNativeRoi(layer.source, atlas.nativeSize, resolved.roi)) return null;
  const markTarget = localRemovalTarget(program, layer, atlas, goal);
  const nativeScope = layerWriteScope(program, layer, resolved, atlas, writePermission, markTarget);
  let allowed = nativeScope?.('native-roi', resolved.roi, atlas.nativeSize, false);
  if (permission && allowed) {
    const selected = projectWriteScope(permission.alpha, permission.size, atlas.nativeSize, resolved.roi);
    allowed = limitWriteAlpha(allowed, selected.map(value => value === 255 ? 255 : 0));
  }
  if (!allowed) return null;
  if (workingBevel && markTarget && resolved.edge === 'open') {
    const bounds = layerWriteScope(program, layer, resolved, atlas, writePermission, markTarget, { includeMark: false });
    let exclusions = bounds?.('native-roi', resolved.roi) ?? new Uint8Array(allowed.length).fill(255);
    if (permission) exclusions = limitWriteAlpha(exclusions,
      projectWriteScope(permission.alpha, permission.size, atlas.nativeSize, resolved.roi).map(value => value === 255 ? 255 : 0));
    exclusions = excludeBevelPerson(exclusions, bevelRimExclusion, layer.where, atlas.workingSize, atlas.nativeSize, resolved.roi);
    return expandNativeBevelMatte({ ...resolved, alpha: limitWriteAlpha(resolved.alpha, allowed) }, workingBevel, atlas.nativeSize, exclusions, resolved.alpha);
  }
  const alpha = limitWriteAlpha(resolved.alpha, allowed);
  return alpha.some(Boolean) ? { ...resolved, alpha } : null;
}

export async function readNativeLayerRoi(
  matte: ResolvedMatte, size: Size, source?: Raster, read?: LayerProgramRunnerDeps['readNativeRoi'], workingSize: Size = size,
): Promise<NativeLayerRoi | null> {
  const roi = padPixelRect(matte.roi, size, nativeContextPadPx(size, workingSize, matte.roi));
  if (source?.width === size.width && source.height === size.height) {
    return { window: sliceRgbCrop(source, roi), matte };
  }
  const data = await read?.(roi);
  return data?.length === roi.width * roi.height * 4
    ? { window: { width: roi.width, height: roi.height, roi, data }, matte } : null;
}

/** Refines the composited pixels with a read collar and the original, fenced write coverage. */
export function applyLayerBlend(
  source: Raster, draft: Raster, roi: PixelRect, alpha: Uint8Array, blend: BlendSpec | undefined,
  limit?: Uint8Array, referenceScale = 1,
): Raster {
  if (!blend || !(blend.matteDecontaminate || blend.poissonSeam || blend.illuminationWrap || blend.grainMatch)
    || alpha.length !== roi.width * roi.height || limit && limit.length !== alpha.length) return draft;
  const window = padPixelRect(roi, source, Math.ceil(24 * referenceScale));
  if (!roi.width || !roi.height || window.width * window.height > 1_500_000) return draft;
  const original = sliceRgbCrop(source, window);
  const candidate = sliceRgbCrop(draft, window);
  const x0 = roi.x - window.x, y0 = roi.y - window.y;
  const coverage = new Uint8Array(window.width * window.height);
  const writes = new Uint8Array(coverage.length);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const cell = y * roi.width + x, p = (y0 + y) * window.width + x0 + x;
      const i = p * 4;
      coverage[p] = alpha[cell]!;
      if (alpha[cell] !== 255 || (limit?.[cell] ?? 255) !== 255
        || original.data[i + 3] !== 255 || candidate.data[i + 3] !== 255) continue;
      const changed = candidate.data[i] !== original.data[i] || candidate.data[i + 1] !== original.data[i + 1]
        || candidate.data[i + 2] !== original.data[i + 2];
      if (changed) writes[p] = 255;
    }
  }
  if (!writes.some(Boolean)) return draft;
  const physics = computePhotoPhysicsProfile(original);
  let refined: Raster = candidate;
  if (blend.matteDecontaminate) {
    refined = decontaminateMatteRim(candidate, coverage, { permission: writes }).raster;
  }
  if (blend.poissonSeam || blend.illuminationWrap) {
    const refinement = blend.illuminationWrap ? { kind: 'contour-colour' as const } : undefined;
    refined = screenedPoissonBlend(refined, writes, physics, refinement, referenceScale).raster;
  }
  if (blend.grainMatch) {
    const output = refined.data.slice();
    applyExteriorRingGrain({
      source: original, output, physics, bounds: { ...roi, x: x0, y: y0 },
      excludedAt: (x, y) => Boolean(coverage[y * window.width + x]),
      weightAt: (x, y) => writes[y * window.width + x]! / 255,
    });
    refined = { ...refined, data: output };
  }
  let data: Uint8Array | undefined;
  for (let p = 0; p < writes.length; p++) {
    if (!writes[p]) continue;
    const i = p * 4;
    if (candidate.data[i] === refined.data[i] && candidate.data[i + 1] === refined.data[i + 1]
      && candidate.data[i + 2] === refined.data[i + 2]) continue;
    data ??= draft.data.slice();
    const output = ((window.y + Math.floor(p / window.width)) * draft.width + window.x + p % window.width) * 4;
    data.set(refined.data.subarray(i, i + 3), output);
  }
  return data ? { ...draft, data } : draft;
}

/** A removal must never use the removed pixels as a detail donor. */
export function patchBlendDetail(layer: Extract<Layer, { kind: 'patch' }>): DetailTransferMode {
  return layer.blend?.detailTransfer && 'asset' in layer.source && layer.detail === 'none' ? 'preserve-hf' : layer.detail;
}

export async function renderNativeLayerRoi(
  layer: Extract<Layer, { kind: 'patch' }>, native: NativeLayerRoi, working: Raster, workingMatte: ResolvedMatte,
  atlas: PartAtlas, runSource: RunSourceFn, limit?: Uint8Array, signal?: AbortSignal,
  structuralConstraint?: StructuralLineProtectionConstraint | null,
  workingBevel?: WorkingBevelRim | null,
): Promise<CompositedLayerSource | null> {
  const { window, matte } = native;
  const { roi } = matte;
  const local = { ...matte, roi: { ...roi, x: roi.x - window.roi.x, y: roi.y - window.roi.y } };
  const nativeCrop = sliceRgbCrop(window, local.roi);
  const writeRoi = { x: 0, y: 0, width: nativeCrop.width, height: nativeCrop.height };
  const baseNativeLimit = limitLocalRemovalWrites(layer, local, window, matte.alpha, undefined).limit!;
  const nativeLimit = structuralConstraint
    ? excludeProtectedStructuralLines(baseNativeLimit, local.roi, window, structuralConstraint)
    : baseNativeLimit;
  if (!nativeLimit.some(Boolean)) return null;
  if (isLocalPersonRemovalSource(layer.source)
    && atlasCoversReliablePersonHalf(atlas, 'native-roi', atlas.nativeSize, matte, nativeLimit)) {
    throw new LayerSourceRefusedError(layer.id, describeSourceKind(layer.source), COPY.localPersonRemovalRefused);
  }
  let rendered;
  try {
    rendered = await renderLayerSource(layer.source, nativeCrop, { ...local, roi: writeRoi, alpha: nativeLimit }, {
      raster: window, atlas, grid: 'native-roi', frame: null, where: layer.where,
    }, (source, crop, alpha, band, stage) => runSource(source, crop, alpha, band, stage, signal), nativeCrop, patchBlendDetail(layer));
  } catch (error) {
    signal?.throwIfAborted();
    // A region refusal repeats on the working grid (another crop, another worker job), so the layer refuses here.
    // A tile's refusal judges only its slice; the working grid sends the whole matte as one crop, so it still runs.
    if (error instanceof SourceUnavailableError && (error instanceof TileSourceRefusedError
      || deterministicWorkerRefusal(error.sourceKind, error.message) !== 'region')) return null;
    throw error;
  }
  signal?.throwIfAborted();
  const finalize = (result: CompositedLayerSource): CompositedLayerSource => {
    const restricted = constrainMatteWrites(nativeCrop, result.raster, writeRoi, nativeLimit, true);
    let refined = restricted;
    if (layer.blend) {
      const data = window.data.slice();
      for (let y = 0; y < roi.height; y++) {
        data.set(restricted.data.subarray(y * roi.width * 4, (y + 1) * roi.width * 4),
          ((local.roi.y + y) * window.width + local.roi.x) * 4);
      }
      const scale = Math.max(1,
        Math.min(atlas.nativeSize.width / working.width, atlas.nativeSize.height / working.height));
      const blended = applyLayerBlend(window, { ...window, data }, local.roi, result.alpha, layer.blend, nativeLimit, scale);
      refined = sliceRgbCrop(blended, local.roi);
    }
    const nativeRoi = retainNativeRoi(atlas.nativeSize, roi, nativeCrop.data, refined, nativeLimit);
    const previewAlpha = workingBevel && limit
      ? admitBevelRim(workingMatte.alpha, workingBevel.rim, workingMatte.alpha, workingMatte.band, limit) : workingMatte.alpha;
    const alpha = limit ? limitWriteAlpha(previewAlpha, limit) : previewAlpha;
    const patch = previewNativeRoi(sliceRgbCrop(working, workingMatte.roi), nativeRoi, working, alpha);
    const data = working.data.slice();
    const rowBytes = patch.width * 4;
    for (let row = 0; row < patch.height; row++) {
      data.set(patch.data.subarray(row * rowBytes, (row + 1) * rowBytes),
        ((patch.roi.y + row) * working.width + patch.roi.x) * 4);
    }
    const raster = { ...working, data };
    return { raster, patch, alpha, nativeRoi, changedPixels: countChangedPixels(working, raster, patch.roi) };
  };
  const withGrain = rendered.withMatchedGrain;
  return withGrain ? { ...finalize(rendered), withMatchedGrain: () => finalize(withGrain()) } : finalize(rendered);
}
// ── 7. Program Execution and Partial Delivery ──────────────────────────────────

/**
 * Executes a `LayerProgram` (`pre` -> optional `reframe` -> `post`) with `(parentDigest, layerHash)` caching,
 * strict device-owned matte clamping, user-mask preservation, detail transfer, and `steerEpoch` fencing.
 */
export async function executeLayerProgram(input: ExecuteLayerProgramInput): Promise<LayerProgramExecutionResult> {
  const { program, atlas, cache, target, resolveMatte, runSource, signal, isSteerEpochCurrent } = input;
  const replaySuffix = input.replaySuffixAfter === undefined ? null : independentLayerProgramSuffix(program, input.replaySuffixAfter);
  if (input.replaySuffixAfter !== undefined && (!replaySuffix || !input.cacheOnly || input.cacheOnlyRecolorLayerId
    || target !== 'preview' || input.executeReframe || input.upscaleReframe)) {
    throw new SourceUnavailableError('cache', 'The draft suffix cannot be replayed independently.');
  }
  if (program.reframe?.kind === 'upscale' && (input.userPermissionMask || input.writePermissionMask)) {
    throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.scope);
  }
  // A reframe-only program may run under a marked area: the area names the face, the frame rewrites the whole photo
  // and no layer writes on the source grid. Any layer under a mask keeps the refusal.
  const reframeOnly = !program.queries.length && !program.pre.length && !program.post.length;
  if (program.reframe?.kind === 'perspective' && (((input.userPermissionMask || input.writePermissionMask) && !reframeOnly)
    || !perspectiveProgramScopeAllowed(program))) {
    throw new SourceUnavailableError('reframe:perspective', PERSPECTIVE_STRAIGHTEN_COPY.scope);
  }
  const recolorTargets = input.recolorTargets ?? resolveProgramRecolorTargets(program, atlas, input.recolorGoal ?? (() => input.goal));
  const source = target === 'native-keep' ? (input.nativeSource ?? input.workingSource) : input.workingSource;
  const cropMarks = layerFrameMarks(program.reframe, atlas);
  if (program.reframe?.kind === 'crop') requireCropGeometry(atlas.nativeSize, program.reframe, cropMarks);
  const grounding = program.pre.find(isGroundCompositeLayer) ?? program.post.find(isGroundCompositeLayer);
  const product = grounding ? resolveCompositeProduct(atlas, grounding, [...program.pre, ...program.post], input.writePermissionMask) : null;
  // Under a plain frame the product stays protected on the source grid through pre; the frame then resamples it.
  if (grounding && (!product || groundCompositeFrameRefusal(program.pre, program.post, program.reframe))) {
    throw new LayerSourceRefusedError(grounding.id, 'op:ground-composite', COPY.protectedContentUnresolved);
  }
  const protectedProduct = product;
  // A framed output is not on the source grid: no source-grid interior leaves the run for Keep to restore.
  const productInterior = program.reframe ? undefined : protectedProduct?.interior;
  const sourceInterior = protectedProduct?.interior;
  const sourceRoi = { x: 0, y: 0, width: source.width, height: source.height };
  const previewInterior = sourceInterior && (sourceInterior.size.width === source.width && sourceInterior.size.height === source.height
    ? sourceInterior.alpha : protectedProduct!.writeLimit(sourceRoi, source).map(value => value ? 0 : 255));
  const matteGrid: MatteGrid = target === 'native-keep' ? 'native-roi' : 'working';
  // Adjust radii are in native pixels; the preview draws them at working size so Keep matches the draft.
  const workingRatio = Math.min(atlas.workingSize.width / atlas.nativeSize.width, atlas.workingSize.height / atlas.nativeSize.height);
  const spatialScale = target === 'preview' && workingRatio > 0 && workingRatio < 1 ? workingRatio : 1;
  const sourcePermission = conservativeWritePermission(sourceInterior?.size ?? atlas.nativeSize, input.writePermissionMask ?? input.userPermissionMask);

  let current: Raster = { width: source.width, height: source.height, data: source.data.slice() };
  let parentDigest = await computeRasterDigest(current);
  /** Names the values behind `current` that its bytes, and so `parentDigest`, do not show; empty when the bytes say it all. */
  let linearKey = '';
  const linearKeyAfter = async (drawn: Raster, layerHash: string) => hasLinearSteps(drawn)
    ? sha256Bytes(new TextEncoder().encode(`${parentDigest}|${linearKey}|${layerHash}`)) : '';
  /** `drawn` is `before` with a patch on top: what the next adjustment reads there also depends on which pixels it wrote. */
  const carryPatch = async (before: Raster, drawn: Raster, roi: PixelRect, alpha: Uint8Array, limit?: Uint8Array) => {
    const written = { roi, alpha: limit ? limitWriteAlpha(alpha, limit) : alpha };
    // Without steps under it this clears what a cached copy brought from the run that stored it.
    carryLinearSteps(before, drawn, [written]);
    if (!hasLinearSteps(before) || !written.alpha.some(Boolean)) return;
    linearKey = await sha256Bytes(new TextEncoder().encode(
      `${linearKey}|${roi.x},${roi.y},${roi.width},${roi.height}|${await sha256Bytes(written.alpha.map(value => value ? 1 : 0))}`));
  };
  let cacheHits = 0;
  let cacheMisses = 0;
  const traces: LayerExecutionTrace[] = [];
  const retainedPatches: RetainedProgramPatchLayer[] = [];
  const retainedAdjustments: RetainedProgramAdjustmentLayer[] = [];

  const isStale = () => Boolean(signal?.aborted) || (isSteerEpochCurrent !== undefined && !isSteerEpochCurrent(program.steerEpoch));
  const totalPartialSteps = program.pre.length + (program.reframe ? 1 : 0) + program.post.length;
  let completedSteps = 0;
  const emitStepPartial = (layerId: string, raster: Raster) => {
    const stepIndex = completedSteps;
    completedSteps += 1;
    // The product is byte-exact on the source grid; the framed step is the frame of those pixels.
    if (previewInterior && layerId !== '__reframe__') assertCompositeProductBytes(source.data, raster.data, previewInterior);
    if (target !== 'preview' || !input.onPartialPreview || isStale()) return;
    const encoded = encodeGeneralImagePixels(raster.width, raster.height, raster.data);
    if (!encoded) return;
    emitFencedPartialPreview(
      input.onPartialPreview,
      {
        layerId,
        steerEpoch: program.steerEpoch,
        index: stepIndex,
        total: totalPartialSteps,
        pixels: encoded,
      },
      {
        expectedSize: { width: raster.width, height: raster.height },
        productInterior,
        signal,
        isSteerEpochCurrent,
      },
    );
  };
  // At most one frame per run, only for the image-service layer the draft belongs to; it reads and never writes.
  let paidWaitShown = false;
  const emitPaidWaitDraft = (layerId: string, section: 'pre' | 'post', permissions: Parameters<typeof composePaidWaitFrame>[2]) => {
    const draft = input.paidWaitDraft;
    const listener = input.onPaidWaitPreview ?? input.onPartialPreview;
    if (paidWaitShown || !draft || draft.layerId !== layerId || draft.section !== section
      || target !== 'preview' || !listener || isStale()) return;
    paidWaitShown = true;
    const frame = composePaidWaitFrame(current, draft, permissions);
    if (!frame || (previewInterior && previewInterior.some((inside, i) => inside
      && !frame.data.subarray(i * 4, i * 4 + 4).every((byte, c) => byte === source.data[i * 4 + c])))) return;
    const encoded = encodeGeneralImagePixels(frame.width, frame.height, frame.data);
    if (!encoded) return;
    // The canvas dims early step indexes; the draft is a finished on-device fill, so it takes the last index
    // (drawn near-opaque, no ghost of the removed object) and never shares an index with a real step frame.
    const waitIndex = Math.max(totalPartialSteps, 2);
    emitFencedPartialPreview(
      listener,
      { layerId, steerEpoch: program.steerEpoch, index: waitIndex, total: waitIndex + 1, pixels: encoded },
      { expectedSize: { width: frame.width, height: frame.height }, productInterior, signal, isSteerEpochCurrent },
    );
  };

  const runLayerList = async (
    layers: readonly Layer[],
    section: 'pre' | 'post',
    sectionAtlas: PartAtlas,
    permission: LayerProgramRunnerDeps['userPermissionMask'],
    frame: GeneralImageRetainedFrame | null = null,
    sectionScale = spatialScale,
  ): Promise<boolean> => {
    const writePermission = frame
      ? reframeLayerProgramPermission(sourcePermission, frame, current, true) : sourcePermission;
    const priorRemovalWheres: MatteExpr[] = [];
    for (const [layerIndex, layer] of layers.entries()) {
      if (isStale()) return false;
      if (layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'upscale') {
        throw new SourceUnavailableError('op:upscale', GENERAL_IMAGE_UPSCALE_COPY.scope);
      }

      const generative = isGenerativePatch(layer);
      const studioShadow = layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'studio-shadow';
      const referenceTone = layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'match-reference-look';
      const extension = Boolean(frame?.nativeExpansion && isFrameExtensionMatte(layer.where));
      const protection = generative ? generativeProtection(layer, sectionAtlas, Boolean(grounding)) : undefined;
      const size = matteGrid === 'working' ? sectionAtlas.workingSize : sectionAtlas.nativeSize;
      const measuredCollar = hasMeasuredMarkCollar(layer);
      const paidScope = layer.kind === 'patch' ? paidMarkSourceScope(layer.source) : undefined;
      const paidZone = layer.kind === 'patch' ? paidRemovalZone(layer.source) : undefined;
      const removalSource = layer.kind === 'patch'
        && ('inpaint' in layer.source || ('op' in layer.source && ['remove-mark', 'remove-corner-mark'].includes(layer.source.op))
          || ('fill' in layer.source && isStructuralRemovalFill(layer.source.fill)));
      const captureMarkWrites = target === 'preview' && layer.kind === 'patch' && !!sectionAtlas.getMarkCore
        && removalSource;
      let matte = generative && !paidScope
        ? resolveMatte(layer.where, undefined, sectionAtlas, matteGrid)
        : resolveLayerMatte(layer, resolveMatte, sectionAtlas, matteGrid);
      if (paidZone) {
        const { roi: zoneRoi, frameSize } = paidZone;
        const zoneFitsFrame = frameSize.width === current.width && frameSize.height === current.height
          && zoneRoi.x >= 0 && zoneRoi.y >= 0
          && zoneRoi.x + zoneRoi.width <= current.width && zoneRoi.y + zoneRoi.height <= current.height;
        let matteInsideZone = matte.reliable && zoneFitsFrame;
        if (matteInsideZone) {
          for (let my = 0; my < matte.roi.height && matteInsideZone; my += 1) {
            const gy = matte.roi.y + my;
            const rowOff = my * matte.roi.width;
            for (let mx = 0; mx < matte.roi.width; mx += 1) {
              if (!matte.alpha[rowOff + mx]) continue;
              const gx = matte.roi.x + mx;
              if (gx < zoneRoi.x || gx >= zoneRoi.x + zoneRoi.width || gy < zoneRoi.y || gy >= zoneRoi.y + zoneRoi.height) {
                matteInsideZone = false;
                break;
              }
            }
          }
        }
        if (!matteInsideZone) {
          throw new LayerSourceRefusedError(layer.id, 'source:generative', 'The paid patch no longer has the grounded write footprint.');
        }
        const zoneAlpha = paidScope && paidScope.alpha.length === zoneRoi.width * zoneRoi.height
          // The zone itself also permits its shadow-follow allowance; a footprint narrowed after the draft stays as narrowed.
          ? paidScope.alpha === paidZone.zone ? removalZoneReach(paidZone) : paidScope.alpha
          : paidZone.zone;
        // A lettering box zone is written as the zone: the mark's edge fit would cut it back to the letters' coverage.
        const { edge: _markEdge, ...zoneMatte } = matte;
        matte = {
          ...(paidZone.box ? zoneMatte : matte),
          roi: zoneRoi,
          alpha: zoneAlpha,
          band: computeRing(zoneAlpha, zoneRoi.width, zoneRoi.height, DEFAULT_MATTE_BAND_PX),
        };
      }
      if (generative) {
        const requireProtection = !extension && (Boolean(grounding) || input.requireGenerativeProtection === true);
        const protectedMatte = protection
          ? clampGenerativeMatte(matte, resolveMatte(protection, undefined, sectionAtlas, matteGrid), size, requireProtection)
          : null;
        if ((protection || requireProtection) && !protectedMatte) {
          throw new LayerSourceRefusedError(layer.id, 'source:generative', COPY.protectedContentUnresolved);
        }
        if (protectedMatte) matte = protectedMatte;
      }
      // Edge fitting must never grow an extension into the photo.
      if (extension) matte = { ...matte, edge: undefined, silhouetteProtection: undefined };
      const recolorTarget = recolorTargets.get(layer.id) ?? null;
      const recolor = layer.kind === 'patch'
        ? physicalRecolorSettings(layer.source, recolorTarget, Boolean(matte.edge)) : null;
      if (recolor) matte = { ...matte, writeScope: physicalRecolorWriteScope(layer, sectionAtlas, recolor.protectHardware, matte.writeScope) };
      const nativeProtection = protection && ((roi: PixelRect, output: Size) => {
        const nativeFrame = frame && layerProgramNativeFrame(frame, atlas.nativeSize, output);
        const nativeAtlas = nativeFrame ? reframeLayerProgramAtlas(atlas, nativeFrame, 'native-roi', output) : atlas;
        const resolved = resolveMatte(protection, undefined, nativeAtlas, 'native-roi');
        return resolved.reliable ? extractMatteCrop(resolved, output, roi).alpha : null;
      });
      if (paidScope && (paidScope.roi.x !== matte.roi.x || paidScope.roi.y !== matte.roi.y
        || paidScope.roi.width !== matte.roi.width || paidScope.roi.height !== matte.roi.height)) {
        throw new LayerSourceRefusedError(layer.id, 'source:generative', 'The paid patch no longer has the grounded write footprint.');
      }
      const permittedMatte = clampMatteToUserMask(paidScope && !paidZone ? { ...matte, alpha: paidScope.alpha } : matte, { width: current.width, height: current.height }, permission);
      const intentEntry = program.intent.find(item => item.layerId === layer.id);
      const layerName = intentEntry?.say ?? layer.id;
      const markTarget = measuredCollar || paidScope ? undefined : localRemovalTarget(program, layer, sectionAtlas, input.goal);
      const nativeMark = !paidScope && layer.kind === 'patch' && ('part' in layer.where || 'pick' in layer.where)
        && sectionAtlas.getPartMeta?.(layer.where)?.nativeMarkGrounded;
      const preserveCoverage = removalSource || Boolean(markTarget) || measuredCollar || nativeMark;
      const preserveAlpha = preserveCoverage || paidScope !== undefined;
      const replayCoverage = {
        ...(preserveAlpha ? { preserveAlpha: true as const } : {}),
        ...(preserveCoverage ? { preserveCoverage: true as const } : {}),
      };
      // A paid zone is its own positive extent; the target's grounding box must not cut it (paidZoneWriteScope).
      const scope = paidZone ? paidZoneWriteScope(layer, sectionAtlas, [writePermission, permission], paidZone.box ? 'box' : 'paste-back')
        : paidScope ? paidMarkWriteScope(program, layer, sectionAtlas, [writePermission, permission])
        : extension ? undefined : markTarget && layer.kind === 'patch'
          ? localRemovalWriteScope(program, layer, matte, permittedMatte, sectionAtlas, matteGrid, writePermission, markTarget,
            kept => limitLocalRemovalWrites(layer, permittedMatte, current, kept, permission).limit,
            () => plainFillMayReplace(program, layer, sectionAtlas, { size: current, grid: matteGrid }, permittedMatte))
        : layerWriteScope(program, layer, matte, sectionAtlas, writePermission, markTarget);
      const softEdges = layer.kind === 'adjust' || admitsSoftWithin(layer.source);
      const collarUserScope = measuredCollar && permission;
      const scoped = scope?.(matteGrid, permittedMatte.roi, undefined, softEdges);
      const structural = layer.kind === 'patch' && 'fill' in layer.source && isStructuralRemovalFill(layer.source.fill);
      const strictSelection = (structural || target === 'preview' && markTarget) ? permission : undefined;
      const localRemoval = markTarget && layer.kind === 'patch'
        ? limitLocalRemovalWrites(layer, permittedMatte, current, scoped, strictSelection) : null;
      const surface = localRemoval?.surface;
      const userScoped = localRemoval ? localRemoval.limit : scoped && strictSelection
        ? limitWriteAlpha(scoped, projectWriteScope(strictSelection.alpha, strictSelection.size, current, permittedMatte.roi)
          .map(value => value === 255 ? 255 : 0))
        : scoped && collarUserScope
        ? limitWriteAlpha(scoped, projectWriteScope(collarUserScope.alpha, collarUserScope.size, current, permittedMatte.roi)) : scoped;
      const scopedWriteLimit = measuredCollar && userScoped
        ? limitMarkCollar(layer, userScoped, permittedMatte.roi, current) : userScoped;
      const groundComposite = isGroundCompositeLayer(layer);
      const productLimit = protectedProduct?.writeLimit(permittedMatte.roi, current);
      const baseWriteLimit = productLimit && scopedWriteLimit ? limitWriteAlpha(scopedWriteLimit, productLimit)
        : productLimit ?? scopedWriteLimit;
      const structuralConstraint = (removalSource || Boolean(markTarget))
        ? layerStructuralLineConstraint(program, layer, input.steerDirection)
        : null;
      let writeLimit = structuralConstraint
        ? excludeProtectedStructuralLines(
          baseWriteLimit ?? permittedMatte.alpha.map(value => value > 0 ? 255 : 0),
          permittedMatte.roi,
          current,
          structuralConstraint,
        )
        : baseWriteLimit;
      const assetPatch = layer.kind === 'patch' && 'asset' in layer.source;
      const assetPartScope = assetPatch && matte.writeScope
        ? matte.writeScope(matteGrid, permittedMatte.roi, undefined, softEdges)
        : undefined;
      const effectiveLimit = assetPatch
        ? assetPartScope
        : (studioShadow || referenceTone || generative || measuredCollar || markTarget || recolor || structuralConstraint || layer.kind === 'adjust')
          ? writeLimit
          : undefined;
      const clampedEffectiveAlpha = effectiveLimit ? limitWriteAlpha(permittedMatte.alpha, effectiveLimit) : null;
      if (paidZone && layer.kind === 'patch') {
        // What is sent keeps the request scope; only the paste-back of the reply uses the wider `effectiveLimit`.
        const scope = paidZoneWriteScope(layer, sectionAtlas, [writePermission, permission], 'request')(matteGrid, permittedMatte.roi, undefined, softEdges);
        // A lettering box asks for its whole lettering (`PaidRemovalZone.core`, inside the zone): letters its strokes
        // missed are still the request's, and an answer not asked to remove them leaves them. The crop is the same box.
        // The lettering joins the scope before the product limit and the protected structural lines cut it (review 4, L1).
        const asked = paidZone.box && paidZone.core.length === scope.length
          && JSON.stringify(paidZone.roi) === JSON.stringify(permittedMatte.roi)
          ? scope.map((value, i) => paidZone.core[i] ? 255 : value) : scope;
        const limited = productLimit ? limitWriteAlpha(asked, productLimit) : asked;
        const lettering = limitWriteAlpha(permittedMatte.alpha, structuralConstraint
          ? excludeProtectedStructuralLines(limited, permittedMatte.roi, current, structuralConstraint) : limited);
        // Nor may the follow allowance, which is for the reply's lifted shadow alone.
        registerPaidRequestMask(layer.source, paidZone.follow ? lettering.map((value, i) => paidZone.follow![i] ? 0 : value) : lettering);
      }
      const assetScopeNarrowed = Boolean(assetPatch && clampedEffectiveAlpha
        && clampedEffectiveAlpha.some((value, i) => value !== permittedMatte.alpha[i]));
      let effectiveMatte = clampedEffectiveAlpha
        ? {
            ...permittedMatte,
            alpha: clampedEffectiveAlpha,
            ...(assetScopeNarrowed
              ? { band: computeRing(clampedEffectiveAlpha, permittedMatte.roi.width, permittedMatte.roi.height, DEFAULT_MATTE_BAND_PX) }
              : {}),
          }
        : permittedMatte;
      let workingBevel: WorkingBevelRim | null = null;
      const canAdmitBevel = markTarget && layer.kind === 'patch' && !paidScope && !generative && !structural
        && !extension && !measuredCollar && effectiveMatte.edge === 'open'
        && admitsDonorBevelRim(layer.source, section, frame, runSource.workerDonorAvailable, input.bevelRimExclusion);
      const bevelScope = canAdmitBevel
        ? layerWriteScope(program, layer, matte, sectionAtlas, writePermission, markTarget, { includeMark: false }) : undefined;
      if (canAdmitBevel && writeLimit
        && (matteGrid === 'working' || section === 'pre' && traces.length === 0)) {
        const workingRaster = matteGrid === 'working' ? current : input.workingSource;
        const onWorkingGrid = workingRaster.width === sectionAtlas.workingSize.width
          && workingRaster.height === sectionAtlas.workingSize.height;
        const authored = matteGrid === 'working' ? matte
          : resolveLayerMatte(layer, resolveMatte, sectionAtlas, 'working');
        let workingMatte = effectiveMatte;
        if (matteGrid !== 'working') {
          const bound = layerWriteScope(program, layer, authored, sectionAtlas, writePermission, markTarget);
          const local = limitLocalRemovalWrites(layer, authored, workingRaster, bound?.('working', authored.roi), permission);
          let allowed = local.limit;
          if (allowed && structuralConstraint) allowed = excludeProtectedStructuralLines(allowed, authored.roi, workingRaster, structuralConstraint);
          workingMatte = allowed ? { ...authored, alpha: limitWriteAlpha(authored.alpha, allowed) } : authored;
        }
        const bevel = onWorkingGrid && workingMatte.edge === 'open'
          ? detectOpenBevelRim(sliceRgbCrop(workingRaster, workingMatte.roi), workingMatte.alpha, workingMatte.band) : null;
        if (bevel) {
          const rawRim = bevel.map((value, i) => value >= 128 && !authored.alpha[i] && workingMatte.band[i] ? 255 : 0);
          const projected = matteGrid === 'working' ? rawRim
            : projectBevelRimToNative(rawRim, workingMatte.roi, workingRaster, effectiveMatte.roi, current);
          let exclusions = bevelScope?.(matteGrid, effectiveMatte.roi) ?? new Uint8Array(writeLimit.length).fill(255);
          if (permission) exclusions = limitWriteAlpha(exclusions,
            projectWriteScope(permission.alpha, permission.size, current, effectiveMatte.roi)
              .map(value => value === 255 ? 255 : 0));
          if (productLimit) exclusions = limitWriteAlpha(exclusions, productLimit);
          if (structuralConstraint) exclusions = excludeProtectedStructuralLines(exclusions, effectiveMatte.roi, current, structuralConstraint);
          if (structuralConstraint && !productLimit
            && !layerWriteScope(program, layer, matte, sectionAtlas, writePermission)) {
            exclusions = limitWriteAlpha(exclusions, permittedMatte.alpha.map(value => value > 0 ? 255 : 0));
          }
          if (surface) exclusions = excludeContinuousSurface(exclusions, effectiveMatte.roi, current, surface);
          exclusions = excludeBevelPerson(exclusions, input.bevelRimExclusion, layer.where,
            sectionAtlas.workingSize, current, effectiveMatte.roi);
          const expanded = admitBevelRim(writeLimit, projected, matte.alpha, effectiveMatte.band, exclusions);
          if (expanded !== writeLimit) {
            workingBevel = { roi: workingMatte.roi, workingSize: { width: workingRaster.width, height: workingRaster.height },
              rim: matteGrid === 'working' ? rawRim.map((value, i) => expanded[i] === 255 ? value : 0) : rawRim };
            writeLimit = expanded;
            if (matteGrid !== 'working') effectiveMatte = expandNativeBevelMatte(effectiveMatte, workingBevel, current, exclusions, matte.alpha);
          }
        }
      }
      const groupedTargets = target === 'preview' && layer.kind === 'patch'
        && (removalSource || ('fill' in layer.source && layer.source.fill === 'match-ring'))
        ? resolveGroundedMarkTargets(markTarget ?? layer.where, sectionAtlas) : [];
      const measureTargets = (after: Raster) => measureGroundedMarkCoverage(groupedTargets, effectiveMatte, current, after, writeLimit);
      const nativeFrameFor = (output: Size) => frame && layerProgramNativeFrame(frame, atlas.nativeSize, output);
      const scopedNativeWriteLimit = scope && ((roi: PixelRect, output: Size) => {
        const nativeFrame = nativeFrameFor(output);
        if (!nativeFrame) return scope('native-roi', roi, output, softEdges);
        const nativeAtlas = reframeLayerProgramAtlas(atlas, nativeFrame, 'native-roi', output);
        const nativePermission = reframeLayerProgramPermission(sourcePermission, nativeFrame, output, true);
        if (paidScope) {
          const nativeUser = reframeLayerProgramPermission(input.userPermissionMask, nativeFrame, output, true);
          return paidMarkWriteScope(program, layer, nativeAtlas, [nativePermission, nativeUser])('native-roi', roi, output);
        }
        const nativeMatte = measuredCollar
          ? resolveLayerMatte(layer, resolveMatte, nativeAtlas, 'native-roi')
          : { writeScope: recolor
            ? physicalRecolorWriteScope(layer, nativeAtlas, recolor.protectHardware, matteWriteScope(layer.where, nativeAtlas))
            : matteWriteScope(layer.where, nativeAtlas) };
        return layerWriteScope(program, layer, nativeMatte, nativeAtlas, nativePermission, markTarget)?.('native-roi', roi, output, softEdges)
          ?? new Uint8Array(roi.width * roi.height);
      });
      const nativeWriteLimit = protectedProduct ? (roi: PixelRect, output: Size) => {
        const allowed = protectedProduct.writeLimit(roi, output);
        return scopedNativeWriteLimit ? limitWriteAlpha(scopedNativeWriteLimit(roi, output), allowed) : allowed;
      } : scopedNativeWriteLimit;
      const rawBasePatchWriteLimit = measuredCollar && nativeWriteLimit
        ? (roi: PixelRect, raster: Raster) => {
          const nativeFrame = nativeFrameFor(raster);
          const nativeUser = nativeFrame
            ? reframeLayerProgramPermission(input.userPermissionMask, nativeFrame, raster, true) : input.userPermissionMask;
          let allowed = nativeWriteLimit(roi, raster);
          if (nativeUser) allowed = limitWriteAlpha(allowed, projectWriteScope(nativeUser.alpha, nativeUser.size, raster, roi));
          return limitMarkCollar(layer, allowed, roi, raster);
        } : nativeWriteLimit && surface
          ? (roi: PixelRect, raster: Raster) => excludeContinuousSurface(nativeWriteLimit(roi, raster), roi, raster, surface)
          : nativeWriteLimit;
      const originalPatchWriteLimit = structuralConstraint
        ? (roi: PixelRect, raster: Raster) => {
          const allowed = rawBasePatchWriteLimit
            ? rawBasePatchWriteLimit(roi, raster)
            : new Uint8Array(roi.width * roi.height).fill(255);
          return excludeProtectedStructuralLines(allowed, roi, raster, structuralConstraint);
        }
        : rawBasePatchWriteLimit;
      const nativeBevelExclusions = (roi: PixelRect, output: Size) => {
        const nativeFrame = nativeFrameFor(output);
        const nativeAtlas = nativeFrame ? reframeLayerProgramAtlas(atlas, nativeFrame, 'native-roi', output) : atlas;
        const nativePermission = nativeFrame
          ? reframeLayerProgramPermission(sourcePermission, nativeFrame, output, true) : sourcePermission;
        const nativeUser = nativeFrame
          ? reframeLayerProgramPermission(input.userPermissionMask, nativeFrame, output, true) : input.userPermissionMask;
        const nativeMatte = nativeFrame ? resolveLayerMatte(layer, resolveMatte, nativeAtlas, 'native-roi') : matte;
        const bounds = layerWriteScope(program, layer, nativeMatte,
          nativeAtlas, nativePermission, markTarget, { includeMark: false });
        let allowed = bounds?.('native-roi', roi, output, false) ?? new Uint8Array(roi.width * roi.height).fill(255);
        if (nativeUser) allowed = limitWriteAlpha(allowed,
          projectWriteScope(nativeUser.alpha, nativeUser.size, output, roi).map(value => value === 255 ? 255 : 0));
        if (protectedProduct) allowed = limitWriteAlpha(allowed, protectedProduct.writeLimit(roi, output));
        return excludeBevelPerson(allowed, input.bevelRimExclusion, layer.where, atlas.workingSize, output, roi);
      };
      const retainedBevelFor = (alpha: Uint8Array): WorkingBevelRim | null => {
        if (!workingBevel) return null;
        const coverage = matteGrid === 'working' ? alpha : projectBevelRimToNative(alpha, effectiveMatte.roi,
          sectionAtlas.nativeSize, workingBevel.roi, workingBevel.workingSize);
        return { ...workingBevel, rim: workingBevel.rim.map((value, i) => coverage[i]! >= 128 ? value : 0) };
      };
      const nativeBevelLimit = (bevel: WorkingBevelRim, roi: PixelRect, raster: Raster) => {
        const base = originalPatchWriteLimit?.(roi, raster) ?? new Uint8Array(roi.width * roi.height).fill(255);
        const rim = projectBevelRimToNative(bevel.rim, bevel.roi, bevel.workingSize, roi, raster);
        let exclusions = nativeBevelExclusions(roi, raster);
        if (surface) exclusions = excludeContinuousSurface(exclusions, roi, raster, surface);
        if (structuralConstraint) exclusions = excludeProtectedStructuralLines(exclusions, roi, raster, structuralConstraint);
        return admitBevelRim(base, rim, new Uint8Array(rim.length), rim, exclusions);
      };
      const scopedNativeLimit = (alpha: Uint8Array) => {
        if (!paidScope) {
          const retained = retainedBevelFor(alpha);
          return retained ? (roi: PixelRect, raster: Raster) => nativeBevelLimit(retained, roi, raster) : originalPatchWriteLimit;
        }
        const permission = new Uint8Array(current.width * current.height);
        const { x, y, width, height } = paidScope.roi;
        for (let row = 0; row < height; row++) {
          permission.set(alpha.subarray(row * width, (row + 1) * width), (y + row) * current.width + x);
        }
        const workingSize = { width: current.width, height: current.height };
        return (roi: PixelRect, raster: Raster) => {
          const paidNative = projectWriteScope(permission, workingSize, raster, roi);
          const original = originalPatchWriteLimit?.(roi, raster);
          return original ? limitWriteAlpha(paidNative, original) : paidNative;
        };
      };
      const bindNativeMatte = (replay: LayerEdgeReplay | undefined, alpha: Uint8Array): LayerEdgeReplay | undefined => {
        const retained = retainedBevelFor(alpha);
        if (replay?.kind === 'surface-asset' || replay?.kind === 'flat-asset' || replay?.kind === 'match-ring' || replay?.kind === 'device-donor') {
          // Resolve the layer matte directly on the native grid during Keep so
          // panel perspective and surrounding ring samples match cold native execution.
          const resolveNativeMatte = (output: Size): ResolvedMatte | null => {
            const nativeFrame = nativeFrameFor(output);
            const nativeAtlas = nativeFrame ? reframeLayerProgramAtlas(atlas, nativeFrame, 'native-roi', output) : atlas;
            if (nativeAtlas.nativeSize.width !== output.width || nativeAtlas.nativeSize.height !== output.height) return null;
            const nativeUser = nativeFrame
              ? reframeLayerProgramPermission(input.userPermissionMask, nativeFrame, output) : input.userPermissionMask;
            const resolved = resolveLayerMatte(layer, resolveMatte, nativeAtlas, 'native-roi');
            const clamped = clampMatteToUserMask(resolved, output, nativeUser);
            return retained?.rim.some(Boolean) ? expandNativeBevelMatte(clamped, retained, output,
              nativeBevelExclusions(clamped.roi, output), resolved.alpha) : clamped;
          };
          replay = replay.kind === 'surface-asset' || replay.kind === 'flat-asset'
            ? { ...replay, resolveNativeMatte }
            : { ...replay, limitAlphaByWriteLimit: Boolean(measuredCollar || markTarget), resolveNativeMatte };
        }
        return replay;
      };
      const excludeDetailMask = generativeDetailExclusion(layer, sectionAtlas, matteGrid, effectiveMatte, intentEntry?.say);
      const matteDigest = await computeMatteDigest(effectiveMatte, paidScope?.alpha ?? writeLimit, excludeDetailMask);
      const hash = computeLayerHash(layer, matteDigest, target, layer.kind === 'patch' ? runSource.cacheKey?.(layer.source) : undefined);
      const revisionSensitive = layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'cutout-background';
      const revisionHash = input.catalogueRevision && revisionSensitive
        ? `${hash}:${input.catalogueRevision}` : hash;
      let layerHash = recolor ? `${revisionHash}|${JSON.stringify(recolor)}` : revisionHash;
      if (structuralConstraint) {
        layerHash += `|structural-lines:${structuralConstraint.strictMarginPx}`;
      }
      // These nodes scale their radii by the draft grid (applyAdjustmentNodeToRaster), so one layer over the same
      // pixels at another scale is another render. Every other key keeps main's string.
      if (layer.kind === 'adjust' && sectionScale !== 1 && SCALE_READING_NODES.has(layer.node.type)) {
        layerHash += `|scale:${sectionScale}`;
      }
      if (layer.kind === 'adjust' && linearKey) layerHash += `|linear:${linearKey}`;
      // Keep draws at full size, so it holds one buffer of half floats at a time and none after the last adjustment.
      const moreTone = target !== 'native-keep' || layers.slice(layerIndex + 1).some(drawsTone)
        || (section === 'pre' && !program.reframe && program.post.some(drawsTone));
      const stepOptions = { last: !moreTone, reuseSource: target === 'native-keep' };

      if (layer.kind === 'adjust') {
        const maskSize = { width: current.width, height: current.height };
        const { where, protect } = layer;
        const compound = !('part' in where) && !('pick' in where);
        const { width: nativeWidth, height: nativeHeight } = sectionAtlas.nativeSize;
        const hasNativeExclusions = (protect || compound) && (frame
          || canSnapRetainedMask(maskSize.width, maskSize.height, nativeWidth, nativeHeight));
        const adjustmentWriteLimit = hasNativeExclusions ? (roi: PixelRect, output: Raster) => {
          let allowed = nativeWriteLimit?.(roi, output);
          if (!canSnapRetainedMask(maskSize.width, maskSize.height, output.width, output.height)) {
            return allowed ?? new Uint8Array(roi.width * roi.height).fill(255);
          }
          // Native edge fitting may recover a part's contour but cannot undo authored exclusions.
          const nativeFrame = nativeFrameFor(output);
          const nativeAtlas = nativeFrame ? reframeLayerProgramAtlas(atlas, nativeFrame, 'native-roi', output) : atlas;
          if (compound) {
            const interior = exactMatteScope(where, nativeAtlas)('native-roi', roi, output);
            allowed = allowed ? limitWriteAlpha(allowed, interior) : interior;
          }
          if (protect) {
            const exterior = exactMatteScope(protect, nativeAtlas, true)('native-roi', roi, output);
            allowed = allowed ? limitWriteAlpha(allowed, exterior) : exterior;
          }
          return allowed ?? new Uint8Array(roi.width * roi.height).fill(255);
        } : nativeWriteLimit;
        retainedAdjustments.push(Object.freeze({
          section,
          layerId: layer.id,
          name: layerName,
          node: layer.node,
          roi: effectiveMatte.roi,
          mask: expandRoiMatteToFull(effectiveMatte, maskSize),
          maskSize,
          ...(adjustmentWriteLimit ? { nativeWriteLimit: adjustmentWriteLimit } : {}),
        }));
      }

      if (layer.kind === 'patch' && isLocalPersonRemovalSource(layer.source)
        && atlasCoversReliablePersonHalf(sectionAtlas, matteGrid, current, effectiveMatte, writeLimit)) {
        throw new LayerSourceRefusedError(layer.id, describeSourceKind(layer.source), COPY.localPersonRemovalRefused);
      }

      // The writable backdrop does not identify the product mask or its native refinement.
      // Reference pixels belong to this task, outside the program's source digest.
      const cacheable = !studioShadow && !referenceTone;
      // A pre-rendered competition winner stays bound to the exact pixels that were ranked.
      const workingHash = layerHash;
      let cached = cacheable ? cache.get(parentDigest, layerHash) : null;
      if (cached && layer.kind === 'adjust' && moreTone && lostLinearSteps(cached.raster)) cached = null;
      let native: NativeLayerRoi | undefined;
      if (!cached && !input.cacheOnly && target === 'preview' && section === 'pre' && traces.length === 0
        && layer.kind === 'patch' && !protectedProduct && (input.nativeSource || input.readNativeRoi)) {
        const resolved = resolveNativeLayerRoi(program, layer, sectionAtlas, resolveMatte, writePermission, permission, input.goal, workingBevel, input.bevelRimExclusion);
        native = (resolved && await readNativeLayerRoi(resolved, sectionAtlas.nativeSize, input.nativeSource, input.readNativeRoi, sectionAtlas.workingSize)) ?? undefined;
        if (native) {
          const key = await computeRasterDigest(native.window);
          const scopeKey = await computeMatteDigest(native.matte);
          layerHash += `|native:${sectionAtlas.nativeSize.width},${sectionAtlas.nativeSize.height}:${key}:${scopeKey}`;
          cached = cache.get(parentDigest, layerHash);
        }
      }
      if (isStale()) return false;
      const recordPriorRemoval = () => {
        if (layer.kind !== 'patch') return;
        const cleansMark = removalSource
          || ('fill' in layer.source && layer.source.fill === 'match-ring')
          || (generative && layer.source.generative.kind === 'clean-plate');
        if (cleansMark) priorRemovalWheres.push(layer.where);
      };
      const placementObserver = input.observeAssetPlacement?.layerId === layer.id ? input.observeAssetPlacement : undefined;
      if (cached) {
        if (cached.placedAssetBox) placementObserver?.record(current, cached.placedAssetBox);
        const outputDigest = await computeRasterDigest(cached.raster);
        if (layer.kind === 'patch' && cached.patch) {
          const workingCrop = sliceRgbCrop(current, effectiveMatte.roi);
          const alpha = (cached.patchAlpha ?? effectiveMatte.alpha).slice();
          const patchWriteLimit = scopedNativeLimit(alpha);
          if (cached.nativeReplay?.kind === 'smooth-surface' && !patchWriteLimit) {
            throw new LayerSourceRefusedError(layer.id, 'fill:match-ring', 'The smooth surface has no native write scope.');
          }
          const targetCoverage = measureTargets(cached.raster);
          retainedPatches.push(Object.freeze({
            section,
            layerId: layer.id,
            roi: effectiveMatte.roi,
            sourceSize: { width: current.width, height: current.height },
            patch: cached.patch,
            workingSource: cached.patch.width === workingCrop.width && cached.patch.height === workingCrop.height ? workingCrop : null,
            alpha,
            nativeReplay: workingBevel ? bindNativeMatte(cached.nativeReplay, alpha) : cached.nativeReplay,
            blend: layer.blend,
            nativeRoi: cached.nativeRoi,
            ...(nativeProtection ? { nativeProtection } : {}),
            ...(captureMarkWrites ? { markWrites: markWriteFootprint(workingCrop, cached.raster) } : {}),
            ...(target === 'preview' ? { written: sliceRgbCrop(cached.raster, effectiveMatte.roi) } : {}),
            ...(targetCoverage ? { targetCoverage } : {}),
            ...replayCoverage,
            ...(cached.preserveCoverage ? { preserveCoverage: true as const, preserveAlpha: true as const } : {}),
            ...(patchWriteLimit ? { nativeWriteLimit: patchWriteLimit } : {}),
            ...(excludeDetailMask ? { excludeDetailMask } : {}),
            band: effectiveMatte.band.slice(),
            detail: patchBlendDetail(layer),
          }));
        }
        traces.push(Object.freeze({
          section,
          layerId: layer.id,
          kind: layer.kind,
          parentDigest,
          layerHash,
          outputDigest,
          fromCache: true,
          roi: effectiveMatte.roi,
          matteReliable: effectiveMatte.reliable,
          changedPixels: countChangedPixels(current, cached.raster, effectiveMatte.roi),
          outsideMatteMaxDelta: 0,
        }));
        cacheHits += 1;
        if (layer.kind === 'patch') {
          await carryPatch(current, cached.raster, effectiveMatte.roi, cached.patchAlpha ?? effectiveMatte.alpha,
            paidScope ? effectiveMatte.alpha : writeLimit);
        }
        if (layer.kind === 'adjust') linearKey = await linearKeyAfter(cached.raster, layerHash);
        current = cached.raster;
        parentDigest = outputDigest;
        recordPriorRemoval();
        emitStepPartial(layer.id, current);
        continue;
      }

      const localRecolor = recolor && layer.id === input.cacheOnlyRecolorLayerId;
      if (input.cacheOnly && !localRecolor && !replaySuffix?.adjustmentIds.has(layer.id)) {
        throw new SourceUnavailableError('cache', 'Draft pixels are no longer cached.');
      }
      cacheMisses += 1;
      let next: Raster;
      let placedAssetBox: NormRect | undefined;
      let changedPixels: number;
      let retainedPatch: Raster | undefined;
      let retainedAlpha: Uint8Array | undefined;
      let nativeReplay: LayerEdgeReplay | undefined;
      let nativeRoi: NativeRoiPatch | undefined;
      let toneKey = '';
      let writtenAlpha: Uint8Array | undefined;
      if (effectiveMatte.roi.width === 0 || effectiveMatte.roi.height === 0
        || ((generative || measuredCollar || markTarget) && writeLimit && !effectiveMatte.alpha.some(Boolean))) {
        // Empty matte (e.g. fully masked out by `protect` or `userPermissionMask`): no-op without throwing on 0x0 crops.
        next = current;
        changedPixels = 0;
      } else if (layer.kind === 'adjust') {
        next = applyAdjustmentNodeToRaster(current, effectiveMatte.roi, effectiveMatte.alpha, layer.node, undefined, sectionScale, stepOptions);
        changedPixels = countChangedPixels(current, next, effectiveMatte.roi);
      } else if (referenceTone) {
        if (!('part' in layer.where) || layer.where.part !== 'whole-photo' || program.reframe) {
          throw new LayerSourceRefusedError(layer.id, 'op:match-reference-look', COPY.referenceToneUnavailable);
        }
        const reference = input.readToneReference?.();
        if (!reference) throw new LayerSourceRefusedError(layer.id, 'op:match-reference-look', COPY.referencePhotoRequired);
        const { planReferenceLookMatch } = await import('./referenceLookMatch');
        if (isStale()) return false;
        const params = layer.source.params;
        const backdropOnly = isRecord(params) && params.backdropOnly === true;
        const tones = effectiveMatte.reliable ? planReferenceLookMatch(current, reference, backdropOnly) : [];
        if (tones.length === 0) throw new LayerSourceRefusedError(layer.id, 'op:match-reference-look', COPY.referenceToneUnavailable);
        const protect = layer.protect && exactMatteScope(layer.protect, sectionAtlas, true);
        const { roi } = effectiveMatte;
        const allowed = protect
          ? limitWriteAlpha(effectiveMatte.alpha, protect(matteGrid, roi, current))
          : effectiveMatte.alpha;
        const size = { width: current.width, height: current.height };
        next = current;
        const drawnTones: string[] = [];
        for (const [index, tone] of tones.entries()) {
          const alpha = limitWriteAlpha(projectWriteScope(tone.mask, tone.size, size, roi), allowed);
          tone.restrictMask?.(alpha, roi, next);
          if (!alpha.some(Boolean)) continue;
          const curveSampling = tone.node.type === 'curves' ? 'editor' : undefined;
          next = applyAdjustmentNodeToRaster(next, roi, alpha, tone.node, curveSampling, 1,
            { ...stepOptions, last: !moreTone && index === tones.length - 1 });
          drawnTones.push(JSON.stringify(tone.node), await sha256Bytes(alpha));
          const mask = expandRoiMatteToFull({ ...effectiveMatte, alpha }, size);
          retainedAdjustments.push(Object.freeze({
            section, layerId: layer.id, id: `${layer.id}:reference:${index}`, name: tone.name, node: tone.node, roi, mask, maskSize: size,
            ...(curveSampling ? { curveSampling } : {}),
            nativeWriteLimit: (nativeRoi: PixelRect, output: Raster) => {
              let limit = projectWriteScope(mask, size, output, nativeRoi);
              if (nativeWriteLimit) limit = limitWriteAlpha(limit, nativeWriteLimit(nativeRoi, output));
              if (protect) limit = limitWriteAlpha(limit, protect('native-roi', nativeRoi, output));
              tone.restrictMask?.(limit, nativeRoi, output);
              return limit;
            },
          }));
        }
        // The layer's own hash does not name the reference photo, so what it made of that photo does.
        toneKey = `|tones:${drawnTones.join('|')}`;
        changedPixels = countChangedPixels(current, next, roi);
      } else {
        // The image-service call below takes 20-40 s: show the on-device draft it replaces while it runs.
        if (generative) emitPaidWaitDraft(layer.id, section, [writePermission, permission]);
        const rgbCrop = sliceRgbCrop(current, effectiveMatte.roi);
        let composited: CompositedLayerSource;
        try {
          const onNative = native && await renderNativeLayerRoi(layer, native, current, effectiveMatte,
            sectionAtlas, runSource, writeLimit, signal, structuralConstraint, workingBevel);
          if (isStale()) return false;
          if (onNative) {
            composited = onNative;
          } else {
            layerHash = workingHash;
            composited = await renderLayerSource(layer.source, rgbCrop, effectiveMatte, {
              raster: current, atlas: sectionAtlas, grid: matteGrid, frame, where: layer.where, recolorTarget,
              ...(groundComposite && protectedProduct ? { compositeSubject: protectedProduct.subjectRef } : {}),
              ...(priorRemovalWheres.length > 0 ? { priorRemovalWheres: priorRemovalWheres.slice() } : {}),
            }, runSource, current, patchBlendDetail(layer), excludeDetailMask, matte.alpha);
          }
        } catch (error) {
          if (error instanceof SourceUnavailableError) {
            throw new LayerSourceRefusedError(layer.id, error.sourceKind, error.message);
          }
          throw error;
        }
        if (isStale()) return false;

        const publicationLimit = paidScope ? effectiveMatte.alpha : writeLimit;
        next = constrainMatteWrites(current, composited.raster, effectiveMatte.roi, publicationLimit, preserveAlpha);
        if (!composited.nativeRoi && layer.blend) {
          const scale = target === 'native-keep'
            ? Math.max(1, Math.min(current.width / sectionAtlas.workingSize.width, current.height / sectionAtlas.workingSize.height)) : 1;
          next = applyLayerBlend(current, next, effectiveMatte.roi, limitWriteAlpha(composited.alpha, effectiveMatte.alpha),
            layer.blend, publicationLimit, scale);
        }
        changedPixels = layer.blend || publicationLimit || preserveAlpha
          ? countChangedPixels(current, next, effectiveMatte.roi) : composited.changedPixels;
        const produced = composited.patch;
        placedAssetBox = produced.surfaceAsset?.placedBox ?? produced.flatAsset?.placedBox ?? produced.placedAssetBox;
        if (placedAssetBox) placementObserver?.record(current, placedAssetBox);
        retainedPatch = { width: produced.width, height: produced.height, data: produced.data.slice() };
        retainedAlpha = paidScope && publicationLimit ? publicationLimit.slice() : composited.alpha.slice();
        if (paidScope) {
          // The worker can subtract more protected pixels from the upload than the preview atlas knows about.
          // Keep cannot infer permission for an unchanged cell from its edited neighbours.
          const changed = markWriteFootprint(rgbCrop, next);
          for (let i = 0; i < retainedAlpha.length; i++) if (!changed[i]) retainedAlpha[i] = 0;
        }
        writtenAlpha = composited.written ?? retainedAlpha;
        const patchWriteLimit = scopedNativeLimit(retainedAlpha);
        nativeReplay = composited.nativeReplay;
        nativeRoi = composited.nativeRoi;
        nativeReplay = bindNativeMatte(nativeReplay, retainedAlpha);
        const targetCoverage = measureTargets(next);
        retainedPatches.push(Object.freeze({
          section,
          layerId: layer.id,
          roi: effectiveMatte.roi,
          sourceSize: { width: current.width, height: current.height },
          patch: retainedPatch,
          workingSource: rgbCrop.width === produced.width && rgbCrop.height === produced.height ? rgbCrop : null,
          alpha: retainedAlpha,
          nativeReplay,
          blend: layer.blend,
          nativeRoi,
          ...(nativeProtection ? { nativeProtection } : {}),
          ...(captureMarkWrites ? { markWrites: markWriteFootprint(rgbCrop, next) } : {}),
          ...(target === 'preview' ? { written: sliceRgbCrop(next, effectiveMatte.roi) } : {}),
          ...(targetCoverage ? { targetCoverage } : {}),
          ...replayCoverage,
          ...(patchWriteLimit ? { nativeWriteLimit: patchWriteLimit } : {}),
          ...(excludeDetailMask ? { excludeDetailMask } : {}),
          band: effectiveMatte.band.slice(),
          detail: patchBlendDetail(layer),
        }));
      }

      if (writtenAlpha) {
        if (next === current) next = { ...current, data: current.data.slice() };
        await carryPatch(current, next, effectiveMatte.roi, writtenAlpha, paidScope ? effectiveMatte.alpha : writeLimit);
      }
      if (cacheable) {
        // The next adjustment of a Keep writes over these half floats, so a cached copy must not share them. A patch's
        // own are those of the layer under it, which every run gives it anew (`carryPatch`).
        cache.set(parentDigest, layerHash, { raster: next, ...(stepOptions.reuseSource || layer.kind === 'patch' ? { bytesOnly: true as const } : {}),
          ...(retainedPatch ? { patch: retainedPatch, patchAlpha: retainedAlpha,
            nativeReplay: workingBevel && (nativeReplay?.kind === 'match-ring' || nativeReplay?.kind === 'device-donor')
              ? { kind: nativeReplay.kind } : nativeReplay, nativeRoi } : {}),
          ...(placedAssetBox ? { placedAssetBox } : {}) });
      }
      const outputDigest = await computeRasterDigest(next);
      traces.push(Object.freeze({
        section,
        layerId: layer.id,
        kind: layer.kind,
        parentDigest,
        layerHash,
        outputDigest,
        fromCache: false,
        roi: effectiveMatte.roi,
        matteReliable: effectiveMatte.reliable,
        changedPixels,
        outsideMatteMaxDelta: 0,
      }));
      if (layer.kind === 'adjust' || referenceTone) linearKey = await linearKeyAfter(next, `${layerHash}${toneKey}`);
      current = next;
      parentDigest = outputDigest;
      recordPriorRemoval();
      emitStepPartial(layer.id, current);
    }
    return true;
  };

  if (!(await runLayerList(program.pre, 'pre', atlas, input.userPermissionMask))) {
    return Object.freeze({
      raster: current,
      outputDigest: parentDigest,
      steerEpoch: program.steerEpoch,
      target,
      cacheHits,
      cacheMisses,
      traces: Object.freeze(traces),
      reframeFromCache: false,
      reframeFrame: null,
      retainedPatches: Object.freeze(retainedPatches),
      retainedAdjustments: Object.freeze(retainedAdjustments),
      aborted: true,
    });
  }

  let reframeFromCache = false;
  let reframeFrame: GeneralImageRetainedFrame | null = null;
  let preReframeRaster: Raster | null = null;
  let postReframeRaster: Raster | null = null;
  if (program.reframe !== null) {
    if (isStale()) {
      return Object.freeze({
        raster: current,
        outputDigest: parentDigest,
        steerEpoch: program.steerEpoch,
        target,
        cacheHits,
        cacheMisses,
        traces: Object.freeze(traces),
        reframeFromCache: false,
        reframeFrame: null,
        preReframeRaster: null,
        postReframeRaster: null,
        retainedPatches: Object.freeze(retainedPatches),
        retainedAdjustments: Object.freeze(retainedAdjustments),
        aborted: true,
      });
    }
    const preReframe = current;
    preReframeRaster = Object.freeze({ width: preReframe.width, height: preReframe.height, data: preReframe.data.slice() });
    const retained = input.retainedReframe?.(program.reframe);
    const frameSubject = !retained && !input.executeReframe ? layerFrameSubject(program.reframe, atlas, cropMarks) : null;
    const subjectMatte = frameSubject ? resolveMatte(frameSubject, undefined, atlas, matteGrid) : null;
    const subjectMatteDigest = subjectMatte ? await computeMatteDigest(subjectMatte) : null;
    // Values the contract leaves to the host resolve once here, so the cache key, the retained frame and Keep share them.
    const spec = retained || input.executeReframe ? program.reframe
      : resolveHostReframe(program.reframe, program, input.workingSource, preReframe);
    const expansion = spec.kind === 'frame' && spec.expand;
    const mirrorSpec = spec.kind === 'frame' && spec.mirror ? spec : null;
    if (mirrorSpec && input.executeReframe) throw mirrorRefusal('this framing runs elsewhere and cannot carry the mirror');
    if (mirrorSpec && retained && !retained.mirror) throw mirrorRefusal('the kept framing has no mirror');
    const mirror = mirrorSpec && !retained ? resolveLayerFrameMirror(mirrorSpec, atlas, preReframe) : null;
    const perspective = spec.kind === 'perspective';
    const resolvedReframe = spec.kind === 'upscale' ? { ...spec, ...upscaleFrameSize(spec, atlas.nativeSize) }
      : expansion || perspective || spec.kind === 'crop' ? spec : { ...spec, ...layerPhotoReframeSize(spec, atlas.nativeSize) };
    const workingGrid = target === 'preview' && spec.kind !== 'upscale' && spec.kind !== 'crop' && !perspective && !expansion
      && layerPhotoReframeUsesWorkingGrid(spec, preReframe);
    const model = program.reframe.kind === 'upscale' ? input.upscaleReframe : undefined;
    const baseHash = computeReframeHash(resolvedReframe, subjectMatteDigest, target, workingGrid, atlas.nativeSize, cropMarks);
    // A marked face limits the perspective line search to the mask's bounding box (ag-perspmenu's reframe-only path).
    const perspectiveRegion = perspective && reframeOnly
      ? perspectiveMaskRegion(input.writePermissionMask ?? input.userPermissionMask, preReframe) : undefined;
    const mirrorHash = mirror ? `${baseHash}:mirror:${canonicalJson(mirror)}` : baseHash;
    const reframeHash = retained ? `${baseHash}:retained`
      : perspective ? `${baseHash}:${atlas.nativeSize.width},${atlas.nativeSize.height}${perspectiveRegion
        ? `:region:${perspectiveRegion.x},${perspectiveRegion.y},${perspectiveRegion.width},${perspectiveRegion.height}` : ''}`
      : model ? `${baseHash}:model` : mirrorHash;
    const cacheReframe = !input.executeReframe && (!retained || target === 'preview');
    const cached = cacheReframe ? cache.get(parentDigest, reframeHash) : null;
    // A local frame can carry an admitted transform and masks beyond the serialized spec.
    const cachedReframe = !retained || cached?.reframe === retained ? cached : null;
    if (cachedReframe) {
      reframeFromCache = true;
      cacheHits += 1;
      // Reconstruct retained frame metadata from the pre-reframe source grid without mutating cached pixels.
      reframeFrame = cachedReframe.reframe ?? planLayerReframeFrame(preReframe, spec, subjectMatte, target, atlas.nativeSize, cropMarks, perspectiveRegion);
      current = cachedReframe.raster;
      parentDigest = await computeRasterDigest(current);
    } else {
      if (input.cacheOnly && (!replaySuffix?.reframe || retained)) {
        throw new SourceUnavailableError('cache', 'Draft framing is no longer cached.');
      }
      cacheMisses += 1;
      let reframed: Readonly<{ raster: Raster; frame: GeneralImageRetainedFrame | null }>;
      if (retained) {
        const { renderRetainedOperationFrame } = await import('./operationPlanRunner');
        const output = target === 'preview' ? retained.transform.output : retained.requestedSize ?? retained.transform.output;
        reframed = { raster: renderRetainedOperationFrame(preReframe, output, retained), frame: retained };
      } else if (model && !input.executeReframe) {
        const frame = planLayerReframeFrame(preReframe, spec, null, target, atlas.nativeSize, cropMarks);
        if (!frame?.requestedSize) throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.size);
        const raster = await renderLayerUpscaleRaster(preReframe, frame.requestedSize, model, signal ?? new AbortController().signal);
        retainLayerUpscale(frame, preReframe, raster, model);
        reframed = { raster, frame };
      } else if (mirror) {
        // The frame is planned and drawn on the mirrored photo; Keep replays the same flip before the same frame.
        frameMirrorReached += 1;
        const flipped = mirrorLayerReframeInputs(preReframe, mirror, subjectMatte, cropMarks);
        const drawn = applyLayerReframe(flipped.raster, spec, flipped.matte, target, atlas.nativeSize, flipped.marks, perspectiveRegion);
        if (!drawn.frame) throw mirrorRefusal('the framing could not be retained');
        reframed = { raster: drawn.raster, frame: Object.freeze({ ...drawn.frame, mirror }) };
      } else {
        reframed = input.executeReframe
          ? await input.executeReframe(preReframe, program.reframe)
          : applyLayerReframe(preReframe, spec, subjectMatte, target, atlas.nativeSize, cropMarks, perspectiveRegion);
      }
      reframeFrame = reframed.frame;
      if (cacheReframe && !isStale()) {
        cache.set(parentDigest, reframeHash, { raster: reframed.raster,
          ...((retained || model || perspective || mirror) && reframeFrame ? { reframe: reframeFrame } : {}) });
      }
      current = reframed.raster;
      parentDigest = await computeRasterDigest(current);
    }
    // A frame resamples bytes, so what follows starts from them.
    linearKey = '';
    postReframeRaster = Object.freeze({ width: current.width, height: current.height, data: current.data.slice() });
    emitStepPartial('__reframe__', current);
  }

  if (program.post.length > 0) {
    if (program.reframe && !reframeFrame && (!input.postAtlas || input.userPermissionMask)) {
      throw new Error('Post-frame layers require a retained framing transform.');
    }
    const postAtlas = typeof input.postAtlas === 'function'
      ? input.postAtlas(current, target)
      : input.postAtlas ?? (reframeFrame ? reframeLayerProgramAtlas(atlas, reframeFrame, matteGrid, current) : atlas);
    const postPermission = reframeFrame ? reframeLayerProgramPermission(input.userPermissionMask, reframeFrame, current) : input.userPermissionMask;
    // Keep draws post radii on the reframed output at its requested size, so the draft scales by its grid over that.
    const keepSize = reframeFrame ? reframeFrame.requestedSize ?? reframeFrame.transform.output : null;
    const postRatio = keepSize ? Math.min(current.width / keepSize.width, current.height / keepSize.height) : workingRatio;
    const postScale = target === 'preview' && postRatio > 0 && postRatio < 1 ? postRatio : 1;
    if (!(await runLayerList(program.post, 'post', postAtlas, postPermission, reframeFrame, postScale))) {
      return Object.freeze({
        raster: current,
        outputDigest: parentDigest,
        steerEpoch: program.steerEpoch,
        target,
        cacheHits,
        cacheMisses,
        traces: Object.freeze(traces),
        reframeFromCache,
        reframeFrame,
        preReframeRaster,
        postReframeRaster,
        retainedPatches: Object.freeze(retainedPatches),
        retainedAdjustments: Object.freeze(retainedAdjustments),
        aborted: true,
      });
    }
  }

  if (previewInterior && !program.reframe) {
    // The draft gets the same rim unmixing over the new ground that Keep applies.
    const finished = restoreCompositeProduct(source, current, { size: { width: source.width, height: source.height }, alpha: previewInterior });
    if (finished.data !== current.data) {
      current = finished;
      parentDigest = await computeRasterDigest(current);
    }
  }

  return Object.freeze({
    raster: current,
    outputDigest: parentDigest,
    steerEpoch: program.steerEpoch,
    target,
    cacheHits,
    cacheMisses,
    traces: Object.freeze(traces),
    reframeFromCache,
    reframeFrame,
    preReframeRaster,
    postReframeRaster,
    retainedPatches: Object.freeze(retainedPatches),
    retainedAdjustments: Object.freeze(retainedAdjustments),
    ...(productInterior ? { productInterior } : {}),
    aborted: false,
  });
}

/**
 * Emits a display-only progressive partial preview frame fenced by `steerEpoch` and `signal`.
 * Partial frames are never cached, never keepable, and never touch History.
 */
export function emitFencedPartialPreview(
  listener: LayerProgramPartialListener | undefined,
  frame: LayerProgramPartialFrame,
  options: Readonly<{
    expectedSize: Size;
    productInterior?: CompositeProductInterior;
    signal?: AbortSignal;
    isSteerEpochCurrent?: (epoch: number) => boolean;
  }>,
): boolean {
  if (!listener || options.signal?.aborted) return false;
  if (options.isSteerEpochCurrent && !options.isSteerEpochCurrent(frame.steerEpoch)) return false;
  if (frame.pixels.width !== options.expectedSize.width || frame.pixels.height !== options.expectedSize.height) return false;
  const pixels = Object.freeze({
    width: frame.pixels.width,
    height: frame.pixels.height,
    rgbaBase64: frame.pixels.rgbaBase64,
  });
  if (options.productInterior) bindCompositeProductPreview(pixels, options.productInterior);
  listener(Object.freeze({ layerId: frame.layerId, steerEpoch: frame.steerEpoch, index: frame.index, total: frame.total, pixels }));
  return true;
}

/**
 * Factory returning a `RenderProgramFn` strictly conforming to the frozen `layerProgramTypes.ts` signature:
 * `render(program, atlas, cache, target: 'preview' | 'native-keep') => Promise<Raster>`.
 */
export function createLayerProgramRenderer(deps: LayerProgramRunnerDeps): RenderProgramFn {
  return async (program, atlas, cache, target) => {
    const result = await executeLayerProgram({ ...deps, program, atlas, cache, target });
    if (result.aborted) {
      throw new Error('LayerProgram render was superseded or aborted.');
    }
    return result.raster;
  };
}
